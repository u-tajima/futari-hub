import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createInitialSeed, type PersistedState } from '../data/seed';
import { addDays, getTodayKey } from '../lib/date';
import type { ParsedGoogleEvent } from '../lib/icsParser';
import { initLiffProfile, type LiffProfile } from '../lib/liff';
import type { ReconcilePreviewItem } from '../lib/csvReconcile';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  AppUser,
  CalendarEvent,
  DailyStatus,
  Household,
  NotificationLog,
  SettlementRecord,
  SettlementTransfer,
  SharedAccountLink,
  SubTask,
  TaskItem,
  TaskListType,
  TaskRecurrence,
  Transaction,
} from '../types/models';

const STORAGE_KEY = 'futari_hub_state_v2';

interface AppContextValue {
  ready: boolean;
  isDemoMode: boolean;
  liffProfile: LiffProfile | null;
  household: Household | null;
  users: AppUser[];
  currentUser: AppUser;
  partner: AppUser | null;
  events: CalendarEvent[];
  dailyStatuses: DailyStatus[];
  transactions: Transaction[];
  settlements: SettlementRecord[];
  tasks: TaskItem[];
  notificationLogs: NotificationLog[];
  toastMessage: string | null;
  showToast: (msg: string) => void;

  // Pairing & Demo utilities
  createHousehold: (name: string) => void;
  joinHousehold: (inviteCode: string) => boolean;
  leaveHouseholdForPreview: () => void;
  switchActiveUser: () => void;
  resetDemoData: () => void;

  // Quick Status
  updateDailyStatus: (patch: { dinner_needed?: boolean | null; return_time?: string | null }) => void;

  // Calendar Events & Google Calendar Import
  addEvent: (event: Omit<CalendarEvent, 'id' | 'household_id' | 'created_by'>) => void;
  updateEvent: (id: string, patch: Partial<CalendarEvent>) => void;
  deleteEvent: (id: string) => void;
  importGoogleEvents: (items: ParsedGoogleEvent[]) => number;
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
  updateTask: (id: string, patch: Partial<TaskItem>) => void;
  deleteTask: (id: string) => void;

  // LINE Notify
  sendPartnerNotification: (message: string) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function loadState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed && Array.isArray(parsed.users) && parsed.users.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return createInitialSeed();
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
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

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PersistedState>(() => loadState());
  const [ready, setReady] = useState(false);
  const [liffProfile, setLiffProfile] = useState<LiffProfile | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage quota fallback
    }
  }, [state]);

  useEffect(() => {
    let active = true;
    initLiffProfile().then((profile) => {
      if (!active) return;
      setLiffProfile(profile);
      setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!supabase || !state.household?.id) return;
    const hhId = state.household.id;

    const channel = supabase
      .channel(`household:${hhId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `household_id=eq.${hhId}` },
        async () => {
          const { data } = await supabase!
            .from('tasks')
            .select('*')
            .eq('household_id', hhId)
            .order('created_at', { ascending: false });
          if (data) {
            setState((prev) => ({ ...prev, tasks: data as TaskItem[] }));
          }
        },
      )
      .subscribe();

    return () => {
      supabase?.removeChannel(channel);
    };
  }, [state.household?.id]);

  const currentUser = useMemo(() => {
    return state.users.find((u) => u.id === state.currentUserId) ?? state.users[0];
  }, [state.users, state.currentUserId]);

  const partner = useMemo(() => {
    return state.users.find((u) => u.id !== currentUser.id) ?? null;
  }, [state.users, currentUser.id]);

  const createHousehold = useCallback(
    (name: string) => {
      const code = `FTR-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const newHousehold: Household = {
        id: makeId('hh'),
        name: name.trim() || 'ふたりの家',
        invite_code: code,
        shared_account_links: [
          {
            id: makeId('link'),
            label: '共通口座 (住信SBI)',
            institution: '住信SBIネット銀行',
            url: 'https://www.netbk.co.jp/contents/',
            kind: 'bank',
          },
          {
            id: makeId('link'),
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
        users: prev.users.map((u) => ({ ...u, household_id: newHousehold.id })),
      }));
      showToast(`グループを作成しました（${code}）`);
    },
    [showToast],
  );

  const joinHousehold = useCallback(
    (inviteCode: string) => {
      const cleaned = inviteCode.trim().toUpperCase();
      if (cleaned.length < 4) return false;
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
    [showToast],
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
      setState((prev) => {
        if (!prev.household) return prev;
        const idx = prev.dailyStatuses.findIndex(
          (s) => s.user_id === prev.currentUserId && s.target_date === today,
        );
        if (idx >= 0) {
          const updated = [...prev.dailyStatuses];
          updated[idx] = { ...updated[idx], ...patch };
          return { ...prev, dailyStatuses: updated };
        }
        const created: DailyStatus = {
          id: makeId('st'),
          household_id: prev.household.id,
          user_id: prev.currentUserId,
          target_date: today,
          dinner_needed: patch.dinner_needed ?? null,
          return_time: patch.return_time ?? null,
        };
        return { ...prev, dailyStatuses: [...prev.dailyStatuses, created] };
      });
    },
    [],
  );

  const addEvent = useCallback(
    (event: Omit<CalendarEvent, 'id' | 'household_id' | 'created_by'>) => {
      setState((prev) => {
        if (!prev.household) return prev;
        const created: CalendarEvent = {
          ...event,
          id: makeId('ev'),
          household_id: prev.household.id,
          created_by: prev.currentUserId,
          source: event.source ?? 'app',
          is_details_revealed: event.is_details_revealed ?? true,
        };
        return { ...prev, events: [...prev.events, created] };
      });
      showToast('予定を追加しました');
    },
    [showToast],
  );

  const updateEvent = useCallback(
    (id: string, patch: Partial<CalendarEvent>) => {
      setState((prev) => ({
        ...prev,
        events: prev.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      }));
      showToast('予定を更新しました');
    },
    [showToast],
  );

  const deleteEvent = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        events: prev.events.filter((e) => e.id !== id),
      }));
      showToast('予定を削除しました');
    },
    [showToast],
  );

  const importGoogleEvents = useCallback(
    (items: ParsedGoogleEvent[]) => {
      if (items.length === 0) return 0;
      let addedCount = 0;

      setState((prev) => {
        if (!prev.household) return prev;
        const existingSignatures = new Set(
          prev.events
            .filter((e) => e.source === 'google')
            .map((e) => `${e.start_at}|${e.google_raw_title ?? e.title}`),
        );

        const created: CalendarEvent[] = [];
        for (const item of items) {
          const sig = `${item.startAt}|${item.title}`;
          if (existingSignatures.has(sig)) continue;
          existingSignatures.add(sig);
          created.push({
            id: makeId('ev-g'),
            household_id: prev.household.id,
            title: 'Googleの予定',
            owner_type: 'me',
            created_by: prev.currentUserId,
            start_at: item.startAt,
            end_at: item.endAt,
            is_all_day: item.isAllDay,
            recurrence_rule: 'none',
            memo: null,
            source: 'google',
            google_raw_title: item.title,
            google_raw_memo: item.memo,
            is_details_revealed: false,
          });
        }
        addedCount = created.length;
        if (created.length === 0) return prev;
        return { ...prev, events: [...prev.events, ...created] };
      });

      showToast(
        addedCount > 0
          ? `Googleカレンダーから${addedCount}件読み込みました（詳細非表示）`
          : '新しいGoogle予定はありませんでした',
      );
      return addedCount;
    },
    [showToast],
  );

  const revealGoogleEvent = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        events: prev.events.map((e) => {
          if (e.id !== id || e.source !== 'google') return e;
          return {
            ...e,
            title: e.google_raw_title || e.title,
            memo: e.google_raw_memo ?? e.memo,
            is_details_revealed: true,
          };
        }),
      }));
      showToast('Googleの予定詳細を反映しました');
    },
    [showToast],
  );

  const hideGoogleEvent = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        events: prev.events.map((e) => {
          if (e.id !== id || e.source !== 'google') return e;
          return {
            ...e,
            title: 'Googleの予定',
            memo: null,
            is_details_revealed: false,
          };
        }),
      }));
      showToast('予定の詳細を非表示に戻しました');
    },
    [showToast],
  );

  const revealAllGoogleEvents = useCallback(() => {
    let count = 0;
    setState((prev) => ({
      ...prev,
      events: prev.events.map((e) => {
        if (e.source !== 'google' || e.is_details_revealed) return e;
        count += 1;
        return {
          ...e,
          title: e.google_raw_title || e.title,
          memo: e.google_raw_memo ?? e.memo,
          is_details_revealed: true,
        };
      }),
    }));
    showToast(count > 0 ? `${count}件のGoogle予定詳細を反映しました` : '未反映のGoogle予定はありません');
    return count;
  }, [showToast]);

  const addTransaction = useCallback(
    (tx: Omit<Transaction, 'id' | 'household_id' | 'created_at' | 'updated_at'>) => {
      const nowIso = new Date().toISOString();
      setState((prev) => {
        if (!prev.household) return prev;
        const created: Transaction = {
          ...tx,
          id: makeId('tx'),
          household_id: prev.household.id,
          created_at: nowIso,
          updated_at: nowIso,
        };
        return { ...prev, transactions: [created, ...prev.transactions] };
      });
      showToast('明細を記録しました');
    },
    [showToast],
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
      showToast('明細を更新しました');
    },
    [showToast],
  );

  const deleteTransaction = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== id),
      }));
      showToast('明細を削除しました');
    },
    [showToast],
  );

  const executeSettlement = useCallback(
    (params: {
      transfers: SettlementTransfer[];
      amount: number;
      transactionIds: string[];
      note?: string;
    }) => {
      const nowIso = new Date().toISOString();
      const idSet = new Set(params.transactionIds);
      setState((prev) => {
        if (!prev.household) return prev;
        const record: SettlementRecord = {
          id: makeId('settle'),
          household_id: prev.household.id,
          from_user_id: null,
          to_user_id: null,
          transfers: params.transfers,
          amount: params.amount,
          transaction_count: params.transactionIds.length,
          note: params.note?.trim() || '立替精算',
          settled_at: nowIso,
        };
        return {
          ...prev,
          transactions: prev.transactions.map((t) =>
            idSet.has(t.id) ? { ...t, is_settled: true, settled_at: nowIso, updated_at: nowIso } : t,
          ),
          settlements: [record, ...prev.settlements],
        };
      });
      showToast('精算済みに更新しました');
    },
    [showToast],
  );

  const applyCsvReconciliation = useCallback(
    (items: ReconcilePreviewItem[]) => {
      const nowIso = new Date().toISOString();
      let updated = 0;
      let created = 0;
      let skipped = 0;

      setState((prev) => {
        if (!prev.household) return prev;
        const nextTransactions = [...prev.transactions];

        for (const item of items) {
          if (item.action === 'duplicate') {
            skipped += 1;
            continue;
          }

          if (item.action === 'match' && item.matchedTransaction) {
            const idx = nextTransactions.findIndex((t) => t.id === item.matchedTransaction!.id);
            if (idx >= 0) {
              nextTransactions[idx] = {
                ...nextTransactions[idx],
                merchant_name: item.row.merchantName,
                date: item.row.date,
                status: 'confirmed',
                import_hash: item.row.importHash,
                updated_at: nowIso,
              };
              updated += 1;
              continue;
            }
          }

          nextTransactions.unshift({
            id: makeId('tx'),
            household_id: prev.household.id,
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
          });
          created += 1;
        }

        return { ...prev, transactions: nextTransactions };
      });

      showToast(`CSV確定: 更新${updated}件 / 新規${created}件 / スキップ${skipped}件`);
      return { updated, created, skipped };
    },
    [showToast],
  );

  const simulateEmailAutoIngest = useCallback(() => {
    const today = getTodayKey();
    const nowIso = new Date().toISOString();
    const sampleAmounts = [1580, 2940, 5200, 890];
    const amount = sampleAmounts[Math.floor(Math.random() * sampleAmounts.length)];

    setState((prev) => {
      if (!prev.household) return prev;
      const created: Transaction = {
        id: makeId('tx'),
        household_id: prev.household.id,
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
      return { ...prev, transactions: [created, ...prev.transactions] };
    });
    showToast(`速報メールから ¥${amount.toLocaleString('ja-JP')} を仮計上しました`);
  }, [showToast]);

  const updateSharedLinks = useCallback(
    (links: SharedAccountLink[]) => {
      setState((prev) => {
        if (!prev.household) return prev;
        return {
          ...prev,
          household: { ...prev.household, shared_account_links: links },
        };
      });
      showToast('共通口座リンクを更新しました');
    },
    [showToast],
  );

  const recordSharedBalance = useCallback(
    (balance: number, note?: string) => {
      const today = getTodayKey();
      const month = today.slice(0, 7);
      setState((prev) => {
        if (!prev.household) return prev;
        const snapshots = [
          {
            id: makeId('snap'),
            month,
            balance,
            recordedAt: new Date().toISOString(),
            note: note?.trim() || undefined,
          },
          ...prev.household.shared_balance_snapshots.filter((s) => s.month !== month),
        ];
        return {
          ...prev,
          household: { ...prev.household, shared_balance_snapshots: snapshots },
        };
      });
      showToast('共通口座残高を記録しました');
    },
    [showToast],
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
      setState((prev) => {
        if (!prev.household) return prev;
        const created: TaskItem = {
          id: makeId('task'),
          household_id: prev.household.id,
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
        return { ...prev, tasks: [created, ...prev.tasks] };
      });
      showToast('タスクを追加しました');
    },
    [showToast],
  );

  const toggleTaskComplete = useCallback((id: string) => {
    const nowIso = new Date().toISOString();
    const today = getTodayKey();
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) => {
        if (task.id !== id) return task;
        const nextCompleted = !task.is_completed;
        if (task.list_type === 'routine' && nextCompleted && task.recurrence_rule !== 'none') {
          return {
            ...task,
            is_completed: false,
            completed_by: prev.currentUserId,
            completed_at: nowIso,
            due_date: advanceDateByRecurrence(task.due_date ?? today, task.recurrence_rule),
          };
        }
        return {
          ...task,
          is_completed: nextCompleted,
          completed_by: nextCompleted ? prev.currentUserId : null,
          completed_at: nextCompleted ? nowIso : null,
        };
      }),
    }));
  }, []);

  const reviveShoppingTask = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === id ? { ...t, is_completed: false, completed_by: null, completed_at: null } : t,
        ),
      }));
      showToast('買い物リストに戻しました');
    },
    [showToast],
  );

  const toggleSubtask = useCallback((taskId: string, subtaskId: string) => {
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        return {
          ...t,
          subtasks: t.subtasks.map((st) => (st.id === subtaskId ? { ...st, done: !st.done } : st)),
        };
      }),
    }));
  }, []);

  const updateTask = useCallback(
    (id: string, patch: Partial<TaskItem>) => {
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      }));
      showToast('タスクを更新しました');
    },
    [showToast],
  );

  const deleteTask = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== id),
      }));
      showToast('タスクを削除しました');
    },
    [showToast],
  );

  const sendPartnerNotification = useCallback(
    async (message: string) => {
      const targetName = partner?.display_name ?? 'パートナー';
      const trimmed = message.trim();
      if (!trimmed) return;

      if (supabase && partner?.line_user_id) {
        try {
          const fnName =
            (import.meta.env.VITE_LINE_NOTIFY_FUNCTION as string | undefined) || 'line-notify';
          await supabase.functions.invoke(fnName, {
            body: {
              mode: 'manual',
              targetLineUserId: partner.line_user_id,
              message: `[Futari Hub] ${currentUser.display_name}: ${trimmed}`,
            },
          });
        } catch (err) {
          console.warn('LINE notify edge function failed, logging locally:', err);
        }
      }

      const log: NotificationLog = {
        id: makeId('notif'),
        sentAt: new Date().toISOString(),
        recipientName: targetName,
        message: trimmed,
        mode: 'manual',
      };
      setState((prev) => ({
        ...prev,
        notificationLogs: [log, ...prev.notificationLogs].slice(0, 20),
      }));
      showToast(`${targetName}へLINE通知を送信しました`);
    },
    [currentUser.display_name, partner?.display_name, partner?.line_user_id, showToast],
  );

  const value: AppContextValue = {
    ready,
    isDemoMode: !isSupabaseConfigured,
    liffProfile,
    household: state.household,
    users: state.users,
    currentUser,
    partner,
    events: state.events,
    dailyStatuses: state.dailyStatuses,
    transactions: state.transactions,
    settlements: state.settlements,
    tasks: state.tasks,
    notificationLogs: state.notificationLogs,
    toastMessage,
    showToast,
    createHousehold,
    joinHousehold,
    leaveHouseholdForPreview,
    switchActiveUser,
    resetDemoData,
    updateDailyStatus,
    addEvent,
    updateEvent,
    deleteEvent,
    importGoogleEvents,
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
    updateTask,
    deleteTask,
    sendPartnerNotification,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
