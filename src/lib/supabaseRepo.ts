import type {
  AppUser,
  CalendarEvent,
  ChatMessage,
  DailyStatus,
  Household,
  PartyId,
  SettlementRecord,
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
  chatMessages: ChatMessage[];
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
      chatMessages: [],
    };
  }

  const [hhRes, usersRes, eventsRes, statusRes, txRes, settleRes, tasksRes, chatRes] =
    await Promise.all([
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
        .from('chat_messages')
        .select('*')
        .eq('household_id', householdId)
        .order('created_at', { ascending: true })
        .limit(80),
    ]);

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
    chatMessages: (chatRes.data ?? []) as ChatMessage[],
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
    | 'reveal_google'
    | 'query';
  items?: string[];
  keyword?: string;
  needed?: boolean;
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
  all?: boolean;
  target?: 'today' | 'tomorrow' | 'week' | 'shopping' | 'tasks' | 'settlement' | 'status' | 'balance';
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
