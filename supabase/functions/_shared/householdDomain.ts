// Shared Decoupled Household Domain Layer (Single Source of Truth)
// 窓口（Gemini MCP / LINE Bot / Web アプリ内AI操作）から完全に独立した共通ビジネスロジック。
// 将来 DB やスマート家電アダプタを差し替えても、この層より上の窓口は変更不要になる。

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

export type PartyId = 'husband' | 'wife' | 'house';
export const PARTY_LABELS: Record<PartyId, string> = { husband: '夫', wife: '妻', house: '家' };

export type MutatedSection = 'home' | 'calendar' | 'finance' | 'tasks' | 'album' | 'chat';

export interface HouseholdActor {
  householdId: string;
  userId: string | null;
  displayName: string;
  partyRole: 'husband' | 'wife';
  source: 'app' | 'line' | 'mcp';
}

export interface DomainAction {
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

export interface DomainExecutionResult {
  replyParts: string[];
  summaries: string[];
  mutatedSections: MutatedSection[];
}

// Step 3（スマート家電接続）向けの疎結合アダプタ契約
export interface SmartHomeDevice {
  id: string;
  provider: 'switchbot' | 'nature_remo' | 'home_assistant' | 'nest';
  name: string;
  room?: string;
  kind: 'light' | 'ac' | 'switch' | 'sensor' | 'lock' | 'other';
  state: Record<string, unknown>;
}

export interface SmartHomeAdapter {
  readonly provider: SmartHomeDevice['provider'];
  listDevices(): Promise<SmartHomeDevice[]>;
  executeCommand(
    deviceId: string,
    command: 'turn_on' | 'turn_off' | 'set_temperature' | 'run_scene',
    params?: Record<string, unknown>,
  ): Promise<{ ok: boolean; message: string }>;
}

export const COMMAND_SCHEMA = {
  type: 'object',
  properties: {
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'buy',
              'bought',
              'delete_shopping',
              'add_project',
              'add_routine',
              'complete_task',
              'dinner',
              'return_time',
              'expense',
              'delete_expense',
              'settle',
              'record_balance',
              'event',
              'update_event',
              'delete_event',
              'query',
              'feedback',
            ],
          },
          items: { type: 'array', items: { type: 'string' } },
          keyword: { type: 'string' },
          needed: { type: 'boolean' },
          clear: { type: 'boolean' },
          time: { type: 'string' },
          payer: { type: 'string', enum: ['husband', 'wife', 'house'] },
          bearer: { type: 'string', enum: ['husband', 'wife', 'house'] },
          amount: { type: 'integer' },
          merchant: { type: 'string' },
          category: {
            type: 'string',
            enum: ['食費', '日用品', '外食', '光熱費', '交通', '住居・家具', '未分類'],
          },
          date: { type: 'string' },
          start_time: { type: 'string' },
          end_time: { type: 'string' },
          title: { type: 'string' },
          new_title: { type: 'string' },
          owner: { type: 'string', enum: ['me', 'partner', 'both'] },
          assignee: { type: 'string', enum: ['husband', 'wife', 'none'] },
          recurrence: {
            type: 'string',
            enum: ['none', 'daily', 'weekly', 'biweekly', 'monthly', 'yearly'],
          },
          subtasks: { type: 'array', items: { type: 'string' } },
          memo: { type: 'string' },
          body: { type: 'string' },
          feedback_category: { type: 'string', enum: ['feature', 'bug', 'ui'] },
          target: {
            type: 'string',
            enum: [
              'today',
              'tomorrow',
              'week',
              'shopping',
              'tasks',
              'settlement',
              'status',
              'balance',
            ],
          },
        },
        required: ['type'],
      },
    },
  },
  required: ['actions'],
};

export function toPartyId(ch: string): PartyId | null {
  if (ch === '夫') return 'husband';
  if (ch === '妻') return 'wife';
  if (ch === '家') return 'house';
  return null;
}

export function jstDateKey(offsetDays = 0): string {
  const dt = new Date(Date.now() + offsetDays * 86400_000);
  return dt.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
}

export function addDaysToKey(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

export function computeTransfers(
  txs: { id: string; amount: number; payer_party: PartyId; bearer_party: PartyId; is_settled: boolean }[],
) {
  const pairs: [PartyId, PartyId][] = [
    ['house', 'husband'],
    ['house', 'wife'],
    ['wife', 'husband'],
  ];
  const map = new Map<string, number>();
  const unsettledIds: string[] = [];

  for (const tx of txs) {
    if (tx.is_settled || tx.payer_party === tx.bearer_party) continue;
    unsettledIds.push(tx.id);
    for (const [a, b] of pairs) {
      const key = `${a}->${b}`;
      if (tx.bearer_party === a && tx.payer_party === b) {
        map.set(key, (map.get(key) ?? 0) + tx.amount);
        break;
      }
      if (tx.bearer_party === b && tx.payer_party === a) {
        map.set(key, (map.get(key) ?? 0) - tx.amount);
        break;
      }
    }
  }

  const transfers: { from: PartyId; to: PartyId; amount: number }[] = [];
  for (const [a, b] of pairs) {
    const net = Math.round(map.get(`${a}->${b}`) ?? 0);
    if (net > 0) transfers.push({ from: a, to: b, amount: net });
    else if (net < 0) transfers.push({ from: b, to: a, amount: Math.abs(net) });
  }
  const totalAmount = transfers.reduce((s, t) => s + t.amount, 0);
  return { transfers, totalAmount, unsettledIds };
}

export function buildHelpMessage(appUrl?: string): string {
  return [
    '【できる操作（自由文OK）】',
    '■ 買い物・タスク',
    '・「帰りに牛乳と卵買ってきて」',
    '・「牛乳買った」「卵やっぱ消して」',
    '・「金曜までに保険更新を夫担当でタスク追加」',
    '・「毎週日曜にお風呂掃除をルーティンに追加」',
    '・「洗濯槽クリーナー終わった」',
    '■ 予定・ステータス',
    '・「残業だから夕飯いらない、21時帰り」',
    '・「夕飯 未定」「帰宅 未定」',
    '・「明日の19時に渋谷でディナー」',
    '・「明日のディナー19時半に変更 / キャンセル」',
    '■ 家計・精算',
    '・「昨日ドラッグストアで3600円立て替えた」',
    '・「さっきの立替消して」「全部精算済みにした」',
    '・「共通口座残高は35万円」',
    '■ 確認',
    '・「今日」「明日」「今週」「買い物」「タスク」「精算」「ステータス」「残高」',
    ...(appUrl ? ['', `アプリ: ${appUrl}`] : []),
  ].join('\n');
}

export function parseFastRegex(
  text: string,
  senderRole: 'husband' | 'wife',
  today: string,
): DomainAction[] | 'help' {
  if (/^(ヘルプ|help|\?|？|使い方|コマンド)$/i.test(text)) return 'help';
  if (text === '今日') return [{ type: 'query', target: 'today' }];
  if (text === '明日') return [{ type: 'query', target: 'tomorrow' }];
  if (text === '今週' || text === '今週の予定') return [{ type: 'query', target: 'week' }];
  if (text === '買い物') return [{ type: 'query', target: 'shopping' }];
  if (text === 'タスク' || text === '家事' || text === '手続き') return [{ type: 'query', target: 'tasks' }];
  if (text === '精算') return [{ type: 'query', target: 'settlement' }];
  if (text === 'ステータス' || text === '夕飯') return [{ type: 'query', target: 'status' }];
  if (text === '残高' || text === '家計') return [{ type: 'query', target: 'balance' }];

  const buyPrefix = text.match(/^(?:買|買う|買い物)[\s　:：]+(.+)$/s);
  const buySuffix = !buyPrefix ? text.match(/^(.+?)[\s　]*(?:を買う|買う|買って)$/) : null;
  const buyRaw = buyPrefix?.[1] ?? buySuffix?.[1] ?? null;
  if (buyRaw) {
    const items = buyRaw.split(/[、,\n]+/).map((s) => s.trim()).filter(Boolean);
    if (items.length > 0) return [{ type: 'buy', items }];
  }

  const boughtPrefix = text.match(/^買った[\s　:：]+(.+)$/);
  const boughtSuffix = !boughtPrefix ? text.match(/^(.+?)[\s　]*(?:を買った|買った)$/) : null;
  const boughtKw = (boughtPrefix?.[1] ?? boughtSuffix?.[1] ?? '').trim();
  if (boughtKw) return [{ type: 'bought', keyword: boughtKw }];

  const dinnerMatch = text.match(
    /^(?:夕飯|夜ご飯|晩ご飯)[\s　]*(いる|要る|あり|必要|いらない|不要|なし|未定)$/,
  );
  if (dinnerMatch) {
    if (dinnerMatch[1] === '未定') return [{ type: 'dinner', clear: true }];
    return [{ type: 'dinner', needed: ['いる', '要る', 'あり', '必要'].includes(dinnerMatch[1]) }];
  }

  const returnMatch = text.match(/^(?:帰宅|帰る)[\s　:：]+(.+)$/);
  if (returnMatch) {
    const val = returnMatch[1].trim().slice(0, 24);
    if (val === '未定') return [{ type: 'return_time', clear: true }];
    return [{ type: 'return_time', time: val }];
  }

  const advMatch = text.match(
    /^(?:立替|たてかえ|建て替え|支出)[\s　]+(?:([夫妻家])[→\->ー]([夫妻家])[\s　]+)?([0-9,]+)円?(?:[\s　]+(.+))?$/,
  );
  if (advMatch) {
    const amount = Number(advMatch[3].replace(/,/g, ''));
    if (Number.isFinite(amount) && amount > 0) {
      return [
        {
          type: 'expense',
          payer: advMatch[1] ? (toPartyId(advMatch[1]) ?? senderRole) : senderRole,
          bearer: advMatch[2] ? (toPartyId(advMatch[2]) ?? 'house') : 'house',
          amount: Math.round(amount),
          merchant: advMatch[4]?.trim() || 'チャット記録',
          category: '未分類',
          date: today,
        },
      ];
    }
  }

  const evMatch = text.match(
    /^予定[\s　]+(今日|明日|\d{1,2}\/\d{1,2})(?:[\s　]+(\d{1,2}:\d{2}))?[\s　]+(.+)$/,
  );
  if (evMatch) {
    let date = today;
    if (evMatch[1] === '明日') date = jstDateKey(1);
    else if (evMatch[1].includes('/')) {
      const [m, d] = evMatch[1].split('/').map((n) => n.padStart(2, '0'));
      date = `${today.slice(0, 4)}-${m}-${d}`;
    }
    return [
      {
        type: 'event',
        date,
        start_time: evMatch[2] ?? '',
        title: evMatch[3].trim(),
        owner: 'both',
      },
    ];
  }

  return [];
}

export async function parseWithGemini(
  text: string,
  senderRole: 'husband' | 'wife',
  apiKey: string,
  model = 'gemini-3.5-flash-lite',
): Promise<DomainAction[]> {
  if (!apiKey || text.length > 500) return [];
  const now = new Date();
  const todayJst = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
  const weekdayJa = now.toLocaleDateString('ja-JP', { weekday: 'short', timeZone: 'Asia/Tokyo' });

  const systemInstruction = [
    'あなたは夫婦向け情報共有アプリのコマンド変換器です。自由文をアプリ操作JSONに変換します。',
    `基準日(JST): ${todayJst} (${weekdayJa}曜日)`,
    `発言者の役割: ${senderRole} (husband=夫, wife=妻)`,
    '- 1メッセージに複数指示があれば actions にすべて入れる。',
    '- 買い物追加 → type="buy", items=[...]',
    '- 買い物購入済み → type="bought", items=[...] または keyword',
    '- 買い物削除 → type="delete_shopping", keyword',
    '- 手続き/やることタスク追加 → type="add_project", title, date(期限YYYY-MM-DD任意), assignee("husband"|"wife"|"none"), subtasks([...]), memo',
    '- ルーティン家事追加 → type="add_routine", title, recurrence("daily"|"weekly"|"biweekly"|"monthly"), assignee, date(次回日任意)',
    '- タスク・家事完了 → type="complete_task", keyword',
    '- 今日の夕飯要否 → type="dinner", needed=true/false（未定に戻す場合は clear=true）',
    '- 帰宅予定 → type="return_time", time（未定に戻す場合は clear=true）',
    '- 支出・立替記録 → type="expense", payer(既定は発言者), bearer(既定は"house"), amount(円), merchant, category, date(既定は今日), memo',
    '- 明細/立替取消 → type="delete_expense", keyword(店名や用途、指定なければ空文字で最新1件)',
    '- 未精算立替の一括精算 → type="settle", memo(任意)',
    '- 共通口座残高の記録 → type="record_balance", amount(円), memo(任意)',
    '- 予定追加 → type="event", date("YYYY-MM-DD"), start_time("HH:MM"または""), end_time("HH:MM"または""), title, owner("me"|"partner"|"both"), recurrence("none"|"weekly"|"monthly"|"yearly"), memo',
    '- 予定変更 → type="update_event", keyword(元タイトル), date(任意), start_time(任意), end_time(任意), new_title(任意)',
    '- 予定削除・キャンセル → type="delete_event", keyword(タイトル), date(任意)',
    '- 照会質問 → type="query", target="today"|"tomorrow"|"week"|"shopping"|"tasks"|"settlement"|"status"|"balance"',
    '- このアプリ自体への改修要望・機能アイデア・UI改善・不具合報告 → type="feedback", title(件名), body(詳細), feedback_category("feature"|"bug"|"ui")',
    '- 挨拶・雑談・返事など明確な操作意図がない場合は必ず {"actions": []} を返す。',
  ].join('\n');

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model,
        system_instruction: systemInstruction,
        input: text,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: COMMAND_SCHEMA,
        },
      }),
    });

    if (!res.ok) {
      console.error(`[householdDomain] Gemini failed (${res.status}): ${await res.text()}`);
      return [];
    }

    const data = (await res.json()) as {
      steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
      outputs?: Array<{ text?: string }>;
    };

    let rawJson = '{"actions":[]}';
    if (Array.isArray(data.steps)) {
      for (let i = data.steps.length - 1; i >= 0; i--) {
        const s = data.steps[i];
        if (s?.type === 'model_output' && Array.isArray(s.content)) {
          const joined = s.content
            .filter((c) => c?.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('');
          if (joined) {
            rawJson = joined;
            break;
          }
        }
      }
    } else if (Array.isArray(data.outputs)) {
      const last = data.outputs.findLast((o) => o?.text);
      if (last?.text) rawJson = last.text;
    }

    const parsed = JSON.parse(rawJson) as { actions?: DomainAction[] };
    return Array.isArray(parsed.actions) ? parsed.actions : [];
  } catch (err) {
    console.error('[householdDomain] Gemini parse error:', err);
    return [];
  }
}

// ========== Structured Read Queries (used by MCP Server & Rich AI) ==========

export async function getHouseholdOverview(supabase: SupabaseClient, householdId: string) {
  const today = jstDateKey(0);
  const monthStart = `${today.slice(0, 7)}-01`;
  const soonLimit = addDaysToKey(today, 3);

  const [{ data: hh }, { data: members }, { data: events }, { data: statuses }, { data: tasks }, { data: monthTxs }] =
    await Promise.all([
      supabase.from('households').select('id, name, shared_balance_snapshots').eq('id', householdId).single(),
      supabase.from('users').select('id, display_name, party_role').eq('household_id', householdId),
      supabase
        .from('events')
        .select('id, title, start_at, end_at, is_all_day, owner_type, memo')
        .eq('household_id', householdId)
        .gte('start_at', `${today}T00:00:00+09:00`)
        .lte('start_at', `${today}T23:59:59+09:00`)
        .order('start_at'),
      supabase
        .from('daily_statuses')
        .select('user_id, dinner_needed, return_time')
        .eq('household_id', householdId)
        .eq('target_date', today),
      supabase
        .from('tasks')
        .select('id, list_type, title, due_date, assignee_id')
        .eq('household_id', householdId)
        .eq('is_completed', false)
        .order('due_date', { ascending: true }),
      supabase
        .from('transactions')
        .select('amount, category, bearer_party')
        .eq('household_id', householdId)
        .gte('date', monthStart),
    ]);

  const houseTxs = (monthTxs ?? []).filter((t) => t.bearer_party === 'house');
  const monthTotal = (houseTxs.length > 0 ? houseTxs : (monthTxs ?? [])).reduce(
    (sum, t) => sum + Number(t.amount || 0),
    0,
  );
  const latestBalance = Array.isArray(hh?.shared_balance_snapshots) ? hh.shared_balance_snapshots[0] : null;

  return {
    today,
    householdName: hh?.name ?? 'ふたりの家',
    statuses: (members ?? []).map((m) => {
      const st = (statuses ?? []).find((s) => s.user_id === m.id);
      return {
        name: m.display_name,
        role: m.party_role,
        dinner: st?.dinner_needed === true ? 'いる' : st?.dinner_needed === false ? '不要' : '未定',
        returnTime: st?.return_time || '未定',
      };
    }),
    todayEvents: events ?? [],
    shoppingPending: (tasks ?? []).filter((t) => t.list_type === 'shopping').map((t) => t.title),
    upcomingTasks: (tasks ?? [])
      .filter((t) => t.list_type !== 'shopping' && t.due_date && t.due_date <= soonLimit)
      .map((t) => ({ title: t.title, dueDate: t.due_date, type: t.list_type })),
    monthlyExpenseYen: monthTotal,
    latestSharedBalance: latestBalance,
  };
}

export async function listHouseholdEvents(
  supabase: SupabaseClient,
  householdId: string,
  fromDate: string,
  toDate: string,
) {
  const { data } = await supabase
    .from('events')
    .select('id, title, start_at, end_at, is_all_day, owner_type, recurrence_rule, memo, source')
    .eq('household_id', householdId)
    .gte('start_at', `${fromDate}T00:00:00+09:00`)
    .lte('start_at', `${toDate}T23:59:59+09:00`)
    .order('start_at');
  return data ?? [];
}

export async function listHouseholdTasks(
  supabase: SupabaseClient,
  householdId: string,
  listType: 'shopping' | 'routine' | 'project' | 'all' = 'all',
  includeCompleted = false,
) {
  let q = supabase
    .from('tasks')
    .select('id, list_type, title, due_date, is_completed, recurrence_rule, subtasks, memo')
    .eq('household_id', householdId)
    .order('due_date', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(100);
  if (listType !== 'all') q = q.eq('list_type', listType);
  if (!includeCompleted) q = q.eq('is_completed', false);
  const { data } = await q;
  return data ?? [];
}

export async function getFinanceSummary(
  supabase: SupabaseClient,
  householdId: string,
  month?: string,
) {
  const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : jstDateKey(0).slice(0, 7);
  const nextMonthDate = addDaysToKey(`${targetMonth}-28`, 5).slice(0, 7) + '-01';

  const [{ data: hh }, { data: monthTxs }, { data: unsettledTxs }] = await Promise.all([
    supabase.from('households').select('shared_balance_snapshots').eq('id', householdId).single(),
    supabase
      .from('transactions')
      .select('id, date, amount, merchant_name, category, payer_party, bearer_party, status, memo')
      .eq('household_id', householdId)
      .gte('date', `${targetMonth}-01`)
      .lt('date', nextMonthDate)
      .order('date', { ascending: false }),
    supabase
      .from('transactions')
      .select('id, amount, payer_party, bearer_party, is_settled')
      .eq('household_id', householdId)
      .eq('is_settled', false),
  ]);

  const byCategory: Record<string, number> = {};
  let houseTotal = 0;
  for (const tx of monthTxs ?? []) {
    if (tx.bearer_party === 'house') {
      houseTotal += Number(tx.amount || 0);
      const cat = tx.category || '未分類';
      byCategory[cat] = (byCategory[cat] ?? 0) + Number(tx.amount || 0);
    }
  }

  const settlement = computeTransfers(
    (unsettledTxs ?? []) as { id: string; amount: number; payer_party: PartyId; bearer_party: PartyId; is_settled: boolean }[],
  );

  return {
    month: targetMonth,
    monthlyHouseExpenseYen: houseTotal,
    byCategory,
    unsettledTransfers: settlement.transfers.map((tr) => ({
      from: PARTY_LABELS[tr.from],
      to: PARTY_LABELS[tr.to],
      amountYen: tr.amount,
    })),
    latestSharedBalance: Array.isArray(hh?.shared_balance_snapshots)
      ? hh.shared_balance_snapshots[0] ?? null
      : null,
    recentTransactions: (monthTxs ?? []).slice(0, 20),
  };
}

export async function listHouseholdAlbums(supabase: SupabaseClient, householdId: string) {
  const [{ data: albums }, { data: photos }] = await Promise.all([
    supabase
      .from('albums')
      .select('id, title, album_date, memo, google_photos_url, linked_event_id, linked_transaction_id')
      .eq('household_id', householdId)
      .order('album_date', { ascending: false, nullsFirst: false })
      .limit(30),
    supabase.from('album_photos').select('album_id').eq('household_id', householdId),
  ]);
  const counts = new Map<string, number>();
  for (const p of photos ?? []) {
    counts.set(p.album_id, (counts.get(p.album_id) ?? 0) + 1);
  }
  return (albums ?? []).map((a) => ({
    ...a,
    photoCount: counts.get(a.id) ?? 0,
  }));
}

// ========== Authoritative Command Executor ==========

export async function executeDomainActions(
  supabase: SupabaseClient,
  actor: HouseholdActor,
  actions: DomainAction[],
  options?: { rawText?: string; appUrl?: string },
): Promise<DomainExecutionResult> {
  const { householdId, userId, displayName, partyRole, source } = actor;
  const today = jstDateKey(0);
  const replyParts: string[] = [];
  const summaries: string[] = [];
  const mutated = new Set<MutatedSection>();

  const { data: hhMembers } = await supabase
    .from('users')
    .select('id, display_name, party_role')
    .eq('household_id', householdId);

  const resolveAssigneeId = (role?: 'husband' | 'wife' | 'none') => {
    if (!role || role === 'none') return null;
    return (hhMembers ?? []).find((m) => m.party_role === role)?.id ?? null;
  };

  const sourceLabel = source === 'mcp' ? 'Gemini(MCP)' : source === 'line' ? 'LINE' : 'アプリ';

  for (const act of actions) {
    if (act.type === 'buy' && act.items?.length) {
      const cleaned = act.items.map((s) => s.trim()).filter(Boolean);
      if (cleaned.length > 0) {
        await supabase.from('tasks').insert(
          cleaned.map((title) => ({
            household_id: householdId,
            list_type: 'shopping',
            title,
            is_completed: false,
            recurrence_rule: 'none',
            subtasks: [],
          })),
        );
        mutated.add('tasks');
        mutated.add('home');
        summaries.push(`買い物追加: ${cleaned.join('、')}`);
        replyParts.push(`買い物に追加: ${cleaned.join('、')}`);
      }
    } else if (act.type === 'bought') {
      const keywords = act.items?.length ? act.items : act.keyword ? [act.keyword] : [];
      for (const rawKw of keywords) {
        const kw = rawKw.trim();
        if (!kw) continue;
        const { data: found } = await supabase
          .from('tasks')
          .select('id, title')
          .eq('household_id', householdId)
          .eq('list_type', 'shopping')
          .eq('is_completed', false)
          .ilike('title', `%${kw}%`)
          .limit(1)
          .maybeSingle();
        if (found) {
          await supabase
            .from('tasks')
            .update({
              is_completed: true,
              completed_by: userId,
              completed_at: new Date().toISOString(),
            })
            .eq('id', found.id);
          mutated.add('tasks');
          mutated.add('home');
          summaries.push(`買い物完了: ${found.title}`);
          replyParts.push(`購入済み: ${found.title}`);
        } else {
          replyParts.push(`「${kw}」は未購入リストに見つかりませんでした`);
        }
      }
    } else if (act.type === 'delete_shopping' && act.keyword?.trim()) {
      const kw = act.keyword.trim();
      const { data: found } = await supabase
        .from('tasks')
        .select('id, title')
        .eq('household_id', householdId)
        .eq('list_type', 'shopping')
        .eq('is_completed', false)
        .ilike('title', `%${kw}%`)
        .limit(1)
        .maybeSingle();
      if (found) {
        await supabase.from('tasks').delete().eq('id', found.id);
        mutated.add('tasks');
        mutated.add('home');
        summaries.push(`買い物削除: ${found.title}`);
        replyParts.push(`買い物リストから削除: ${found.title}`);
      } else {
        replyParts.push(`「${kw}」は見つかりませんでした`);
      }
    } else if (act.type === 'add_project' && act.title?.trim()) {
      const subs = (act.subtasks ?? []).map((s, idx) => ({
        id: `st-${Date.now()}-${idx}`,
        title: s.trim(),
        done: false,
      }));
      const due = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : null;
      await supabase.from('tasks').insert({
        household_id: householdId,
        list_type: 'project',
        title: act.title.trim(),
        assignee_id: resolveAssigneeId(act.assignee),
        due_date: due,
        is_completed: false,
        recurrence_rule: 'none',
        subtasks: subs,
        memo: act.memo?.trim() || null,
      });
      mutated.add('tasks');
      mutated.add('home');
      summaries.push(`手続き追加: ${act.title.trim()}`);
      replyParts.push(`タスクに追加: ${act.title.trim()}${due ? `（${due}まで）` : ''}`);
    } else if (act.type === 'add_routine' && act.title?.trim()) {
      const rec =
        act.recurrence && ['daily', 'weekly', 'biweekly', 'monthly'].includes(act.recurrence)
          ? act.recurrence
          : 'weekly';
      const due = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : today;
      await supabase.from('tasks').insert({
        household_id: householdId,
        list_type: 'routine',
        title: act.title.trim(),
        assignee_id: resolveAssigneeId(act.assignee),
        due_date: due,
        is_completed: false,
        recurrence_rule: rec,
        subtasks: [],
        memo: act.memo?.trim() || null,
      });
      mutated.add('tasks');
      mutated.add('home');
      summaries.push(`家事追加: ${act.title.trim()}`);
      replyParts.push(`ルーティン家事に追加: ${act.title.trim()}`);
    } else if (act.type === 'complete_task' && act.keyword?.trim()) {
      const kw = act.keyword.trim();
      const { data: found } = await supabase
        .from('tasks')
        .select('id, title, list_type, recurrence_rule, due_date')
        .eq('household_id', householdId)
        .neq('list_type', 'shopping')
        .eq('is_completed', false)
        .ilike('title', `%${kw}%`)
        .limit(1)
        .maybeSingle();
      if (found) {
        const nowIso = new Date().toISOString();
        if (found.list_type === 'routine' && found.recurrence_rule && found.recurrence_rule !== 'none') {
          const delta =
            found.recurrence_rule === 'daily'
              ? 1
              : found.recurrence_rule === 'weekly'
                ? 7
                : found.recurrence_rule === 'biweekly'
                  ? 14
                  : 30;
          const nextDue = addDaysToKey(found.due_date || today, delta);
          await supabase
            .from('tasks')
            .update({ completed_by: userId, completed_at: nowIso, due_date: nextDue })
            .eq('id', found.id);
          summaries.push(`家事完了: ${found.title}`);
          replyParts.push(`「${found.title}」を完了（次回 ${nextDue}）`);
        } else {
          await supabase
            .from('tasks')
            .update({ is_completed: true, completed_by: userId, completed_at: nowIso })
            .eq('id', found.id);
          summaries.push(`タスク完了: ${found.title}`);
          replyParts.push(`タスク完了: ${found.title}`);
        }
        await supabase.from('task_completions').insert({
          household_id: householdId,
          task_id: found.id,
          task_title: found.title,
          list_type: found.list_type,
          recurrence_rule: found.recurrence_rule || 'none',
          completed_by: userId,
          completed_at: nowIso,
        });
        mutated.add('tasks');
        mutated.add('home');
      } else {
        replyParts.push(`「${kw}」に該当する未完了タスクは見つかりませんでした`);
      }
    } else if (act.type === 'dinner' && userId && (typeof act.needed === 'boolean' || act.clear)) {
      const val = act.clear ? null : (act.needed ?? null);
      await supabase.from('daily_statuses').upsert(
        { household_id: householdId, user_id: userId, target_date: today, dinner_needed: val },
        { onConflict: 'user_id,target_date' },
      );
      mutated.add('home');
      const label = val === true ? 'いる' : val === false ? '不要' : '未定';
      summaries.push(`${displayName}: 夕飯${label}`);
      replyParts.push(`${displayName}の夕飯: ${label}`);
    } else if (act.type === 'return_time' && userId && (act.time?.trim() || act.clear)) {
      const val = act.clear ? null : act.time!.trim().slice(0, 24);
      await supabase.from('daily_statuses').upsert(
        { household_id: householdId, user_id: userId, target_date: today, return_time: val },
        { onConflict: 'user_id,target_date' },
      );
      mutated.add('home');
      summaries.push(`${displayName}: 帰宅 ${val ?? '未定'}`);
      replyParts.push(`${displayName}の帰宅予定: ${val ?? '未定'}`);
    } else if (act.type === 'expense' && act.amount && act.amount > 0) {
      const payer: PartyId = act.payer ?? partyRole;
      const bearer: PartyId = act.bearer ?? 'house';
      const amount = Math.round(act.amount);
      const merchant = act.merchant?.trim() || '記録';
      const txDate = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : today;
      await supabase.from('transactions').insert({
        household_id: householdId,
        date: txDate,
        amount,
        merchant_name: merchant,
        category: act.category || '未分類',
        memo: act.memo?.trim() || `${sourceLabel}より登録`,
        payer_party: payer,
        bearer_party: bearer,
        payer_type: payer === 'house' ? 'shared_account' : 'user',
        paid_by: payer === 'house' ? null : userId,
        split_ratio_me: 50,
        is_settled: payer === bearer,
        source: 'manual',
        status: 'confirmed',
      });
      mutated.add('finance');
      mutated.add('home');
      summaries.push(`立替 ${PARTY_LABELS[payer]}→${PARTY_LABELS[bearer]} ¥${amount.toLocaleString('ja-JP')}`);
      replyParts.push(
        `家計記録: ${PARTY_LABELS[payer]}→${PARTY_LABELS[bearer]} ¥${amount.toLocaleString('ja-JP')}（${merchant} / ${txDate}）`,
      );
    } else if (act.type === 'delete_expense') {
      let query = supabase
        .from('transactions')
        .select('id, merchant_name, amount')
        .eq('household_id', householdId)
        .order('created_at', { ascending: false })
        .limit(1);
      if (act.keyword?.trim()) {
        query = query.ilike('merchant_name', `%${act.keyword.trim()}%`);
      }
      const { data: found } = await query.maybeSingle();
      if (found) {
        await supabase.from('transactions').delete().eq('id', found.id);
        mutated.add('finance');
        mutated.add('home');
        summaries.push(`明細削除: ${found.merchant_name} ¥${found.amount}`);
        replyParts.push(
          `明細を削除しました: ${found.merchant_name || '明細'}（¥${Number(found.amount).toLocaleString('ja-JP')}）`,
        );
      } else {
        replyParts.push('削除対象の明細が見つかりませんでした');
      }
    } else if (act.type === 'settle') {
      const { data: txs } = await supabase
        .from('transactions')
        .select('id, amount, payer_party, bearer_party, is_settled')
        .eq('household_id', householdId)
        .eq('is_settled', false);
      const summary = computeTransfers(
        (txs ?? []) as { id: string; amount: number; payer_party: PartyId; bearer_party: PartyId; is_settled: boolean }[],
      );
      if (summary.unsettledIds.length === 0) {
        replyParts.push('未精算の立替はありませんでした');
      } else {
        const nowIso = new Date().toISOString();
        await supabase
          .from('transactions')
          .update({ is_settled: true, settled_at: nowIso })
          .in('id', summary.unsettledIds);
        await supabase.from('settlements').insert({
          household_id: householdId,
          transfers: summary.transfers,
          amount: summary.totalAmount,
          transaction_count: summary.unsettledIds.length,
          note: act.memo?.trim() || `${sourceLabel}より一括精算`,
          settled_at: nowIso,
        });
        mutated.add('finance');
        summaries.push(`一括精算完了 (${summary.unsettledIds.length}件)`);
        replyParts.push(
          `未精算${summary.unsettledIds.length}件を精算済みにしました\n${summary.transfers
            .map((tr) => `・${PARTY_LABELS[tr.from]} → ${PARTY_LABELS[tr.to]} ¥${tr.amount.toLocaleString('ja-JP')}`)
            .join('\n')}`,
        );
      }
    } else if (act.type === 'record_balance' && typeof act.amount === 'number' && act.amount >= 0) {
      const { data: hh } = await supabase
        .from('households')
        .select('shared_balance_snapshots')
        .eq('id', householdId)
        .single();
      const currentMonth = today.slice(0, 7);
      const existing = Array.isArray(hh?.shared_balance_snapshots) ? hh.shared_balance_snapshots : [];
      const nextSnaps = [
        {
          id: `snap-${Date.now()}`,
          month: currentMonth,
          balance: Math.round(act.amount),
          recordedAt: new Date().toISOString(),
          note: act.memo?.trim() || undefined,
        },
        ...existing.filter((s: { month?: string }) => s.month !== currentMonth),
      ];
      await supabase
        .from('households')
        .update({ shared_balance_snapshots: nextSnaps })
        .eq('id', householdId);
      mutated.add('finance');
      mutated.add('home');
      summaries.push(`共通残高 ¥${Math.round(act.amount).toLocaleString('ja-JP')}`);
      replyParts.push(`共通口座残高を記録しました: ¥${Math.round(act.amount).toLocaleString('ja-JP')}`);
    } else if (act.type === 'event' && act.title?.trim()) {
      const targetDate = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : today;
      const timeStr = act.start_time && /^\d{1,2}:\d{2}$/.test(act.start_time) ? act.start_time : '';
      const endStr = act.end_time && /^\d{1,2}:\d{2}$/.test(act.end_time) ? act.end_time : '';
      const rec =
        act.recurrence && ['none', 'weekly', 'monthly', 'yearly'].includes(act.recurrence)
          ? act.recurrence
          : 'none';
      await supabase.from('events').insert({
        household_id: householdId,
        title: act.title.trim(),
        owner_type: act.owner ?? 'both',
        created_by: userId,
        start_at: timeStr
          ? `${targetDate}T${timeStr.padStart(5, '0')}:00+09:00`
          : `${targetDate}T00:00:00+09:00`,
        end_at: timeStr && endStr ? `${targetDate}T${endStr.padStart(5, '0')}:00+09:00` : null,
        is_all_day: !timeStr,
        recurrence_rule: rec,
        memo: act.memo?.trim() || `${sourceLabel}より登録`,
        source: 'app',
        is_details_revealed: true,
      });
      mutated.add('calendar');
      mutated.add('home');
      summaries.push(`予定追加: ${targetDate} ${act.title.trim()}`);
      replyParts.push(`予定追加: ${targetDate} ${timeStr || '終日'} ${act.title.trim()}`);
    } else if (act.type === 'update_event' && act.keyword?.trim()) {
      const { data: found } = await supabase
        .from('events')
        .select('id, title, start_at, end_at, is_all_day')
        .eq('household_id', householdId)
        .ilike('title', `%${act.keyword.trim()}%`)
        .order('start_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (found) {
        const origDate = found.start_at.slice(0, 10);
        const origTime = found.is_all_day ? '' : found.start_at.slice(11, 16);
        const nextDate = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : origDate;
        const nextTime =
          act.start_time && /^\d{1,2}:\d{2}$/.test(act.start_time) ? act.start_time : origTime;
        const nextTitle = act.new_title?.trim() || found.title;
        await supabase
          .from('events')
          .update({
            title: nextTitle,
            start_at: nextTime
              ? `${nextDate}T${nextTime.padStart(5, '0')}:00+09:00`
              : `${nextDate}T00:00:00+09:00`,
            is_all_day: !nextTime,
          })
          .eq('id', found.id);
        mutated.add('calendar');
        mutated.add('home');
        summaries.push(`予定変更: ${nextTitle}`);
        replyParts.push(`予定を変更しました: ${nextDate} ${nextTime || '終日'} ${nextTitle}`);
      } else {
        replyParts.push(`「${act.keyword.trim()}」の予定が見つかりませんでした`);
      }
    } else if (act.type === 'delete_event' && act.keyword?.trim()) {
      const { data: found } = await supabase
        .from('events')
        .select('id, title')
        .eq('household_id', householdId)
        .ilike('title', `%${act.keyword.trim()}%`)
        .order('start_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (found) {
        await supabase.from('events').delete().eq('id', found.id);
        mutated.add('calendar');
        mutated.add('home');
        summaries.push(`予定削除: ${found.title}`);
        replyParts.push(`予定を削除しました: ${found.title}`);
      } else {
        replyParts.push(`「${act.keyword.trim()}」の予定が見つかりませんでした`);
      }
    } else if (act.type === 'feedback' && (act.title?.trim() || act.body?.trim())) {
      const rawText = options?.rawText ?? act.body ?? act.title ?? '';
      const fbTitle = (act.title?.trim() || rawText).slice(0, 120);
      const fbBody = (act.body?.trim() || rawText).trim();
      const fbCat =
        act.feedback_category === 'bug' || act.feedback_category === 'ui'
          ? act.feedback_category
          : 'feature';
      const ghToken = (
        Deno.env.get('GITHUB_ISSUE_TOKEN') ??
        Deno.env.get('GITHUB_TOKEN') ??
        ''
      ).trim();
      const ghRepo = (Deno.env.get('GITHUB_REPO') ?? 'u-tajima/futari-hub').trim();
      let issueNumber: number | null = null;
      let issueUrl: string | null = null;

      if (ghToken) {
        const ghRes = await fetch(`https://api.github.com/repos/${ghRepo}/issues`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ghToken}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'X-GitHub-Api-Version': '2022-11-28',
          },
          body: JSON.stringify({
            title: `[${fbCat === 'bug' ? 'Bug' : fbCat === 'ui' ? 'UI' : '要望'}] ${fbTitle}`,
            body: `${fbBody}\n\n---\n- 送信者: ${displayName}\n- 経由: ${sourceLabel}\n- 原文: ${rawText}`,
          }),
        });
        if (ghRes.ok) {
          const created = (await ghRes.json()) as { number?: number; html_url?: string };
          issueNumber = created.number ?? null;
          issueUrl = created.html_url ?? null;
        }
      }

      await supabase.from('feedback_requests').insert({
        household_id: householdId,
        user_id: userId,
        title: fbTitle,
        body: fbBody,
        category: fbCat,
        source: source === 'line' ? 'line' : 'app',
        github_issue_number: issueNumber,
        github_issue_url: issueUrl,
      });

      summaries.push(issueNumber ? `要望登録 (#${issueNumber})` : '要望メモ保存');
      replyParts.push(
        issueNumber
          ? `改修要望を GitHub Issue #${issueNumber} に登録しました: ${fbTitle}`
          : `改修要望を記録しました: ${fbTitle}`,
      );
    } else if (act.type === 'query') {
      if (act.target === 'today' || act.target === 'tomorrow') {
        const dKey = act.target === 'tomorrow' ? jstDateKey(1) : today;
        const labelHead = act.target === 'tomorrow' ? `明日 ${dKey}` : `今日 ${dKey}`;
        const [{ data: evs }, { data: shops }] = await Promise.all([
          supabase
            .from('events')
            .select('title, start_at, is_all_day')
            .eq('household_id', householdId)
            .gte('start_at', `${dKey}T00:00:00+09:00`)
            .lte('start_at', `${dKey}T23:59:59+09:00`)
            .order('start_at'),
          supabase
            .from('tasks')
            .select('title')
            .eq('household_id', householdId)
            .eq('list_type', 'shopping')
            .eq('is_completed', false),
        ]);
        const lines = [`【${labelHead}】`];
        if (evs?.length) {
          lines.push('■ 予定');
          for (const e of evs) {
            const t = e.is_all_day
              ? '終日'
              : new Date(e.start_at).toLocaleTimeString('ja-JP', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: 'Asia/Tokyo',
                });
            lines.push(`・${t} ${e.title}`);
          }
        } else {
          lines.push('■ 予定: なし');
        }
        if (act.target === 'today' && shops?.length) {
          lines.push('', '■ 買い物', ...shops.map((s) => `・${s.title}`));
        }
        if (options?.appUrl) lines.push('', options.appUrl);
        replyParts.push(lines.join('\n'));
      } else if (act.target === 'week') {
        const endKey = jstDateKey(6);
        const evs = await listHouseholdEvents(supabase, householdId, today, endKey);
        if (evs.length > 0) {
          const lines = ['【今週の予定】'];
          for (const e of evs) {
            const dt = new Date(e.start_at);
            const md = dt.toLocaleDateString('ja-JP', {
              month: 'numeric',
              day: 'numeric',
              timeZone: 'Asia/Tokyo',
            });
            const tm = e.is_all_day
              ? '終日'
              : dt.toLocaleTimeString('ja-JP', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: 'Asia/Tokyo',
                });
            lines.push(`・${md} ${tm} ${e.title}`);
          }
          replyParts.push(lines.join('\n'));
        } else {
          replyParts.push('今週の予定はありません');
        }
      } else if (act.target === 'shopping') {
        const shops = await listHouseholdTasks(supabase, householdId, 'shopping', false);
        replyParts.push(
          shops.length > 0
            ? `【買い物】\n${shops.map((s) => `・${s.title}`).join('\n')}`
            : '買い物リストは空です',
        );
      } else if (act.target === 'tasks') {
        const all = await listHouseholdTasks(supabase, householdId, 'all', false);
        const ts = all.filter((t) => t.list_type !== 'shopping');
        replyParts.push(
          ts.length > 0
            ? `【手続き・家事】\n${ts.map((t) => `・${t.title}${t.due_date ? `（${t.due_date}）` : ''}`).join('\n')}`
            : '未完了のタスクはありません',
        );
      } else if (act.target === 'settlement') {
        const fin = await getFinanceSummary(supabase, householdId);
        replyParts.push(
          fin.unsettledTransfers.length > 0
            ? `【未精算の立替】\n${fin.unsettledTransfers
                .map((tr) => `・${tr.from} → ${tr.to} ¥${tr.amountYen.toLocaleString('ja-JP')}`)
                .join('\n')}`
            : '未精算の立替はありません',
        );
      } else if (act.target === 'status') {
        const ov = await getHouseholdOverview(supabase, householdId);
        replyParts.push(
          ['【今日のステータス】', ...ov.statuses.map((s) => `・${s.name}: 夕飯${s.dinner} / ${s.returnTime}`)].join(
            '\n',
          ),
        );
      } else if (act.target === 'balance') {
        const fin = await getFinanceSummary(supabase, householdId);
        const snap = fin.latestSharedBalance as { month?: string; balance?: number } | null;
        replyParts.push(
          [
            '【家計サマリー】',
            `・今月の家計支出: ¥${fin.monthlyHouseExpenseYen.toLocaleString('ja-JP')}`,
            snap
              ? `・共通口座残高(${snap.month}): ¥${Number(snap.balance).toLocaleString('ja-JP')}`
              : '・共通口座残高: 未記録',
          ].join('\n'),
        );
      }
    }
  }

  return {
    replyParts,
    summaries,
    mutatedSections: [...mutated],
  };
}
