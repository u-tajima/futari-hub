import type {
  Album,
  AlbumPhoto,
  AppUser,
  CalendarEvent,
  ChatMessage,
  DailyStatus,
  Household,
  PartyId,
  SettlementRecord,
  TaskCompletion,
  TaskItem,
  Transaction,
} from '../types/models';
import { supabase } from './supabase';

export interface RemoteSnapshot {
  household: Household | null;
  users: AppUser[];
  events: CalendarEvent[];
  dailyStatuses: DailyStatus[];
  transactions: Transaction[];
  settlements: SettlementRecord[];
  tasks: TaskItem[];
  taskCompletions: TaskCompletion[];
  chatMessages: ChatMessage[];
  albums: Album[];
  albumPhotos: AlbumPhoto[];
}

export interface HomeSnapshot {
  household: Household | null;
  users: AppUser[];
  events: CalendarEvent[];
  dailyStatuses: DailyStatus[];
  transactions: Transaction[];
  tasks: TaskItem[];
}

export type SessionReuseResult =
  | { status: 'ok'; user: AppUser }
  | { status: 'transient_error'; authUid: string }
  | { status: 'none' };

function isAuthInvalidError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string; message?: string };
  if (e.status === 400 || e.status === 401 || e.status === 403) return true;
  const msg = String(e.message ?? '').toLowerCase();
  return (
    msg.includes('invalid_grant') ||
    msg.includes('refresh token') ||
    msg.includes('jwt expired') ||
    msg.includes('invalid jwt')
  );
}

const delayMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function tryReuseExistingSession(): Promise<SessionReuseResult> {
  if (!supabase) return { status: 'none' };
  try {
    const { data } = await supabase.auth.getSession();
    let session = data.session;
    if (!session?.user) return { status: 'none' };
    const authUid = session.user.id;

    const expiresAtMs = (session.expires_at ?? 0) * 1000;
    if (expiresAtMs > 0 && expiresAtMs < Date.now() + 60_000) {
      let refreshed = await supabase.auth.refreshSession();
      if (refreshed.error && !isAuthInvalidError(refreshed.error)) {
        await delayMs(500);
        refreshed = await supabase.auth.refreshSession();
      }
      if (refreshed.error) {
        return isAuthInvalidError(refreshed.error)
          ? { status: 'none' }
          : { status: 'transient_error', authUid };
      }
      if (!refreshed.data.session?.user) return { status: 'none' };
      session = refreshed.data.session;
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { data: userRow, error } = await supabase
          .from('users')
          .select('*')
          .eq('auth_uid', session.user.id)
          .maybeSingle();

        if (!error) {
          if (!userRow) return { status: 'none' };
          return { status: 'ok', user: normalizeUser(userRow as Record<string, unknown>) };
        }
        if (isAuthInvalidError(error)) return { status: 'none' };
      } catch {
        // transient network failure on cold start
      }
      if (attempt === 0) await delayMs(500);
    }

    return { status: 'transient_error', authUid };
  } catch {
    return { status: 'none' };
  }
}

export async function authenticateWithLineIdToken(idToken: string): Promise<AppUser> {
  if (!supabase) throw new Error('Supabase is not configured');

  const { data, error } = await supabase.functions.invoke('line-auth', {
    body: { idToken },
  });

  if (error || !data?.access_token || !data?.refresh_token || !data?.user) {
    throw new Error(error?.message || data?.error || 'LINE authentication failed');
  }

  const { error: sessionErr } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  });
  if (sessionErr) throw sessionErr;

  return normalizeUser(data.user);
}

function normalizeUser(raw: Record<string, unknown>): AppUser {
  return {
    id: String(raw.id),
    household_id: raw.household_id ? String(raw.household_id) : null,
    line_user_id: String(raw.line_user_id ?? ''),
    display_name: String(raw.display_name ?? 'メンバー'),
    party_role: raw.party_role === 'wife' ? 'wife' : 'husband',
    avatar_url: raw.avatar_url ? String(raw.avatar_url) : null,
    accent_color: String(raw.accent_color ?? (raw.party_role === 'wife' ? '#D97757' : '#0F766E')),
    google_connected: Boolean(raw.google_connected),
    google_email: raw.google_email ? String(raw.google_email) : null,
  };
}

function normalizeTransaction(raw: Record<string, unknown>): Transaction {
  const payerParty = (raw.payer_party as PartyId | undefined) ??
    (raw.payer_type === 'shared_account' ? 'house' : 'husband');
  const bearerParty = (raw.bearer_party as PartyId | undefined) ?? 'house';
  return {
    id: String(raw.id),
    household_id: String(raw.household_id),
    date: String(raw.date),
    amount: Number(raw.amount ?? 0),
    merchant_name: raw.merchant_name ? String(raw.merchant_name) : null,
    category: String(raw.category ?? '未分類'),
    memo: raw.memo ? String(raw.memo) : null,
    payer_party: payerParty,
    bearer_party: bearerParty,
    payer_type: raw.payer_type === 'user' ? 'user' : 'shared_account',
    paid_by: raw.paid_by ? String(raw.paid_by) : null,
    split_ratio_me: Number(raw.split_ratio_me ?? 50),
    is_settled: Boolean(raw.is_settled),
    settled_at: raw.settled_at ? String(raw.settled_at) : null,
    source: (raw.source as Transaction['source']) ?? 'manual',
    status: raw.status === 'provisional' ? 'provisional' : 'confirmed',
    import_hash: raw.import_hash ? String(raw.import_hash) : null,
    created_at: String(raw.created_at ?? new Date().toISOString()),
    updated_at: String(raw.updated_at ?? new Date().toISOString()),
  };
}

export async function fetchHomeSnapshot(
  householdId: string | null,
  todayKey: string,
): Promise<HomeSnapshot> {
  if (!supabase || !householdId) {
    return {
      household: null,
      users: [],
      events: [],
      dailyStatuses: [],
      transactions: [],
      tasks: [],
    };
  }

  const monthStart = `${todayKey.slice(0, 7)}-01`;
  const [hhRes, usersRes, eventsRes, statusRes, txRes, tasksRes] = await Promise.all([
    supabase.from('households').select('*').eq('id', householdId).maybeSingle(),
    supabase.from('users').select('*').eq('household_id', householdId),
    supabase
      .from('events')
      .select('*')
      .eq('household_id', householdId)
      .order('start_at')
      .limit(250),
    supabase
      .from('daily_statuses')
      .select('*')
      .eq('household_id', householdId)
      .eq('target_date', todayKey),
    supabase
      .from('transactions')
      .select('*')
      .eq('household_id', householdId)
      .gte('date', monthStart)
      .order('date', { ascending: false }),
    supabase
      .from('tasks')
      .select('*')
      .eq('household_id', householdId)
      .eq('is_completed', false)
      .order('created_at', { ascending: false }),
  ]);

  return {
    household: (hhRes.data as Household | null) ?? null,
    users: (usersRes.data ?? []).map((u) => normalizeUser(u as Record<string, unknown>)),
    events: (eventsRes.data ?? []) as CalendarEvent[],
    dailyStatuses: (statusRes.data ?? []) as DailyStatus[],
    transactions: (txRes.data ?? []).map((t) => normalizeTransaction(t as Record<string, unknown>)),
    tasks: (tasksRes.data ?? []).map((t) => ({
      ...(t as TaskItem),
      subtasks: Array.isArray((t as TaskItem).subtasks) ? (t as TaskItem).subtasks : [],
    })),
  };
}

export async function fetchFinanceSection(householdId: string): Promise<{
  transactions: Transaction[];
  settlements: SettlementRecord[];
}> {
  if (!supabase) return { transactions: [], settlements: [] };
  const [txRes, settleRes] = await Promise.all([
    supabase
      .from('transactions')
      .select('*')
      .eq('household_id', householdId)
      .order('date', { ascending: false })
      .limit(250),
    supabase
      .from('settlements')
      .select('*')
      .eq('household_id', householdId)
      .order('settled_at', { ascending: false })
      .limit(50),
  ]);
  return {
    transactions: (txRes.data ?? []).map((t) => normalizeTransaction(t as Record<string, unknown>)),
    settlements: (settleRes.data ?? []).map((s) => ({
      ...(s as SettlementRecord),
      transfers: Array.isArray((s as SettlementRecord).transfers)
        ? (s as SettlementRecord).transfers
        : [],
    })),
  };
}

export async function fetchAllTasksSection(
  householdId: string,
): Promise<{ tasks: TaskItem[]; taskCompletions: TaskCompletion[] }> {
  if (!supabase) return { tasks: [], taskCompletions: [] };
  const [tasksRes, completionsRes] = await Promise.all([
    supabase
      .from('tasks')
      .select('*')
      .eq('household_id', householdId)
      .order('created_at', { ascending: false })
      .limit(250),
    supabase
      .from('task_completions')
      .select('*')
      .eq('household_id', householdId)
      .order('completed_at', { ascending: false })
      .limit(100),
  ]);
  return {
    tasks: (tasksRes.data ?? []).map((t) => ({
      ...(t as TaskItem),
      subtasks: Array.isArray((t as TaskItem).subtasks) ? (t as TaskItem).subtasks : [],
    })),
    taskCompletions: (completionsRes.data ?? []) as TaskCompletion[],
  };
}

export function extractAlbumStoragePath(
  urlOrPath: string | null | undefined,
  explicitPath?: string | null,
): string | null {
  if (explicitPath?.trim()) return explicitPath.trim();
  const raw = (urlOrPath ?? '').trim();
  if (!raw) return null;
  if (raw.startsWith('data:')) return null;
  const pubMatch = raw.match(/\/storage\/v1\/object\/(?:public|sign)\/album-photos\/([^?]+)/);
  if (pubMatch?.[1]) return decodeURIComponent(pubMatch[1]);
  if (!/^https?:\/\//i.test(raw)) return raw;
  return null;
}

async function hydrateAlbumSignedUrls(
  albums: Album[],
  photos: AlbumPhoto[],
): Promise<{ albums: Album[]; albumPhotos: AlbumPhoto[] }> {
  if (!supabase || (albums.length === 0 && photos.length === 0)) {
    return { albums, albumPhotos: photos };
  }

  const pathSet = new Set<string>();
  for (const p of photos) {
    const sp = extractAlbumStoragePath(p.photo_url, p.storage_path);
    if (sp) pathSet.add(sp);
  }
  for (const a of albums) {
    const sp = extractAlbumStoragePath(a.cover_photo_url);
    if (sp) pathSet.add(sp);
  }

  if (pathSet.size === 0) return { albums, albumPhotos: photos };

  const paths = [...pathSet];
  const signedMap = new Map<string, string>();
  try {
    const { data } = await supabase.storage.from('album-photos').createSignedUrls(paths, 3600);
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) signedMap.set(item.path, item.signedUrl);
    }
  } catch (err) {
    console.error('[album signed urls]', err);
  }

  const hydratedPhotos = photos.map((p) => {
    const sp = extractAlbumStoragePath(p.photo_url, p.storage_path);
    const signed = sp ? signedMap.get(sp) : undefined;
    return signed ? { ...p, storage_path: sp, photo_url: signed } : p;
  });

  const hydratedAlbums = albums.map((a) => {
    const sp = extractAlbumStoragePath(a.cover_photo_url);
    const signed = sp ? signedMap.get(sp) : undefined;
    return signed ? { ...a, cover_photo_url: signed } : a;
  });

  return { albums: hydratedAlbums, albumPhotos: hydratedPhotos };
}

export async function fetchAlbumSection(householdId: string): Promise<{
  albums: Album[];
  albumPhotos: AlbumPhoto[];
}> {
  if (!supabase) return { albums: [], albumPhotos: [] };
  const [albumsRes, photosRes] = await Promise.all([
    supabase
      .from('albums')
      .select('*')
      .eq('household_id', householdId)
      .order('album_date', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('album_photos')
      .select('*')
      .eq('household_id', householdId)
      .order('taken_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(200),
  ]);
  return hydrateAlbumSignedUrls(
    (albumsRes.data ?? []) as Album[],
    (photosRes.data ?? []) as AlbumPhoto[],
  );
}

export async function fetchChatSection(householdId: string): Promise<ChatMessage[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from('chat_messages')
    .select('*')
    .eq('household_id', householdId)
    .order('created_at', { ascending: true })
    .limit(80);
  return (data ?? []) as ChatMessage[];
}

export async function fetchRemoteSnapshot(householdId: string | null): Promise<RemoteSnapshot> {
  if (!supabase || !householdId) {
    return {
      household: null,
      users: [],
      events: [],
      dailyStatuses: [],
      transactions: [],
      settlements: [],
      tasks: [],
      taskCompletions: [],
      chatMessages: [],
      albums: [],
      albumPhotos: [],
    };
  }

  const [
    hhRes,
    usersRes,
    eventsRes,
    statusRes,
    txRes,
    settleRes,
    tasksRes,
    completionsRes,
    chatRes,
    albumsRes,
    photosRes,
  ] = await Promise.all([
    supabase.from('households').select('*').eq('id', householdId).maybeSingle(),
    supabase.from('users').select('*').eq('household_id', householdId),
    supabase.from('events').select('*').eq('household_id', householdId).order('start_at'),
    supabase.from('daily_statuses').select('*').eq('household_id', householdId),
    supabase
      .from('transactions')
      .select('*')
      .eq('household_id', householdId)
      .order('date', { ascending: false }),
    supabase
      .from('settlements')
      .select('*')
      .eq('household_id', householdId)
      .order('settled_at', { ascending: false }),
    supabase
      .from('tasks')
      .select('*')
      .eq('household_id', householdId)
      .order('created_at', { ascending: false }),
    supabase
      .from('task_completions')
      .select('*')
      .eq('household_id', householdId)
      .order('completed_at', { ascending: false })
      .limit(100),
    supabase
      .from('chat_messages')
      .select('*')
      .eq('household_id', householdId)
      .order('created_at', { ascending: true })
      .limit(80),
    supabase
      .from('albums')
      .select('*')
      .eq('household_id', householdId)
      .order('album_date', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('album_photos')
      .select('*')
      .eq('household_id', householdId)
      .order('taken_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }),
  ]);

  const hydrated = await hydrateAlbumSignedUrls(
    (albumsRes.data ?? []) as Album[],
    (photosRes.data ?? []) as AlbumPhoto[],
  );

  return {
    household: (hhRes.data as Household | null) ?? null,
    users: (usersRes.data ?? []).map((u) => normalizeUser(u as Record<string, unknown>)),
    events: (eventsRes.data ?? []) as CalendarEvent[],
    dailyStatuses: (statusRes.data ?? []) as DailyStatus[],
    transactions: (txRes.data ?? []).map((t) => normalizeTransaction(t as Record<string, unknown>)),
    settlements: (settleRes.data ?? []).map((s) => ({
      ...(s as SettlementRecord),
      transfers: Array.isArray((s as SettlementRecord).transfers)
        ? (s as SettlementRecord).transfers
        : [],
    })),
    tasks: (tasksRes.data ?? []).map((t) => ({
      ...(t as TaskItem),
      subtasks: Array.isArray((t as TaskItem).subtasks) ? (t as TaskItem).subtasks : [],
    })),
    taskCompletions: (completionsRes.data ?? []) as TaskCompletion[],
    chatMessages: (chatRes.data ?? []) as ChatMessage[],
    albums: hydrated.albums,
    albumPhotos: hydrated.albumPhotos,
  };
}

export async function remoteCreateHousehold(
  name: string,
  partyRole: 'husband' | 'wife',
): Promise<Household> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('create_household_and_join', {
    p_name: name,
    p_party_role: partyRole,
  });
  if (error || !data) throw new Error(error?.message || 'グループ作成に失敗しました');
  return data as Household;
}

export async function remoteJoinHousehold(
  inviteCode: string,
  partyRole: 'husband' | 'wife',
): Promise<string> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('join_household_by_code', {
    p_invite_code: inviteCode,
    p_party_role: partyRole,
  });
  if (error || !data) throw new Error(error?.message || '招待コードが見つかりません');
  return String(data);
}

export async function remoteSyncGoogleCalendar(icalUrl: string): Promise<number> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.functions.invoke('sync-google-calendar', {
    body: { icalUrl },
  });
  if (error || !data?.ok) {
    throw new Error(error?.message || data?.error || 'Googleカレンダー同期に失敗しました');
  }
  return Number(data.importedCount ?? 0);
}

export async function remoteStartGoogleOAuth(): Promise<string> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.functions.invoke('google-calendar-oauth', {
    body: {},
  });
  if (error || !data?.authUrl) {
    throw new Error(data?.error || error?.message || 'Google連携URLの取得に失敗しました');
  }
  return String(data.authUrl);
}

export async function remoteGoogleCalendarSync(): Promise<{ added: number; updated: number }> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.functions.invoke('google-calendar-api', {
    body: { action: 'sync' },
  });
  if (error || !data?.ok) {
    throw new Error(data?.error || error?.message || 'Googleカレンダー同期に失敗しました');
  }
  return { added: Number(data.added ?? 0), updated: Number(data.updated ?? 0) };
}

export async function remoteGoogleCalendarCreate(
  eventId: string,
  event: {
    title: string;
    start_at: string;
    end_at?: string | null;
    is_all_day: boolean;
    memo?: string | null;
  },
): Promise<{ googleEventId: string; calendarId: string }> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.functions.invoke('google-calendar-api', {
    body: { action: 'create', eventId, event },
  });
  if (error || !data?.ok || !data?.googleEventId) {
    throw new Error(data?.error || error?.message || 'Googleカレンダーへの追加に失敗しました');
  }
  return { googleEventId: String(data.googleEventId), calendarId: String(data.calendarId ?? 'primary') };
}

export async function remoteGoogleCalendarUpdate(
  googleEventId: string,
  event: {
    title: string;
    start_at: string;
    end_at?: string | null;
    is_all_day: boolean;
    memo?: string | null;
  },
): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.functions.invoke('google-calendar-api', {
    body: { action: 'update', googleEventId, event },
  });
  if (error || !data?.ok) {
    throw new Error(data?.error || error?.message || 'Googleカレンダーの更新に失敗しました');
  }
}

export async function remoteGoogleCalendarDelete(googleEventId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.functions.invoke('google-calendar-api', {
    body: { action: 'delete', googleEventId },
  });
  if (error || !data?.ok) {
    throw new Error(data?.error || error?.message || 'Googleカレンダーからの削除に失敗しました');
  }
}

export async function remoteGoogleCalendarDisconnect(): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.functions.invoke('google-calendar-api', {
    body: { action: 'disconnect' },
  });
  if (error || !data?.ok) {
    throw new Error(data?.error || error?.message || 'Google連携解除に失敗しました');
  }
}

export interface AiParsedAction {
  type:
    | 'buy'
    | 'bought'
    | 'delete_shopping'
    | 'add_project'
    | 'add_routine'
    | 'complete_task'
    | 'dinner'
    | 'return_time'
    | 'expense'
    | 'delete_expense'
    | 'settle'
    | 'record_balance'
    | 'event'
    | 'update_event'
    | 'delete_event'
    | 'query'
    | 'feedback';
  items?: string[];
  keyword?: string;
  needed?: boolean;
  clear?: boolean;
  time?: string;
  payer?: PartyId;
  bearer?: PartyId;
  amount?: number;
  merchant?: string;
  category?: string;
  date?: string;
  start_time?: string;
  end_time?: string;
  title?: string;
  new_title?: string;
  owner?: 'me' | 'partner' | 'both';
  assignee?: 'husband' | 'wife' | 'none';
  recurrence?: 'none' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly';
  subtasks?: string[];
  memo?: string;
  body?: string;
  feedback_category?: 'feature' | 'bug' | 'ui';
  target?: 'today' | 'tomorrow' | 'week' | 'shopping' | 'tasks' | 'settlement' | 'status' | 'balance';
}

export async function remoteSubmitFeedback(input: {
  title: string;
  body: string;
  category?: 'feature' | 'bug' | 'ui';
  rawText?: string;
}): Promise<{ ok: boolean; issueNumber?: number | null; issueUrl?: string | null }> {
  if (!supabase) return { ok: false };
  try {
    const { data, error } = await supabase.functions.invoke('create-github-issue', {
      body: input,
    });
    if (error || !data?.ok) return { ok: false };
    return {
      ok: true,
      issueNumber: data.issueNumber ?? null,
      issueUrl: data.issueUrl ?? null,
    };
  } catch {
    return { ok: false };
  }
}

export async function remoteAiParseCommand(
  text: string,
  senderRole: 'husband' | 'wife',
): Promise<AiParsedAction[]> {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.functions.invoke('ai-parse-command', {
      body: { text, senderRole },
    });
    if (error || !data?.ok || !Array.isArray(data.actions)) return [];
    return data.actions as AiParsedAction[];
  } catch {
    return [];
  }
}

export async function remoteGooglePhotosCreateSession(): Promise<{
  ok: boolean;
  sessionId?: string;
  pickerUri?: string;
  needsReconnect?: boolean;
  error?: string;
}> {
  if (!supabase) return { ok: false, error: 'Supabase not configured' };
  const { data, error } = await supabase.functions.invoke('google-photos-api', {
    body: { action: 'create_session' },
  });
  if (error) return { ok: false, error: error.message };
  return {
    ok: Boolean(data?.ok),
    sessionId: data?.sessionId ? String(data.sessionId) : undefined,
    pickerUri: data?.pickerUri ? String(data.pickerUri) : undefined,
    needsReconnect: Boolean(data?.needsReconnect),
    error: data?.error ? String(data.error) : undefined,
  };
}

export async function remoteGooglePhotosImportSession(
  sessionId: string,
  albumId: string,
): Promise<{ ok: boolean; ready: boolean; importedCount: number; error?: string }> {
  if (!supabase) return { ok: false, ready: false, importedCount: 0, error: 'Supabase not configured' };
  const { data, error } = await supabase.functions.invoke('google-photos-api', {
    body: { action: 'import_session', sessionId, albumId },
  });
  if (error) return { ok: false, ready: false, importedCount: 0, error: error.message };
  return {
    ok: Boolean(data?.ok),
    ready: Boolean(data?.ready),
    importedCount: Number(data?.importedCount ?? 0),
    error: data?.error ? String(data.error) : undefined,
  };
}

async function compressImageFile(file: File, maxDimension = 1400): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.size < 350_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84),
    );
    return blob ?? file;
  } catch {
    return file;
  }
}

export interface McpTokenSummary {
  id: string;
  label: string;
  token_prefix: string;
  last_used_at: string | null;
  created_at: string;
}

export interface HouseholdCommandResponse {
  ok: boolean;
  matched: boolean;
  usedAi?: boolean;
  model?: string;
  replyText?: string | null;
  actionSummary?: string | null;
  mutatedSections?: Array<'home' | 'calendar' | 'finance' | 'tasks' | 'album' | 'chat'>;
  error?: string;
}

export function getMcpEndpointUrl(): string {
  return (
    (import.meta.env.VITE_MCP_ENDPOINT_URL as string | undefined)?.replace(/\/+$/, '') ||
    'https://futari-mcp.u-tajima.workers.dev'
  );
}

export async function remoteExecuteHouseholdCommand(
  text: string,
): Promise<HouseholdCommandResponse> {
  if (!supabase) return { ok: false, matched: false, error: 'Supabase not configured' };
  try {
    const { data, error } = await supabase.functions.invoke('household-command', {
      body: { text },
    });
    if (error || !data) {
      return { ok: false, matched: false, error: error?.message || 'Command failed' };
    }
    return data as HouseholdCommandResponse;
  } catch (err) {
    return {
      ok: false,
      matched: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    };
  }
}

async function sha256HexClient(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function fetchMcpTokens(userId: string): Promise<McpTokenSummary[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('mcp_tokens')
    .select('id, label, token_prefix, last_used_at, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[fetchMcpTokens]', error.message);
    return [];
  }
  return (data ?? []) as McpTokenSummary[];
}

export async function createMcpToken(
  householdId: string,
  userId: string,
  label: string,
): Promise<{ record: McpTokenSummary; rawToken: string }> {
  if (!supabase) throw new Error('Supabase not configured');
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const rawToken = `fhm_${hex}`;
  const tokenHash = await sha256HexClient(rawToken);
  const tokenPrefix = `${rawToken.slice(0, 12)}...`;
  const cleanLabel = label.trim() || 'Gemini アプリ';

  const { data, error } = await supabase
    .from('mcp_tokens')
    .insert({
      household_id: householdId,
      user_id: userId,
      label: cleanLabel,
      token_hash: tokenHash,
      token_prefix: tokenPrefix,
    })
    .select('id, label, token_prefix, last_used_at, created_at')
    .single();

  if (error || !data) {
    throw new Error(error?.message || '接続トークンの発行に失敗しました');
  }
  return { record: data as McpTokenSummary, rawToken };
}

export async function revokeMcpToken(tokenId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.from('mcp_tokens').delete().eq('id', tokenId);
  if (error) throw new Error(error.message);
}

export async function remoteUploadAlbumPhoto(
  householdId: string,
  albumId: string,
  file: File,
): Promise<{ storagePath: string; photoUrl: string; mimeType: string }> {
  if (!supabase) throw new Error('Supabase not configured');
  const blob = await compressImageFile(file);
  const mimeType = blob.type || 'image/jpeg';
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = `${householdId}/${albumId}/${id}.${ext}`;

  const { error } = await supabase.storage
    .from('album-photos')
    .upload(storagePath, blob, { contentType: mimeType, upsert: false });
  if (error) throw new Error(error.message);

  // 非公開バケットのため世帯メンバー向けの署名付きURL（1時間有効）を発行
  const { data: signedData, error: signErr } = await supabase.storage
    .from('album-photos')
    .createSignedUrl(storagePath, 3600);
  if (signErr || !signedData?.signedUrl) {
    throw new Error(signErr?.message || '署名付きURLの発行に失敗しました');
  }
  return { storagePath, photoUrl: signedData.signedUrl, mimeType };
}
