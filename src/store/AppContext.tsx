import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createInitialSeed, type PersistedState } from '../data/seed';
import { addDays, doesEventOccurOnDate, formatCurrency, formatTimeRange, getTodayKey } from '../lib/date';
import type { ParsedGoogleEvent } from '../lib/icsParser';
import {
  initLiffSession,
  isLiffConfigured,
  isStandaloneWebApp,
  openExternalLink,
  triggerLineLogin,
  type LiffSession,
} from '../lib/liff';
import type { ReconcilePreviewItem } from '../lib/csvReconcile';
import { calculateSettlement } from '../lib/settlement';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  authenticateWithLineIdToken,
  extractAlbumStoragePath,
  fetchAlbumSection,
  fetchAllTasksSection,
  fetchChatSection,
  fetchFinanceSection,
  fetchHomeSnapshot,
  fetchRemoteSnapshot,
  remoteCreateHousehold,
  remoteExecuteHouseholdCommand,
  remoteGoogleCalendarCreate,
  remoteGoogleCalendarDelete,
  remoteGoogleCalendarDisconnect,
  remoteGoogleCalendarSync,
  remoteGoogleCalendarUpdate,
  remoteGooglePhotosCreateSession,
  remoteGooglePhotosImportSession,
  remoteJoinHousehold,
  remoteStartGoogleOAuth,
  remoteSyncGoogleCalendar,
  remoteUploadAlbumPhoto,
  tryReuseExistingSession,
  type AiParsedAction,
} from '../lib/supabaseRepo';
import {
  PARTY_LABELS,
  type Album,
  type AlbumPhoto,
  type AppUser,
  type CalendarEvent,
  type ChatMessage,
  type DailyStatus,
  type Household,
  type NotificationLog,
  type PartyId,
  type SettlementRecord,
  type SettlementTransfer,
  type SharedAccountLink,
  type SubTask,
  type TaskCompletion,
  type TaskItem,
  type TaskListType,
  type TaskRecurrence,
  type Transaction,
} from '../types/models';

const STORAGE_KEY = 'futari_hub_state_v2';
const REMOTE_CACHE_KEY = 'futari_hub_remote_cache_v1';

export type LazySection = 'finance' | 'tasks' | 'album' | 'chat';

interface AppContextValue {
  ready: boolean;
  needsManualLogin: boolean;
  loginWithLine: () => void;
  isDemoMode: boolean;
  inLineClient: boolean;
  liffSession: LiffSession | null;
  pendingInviteCode: string | null;
  household: Household | null;
  users: AppUser[];
  currentUser: AppUser;
  partner: AppUser | null;
  events: CalendarEvent[];
  dailyStatuses: DailyStatus[];
  transactions: Transaction[];
  settlements: SettlementRecord[];
  tasks: TaskItem[];
  taskCompletions: TaskCompletion[];
  notificationLogs: NotificationLog[];
  chatMessages: ChatMessage[];
  albums: Album[];
  albumPhotos: AlbumPhoto[];
  toastMessage: string | null;
  showToast: (msg: string) => void;

  // Pairing & User Role
  createHousehold: (name: string, partyRole?: 'husband' | 'wife') => Promise<void>;
  joinHousehold: (inviteCode: string, partyRole?: 'husband' | 'wife') => Promise<boolean>;
  updateMyPartyRole: (role: 'husband' | 'wife') => void;
  leaveHouseholdForPreview: () => void;
  switchActiveUser: () => void;
  resetDemoData: () => void;

  // Quick Status
  updateDailyStatus: (patch: { dinner_needed?: boolean | null; return_time?: string | null }) => void;

  // Calendar Events & Google Calendar Bidirectional Sync
  addEvent: (
    event: Omit<CalendarEvent, 'id' | 'household_id' | 'created_by'>,
    options?: { syncToGoogle?: boolean },
  ) => void;
  updateEvent: (id: string, patch: Partial<CalendarEvent>) => void;
  deleteEvent: (id: string) => void;
  connectGoogleCalendar: () => Promise<void>;
  syncGoogleCalendarApi: () => Promise<boolean>;
  disconnectGoogleCalendar: () => Promise<void>;
  importGoogleEvents: (items: ParsedGoogleEvent[]) => number;
  syncGoogleCalendarByUrl: (icalUrl: string) => Promise<boolean>;
  revealGoogleEvent: (id: string) => void;
  hideGoogleEvent: (id: string) => void;
  revealAllGoogleEvents: () => number;

  // Finance
  addTransaction: (
    tx: Omit<Transaction, 'id' | 'household_id' | 'created_at' | 'updated_at'>,
  ) => void;
  updateTransaction: (id: string, patch: Partial<Transaction>) => void;
  deleteTransaction: (id: string) => void;
  executeSettlement: (params: {
    transfers: SettlementTransfer[];
    amount: number;
    transactionIds: string[];
    note?: string;
  }) => void;
  applyCsvReconciliation: (
    items: ReconcilePreviewItem[],
  ) => { updated: number; created: number; skipped: number };
  simulateEmailAutoIngest: () => void;
  updateSharedLinks: (links: SharedAccountLink[]) => void;
  recordSharedBalance: (balance: number, note?: string) => void;

  // Tasks
  addTask: (task: {
    list_type: TaskListType;
    title: string;
    assignee_id?: string | null;
    due_date?: string | null;
    recurrence_rule?: TaskRecurrence;
    subtasks?: SubTask[];
    url?: string | null;
    memo?: string | null;
  }) => void;
  toggleTaskComplete: (id: string) => void;
  reviveShoppingTask: (id: string) => void;
  toggleSubtask: (taskId: string, subtaskId: string) => void;
  nestTaskAsSubtask: (childTaskId: string, parentTaskId: string) => void;
  promoteSubtaskToTask: (parentTaskId: string, subtaskId: string) => void;
  restoreTaskFromHistory: (completion: TaskCompletion) => void;
  deleteTaskCompletion: (id: string) => void;
  updateTask: (id: string, patch: Partial<TaskItem>) => void;
  deleteTask: (id: string) => void;

  // LINE Notify & Chat
  sendPartnerNotification: (message: string) => Promise<void>;
  sendChatMessage: (text: string, alsoNotifyLine?: boolean) => Promise<void>;

  // Albums & Google Photos
  addAlbum: (input: {
    title: string;
    album_date?: string | null;
    memo?: string | null;
    google_photos_url?: string | null;
    linked_event_id?: string | null;
    linked_transaction_id?: string | null;
  }) => Album | null;
  updateAlbum: (id: string, patch: Partial<Album>) => void;
  deleteAlbum: (id: string) => void;
  startGooglePhotosPicker: () => Promise<{
    ok: boolean;
    sessionId?: string;
    pickerUri?: string;
    needsReconnect?: boolean;
    error?: string;
  }>;
  importGooglePhotosSession: (
    sessionId: string,
    albumId: string,
  ) => Promise<{ ok: boolean; ready: boolean; importedCount: number; error?: string }>;
  uploadLocalPhotos: (albumId: string, files: FileList | File[]) => Promise<number>;
  deleteAlbumPhoto: (photoId: string) => void;
  setAlbumCover: (albumId: string, photoUrl: string) => void;

  // On-demand lazy data loading per tab
  ensureSectionLoaded: (section: LazySection) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function loadState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed && Array.isArray(parsed.users) && parsed.users.length > 0) {
        return {
          ...createInitialSeed(),
          ...parsed,
          taskCompletions: Array.isArray(parsed.taskCompletions)
            ? parsed.taskCompletions
            : createInitialSeed().taskCompletions,
          chatMessages: Array.isArray(parsed.chatMessages)
            ? parsed.chatMessages
            : createInitialSeed().chatMessages,
          albums: Array.isArray(parsed.albums) ? parsed.albums : createInitialSeed().albums,
          albumPhotos: Array.isArray(parsed.albumPhotos)
            ? parsed.albumPhotos
            : createInitialSeed().albumPhotos,
        };
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return createInitialSeed();
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function advanceDateByRecurrence(baseDate: string, rule: TaskRecurrence): string {
  switch (rule) {
    case 'daily':
      return addDays(baseDate, 1);
    case 'weekly':
      return addDays(baseDate, 7);
    case 'biweekly':
      return addDays(baseDate, 14);
    case 'monthly':
      return addDays(baseDate, 30);
    default:
      return baseDate;
  }
}

// Supabase JS v2 の PostgrestBuilder は lazy thenable のため、
// .then() / await を呼ばないと HTTP リクエスト自体が送信されない。
function runDb(op: PromiseLike<{ error: { message?: string } | null }>, label: string): void {
  void Promise.resolve(op).then(
    ({ error }) => {
      if (error) console.error(`[supabase:${label}]`, error.message ?? error);
    },
    (err) => {
      console.error(`[supabase:${label}]`, err);
    },
  );
}

function loadRemoteCache(): PersistedState | null {
  if (!isSupabaseConfigured || !isLiffConfigured) return null;
  try {
    const raw = localStorage.getItem(REMOTE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedState;
    if (parsed && parsed.household?.id && Array.isArray(parsed.users) && parsed.users.length > 0) {
      return {
        ...createInitialSeed(),
        ...parsed,
        taskCompletions: Array.isArray(parsed.taskCompletions) ? parsed.taskCompletions : [],
        chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages : [],
        albums: Array.isArray(parsed.albums) ? parsed.albums : [],
        albumPhotos: Array.isArray(parsed.albumPhotos) ? parsed.albumPhotos : [],
      };
    }
  } catch {
    // ignore corrupted cache
  }
  return null;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const initialRemoteCache = useMemo(() => loadRemoteCache(), []);
  const [state, setState] = useState<PersistedState>(() => initialRemoteCache ?? loadState());
  const [ready, setReady] = useState<boolean>(() => Boolean(initialRemoteCache));
  const [needsManualLogin, setNeedsManualLogin] = useState<boolean>(false);
  const [isRemoteActive, setIsRemoteActive] = useState<boolean>(() => Boolean(initialRemoteCache));
  const [liffSession, setLiffSession] = useState<LiffSession | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const loadedSectionsRef = useRef<Set<LazySection>>(new Set());

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  // Persist local demo state OR SWR remote cache (debounced)
  useEffect(() => {
    const key = isRemoteActive ? REMOTE_CACHE_KEY : STORAGE_KEY;
    if (isRemoteActive && !state.household?.id) return;
    const timer = window.setTimeout(() => {
      try {
        // Keep cache compact for fast JSON parse on next launch
        const payload: PersistedState = isRemoteActive
          ? {
              ...state,
              transactions: state.transactions.slice(0, 120),
              taskCompletions: state.taskCompletions.slice(0, 100),
              chatMessages: state.chatMessages.slice(-40),
              albumPhotos: state.albumPhotos.slice(0, 80),
            }
          : state;
        localStorage.setItem(key, JSON.stringify(payload));
      } catch {
        // ignore storage quota errors
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [state, isRemoteActive]);

  // Phase 1: Home-only lightweight fetch for fast startup
  const reloadHomeOnly = useCallback(async (householdId: string, me?: AppUser) => {
    const today = getTodayKey();
    const snap = await fetchHomeSnapshot(householdId, today);
    setState((prev) => {
      const users = snap.users.length > 0 ? snap.users : me ? [me] : prev.users;
      // Preserve previously fetched secondary history when finance/tasks already loaded
      const transactions = loadedSectionsRef.current.has('finance')
        ? prev.transactions
        : snap.transactions;
      const tasks = loadedSectionsRef.current.has('tasks') ? prev.tasks : snap.tasks;
      return {
        ...prev,
        household: snap.household,
        users,
        currentUserId: me?.id ?? prev.currentUserId,
        events: snap.events,
        dailyStatuses: snap.dailyStatuses,
        transactions,
        tasks,
      };
    });
  }, []);

  const reloadRemoteHousehold = useCallback(async (householdId: string, me?: AppUser) => {
    const snap = await fetchRemoteSnapshot(householdId);
    loadedSectionsRef.current.add('finance');
    loadedSectionsRef.current.add('tasks');
    loadedSectionsRef.current.add('album');
    loadedSectionsRef.current.add('chat');
    setState((prev) => {
      const users = snap.users.length > 0 ? snap.users : me ? [me] : prev.users;
      return {
        ...prev,
        household: snap.household,
        users,
        currentUserId: me?.id ?? prev.currentUserId,
        events: snap.events,
        dailyStatuses: snap.dailyStatuses,
        transactions: snap.transactions,
        settlements: snap.settlements,
        tasks: snap.tasks,
        taskCompletions: snap.taskCompletions,
        chatMessages: snap.chatMessages,
        albums: snap.albums,
        albumPhotos: snap.albumPhotos,
      };
    });
  }, []);

  // Phase 2: On-demand section fetch when user navigates away from Home
  const ensureSectionLoaded = useCallback(
    (section: LazySection) => {
      const hhId = state.household?.id;
      if (!isRemoteActive || !hhId || loadedSectionsRef.current.has(section)) return;
      loadedSectionsRef.current.add(section);

      void (async () => {
        try {
          if (section === 'finance') {
            const data = await fetchFinanceSection(hhId);
            setState((prev) => ({
              ...prev,
              transactions: data.transactions,
              settlements: data.settlements,
            }));
          } else if (section === 'tasks') {
            const data = await fetchAllTasksSection(hhId);
            setState((prev) => ({
              ...prev,
              tasks: data.tasks,
              taskCompletions: data.taskCompletions,
            }));
          } else if (section === 'album') {
            const data = await fetchAlbumSection(hhId);
            setState((prev) => ({
              ...prev,
              albums: data.albums,
              albumPhotos: data.albumPhotos,
            }));
          } else if (section === 'chat') {
            const msgs = await fetchChatSection(hhId);
            setState((prev) => ({ ...prev, chatMessages: msgs }));
          }
        } catch (err) {
          loadedSectionsRef.current.delete(section);
          console.error(`[lazy-load:${section}]`, err);
        }
      })();
    },
    [isRemoteActive, state.household?.id],
  );

  const loginWithLine = useCallback(() => {
    void triggerLineLogin();
  }, []);

  // Fast Bootstrap: Reuse (and auto-refresh) existing Supabase session first so external browsers
  // and iOS Home Screen Web Apps never get falsely kicked back to LINE Login on cold-start hiccups.
  useEffect(() => {
    let active = true;
    let retryTimer: number | null = null;

    async function applyAuthenticatedUser(user: AppUser) {
      if (!active) return;
      setNeedsManualLogin(false);
      setIsRemoteActive(true);
      if (user.household_id) {
        await reloadHomeOnly(user.household_id, user);
      } else {
        setState((prev) => ({
          ...prev,
          household: null,
          users: [user],
          currentUserId: user.id,
        }));
      }
      if (active) setReady(true);
    }

    async function bootstrap() {
      let reusedUser: AppUser | null = null;
      let hasExistingSupabaseSession = false;

      if (isSupabaseConfigured && isLiffConfigured) {
        const reuse = await tryReuseExistingSession();
        if (!active) return;

        if (reuse.status === 'ok') {
          reusedUser = reuse.user;
          hasExistingSupabaseSession = true;
          await applyAuthenticatedUser(reuse.user);
        } else if (reuse.status === 'transient_error') {
          // Local Supabase session still exists; iOS cold-start network briefly failed.
          // Keep current cached view active and silently retry without redirecting to LINE Login.
          hasExistingSupabaseSession = true;
          setIsRemoteActive(true);
          setNeedsManualLogin(false);
          setReady(true);

          retryTimer = window.setTimeout(() => {
            void tryReuseExistingSession().then((retry) => {
              if (active && retry.status === 'ok') {
                void applyAuthenticatedUser(retry.user);
              }
            });
          }, 1500);
        }
      }

      // Initialize LIFF without forcing an external browser redirect first so we can check
      // in-client sessions and OAuth callback tokens cleanly without trapping the UI in a spinner.
      const session = await initLiffSession({ autoLoginExternal: false });
      if (!active) return;
      setLiffSession(session);

      if (isSupabaseConfigured && isLiffConfigured && session.idToken && session.userId) {
        const needsLineAuth = !reusedUser || reusedUser.line_user_id !== session.userId;
        if (needsLineAuth) {
          try {
            const appUser = await authenticateWithLineIdToken(session.idToken);
            if (!active) return;
            setNeedsManualLogin(false);
            setIsRemoteActive(true);
            loadedSectionsRef.current.clear();

            if (appUser.household_id) {
              await reloadHomeOnly(appUser.household_id, appUser);
            } else {
              setState((prev) => ({
                ...prev,
                household: null,
                users: [appUser],
                currentUserId: appUser.id,
                events: [],
                dailyStatuses: [],
                transactions: [],
                settlements: [],
                tasks: [],
                taskCompletions: [],
                chatMessages: [],
                albums: [],
                albumPhotos: [],
              }));
            }
            if (active) setReady(true);
            return;
          } catch (err) {
            console.error('LINE -> Supabase auth failed, falling back to demo mode:', err);
            if (!hasExistingSupabaseSession) showToast('デモモードで起動しました');
          }
        }
      } else if (
        isSupabaseConfigured &&
        isLiffConfigured &&
        !hasExistingSupabaseSession &&
        !session.isMock &&
        !session.inLineClient
      ) {
        // Truly unauthenticated in external browser / standalone web app.
        // Show an explicit login screen (so cancelling LINE Login never freezes on a spinner).
        setNeedsManualLogin(true);
        setReady(true);
        // In regular browser tabs (non-standalone), also auto-start LINE Login once per tab session.
        if (!isStandaloneWebApp()) {
          const autoAttemptKey = 'futari_auto_line_login_attempted';
          if (!sessionStorage.getItem(autoAttemptKey)) {
            sessionStorage.setItem(autoAttemptKey, '1');
            void triggerLineLogin();
          }
        }
        return;
      }

      if (active) setReady(true);
    }

    void bootstrap();
    return () => {
      active = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [reloadHomeOnly, showToast]);

  // Targeted Supabase Realtime sync (reloads only the affected slice)
  useEffect(() => {
    if (!isRemoteActive || !supabase || !state.household?.id) return;
    const hhId = state.household.id;
    const homeTables = ['households', 'users', 'events', 'daily_statuses'];

    const channel = supabase.channel(`futari-household:${hhId}`);
    for (const table of homeTables) {
      const filter = table === 'households' ? `id=eq.${hhId}` : `household_id=eq.${hhId}`;
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, () => {
        void reloadHomeOnly(hhId);
      });
    }
    for (const table of ['transactions', 'settlements']) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `household_id=eq.${hhId}` },
        () => {
          if (loadedSectionsRef.current.has('finance')) {
            void fetchFinanceSection(hhId).then((d) =>
              setState((prev) => ({ ...prev, transactions: d.transactions, settlements: d.settlements })),
            );
          } else {
            void reloadHomeOnly(hhId);
          }
        },
      );
    }
    for (const table of ['tasks', 'task_completions']) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `household_id=eq.${hhId}` },
        () => {
          if (loadedSectionsRef.current.has('tasks')) {
            void fetchAllTasksSection(hhId).then((data) =>
              setState((prev) => ({
                ...prev,
                tasks: data.tasks,
                taskCompletions: data.taskCompletions,
              })),
            );
          } else if (table === 'tasks') {
            void reloadHomeOnly(hhId);
          }
        },
      );
    }
    for (const table of ['albums', 'album_photos']) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `household_id=eq.${hhId}` },
        () => {
          if (loadedSectionsRef.current.has('album')) {
            void fetchAlbumSection(hhId).then((d) =>
              setState((prev) => ({ ...prev, albums: d.albums, albumPhotos: d.albumPhotos })),
            );
          }
        },
      );
    }
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'chat_messages', filter: `household_id=eq.${hhId}` },
      () => {
        if (loadedSectionsRef.current.has('chat')) {
          void fetchChatSection(hhId).then((msgs) =>
            setState((prev) => ({ ...prev, chatMessages: msgs })),
          );
        }
      },
    );
    channel.subscribe();

    return () => {
      supabase?.removeChannel(channel);
    };
  }, [isRemoteActive, state.household?.id, reloadHomeOnly]);

  const currentUser = useMemo(() => {
    return state.users.find((u) => u.id === state.currentUserId) ?? state.users[0];
  }, [state.users, state.currentUserId]);

  const partner = useMemo(() => {
    return state.users.find((u) => u.id !== currentUser.id) ?? null;
  }, [state.users, currentUser.id]);

  const createHousehold = useCallback(
    async (name: string, partyRole: 'husband' | 'wife' = 'husband') => {
      if (isRemoteActive) {
        try {
          const hh = await remoteCreateHousehold(name, partyRole);
          await reloadRemoteHousehold(hh.id);
          showToast(`グループを作成しました（${hh.invite_code}）`);
          return;
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'グループ作成に失敗しました');
          return;
        }
      }

      const code = `FTR-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const newHousehold: Household = {
        id: makeUuid(),
        name: name.trim() || 'ふたりの家',
        invite_code: code,
        shared_account_links: [
          {
            id: makeUuid(),
            label: '共通口座 (住信SBI)',
            institution: '住信SBIネット銀行',
            url: 'https://www.netbk.co.jp/contents/',
            kind: 'bank',
          },
          {
            id: makeUuid(),
            label: '共通カード (Vpass)',
            institution: '三井住友カード',
            url: 'https://www.smbc-card.com/mem/index.jsp',
            kind: 'card',
          },
        ],
        shared_balance_snapshots: [],
        created_at: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        household: newHousehold,
        users: prev.users.map((u) =>
          u.id === prev.currentUserId
            ? { ...u, household_id: newHousehold.id, party_role: partyRole }
            : { ...u, household_id: newHousehold.id },
        ),
      }));
      showToast(`グループを作成しました（${code}）`);
    },
    [isRemoteActive, reloadRemoteHousehold, showToast],
  );

  const joinHousehold = useCallback(
    async (inviteCode: string, partyRole: 'husband' | 'wife' = 'wife') => {
      const cleaned = inviteCode.trim().toUpperCase();
      if (cleaned.length < 4) return false;

      if (isRemoteActive) {
        try {
          const hhId = await remoteJoinHousehold(cleaned, partyRole);
          await reloadRemoteHousehold(hhId);
          showToast('グループに参加しました');
          return true;
        } catch {
          return false;
        }
      }

      const seed = createInitialSeed();
      setState((prev) => ({
        ...seed,
        household: {
          ...(seed.household as Household),
          invite_code: cleaned,
        },
        currentUserId: prev.currentUserId,
      }));
      showToast('グループに参加しました');
      return true;
    },
    [isRemoteActive, reloadRemoteHousehold, showToast],
  );

  const updateMyPartyRole = useCallback(
    (role: 'husband' | 'wife') => {
      const color = role === 'wife' ? '#D97757' : '#0F766E';
      setState((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === prev.currentUserId ? { ...u, party_role: role, accent_color: color } : u,
        ),
      }));
      if (isRemoteActive && supabase) {
        runDb(
          supabase
            .from('users')
            .update({ party_role: role, accent_color: color })
            .eq('id', currentUser.id),
          'users.update',
        );
      }
      showToast(`役割を「${role === 'husband' ? '夫' : '妻'}」に変更しました`);
    },
    [currentUser.id, isRemoteActive, showToast],
  );

  const leaveHouseholdForPreview = useCallback(() => {
    setState((prev) => ({ ...prev, household: null }));
  }, []);

  const switchActiveUser = useCallback(() => {
    setState((prev) => {
      if (prev.users.length < 2) return prev;
      const next = prev.users.find((u) => u.id !== prev.currentUserId);
      if (!next) return prev;
      return { ...prev, currentUserId: next.id };
    });
    showToast('表示ユーザーを切り替えました');
  }, [showToast]);

  const resetDemoData = useCallback(() => {
    const fresh = createInitialSeed();
    setState(fresh);
    showToast('デモデータを初期化しました');
  }, [showToast]);

  const updateDailyStatus = useCallback(
    (patch: { dinner_needed?: boolean | null; return_time?: string | null }) => {
      const today = getTodayKey();
      const hhId = state.household?.id;
      if (!hhId) return;

      const existing = state.dailyStatuses.find(
        (s) => s.user_id === currentUser.id && s.target_date === today,
      );
      const nextStatus: DailyStatus = existing
        ? { ...existing, ...patch }
        : {
            id: makeUuid(),
            household_id: hhId,
            user_id: currentUser.id,
            target_date: today,
            dinner_needed: patch.dinner_needed ?? null,
            return_time: patch.return_time ?? null,
          };

      setState((prev) => {
        const idx = prev.dailyStatuses.findIndex(
          (s) => s.user_id === prev.currentUserId && s.target_date === today,
        );
        if (idx >= 0) {
          const updated = [...prev.dailyStatuses];
          updated[idx] = nextStatus;
          return { ...prev, dailyStatuses: updated };
        }
        return { ...prev, dailyStatuses: [...prev.dailyStatuses, nextStatus] };
      });

      if (isRemoteActive && supabase) {
        runDb(
          supabase.from('daily_statuses').upsert(
            {
              household_id: hhId,
              user_id: currentUser.id,
              target_date: today,
              dinner_needed: nextStatus.dinner_needed,
              return_time: nextStatus.return_time,
            },
            { onConflict: 'user_id,target_date' },
          ),
          'daily_statuses.upsert',
        );
      }
    },
    [currentUser.id, isRemoteActive, state.dailyStatuses, state.household?.id],
  );

  const addEvent = useCallback(
    (
      event: Omit<CalendarEvent, 'id' | 'household_id' | 'created_by'>,
      options?: { syncToGoogle?: boolean },
    ) => {
      const hhId = state.household?.id;
      if (!hhId) return;
      const shouldPushGoogle = Boolean(options?.syncToGoogle && currentUser.google_connected);
      const created: CalendarEvent = {
        ...event,
        id: makeUuid(),
        household_id: hhId,
        created_by: currentUser.id,
        source: shouldPushGoogle ? 'google' : (event.source ?? 'app'),
        google_raw_title: shouldPushGoogle ? event.title : (event.google_raw_title ?? null),
        google_raw_memo: shouldPushGoogle ? (event.memo ?? null) : (event.google_raw_memo ?? null),
        is_details_revealed: event.is_details_revealed ?? true,
      };
      setState((prev) => ({ ...prev, events: [...prev.events, created] }));

      if (isRemoteActive && supabase) {
        void (async () => {
          await supabase.from('events').insert(created);
          if (shouldPushGoogle) {
            try {
              const res = await remoteGoogleCalendarCreate(created.id, {
                title: created.title,
                start_at: created.start_at,
                end_at: created.end_at,
                is_all_day: created.is_all_day,
                memo: created.memo,
              });
              setState((prev) => ({
                ...prev,
                events: prev.events.map((e) =>
                  e.id === created.id
                    ? { ...e, google_event_id: res.googleEventId, google_calendar_id: res.calendarId }
                    : e,
                ),
              }));
              showToast('予定を追加し、Googleカレンダーにも登録しました');
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Googleカレンダー追加に失敗しました');
            }
          }
        })();
      }
      if (!shouldPushGoogle || !isRemoteActive) {
        showToast(shouldPushGoogle ? '予定を追加しました（Google連携対象）' : '予定を追加しました');
      }
    },
    [currentUser.google_connected, currentUser.id, isRemoteActive, showToast, state.household?.id],
  );

  const updateEvent = useCallback(
    (id: string, patch: Partial<CalendarEvent>) => {
      const existing = state.events.find((e) => e.id === id);
      const merged = existing ? { ...existing, ...patch } : null;

      setState((prev) => ({
        ...prev,
        events: prev.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      }));

      if (isRemoteActive && supabase) {
        void (async () => {
          await supabase.from('events').update(patch).eq('id', id);
          if (
            merged?.google_event_id &&
            merged.created_by === currentUser.id &&
            currentUser.google_connected
          ) {
            try {
              const googleTitle =
                merged.source === 'google' && !merged.is_details_revealed
                  ? (merged.google_raw_title || merged.title)
                  : merged.title;
              const googleMemo =
                merged.source === 'google' && !merged.is_details_revealed
                  ? (merged.google_raw_memo ?? null)
                  : (merged.memo ?? null);

              await remoteGoogleCalendarUpdate(merged.google_event_id, {
                title: googleTitle,
                start_at: merged.start_at,
                end_at: merged.end_at,
                is_all_day: merged.is_all_day,
                memo: googleMemo,
              });
              showToast('予定を更新し、Googleカレンダーにも反映しました');
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Googleカレンダー更新に失敗しました');
            }
            return;
          }
          showToast('予定を更新しました');
        })();
        return;
      }

      showToast('予定を更新しました');
    },
    [currentUser.google_connected, currentUser.id, isRemoteActive, showToast, state.events],
  );

  const deleteEvent = useCallback(
    (id: string) => {
      const target = state.events.find((e) => e.id === id);
      setState((prev) => ({
        ...prev,
        events: prev.events.filter((e) => e.id !== id),
      }));
      if (isRemoteActive && supabase) {
        void (async () => {
          await supabase.from('events').delete().eq('id', id);
          if (
            target?.google_event_id &&
            target.created_by === currentUser.id &&
            currentUser.google_connected
          ) {
            try {
              await remoteGoogleCalendarDelete(target.google_event_id);
              showToast('予定を削除し、Googleカレンダーからも削除しました');
              return;
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Googleカレンダー削除に失敗しました');
              return;
            }
          }
          showToast('予定を削除しました');
        })();
        return;
      }
      showToast('予定を削除しました');
    },
    [currentUser.google_connected, currentUser.id, isRemoteActive, showToast, state.events],
  );

  const connectGoogleCalendar = useCallback(async () => {
    if (!isRemoteActive) {
      setState((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === prev.currentUserId
            ? { ...u, google_connected: true, google_email: 'demo@gmail.com' }
            : u,
        ),
      }));
      showToast('プレビューモードでGoogleカレンダーを連携しました');
      return;
    }
    try {
      const authUrl = await remoteStartGoogleOAuth();
      openExternalLink(authUrl);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google連携を開始できませんでした');
    }
  }, [isRemoteActive, showToast]);

  const syncGoogleCalendarApi = useCallback(async () => {
    if (!isRemoteActive) {
      showToast('プレビューモードでは下のサンプル読込で試せます');
      return false;
    }
    try {
      const res = await remoteGoogleCalendarSync();
      if (state.household?.id) await reloadRemoteHousehold(state.household.id);
      showToast(`Google同期完了: 新規${res.added}件 / 更新${res.updated}件`);
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Googleカレンダー同期に失敗しました');
      return false;
    }
  }, [isRemoteActive, reloadRemoteHousehold, showToast, state.household?.id]);

  const disconnectGoogleCalendar = useCallback(async () => {
    setState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === prev.currentUserId
          ? { ...u, google_connected: false, google_email: null }
          : u,
      ),
    }));
    if (isRemoteActive) {
      try {
        await remoteGoogleCalendarDisconnect();
      } catch (err) {
        showToast(err instanceof Error ? err.message : '連携解除に失敗しました');
        return;
      }
    }
    showToast('Googleカレンダー連携を解除しました');
  }, [isRemoteActive, showToast]);

  const importGoogleEvents = useCallback(
    (items: ParsedGoogleEvent[]) => {
      const hhId = state.household?.id;
      if (!hhId || items.length === 0) return 0;

      const existingSignatures = new Set(
        state.events
          .filter((e) => e.source === 'google')
          .map((e) => `${e.start_at}|${e.google_raw_title ?? e.title}`),
      );

      const created: CalendarEvent[] = [];
      for (const item of items) {
        const sig = `${item.startAt}|${item.title}`;
        if (existingSignatures.has(sig)) continue;
        existingSignatures.add(sig);
        created.push({
          id: makeUuid(),
          household_id: hhId,
          title: item.title,
          owner_type: 'me',
          created_by: currentUser.id,
          start_at: item.startAt,
          end_at: item.endAt,
          is_all_day: item.isAllDay,
          recurrence_rule: 'none',
          memo: item.memo,
          source: 'google',
          google_raw_title: item.title,
          google_raw_memo: item.memo,
          is_details_revealed: true,
        });
      }

      if (created.length > 0) {
        setState((prev) => ({ ...prev, events: [...prev.events, ...created] }));
        if (isRemoteActive && supabase) {
          runDb(supabase.from('events').insert(created), 'events.insertGoogle');
        }
      }

      showToast(
        created.length > 0
          ? `Googleカレンダーから${created.length}件読み込みました`
          : '新しいGoogle予定はありませんでした',
      );
      return created.length;
    },
    [currentUser.id, isRemoteActive, showToast, state.events, state.household?.id],
  );

  const syncGoogleCalendarByUrl = useCallback(
    async (icalUrl: string) => {
      if (!isRemoteActive) {
        showToast('URL自動同期はSupabase接続時に利用できます（.ics読込はすぐ使えます）');
        return false;
      }
      try {
        const count = await remoteSyncGoogleCalendar(icalUrl);
        if (state.household?.id) await reloadRemoteHousehold(state.household.id);
        showToast(
          count > 0
            ? `Googleカレンダーから${count}件取り込みました（詳細非表示）`
            : '新しい予定はありませんでした',
        );
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Google同期に失敗しました');
        return false;
      }
    },
    [isRemoteActive, reloadRemoteHousehold, showToast, state.household?.id],
  );

  const revealGoogleEvent = useCallback(
    (id: string) => {
      const target = state.events.find((e) => e.id === id);
      if (!target || target.source !== 'google') return;
      const patch = {
        title: target.google_raw_title || target.title,
        memo: target.google_raw_memo ?? target.memo,
        is_details_revealed: true,
      };
      setState((prev) => ({
        ...prev,
        events: prev.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('events').update(patch).eq('id', id), 'events.revealGoogle');
      }
      showToast('Googleの予定詳細を反映しました');
    },
    [isRemoteActive, showToast, state.events],
  );

  const hideGoogleEvent = useCallback(
    (id: string) => {
      const patch = { title: 'Googleの予定', memo: null, is_details_revealed: false };
      setState((prev) => ({
        ...prev,
        events: prev.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('events').update(patch).eq('id', id), 'events.hideGoogle');
      }
      showToast('予定の詳細を非表示に戻しました');
    },
    [isRemoteActive, showToast],
  );

  const revealAllGoogleEvents = useCallback(() => {
    const targets = state.events.filter(
      (e) => e.source === 'google' && !e.is_details_revealed && e.created_by === currentUser.id,
    );
    if (targets.length === 0) {
      showToast('未反映の自分のGoogle予定はありません');
      return 0;
    }
    const targetIds = new Set(targets.map((t) => t.id));
    setState((prev) => ({
      ...prev,
      events: prev.events.map((e) =>
        targetIds.has(e.id)
          ? {
              ...e,
              title: e.google_raw_title || e.title,
              memo: e.google_raw_memo ?? e.memo,
              is_details_revealed: true,
            }
          : e,
      ),
    }));
    if (isRemoteActive && supabase) {
      for (const t of targets) {
        runDb(
          supabase
            .from('events')
            .update({
              title: t.google_raw_title || t.title,
              memo: t.google_raw_memo ?? t.memo,
              is_details_revealed: true,
            })
            .eq('id', t.id),
          'events.revealAllGoogle',
        );
      }
    }
    showToast(`${targets.length}件のGoogle予定詳細を反映しました`);
    return targets.length;
  }, [currentUser.id, isRemoteActive, showToast, state.events]);

  const addTransaction = useCallback(
    (tx: Omit<Transaction, 'id' | 'household_id' | 'created_at' | 'updated_at'>) => {
      const hhId = state.household?.id;
      if (!hhId) return;
      const nowIso = new Date().toISOString();
      const created: Transaction = {
        ...tx,
        id: makeUuid(),
        household_id: hhId,
        created_at: nowIso,
        updated_at: nowIso,
      };
      setState((prev) => ({ ...prev, transactions: [created, ...prev.transactions] }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('transactions').insert(created), 'transactions.insert');
      }
      showToast('明細を記録しました');
    },
    [isRemoteActive, showToast, state.household?.id],
  );

  const updateTransaction = useCallback(
    (id: string, patch: Partial<Transaction>) => {
      const nowIso = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        transactions: prev.transactions.map((t) =>
          t.id === id ? { ...t, ...patch, updated_at: nowIso } : t,
        ),
      }));
      if (isRemoteActive && supabase) {
        runDb(
          supabase.from('transactions').update({ ...patch, updated_at: nowIso }).eq('id', id),
          'transactions.update',
        );
      }
      showToast('明細を更新しました');
    },
    [isRemoteActive, showToast],
  );

  const deleteTransaction = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== id),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('transactions').delete().eq('id', id), 'transactions.delete');
      }
      showToast('明細を削除しました');
    },
    [isRemoteActive, showToast],
  );

  const executeSettlement = useCallback(
    (params: {
      transfers: SettlementTransfer[];
      amount: number;
      transactionIds: string[];
      note?: string;
    }) => {
      const hhId = state.household?.id;
      if (!hhId) return;
      const nowIso = new Date().toISOString();
      const idSet = new Set(params.transactionIds);
      const record: SettlementRecord = {
        id: makeUuid(),
        household_id: hhId,
        from_user_id: null,
        to_user_id: null,
        transfers: params.transfers,
        amount: params.amount,
        transaction_count: params.transactionIds.length,
        note: params.note?.trim() || '立替精算',
        settled_at: nowIso,
      };

      setState((prev) => ({
        ...prev,
        transactions: prev.transactions.map((t) =>
          idSet.has(t.id) ? { ...t, is_settled: true, settled_at: nowIso, updated_at: nowIso } : t,
        ),
        settlements: [record, ...prev.settlements],
      }));

      if (isRemoteActive && supabase) {
        runDb(
          supabase
            .from('transactions')
            .update({ is_settled: true, settled_at: nowIso })
            .in('id', params.transactionIds),
          'transactions.settle',
        );
        runDb(supabase.from('settlements').insert(record), 'settlements.insert');
      }
      showToast('精算済みに更新しました');
    },
    [isRemoteActive, showToast, state.household?.id],
  );

  const applyCsvReconciliation = useCallback(
    (items: ReconcilePreviewItem[]) => {
      const hhId = state.household?.id;
      if (!hhId) return { updated: 0, created: 0, skipped: 0 };
      const nowIso = new Date().toISOString();
      let updated = 0;
      let created = 0;
      let skipped = 0;

      const updatedPatches: { id: string; patch: Partial<Transaction> }[] = [];
      const newRecords: Transaction[] = [];

      setState((prev) => {
        const nextTransactions = [...prev.transactions];

        for (const item of items) {
          if (item.action === 'duplicate') {
            skipped += 1;
            continue;
          }

          if (item.action === 'match' && item.matchedTransaction) {
            const idx = nextTransactions.findIndex((t) => t.id === item.matchedTransaction!.id);
            if (idx >= 0) {
              const patch: Partial<Transaction> = {
                merchant_name: item.row.merchantName,
                date: item.row.date,
                status: 'confirmed',
                import_hash: item.row.importHash,
                updated_at: nowIso,
              };
              nextTransactions[idx] = { ...nextTransactions[idx], ...patch };
              updatedPatches.push({ id: item.matchedTransaction.id, patch });
              updated += 1;
              continue;
            }
          }

          const record: Transaction = {
            id: makeUuid(),
            household_id: hhId,
            date: item.row.date,
            amount: item.row.amount,
            merchant_name: item.row.merchantName,
            category: '未分類',
            memo: null,
            payer_party: 'house',
            bearer_party: 'house',
            payer_type: 'shared_account',
            paid_by: null,
            split_ratio_me: 50,
            is_settled: true,
            source: 'csv_import',
            status: 'confirmed',
            import_hash: item.row.importHash,
            created_at: nowIso,
            updated_at: nowIso,
          };
          nextTransactions.unshift(record);
          newRecords.push(record);
          created += 1;
        }

        return { ...prev, transactions: nextTransactions };
      });

      if (isRemoteActive && supabase) {
        for (const up of updatedPatches) {
          runDb(supabase.from('transactions').update(up.patch).eq('id', up.id), 'transactions.csvUpdate');
        }
        if (newRecords.length > 0) {
          runDb(supabase.from('transactions').insert(newRecords), 'transactions.csvInsert');
        }
      }

      showToast(`CSV確定: 更新${updated}件 / 新規${created}件 / スキップ${skipped}件`);
      return { updated, created, skipped };
    },
    [isRemoteActive, showToast, state.household?.id],
  );

  const simulateEmailAutoIngest = useCallback(() => {
    const hhId = state.household?.id;
    if (!hhId) return;
    const today = getTodayKey();
    const nowIso = new Date().toISOString();
    const sampleAmounts = [1580, 2940, 5200, 890];
    const amount = sampleAmounts[Math.floor(Math.random() * sampleAmounts.length)];

    const created: Transaction = {
      id: makeUuid(),
      household_id: hhId,
      date: today,
      amount,
      merchant_name: 'Visa加盟店',
      category: '未分類',
      memo: '速報メール自動取込',
      payer_party: 'house',
      bearer_party: 'house',
      payer_type: 'shared_account',
      paid_by: null,
      split_ratio_me: 50,
      is_settled: true,
      source: 'email_auto',
      status: 'provisional',
      import_hash: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    setState((prev) => ({ ...prev, transactions: [created, ...prev.transactions] }));
    if (isRemoteActive && supabase) {
      runDb(supabase.from('transactions').insert(created), 'transactions.emailAuto');
    }
    showToast(`速報メールから ¥${amount.toLocaleString('ja-JP')} を仮計上しました`);
  }, [isRemoteActive, showToast, state.household?.id]);

  const updateSharedLinks = useCallback(
    (links: SharedAccountLink[]) => {
      const hhId = state.household?.id;
      if (!hhId) return;
      setState((prev) => ({
        ...prev,
        household: prev.household ? { ...prev.household, shared_account_links: links } : null,
      }));
      if (isRemoteActive && supabase) {
        runDb(
          supabase.from('households').update({ shared_account_links: links }).eq('id', hhId),
          'households.updateLinks',
        );
      }
      showToast('共通口座リンクを更新しました');
    },
    [isRemoteActive, showToast, state.household?.id],
  );

  const recordSharedBalance = useCallback(
    (balance: number, note?: string) => {
      const hh = state.household;
      if (!hh) return;
      const today = getTodayKey();
      const month = today.slice(0, 7);
      const snapshots = [
        {
          id: makeUuid(),
          month,
          balance,
          recordedAt: new Date().toISOString(),
          note: note?.trim() || undefined,
        },
        ...hh.shared_balance_snapshots.filter((s) => s.month !== month),
      ];
      setState((prev) => ({
        ...prev,
        household: prev.household ? { ...prev.household, shared_balance_snapshots: snapshots } : null,
      }));
      if (isRemoteActive && supabase) {
        runDb(
          supabase
            .from('households')
            .update({ shared_balance_snapshots: snapshots })
            .eq('id', hh.id),
          'households.recordBalance',
        );
      }
      showToast('共通口座残高を記録しました');
    },
    [isRemoteActive, showToast, state.household],
  );

  const addTask = useCallback(
    (task: {
      list_type: TaskListType;
      title: string;
      assignee_id?: string | null;
      due_date?: string | null;
      recurrence_rule?: TaskRecurrence;
      subtasks?: SubTask[];
      url?: string | null;
      memo?: string | null;
    }) => {
      const hhId = state.household?.id;
      if (!hhId) return;
      const created: TaskItem = {
        id: makeUuid(),
        household_id: hhId,
        list_type: task.list_type,
        title: task.title.trim(),
        assignee_id: task.assignee_id ?? null,
        due_date: task.due_date ?? null,
        is_completed: false,
        completed_by: null,
        completed_at: null,
        recurrence_rule: task.recurrence_rule ?? 'none',
        subtasks: task.subtasks ?? [],
        url: task.url?.trim() || null,
        memo: task.memo?.trim() || null,
        created_at: new Date().toISOString(),
      };
      setState((prev) => ({ ...prev, tasks: [created, ...prev.tasks] }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('tasks').insert(created), 'tasks.insert');
      }
      showToast('タスクを追加しました');
    },
    [isRemoteActive, showToast, state.household?.id],
  );

  const toggleTaskComplete = useCallback(
    (id: string) => {
      const target = state.tasks.find((t) => t.id === id);
      if (!target) return;
      const nowIso = new Date().toISOString();
      const today = getTodayKey();
      const nextCompleted = !target.is_completed;

      const isRecurring = target.list_type !== 'shopping' && target.recurrence_rule !== 'none';
      const nextDueDate = isRecurring
        ? advanceDateByRecurrence(target.due_date ?? today, target.recurrence_rule)
        : null;

      const patch: Partial<TaskItem> =
        isRecurring && nextCompleted
          ? {
              is_completed: false,
              completed_by: currentUser.id,
              completed_at: nowIso,
              due_date: nextDueDate,
              subtasks: target.subtasks.map((st) => ({ ...st, done: false })),
            }
          : {
              is_completed: nextCompleted,
              completed_by: nextCompleted ? currentUser.id : null,
              completed_at: nextCompleted ? nowIso : null,
            };

      const completionRecord: TaskCompletion | null =
        nextCompleted && target.list_type !== 'shopping'
          ? {
              id: makeUuid(),
              household_id: target.household_id,
              task_id: target.id,
              task_title: target.title,
              list_type: target.list_type,
              recurrence_rule: target.recurrence_rule,
              completed_by: currentUser.id,
              completed_at: nowIso,
            }
          : null;

      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        taskCompletions: completionRecord
          ? [completionRecord, ...prev.taskCompletions].slice(0, 200)
          : prev.taskCompletions,
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('tasks').update(patch).eq('id', id), 'tasks.toggle');
        if (completionRecord) {
          runDb(
            supabase.from('task_completions').insert(completionRecord),
            'task_completions.insert',
          );
        }
      }
      if (isRecurring && nextCompleted && nextDueDate) {
        const [, m, d] = nextDueDate.split('-').map(Number);
        showToast(`完了しました（次回 ${m}/${d}）`);
      } else if (completionRecord) {
        showToast('完了履歴に保存しました');
      }
    },
    [currentUser.id, isRemoteActive, showToast, state.tasks],
  );

  const reviveShoppingTask = useCallback(
    (id: string) => {
      const patch = { is_completed: false, completed_by: null, completed_at: null };
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('tasks').update(patch).eq('id', id), 'tasks.revive');
      }
      showToast('買い物リストに戻しました');
    },
    [isRemoteActive, showToast],
  );

  const toggleSubtask = useCallback(
    (taskId: string, subtaskId: string) => {
      const target = state.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const subtasks = target.subtasks.map((st) =>
        st.id === subtaskId ? { ...st, done: !st.done } : st,
      );
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, subtasks } : t)),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('tasks').update({ subtasks }).eq('id', taskId), 'tasks.subtask');
      }
    },
    [isRemoteActive, state.tasks],
  );

  const nestTaskAsSubtask = useCallback(
    (childTaskId: string, parentTaskId: string) => {
      if (childTaskId === parentTaskId) return;
      const child = state.tasks.find((t) => t.id === childTaskId);
      const parent = state.tasks.find((t) => t.id === parentTaskId);
      if (!child || !parent) return;
      if (child.list_type === 'shopping' || parent.list_type === 'shopping') return;
      if (child.subtasks.length > 0) {
        showToast('サブタスクを持つタスクは入れ子にできません');
        return;
      }

      const newSubtask: SubTask = {
        id: makeUuid(),
        title: child.title,
        done: false,
      };
      const nextSubtasks = [...parent.subtasks, newSubtask];

      setState((prev) => ({
        ...prev,
        tasks: prev.tasks
          .filter((t) => t.id !== childTaskId)
          .map((t) => (t.id === parentTaskId ? { ...t, subtasks: nextSubtasks } : t)),
      }));
      if (isRemoteActive && supabase) {
        runDb(
          supabase.from('tasks').update({ subtasks: nextSubtasks }).eq('id', parentTaskId),
          'tasks.nestParent',
        );
        runDb(supabase.from('tasks').delete().eq('id', childTaskId), 'tasks.nestDeleteChild');
      }
      showToast(`「${child.title}」を「${parent.title}」の下に入れました`);
    },
    [isRemoteActive, showToast, state.tasks],
  );

  const promoteSubtaskToTask = useCallback(
    (parentTaskId: string, subtaskId: string) => {
      const hhId = state.household?.id;
      const parent = state.tasks.find((t) => t.id === parentTaskId);
      if (!hhId || !parent) return;
      const targetSub = parent.subtasks.find((st) => st.id === subtaskId);
      if (!targetSub) return;

      const nextSubtasks = parent.subtasks.filter((st) => st.id !== subtaskId);
      const promotedTask: TaskItem = {
        id: makeUuid(),
        household_id: hhId,
        list_type: 'project',
        title: targetSub.title,
        assignee_id: parent.assignee_id,
        due_date: null,
        is_completed: false,
        completed_by: null,
        completed_at: null,
        recurrence_rule: 'none',
        subtasks: [],
        url: null,
        memo: null,
        created_at: new Date().toISOString(),
      };

      setState((prev) => ({
        ...prev,
        tasks: [
          promotedTask,
          ...prev.tasks.map((t) => (t.id === parentTaskId ? { ...t, subtasks: nextSubtasks } : t)),
        ],
      }));
      if (isRemoteActive && supabase) {
        runDb(
          supabase.from('tasks').update({ subtasks: nextSubtasks }).eq('id', parentTaskId),
          'tasks.promoteParent',
        );
        runDb(supabase.from('tasks').insert(promotedTask), 'tasks.promoteInsert');
      }
      showToast(`「${targetSub.title}」を独立タスクに戻しました`);
    },
    [isRemoteActive, showToast, state.household?.id, state.tasks],
  );

  const restoreTaskFromHistory = useCallback(
    (completion: TaskCompletion) => {
      const hhId = state.household?.id;
      if (!hhId) return;
      const existing = completion.task_id
        ? state.tasks.find((t) => t.id === completion.task_id)
        : undefined;
      const isLegacy = completion.id.startsWith('legacy-');

      if (existing) {
        const patch: Partial<TaskItem> = {
          is_completed: false,
          completed_by: null,
          completed_at: null,
        };
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === existing.id ? { ...t, ...patch } : t)),
          taskCompletions: isLegacy
            ? prev.taskCompletions
            : prev.taskCompletions.filter((c) => c.id !== completion.id),
        }));
        if (isRemoteActive && supabase) {
          runDb(supabase.from('tasks').update(patch).eq('id', existing.id), 'tasks.restore');
          if (!isLegacy) {
            runDb(
              supabase.from('task_completions').delete().eq('id', completion.id),
              'task_completions.restoreDelete',
            );
          }
        }
      } else {
        const recreated: TaskItem = {
          id: makeUuid(),
          household_id: hhId,
          list_type: completion.list_type === 'routine' ? 'routine' : 'project',
          title: completion.task_title,
          assignee_id: null,
          due_date: null,
          is_completed: false,
          completed_by: null,
          completed_at: null,
          recurrence_rule: completion.recurrence_rule ?? 'none',
          subtasks: [],
          url: null,
          memo: null,
          created_at: new Date().toISOString(),
        };
        setState((prev) => ({
          ...prev,
          tasks: [recreated, ...prev.tasks],
          taskCompletions: isLegacy
            ? prev.taskCompletions
            : prev.taskCompletions.filter((c) => c.id !== completion.id),
        }));
        if (isRemoteActive && supabase) {
          runDb(supabase.from('tasks').insert(recreated), 'tasks.recreateFromHistory');
          if (!isLegacy) {
            runDb(
              supabase.from('task_completions').delete().eq('id', completion.id),
              'task_completions.restoreDelete',
            );
          }
        }
      }
      showToast(`「${completion.task_title}」をタスクに戻しました`);
    },
    [isRemoteActive, showToast, state.household?.id, state.tasks],
  );

  const deleteTaskCompletion = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        taskCompletions: prev.taskCompletions.filter((c) => c.id !== id),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('task_completions').delete().eq('id', id), 'task_completions.delete');
      }
      showToast('完了履歴を削除しました');
    },
    [isRemoteActive, showToast],
  );

  const updateTask = useCallback(
    (id: string, patch: Partial<TaskItem>) => {
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('tasks').update(patch).eq('id', id), 'tasks.update');
      }
      showToast('タスクを更新しました');
    },
    [isRemoteActive, showToast],
  );

  const deleteTask = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== id),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('tasks').delete().eq('id', id), 'tasks.delete');
      }
      showToast('タスクを削除しました');
    },
    [isRemoteActive, showToast],
  );

  const appendChatMessage = useCallback(
    (msg: Omit<ChatMessage, 'id' | 'household_id' | 'created_at'>) => {
      const hhId = state.household?.id;
      if (!hhId) return;
      const created: ChatMessage = {
        ...msg,
        id: makeUuid(),
        household_id: hhId,
        created_at: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        chatMessages: [...prev.chatMessages, created].slice(-120),
      }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('chat_messages').insert(created), 'chat_messages.insert');
      }
    },
    [isRemoteActive, state.household?.id],
  );

  const sendPartnerNotification = useCallback(
    async (message: string) => {
      const targetName = state.household?.line_group_id
        ? 'LINEグループ'
        : (partner?.display_name ?? 'パートナー');
      const trimmed = message.trim();
      if (!trimmed) return;

      appendChatMessage({
        sender_user_id: currentUser.id,
        sender_name: `${currentUser.display_name}（通知）`,
        sender_type: 'notification',
        body: trimmed,
        action_summary: null,
        source: 'app',
      });

      if (isRemoteActive && supabase) {
        try {
          const fnName =
            (import.meta.env.VITE_LINE_NOTIFY_FUNCTION as string | undefined) || 'line-notify';
          await supabase.functions.invoke(fnName, {
            body: {
              mode: 'manual',
              householdId: state.household?.id,
              targetLineUserId: partner?.line_user_id,
              message: `[Futari Hub] ${currentUser.display_name}: ${trimmed}`,
            },
          });
        } catch (err) {
          console.warn('LINE notify edge function failed:', err);
        }
      }

      const log: NotificationLog = {
        id: makeUuid(),
        sentAt: new Date().toISOString(),
        recipientName: targetName,
        message: trimmed,
        mode: 'manual',
      };
      setState((prev) => ({
        ...prev,
        notificationLogs: [log, ...prev.notificationLogs].slice(0, 20),
      }));
      showToast(`${targetName}へ通知しました`);
    },
    [
      appendChatMessage,
      currentUser.display_name,
      currentUser.id,
      isRemoteActive,
      partner?.display_name,
      partner?.line_user_id,
      showToast,
      state.household?.id,
      state.household?.line_group_id,
    ],
  );

  const sendChatMessage = useCallback(
    async (rawText: string, alsoNotifyLine = false) => {
      const text = rawText.trim();
      if (!text || !state.household) return;

      const today = getTodayKey();
      const toParty = (ch: string): PartyId | null =>
        ch === '夫' ? 'husband' : ch === '妻' ? 'wife' : ch === '家' ? 'house' : null;

      // まず発言をチャットに表示
      appendChatMessage({
        sender_user_id: currentUser.id,
        sender_name: currentUser.display_name,
        sender_type: 'user',
        body: text,
        action_summary: null,
        source: 'app',
      });

      // 本番モード: 疎結合なサーバー共通ドメイン層 (household-command) に一元委譲
      if (isRemoteActive && supabase) {
        const hhId = state.household.id;
        const res = await remoteExecuteHouseholdCommand(text);
        if (res.ok && res.matched && res.replyText) {
          appendChatMessage({
            sender_user_id: null,
            sender_name: res.usedAi ? 'Futari Bot (AI)' : 'Futari Bot',
            sender_type: 'bot',
            body: res.replyText,
            action_summary: res.actionSummary ?? null,
            source: 'app',
          });
          const sections = new Set(res.mutatedSections ?? []);
          if (sections.has('home') || sections.has('calendar')) {
            void reloadHomeOnly(hhId);
          }
          if (sections.has('finance') && loadedSectionsRef.current.has('finance')) {
            void fetchFinanceSection(hhId).then((d) =>
              setState((prev) => ({ ...prev, transactions: d.transactions, settlements: d.settlements })),
            );
          }
          if (sections.has('tasks') && loadedSectionsRef.current.has('tasks')) {
            void fetchAllTasksSection(hhId).then((data) =>
              setState((prev) => ({
                ...prev,
                tasks: data.tasks,
                taskCompletions: data.taskCompletions,
              })),
            );
          }
          return;
        }
        if (alsoNotifyLine) {
          try {
            const fnName =
              (import.meta.env.VITE_LINE_NOTIFY_FUNCTION as string | undefined) || 'line-notify';
            await supabase.functions.invoke(fnName, {
              body: {
                mode: 'manual',
                householdId: hhId,
                targetLineUserId: partner?.line_user_id,
                message: `${currentUser.display_name}: ${text}`,
              },
            });
          } catch (err) {
            console.warn('LINE forward failed:', err);
          }
        }
        return;
      }

      // 以下はプレビュー（デモモード）専用のローカル実行フォールバック
      // 1. ヘルプ
      if (/^(ヘルプ|help|\?|？|使い方|コマンド)$/i.test(text)) {
        appendChatMessage({
          sender_user_id: null,
          sender_name: 'Futari Bot',
          sender_type: 'bot',
          body: [
            '【チャットでできる操作（自由文OK）】',
            '■ 買い物・タスク',
            '・「帰りに牛乳と卵買ってきて」',
            '・「牛乳買った」「卵やっぱ消して」',
            '・「金曜までに保険更新を夫担当でタスク追加」',
            '・「毎週日曜にお風呂掃除をルーティンに追加」',
            '・「洗濯槽クリーナー終わった」',
            '■ 予定・ステータス',
            '・「残業だから夕飯いらない、21時帰り」',
            '・「明日の19時に渋谷でディナー」',
            '・「明日のディナー19時半に変更 / キャンセル」',
            '■ 家計・精算',
            '・「昨日ドラッグストアで3600円立て替えた」',
            '・「さっきの立替消して」「全部精算済みにした」',
            '・「共通口座残高は35万円」',
            '■ 確認',
            '・「今日」「明日」「今週」「買い物」「タスク」「精算」「ステータス」「残高」',
          ].join('\n'),
          action_summary: null,
          source: 'app',
        });
        return;
      }

      // 2. 高速正規表現（コスト¥0）で厳密コマンド判定
      let actions: AiParsedAction[] = [];

      if (text === '今日') {
        actions = [{ type: 'query', target: 'today' }];
      } else if (text === '明日') {
        actions = [{ type: 'query', target: 'tomorrow' }];
      } else if (text === '今週' || text === '今週の予定') {
        actions = [{ type: 'query', target: 'week' }];
      } else if (text === '買い物') {
        actions = [{ type: 'query', target: 'shopping' }];
      } else if (text === 'タスク' || text === '家事' || text === '手続き') {
        actions = [{ type: 'query', target: 'tasks' }];
      } else if (text === '精算') {
        actions = [{ type: 'query', target: 'settlement' }];
      } else if (text === 'ステータス' || text === '夕飯') {
        actions = [{ type: 'query', target: 'status' }];
      } else if (text === '残高' || text === '家計') {
        actions = [{ type: 'query', target: 'balance' }];
      } else {
        const buyPrefix = text.match(/^(?:買|買う|買い物)[\s　:：]+(.+)$/s);
        const buySuffix = !buyPrefix ? text.match(/^(.+?)[\s　]*(?:を買う|買う|買って)$/) : null;
        const buyRaw = buyPrefix?.[1] ?? buySuffix?.[1] ?? null;

        const boughtPrefix = text.match(/^買った[\s　:：]+(.+)$/);
        const boughtSuffix = !boughtPrefix ? text.match(/^(.+?)[\s　]*(?:を買った|買った)$/) : null;
        const boughtKw = (boughtPrefix?.[1] ?? boughtSuffix?.[1] ?? '').trim();

        const dinnerMatch = text.match(
          /^(?:夕飯|夜ご飯|晩ご飯)[\s　]*(いる|要る|あり|必要|いらない|不要|なし|未定)$/,
        );
        const returnMatch = text.match(/^(?:帰宅|帰る)[\s　:：]+(.+)$/);
        const advMatch = text.match(
          /^(?:立替|たてかえ|建て替え|支出)[\s　]+(?:([夫妻家])[→\->ー]([夫妻家])[\s　]+)?([0-9,]+)円?(?:[\s　]+(.+))?$/,
        );
        const evMatch = text.match(
          /^予定[\s　]+(今日|明日|\d{1,2}\/\d{1,2})(?:[\s　]+(\d{1,2}:\d{2}))?[\s　]+(.+)$/,
        );

        if (buyRaw) {
          const items = buyRaw.split(/[、,\n]+/).map((s) => s.trim()).filter(Boolean);
          if (items.length > 0) actions = [{ type: 'buy', items }];
        } else if (boughtKw) {
          actions = [{ type: 'bought', keyword: boughtKw }];
        } else if (dinnerMatch) {
          actions =
            dinnerMatch[1] === '未定'
              ? [{ type: 'dinner', clear: true }]
              : [{ type: 'dinner', needed: ['いる', '要る', 'あり', '必要'].includes(dinnerMatch[1]) }];
        } else if (returnMatch) {
          const val = returnMatch[1].trim().slice(0, 24);
          actions = val === '未定' ? [{ type: 'return_time', clear: true }] : [{ type: 'return_time', time: val }];
        } else if (advMatch) {
          const amount = Number(advMatch[3].replace(/,/g, ''));
          if (Number.isFinite(amount) && amount > 0) {
            actions = [
              {
                type: 'expense',
                payer: advMatch[1]
                  ? (toParty(advMatch[1]) ?? currentUser.party_role)
                  : currentUser.party_role,
                bearer: advMatch[2] ? (toParty(advMatch[2]) ?? 'house') : 'house',
                amount: Math.round(amount),
                merchant: advMatch[4]?.trim() || 'チャット記録',
                category: '未分類',
                date: today,
              },
            ];
          }
        } else if (evMatch) {
          let targetDate = today;
          if (evMatch[1] === '明日') targetDate = addDays(today, 1);
          else if (evMatch[1].includes('/')) {
            const [m, d] = evMatch[1].split('/').map((n) => n.padStart(2, '0'));
            targetDate = `${today.slice(0, 4)}-${m}-${d}`;
          }
          actions = [
            {
              type: 'event',
              date: targetDate,
              start_time: evMatch[2] ?? '',
              title: evMatch[3].trim(),
              owner: 'both',
            },
          ];
        }
      }

      // 3. デモモードでは正規表現のみローカル実行
      const usedAi = false;

      // 4. 抽出されたアクションを順番に実行
      const replyParts: string[] = [];
      const summaries: string[] = [];
      const handledIds = new Set<string>();

      const resolveAssigneeId = (role?: 'husband' | 'wife' | 'none') => {
        if (!role || role === 'none') return null;
        return state.users.find((u) => u.party_role === role)?.id ?? null;
      };

      for (const act of actions) {
        if (act.type === 'buy' && act.items?.length) {
          const cleaned = act.items.map((s) => s.trim()).filter(Boolean);
          for (const item of cleaned) {
            addTask({ list_type: 'shopping', title: item });
          }
          if (cleaned.length > 0) {
            summaries.push(`買い物追加: ${cleaned.join('、')}`);
            replyParts.push(`買い物に追加: ${cleaned.join('、')}`);
          }
        } else if (act.type === 'bought') {
          const keywords = act.items?.length ? act.items : act.keyword ? [act.keyword] : [];
          for (const rawKw of keywords) {
            const kw = rawKw.trim().toLowerCase();
            if (!kw) continue;
            const found = state.tasks.find(
              (t) =>
                !handledIds.has(t.id) &&
                t.list_type === 'shopping' &&
                !t.is_completed &&
                t.title.toLowerCase().includes(kw),
            );
            if (found) {
              handledIds.add(found.id);
              toggleTaskComplete(found.id);
              summaries.push(`買い物完了: ${found.title}`);
              replyParts.push(`購入済み: ${found.title}`);
            } else {
              replyParts.push(`「${rawKw.trim()}」は未購入リストに見つかりませんでした`);
            }
          }
        } else if (act.type === 'delete_shopping' && act.keyword?.trim()) {
          const kw = act.keyword.trim().toLowerCase();
          const found = state.tasks.find(
            (t) =>
              !handledIds.has(t.id) &&
              t.list_type === 'shopping' &&
              !t.is_completed &&
              t.title.toLowerCase().includes(kw),
          );
          if (found) {
            handledIds.add(found.id);
            deleteTask(found.id);
            summaries.push(`買い物削除: ${found.title}`);
            replyParts.push(`買い物リストから削除: ${found.title}`);
          } else {
            replyParts.push(`「${act.keyword.trim()}」は見つかりませんでした`);
          }
        } else if (act.type === 'add_project' && act.title?.trim()) {
          const due = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : null;
          const subs: SubTask[] = (act.subtasks ?? [])
            .map((s) => s.trim())
            .filter(Boolean)
            .map((title) => ({ id: makeUuid(), title, done: false }));
          addTask({
            list_type: 'project',
            title: act.title.trim(),
            assignee_id: resolveAssigneeId(act.assignee),
            due_date: due,
            recurrence_rule: 'none',
            subtasks: subs,
            memo: act.memo?.trim() || null,
          });
          summaries.push(`手続き追加: ${act.title.trim()}`);
          replyParts.push(`タスクに追加: ${act.title.trim()}${due ? `（${due}まで）` : ''}`);
        } else if (act.type === 'add_routine' && act.title?.trim()) {
          const rec: TaskRecurrence =
            act.recurrence &&
            ['daily', 'weekly', 'biweekly', 'monthly'].includes(act.recurrence)
              ? (act.recurrence as TaskRecurrence)
              : 'weekly';
          const due = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : today;
          addTask({
            list_type: 'routine',
            title: act.title.trim(),
            assignee_id: resolveAssigneeId(act.assignee),
            due_date: due,
            recurrence_rule: rec,
            memo: act.memo?.trim() || null,
          });
          summaries.push(`家事追加: ${act.title.trim()}`);
          replyParts.push(`ルーティン家事に追加: ${act.title.trim()}`);
        } else if (act.type === 'complete_task' && act.keyword?.trim()) {
          const kw = act.keyword.trim().toLowerCase();
          const found = state.tasks.find(
            (t) =>
              !handledIds.has(t.id) &&
              t.list_type !== 'shopping' &&
              !t.is_completed &&
              t.title.toLowerCase().includes(kw),
          );
          if (found) {
            handledIds.add(found.id);
            toggleTaskComplete(found.id);
            if (found.list_type === 'routine' && found.recurrence_rule !== 'none') {
              const nextDue = advanceDateByRecurrence(found.due_date ?? today, found.recurrence_rule);
              summaries.push(`家事完了: ${found.title}`);
              replyParts.push(`「${found.title}」を完了（次回 ${nextDue}）`);
            } else {
              summaries.push(`タスク完了: ${found.title}`);
              replyParts.push(`タスク完了: ${found.title}`);
            }
          } else {
            replyParts.push(`「${act.keyword.trim()}」に該当する未完了タスクは見つかりませんでした`);
          }
        } else if (act.type === 'dinner' && (typeof act.needed === 'boolean' || act.clear)) {
          const val = act.clear ? null : (act.needed ?? null);
          updateDailyStatus({ dinner_needed: val });
          const label = val === true ? 'いる' : val === false ? '不要' : '未定';
          summaries.push(`${currentUser.display_name}: 夕飯${label}`);
          replyParts.push(`${currentUser.display_name}の夕飯: ${label}`);
        } else if (act.type === 'return_time' && (act.time?.trim() || act.clear)) {
          const val = act.clear ? null : act.time!.trim().slice(0, 24);
          updateDailyStatus({ return_time: val });
          summaries.push(`${currentUser.display_name}: 帰宅 ${val ?? '未定'}`);
          replyParts.push(`${currentUser.display_name}の帰宅予定: ${val ?? '未定'}`);
        } else if (act.type === 'expense' && act.amount && act.amount > 0) {
          const payer: PartyId = act.payer ?? currentUser.party_role;
          const bearer: PartyId = act.bearer ?? 'house';
          const amount = Math.round(act.amount);
          const merchant = act.merchant?.trim() || 'チャット記録';
          const txDate = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : today;
          addTransaction({
            date: txDate,
            amount,
            merchant_name: merchant,
            category: act.category || '未分類',
            memo: act.memo?.trim() || 'チャットより登録',
            payer_party: payer,
            bearer_party: bearer,
            payer_type: payer === 'house' ? 'shared_account' : 'user',
            paid_by: payer === 'house' ? null : currentUser.id,
            split_ratio_me: 50,
            is_settled: payer === bearer,
            source: 'manual',
            status: 'confirmed',
            import_hash: null,
          });
          summaries.push(`立替 ${PARTY_LABELS[payer]}→${PARTY_LABELS[bearer]} ${formatCurrency(amount)}`);
          replyParts.push(
            `家計記録: ${PARTY_LABELS[payer]}→${PARTY_LABELS[bearer]} ${formatCurrency(amount)}（${merchant} / ${txDate}）`,
          );
        } else if (act.type === 'delete_expense') {
          const kw = act.keyword?.trim().toLowerCase() ?? '';
          const found = state.transactions.find(
            (t) =>
              !handledIds.has(t.id) &&
              (!kw ||
                (t.merchant_name ?? '').toLowerCase().includes(kw) ||
                (t.memo ?? '').toLowerCase().includes(kw)),
          );
          if (found) {
            handledIds.add(found.id);
            deleteTransaction(found.id);
            summaries.push(`明細削除: ${found.merchant_name || '明細'} ${formatCurrency(found.amount)}`);
            replyParts.push(
              `明細を削除しました: ${found.merchant_name || '明細'}（${formatCurrency(found.amount)}）`,
            );
          } else {
            replyParts.push('削除対象の明細が見つかりませんでした');
          }
        } else if (act.type === 'settle') {
          const s = calculateSettlement(state.transactions);
          if (s.unsettledTransactionIds.length === 0) {
            replyParts.push('未精算の立替はありませんでした');
          } else {
            executeSettlement({
              transfers: s.transfers,
              amount: s.totalAmount,
              transactionIds: s.unsettledTransactionIds,
              note: act.memo?.trim() || 'チャットより一括精算',
            });
            summaries.push(`一括精算完了 (${s.unsettledTransactionIds.length}件)`);
            replyParts.push(
              `未精算${s.unsettledTransactionIds.length}件を精算済みにしました\n${s.transfers
                .map((tr) => `・${PARTY_LABELS[tr.from]} → ${PARTY_LABELS[tr.to]} ${formatCurrency(tr.amount)}`)
                .join('\n')}`,
            );
          }
        } else if (act.type === 'record_balance' && typeof act.amount === 'number' && act.amount >= 0) {
          const amount = Math.round(act.amount);
          recordSharedBalance(amount, act.memo);
          summaries.push(`共通残高 ${formatCurrency(amount)}`);
          replyParts.push(`共通口座残高を記録しました: ${formatCurrency(amount)}`);
        } else if (act.type === 'event' && act.title?.trim()) {
          const targetDate = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : today;
          const timeStr = act.start_time && /^\d{1,2}:\d{2}$/.test(act.start_time) ? act.start_time : '';
          const endStr = act.end_time && /^\d{1,2}:\d{2}$/.test(act.end_time) ? act.end_time : '';
          const rec =
            act.recurrence && ['none', 'weekly', 'monthly', 'yearly'].includes(act.recurrence)
              ? (act.recurrence as CalendarEvent['recurrence_rule'])
              : 'none';
          addEvent({
            title: act.title.trim(),
            owner_type: act.owner ?? 'both',
            start_at: timeStr
              ? `${targetDate}T${timeStr.padStart(5, '0')}:00+09:00`
              : `${targetDate}T00:00:00+09:00`,
            end_at: timeStr && endStr ? `${targetDate}T${endStr.padStart(5, '0')}:00+09:00` : null,
            is_all_day: !timeStr,
            recurrence_rule: rec,
            memo: act.memo?.trim() || 'チャットより登録',
            source: 'app',
            is_details_revealed: true,
          });
          summaries.push(`予定追加: ${targetDate} ${act.title.trim()}`);
          replyParts.push(`予定追加: ${targetDate} ${timeStr || '終日'} ${act.title.trim()}`);
        } else if (act.type === 'update_event' && act.keyword?.trim()) {
          const kw = act.keyword.trim().toLowerCase();
          const found = [...state.events]
            .sort((a, b) => a.start_at.localeCompare(b.start_at))
            .find((e) => !handledIds.has(e.id) && e.title.toLowerCase().includes(kw));
          if (found) {
            handledIds.add(found.id);
            const origDate = found.start_at.slice(0, 10);
            const origTime = found.is_all_day ? '' : found.start_at.slice(11, 16);
            const nextDate = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : origDate;
            const nextTime =
              act.start_time && /^\d{1,2}:\d{2}$/.test(act.start_time) ? act.start_time : origTime;
            const nextEnd =
              act.end_time && /^\d{1,2}:\d{2}$/.test(act.end_time)
                ? `${nextDate}T${act.end_time.padStart(5, '0')}:00+09:00`
                : found.end_at;
            const nextTitle = act.new_title?.trim() || found.title;
            updateEvent(found.id, {
              title: nextTitle,
              start_at: nextTime
                ? `${nextDate}T${nextTime.padStart(5, '0')}:00+09:00`
                : `${nextDate}T00:00:00+09:00`,
              end_at: nextTime ? nextEnd : null,
              is_all_day: !nextTime,
            });
            summaries.push(`予定変更: ${nextTitle}`);
            replyParts.push(`予定を変更しました: ${nextDate} ${nextTime || '終日'} ${nextTitle}`);
          } else {
            replyParts.push(`「${act.keyword.trim()}」の予定が見つかりませんでした`);
          }
        } else if (act.type === 'delete_event' && act.keyword?.trim()) {
          const kw = act.keyword.trim().toLowerCase();
          const found = [...state.events]
            .sort((a, b) => a.start_at.localeCompare(b.start_at))
            .find(
              (e) =>
                !handledIds.has(e.id) &&
                e.title.toLowerCase().includes(kw) &&
                (!act.date || e.start_at.startsWith(act.date)),
            );
          if (found) {
            handledIds.add(found.id);
            deleteEvent(found.id);
            summaries.push(`予定削除: ${found.title}`);
            replyParts.push(`予定を削除しました: ${found.title}`);
          } else {
            replyParts.push(`「${act.keyword.trim()}」の予定が見つかりませんでした`);
          }
        } else if (act.type === 'feedback' && (act.title?.trim() || act.body?.trim())) {
          const fbTitle = (act.title?.trim() || text).slice(0, 120);
          summaries.push('要望メモ保存');
          replyParts.push(`改修要望を記録しました: ${fbTitle}`);
        } else if (act.type === 'query') {
          if (act.target === 'today' || act.target === 'tomorrow') {
            const dKey = act.target === 'tomorrow' ? addDays(today, 1) : today;
            const head = act.target === 'tomorrow' ? `明日 ${dKey}` : `今日 ${dKey}`;
            const evs = state.events
              .filter((e) => doesEventOccurOnDate(e, dKey))
              .sort((a, b) => a.start_at.localeCompare(b.start_at));
            const shops = state.tasks.filter((t) => t.list_type === 'shopping' && !t.is_completed);
            const lines = [`【${head}】`];
            if (evs.length > 0) {
              lines.push('■ 予定');
              for (const e of evs) {
                lines.push(`・${formatTimeRange(e.start_at, e.end_at, e.is_all_day)} ${e.title}`);
              }
            } else {
              lines.push('■ 予定: なし');
            }
            if (act.target === 'today' && shops.length > 0) {
              lines.push('', '■ 買い物', ...shops.map((s) => `・${s.title}`));
            }
            replyParts.push(lines.join('\n'));
          } else if (act.target === 'week') {
            const lines = ['【今週の予定】'];
            let count = 0;
            for (let i = 0; i < 7; i++) {
              const dKey = addDays(today, i);
              const evs = state.events
                .filter((e) => doesEventOccurOnDate(e, dKey))
                .sort((a, b) => a.start_at.localeCompare(b.start_at));
              for (const e of evs) {
                const md = `${Number(dKey.slice(5, 7))}/${Number(dKey.slice(8, 10))}`;
                lines.push(`・${md} ${formatTimeRange(e.start_at, e.end_at, e.is_all_day)} ${e.title}`);
                count += 1;
              }
            }
            replyParts.push(count > 0 ? lines.join('\n') : '今週の予定はありません');
          } else if (act.target === 'shopping') {
            const shops = state.tasks.filter((t) => t.list_type === 'shopping' && !t.is_completed);
            replyParts.push(
              shops.length > 0
                ? `【買い物】\n${shops.map((s) => `・${s.title}`).join('\n')}`
                : '買い物リストは空です',
            );
          } else if (act.target === 'tasks') {
            const ts = state.tasks
              .filter((t) => t.list_type !== 'shopping' && !t.is_completed)
              .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
            replyParts.push(
              ts.length > 0
                ? `【手続き・家事】\n${ts
                    .map((t) => `・${t.title}${t.due_date ? `（${t.due_date}）` : ''}`)
                    .join('\n')}`
                : '未完了のタスクはありません',
            );
          } else if (act.target === 'settlement') {
            const s = calculateSettlement(state.transactions);
            replyParts.push(
              s.transfers.length > 0
                ? `【未精算の立替】\n${s.transfers
                    .map((tr) => `・${PARTY_LABELS[tr.from]} → ${PARTY_LABELS[tr.to]} ${formatCurrency(tr.amount)}`)
                    .join('\n')}`
                : '未精算の立替はありません',
            );
          } else if (act.target === 'status') {
            const lines = ['【今日のステータス】'];
            for (const u of state.users) {
              const st = state.dailyStatuses.find(
                (s) => s.user_id === u.id && s.target_date === today,
              );
              const d =
                st?.dinner_needed === true
                  ? '夕飯いる'
                  : st?.dinner_needed === false
                    ? '夕飯不要'
                    : '夕飯未定';
              const r = st?.return_time || '帰宅未定';
              lines.push(`・${u.display_name}: ${d} / ${r}`);
            }
            replyParts.push(lines.join('\n'));
          } else if (act.target === 'balance') {
            const monthPrefix = today.slice(0, 7);
            const houseTotal = state.transactions
              .filter((t) => t.date.startsWith(monthPrefix) && t.bearer_party === 'house')
              .reduce((sum, t) => sum + t.amount, 0);
            const snap = state.household.shared_balance_snapshots[0];
            replyParts.push(
              [
                '【家計サマリー】',
                `・今月の家計支出: ${formatCurrency(houseTotal)}`,
                snap
                  ? `・共通口座残高(${snap.month}): ${formatCurrency(snap.balance)}`
                  : '・共通口座残高: 未記録',
              ].join('\n'),
            );
          }
        }
      }

      if (replyParts.length > 0) {
        appendChatMessage({
          sender_user_id: null,
          sender_name: usedAi ? 'Futari Bot (AI)' : 'Futari Bot',
          sender_type: 'bot',
          body: replyParts.join('\n'),
          action_summary: summaries.length > 0 ? summaries.join(' / ') : null,
          source: 'app',
        });
      } else if (alsoNotifyLine && isRemoteActive && supabase) {
        try {
          const fnName =
            (import.meta.env.VITE_LINE_NOTIFY_FUNCTION as string | undefined) || 'line-notify';
          await supabase.functions.invoke(fnName, {
            body: {
              mode: 'manual',
              householdId: state.household.id,
              targetLineUserId: partner?.line_user_id,
              message: `${currentUser.display_name}: ${text}`,
            },
          });
        } catch (err) {
          console.warn('LINE forward failed:', err);
        }
      }
    },
    [
      addEvent,
      addTask,
      addTransaction,
      appendChatMessage,
      currentUser.display_name,
      currentUser.id,
      currentUser.party_role,
      deleteEvent,
      deleteTask,
      deleteTransaction,
      executeSettlement,
      isRemoteActive,
      partner?.line_user_id,
      recordSharedBalance,
      reloadHomeOnly,
      state.dailyStatuses,
      state.events,
      state.household,
      state.tasks,
      state.transactions,
      state.users,
      toggleTaskComplete,
      updateDailyStatus,
      updateEvent,
    ],
  );

  const addAlbum = useCallback(
    (input: {
      title: string;
      album_date?: string | null;
      memo?: string | null;
      google_photos_url?: string | null;
      linked_event_id?: string | null;
      linked_transaction_id?: string | null;
    }) => {
      const hhId = state.household?.id;
      if (!hhId || !input.title.trim()) return null;
      const nowIso = new Date().toISOString();
      const created: Album = {
        id: makeUuid(),
        household_id: hhId,
        title: input.title.trim(),
        album_date: input.album_date || getTodayKey(),
        memo: input.memo?.trim() || null,
        google_photos_url: input.google_photos_url?.trim() || null,
        cover_photo_url: null,
        linked_event_id: input.linked_event_id || null,
        linked_transaction_id: input.linked_transaction_id || null,
        created_by: currentUser.id,
        created_at: nowIso,
        updated_at: nowIso,
      };
      setState((prev) => ({ ...prev, albums: [created, ...prev.albums] }));
      if (isRemoteActive && supabase) {
        runDb(supabase.from('albums').insert(created), 'albums.insert');
      }
      showToast('アルバムを作成しました');
      return created;
    },
    [currentUser.id, isRemoteActive, showToast, state.household?.id],
  );

  const updateAlbum = useCallback(
    (id: string, patch: Partial<Album>) => {
      const nowIso = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        albums: prev.albums.map((a) => (a.id === id ? { ...a, ...patch, updated_at: nowIso } : a)),
      }));
      if (isRemoteActive && supabase) {
        runDb(
          supabase.from('albums').update({ ...patch, updated_at: nowIso }).eq('id', id),
          'albums.update',
        );
      }
      showToast('アルバムを更新しました');
    },
    [isRemoteActive, showToast],
  );

  const deleteAlbum = useCallback(
    (id: string) => {
      const photosToRemove = state.albumPhotos.filter((p) => p.album_id === id);
      setState((prev) => ({
        ...prev,
        albums: prev.albums.filter((a) => a.id !== id),
        albumPhotos: prev.albumPhotos.filter((p) => p.album_id !== id),
      }));
      if (isRemoteActive && supabase) {
        const paths = photosToRemove
          .map((p) => p.storage_path)
          .filter((s): s is string => Boolean(s));
        if (paths.length > 0) {
          void supabase.storage.from('album-photos').remove(paths);
        }
        runDb(supabase.from('albums').delete().eq('id', id), 'albums.delete');
      }
      showToast('アルバムを削除しました');
    },
    [isRemoteActive, showToast, state.albumPhotos],
  );

  const startGooglePhotosPicker = useCallback(async () => {
    if (!isRemoteActive) {
      showToast('Googleフォト選択は本番（LINEログイン時）で利用できます');
      return { ok: false, error: 'デモモードでは端末からの写真追加をお試しください' };
    }
    const res = await remoteGooglePhotosCreateSession();
    if (!res.ok) {
      showToast(res.error || 'Googleフォトの起動に失敗しました');
      return res;
    }
    if (res.pickerUri) {
      openExternalLink(res.pickerUri);
    }
    return res;
  }, [isRemoteActive, showToast]);

  const importGooglePhotosSession = useCallback(
    async (sessionId: string, albumId: string) => {
      if (!isRemoteActive) {
        return { ok: false, ready: false, importedCount: 0, error: 'デモモード非対応' };
      }
      const res = await remoteGooglePhotosImportSession(sessionId, albumId);
      if (res.ok && res.ready) {
        if (state.household?.id) await reloadRemoteHousehold(state.household.id);
        showToast(
          res.importedCount > 0
            ? `Googleフォトから${res.importedCount}枚取り込みました`
            : '新しく取り込む写真はありませんでした',
        );
      } else if (!res.ok && res.error) {
        showToast(res.error);
      }
      return res;
    },
    [isRemoteActive, reloadRemoteHousehold, showToast, state.household?.id],
  );

  const uploadLocalPhotos = useCallback(
    async (albumId: string, filesInput: FileList | File[]) => {
      const hhId = state.household?.id;
      if (!hhId) return 0;
      const files = Array.from(filesInput).filter((f) => f.type.startsWith('image/'));
      if (files.length === 0) return 0;

      const targetAlbum = state.albums.find((a) => a.id === albumId);
      let addedCount = 0;
      let firstPhotoUrl: string | null = null;
      let firstStoragePath: string | null = null;
      const createdPhotos: AlbumPhoto[] = [];

      for (const file of files.slice(0, 15)) {
        try {
          let photoUrl: string;
          let storagePath: string | null = null;
          let mimeType = file.type || 'image/jpeg';

          if (isRemoteActive && supabase) {
            const uploaded = await remoteUploadAlbumPhoto(hhId, albumId, file);
            photoUrl = uploaded.photoUrl;
            storagePath = uploaded.storagePath;
            mimeType = uploaded.mimeType;
          } else {
            photoUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(new Error('read failed'));
              reader.readAsDataURL(file);
            });
          }

          const photo: AlbumPhoto = {
            id: makeUuid(),
            household_id: hhId,
            album_id: albumId,
            storage_path: storagePath,
            photo_url: photoUrl,
            google_media_id: null,
            filename: file.name,
            mime_type: mimeType,
            taken_at: file.lastModified ? new Date(file.lastModified).toISOString() : null,
            caption: null,
            added_by: currentUser.id,
            created_at: new Date().toISOString(),
          };
          createdPhotos.push(photo);
          if (isRemoteActive && supabase) {
            // 非公開バケットのため DB には失効しない storage_path を保存
            runDb(
              supabase.from('album_photos').insert({
                ...photo,
                photo_url: storagePath ?? photoUrl,
              }),
              'album_photos.insert',
            );
          }
          if (!firstPhotoUrl) {
            firstPhotoUrl = photoUrl;
            firstStoragePath = storagePath;
          }
          addedCount += 1;
        } catch (err) {
          console.error('[uploadLocalPhotos]', err);
        }
      }

      if (createdPhotos.length > 0) {
        setState((prev) => ({
          ...prev,
          albumPhotos: [...createdPhotos, ...prev.albumPhotos],
          albums:
            firstPhotoUrl && !targetAlbum?.cover_photo_url
              ? prev.albums.map((a) =>
                  a.id === albumId ? { ...a, cover_photo_url: firstPhotoUrl } : a,
                )
              : prev.albums,
        }));
        if (firstPhotoUrl && !targetAlbum?.cover_photo_url && isRemoteActive && supabase) {
          runDb(
            supabase
              .from('albums')
              .update({
                cover_photo_url: firstStoragePath ?? firstPhotoUrl,
                updated_at: new Date().toISOString(),
              })
              .eq('id', albumId),
            'albums.cover',
          );
        }
        showToast(`${addedCount}枚の写真を追加しました`);
      }
      return addedCount;
    },
    [currentUser.id, isRemoteActive, showToast, state.albums, state.household?.id],
  );

  const deleteAlbumPhoto = useCallback(
    (photoId: string) => {
      const target = state.albumPhotos.find((p) => p.id === photoId);
      if (!target) return;
      setState((prev) => ({
        ...prev,
        albumPhotos: prev.albumPhotos.filter((p) => p.id !== photoId),
      }));
      if (isRemoteActive && supabase) {
        if (target.storage_path) {
          void supabase.storage.from('album-photos').remove([target.storage_path]);
        }
        runDb(supabase.from('album_photos').delete().eq('id', photoId), 'album_photos.delete');
      }
      showToast('写真を削除しました');
    },
    [isRemoteActive, showToast, state.albumPhotos],
  );

  const setAlbumCover = useCallback(
    (albumId: string, photoUrl: string) => {
      const nowIso = new Date().toISOString();
      const matchedPhoto = state.albumPhotos.find(
        (p) => p.album_id === albumId && p.photo_url === photoUrl,
      );
      const dbCoverValue =
        extractAlbumStoragePath(photoUrl, matchedPhoto?.storage_path) ?? photoUrl;

      setState((prev) => ({
        ...prev,
        albums: prev.albums.map((a) =>
          a.id === albumId ? { ...a, cover_photo_url: photoUrl, updated_at: nowIso } : a,
        ),
      }));
      if (isRemoteActive && supabase) {
        runDb(
          supabase
            .from('albums')
            .update({ cover_photo_url: dbCoverValue, updated_at: nowIso })
            .eq('id', albumId),
          'albums.setCover',
        );
      }
      showToast('カバー写真を設定しました');
    },
    [isRemoteActive, showToast, state.albumPhotos],
  );

  const value: AppContextValue = {
    ready,
    needsManualLogin,
    loginWithLine,
    isDemoMode: !isRemoteActive,
    inLineClient: liffSession?.inLineClient ?? false,
    liffSession,
    pendingInviteCode: liffSession?.inviteCodeFromUrl ?? null,
    household: state.household,
    users: state.users,
    currentUser,
    partner,
    events: state.events,
    dailyStatuses: state.dailyStatuses,
    transactions: state.transactions,
    settlements: state.settlements,
    tasks: state.tasks,
    taskCompletions: state.taskCompletions,
    notificationLogs: state.notificationLogs,
    chatMessages: state.chatMessages,
    albums: state.albums,
    albumPhotos: state.albumPhotos,
    toastMessage,
    showToast,
    createHousehold,
    joinHousehold,
    updateMyPartyRole,
    leaveHouseholdForPreview,
    switchActiveUser,
    resetDemoData,
    updateDailyStatus,
    addEvent,
    updateEvent,
    deleteEvent,
    connectGoogleCalendar,
    syncGoogleCalendarApi,
    disconnectGoogleCalendar,
    importGoogleEvents,
    syncGoogleCalendarByUrl,
    revealGoogleEvent,
    hideGoogleEvent,
    revealAllGoogleEvents,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    executeSettlement,
    applyCsvReconciliation,
    simulateEmailAutoIngest,
    updateSharedLinks,
    recordSharedBalance,
    addTask,
    toggleTaskComplete,
    reviveShoppingTask,
    toggleSubtask,
    nestTaskAsSubtask,
    promoteSubtaskToTask,
    restoreTaskFromHistory,
    deleteTaskCompletion,
    updateTask,
    deleteTask,
    sendPartnerNotification,
    sendChatMessage,
    addAlbum,
    updateAlbum,
    deleteAlbum,
    startGooglePhotosPicker,
    importGooglePhotosSession,
    uploadLocalPhotos,
    deleteAlbumPhoto,
    setAlbumCover,
    ensureSectionLoaded,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
