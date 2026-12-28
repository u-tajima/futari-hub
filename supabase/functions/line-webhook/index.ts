// Supabase Edge Function: line-webhook
// 高速正規表現（0円） → 最安無料枠AI (gemini-3.5-flash-lite) による全17種コマンドJSON変換
// でアプリの全機能をチャットから操作＋無料Reply APIで返信する。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

type PartyId = 'husband' | 'wife' | 'house';
const PARTY_LABELS: Record<PartyId, string> = { husband: '夫', wife: '妻', house: '家' };

interface ParsedAction {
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

const COMMAND_SCHEMA = {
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

function toPartyId(ch: string): PartyId | null {
  if (ch === '夫') return 'husband';
  if (ch === '妻') return 'wife';
  if (ch === '家') return 'house';
  return null;
}

function jstDateKey(offsetDays = 0): string {
  const dt = new Date(Date.now() + offsetDays * 86400_000);
  return dt.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
}

function addDaysToKey(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

async function verifySignature(body: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  const expected = btoa(String.fromCharCode(...new Uint8Array(sigBuf)));
  return expected === signature;
}

async function replyLine(replyToken: string, text: string, accessToken: string) {
  if (!accessToken) return;
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [{ type: 'text', text: text.slice(0, 4900) }],
    }),
  });
  if (!res.ok) {
    console.error(`[line-webhook] Reply API failed (${res.status}): ${await res.text()}`);
  }
}

async function parseWithGemini(
  text: string,
  senderRole: 'husband' | 'wife',
  apiKey: string,
  model: string,
): Promise<ParsedAction[]> {
  if (!apiKey || text.length > 400) return [];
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
      console.error(`[line-webhook] Gemini failed (${res.status}): ${await res.text()}`);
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

    const parsed = JSON.parse(rawJson) as { actions?: ParsedAction[] };
    return Array.isArray(parsed.actions) ? parsed.actions : [];
  } catch (err) {
    console.error('[line-webhook] Gemini parse error:', err);
    return [];
  }
}

function parseFastRegex(text: string, senderRole: 'husband' | 'wife', today: string): ParsedAction[] | 'help' {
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

  const dinnerMatch = text.match(/^(?:夕飯|夜ご飯|晩ご飯)[\s　]*(いる|要る|あり|必要|いらない|不要|なし)$/);
  if (dinnerMatch) {
    return [{ type: 'dinner', needed: ['いる', '要る', 'あり', '必要'].includes(dinnerMatch[1]) }];
  }

  const returnMatch = text.match(/^(?:帰宅|帰る)[\s　:：]+(.+)$/);
  if (returnMatch) return [{ type: 'return_time', time: returnMatch[1].trim().slice(0, 24) }];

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

function computeTransfers(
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

Deno.serve(async (req) => {
  const accessToken = (Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') ?? '').trim();
  const channelSecret = (Deno.env.get('LINE_MESSAGING_CHANNEL_SECRET') ?? '').trim();
  const geminiApiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  const geminiModel = (Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite').trim();

  if (req.method !== 'POST') {
    let botApiStatus = 0;
    let botDisplayName: string | null = null;
    if (accessToken) {
      const botRes = await fetch('https://api.line.me/v2/bot/info', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      botApiStatus = botRes.status;
      if (botRes.ok) {
        const info = (await botRes.json()) as { displayName?: string };
        botDisplayName = info.displayName ?? null;
      }
    }
    return new Response(
      JSON.stringify({
        ok: true,
        hasAccessToken: accessToken.length > 0,
        hasChannelSecret: channelSecret.length > 0,
        hasGeminiKey: geminiApiKey.length > 0,
        geminiModel,
        botApiStatus,
        botDisplayName,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const rawBody = await req.text();
  if (channelSecret) {
    const valid = await verifySignature(rawBody, req.headers.get('x-line-signature'), channelSecret);
    if (!valid) return new Response('Invalid signature', { status: 401 });
  }

  const appUrl = Deno.env.get('LINE_APP_URL') || 'https://liff.line.me/2013448328-s2zSkKNM';
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  );

  const payload = JSON.parse(rawBody) as {
    events?: Array<{
      type: string;
      replyToken?: string;
      source?: { type: string; userId?: string; groupId?: string; roomId?: string };
      message?: { type: string; text?: string };
    }>;
  };

  for (const ev of payload.events ?? []) {
    if (ev.type !== 'message' || ev.message?.type !== 'text' || !ev.message.text) continue;
    const text = ev.message.text.trim();
    const replyToken = ev.replyToken;
    const groupId = ev.source?.groupId ?? ev.source?.roomId ?? null;
    const lineUserId = ev.source?.userId ?? null;
    const isGroup = Boolean(groupId);

    // 1. グループ連携
    const linkMatch = text.match(/^連携[\s　:：]*([A-Za-z0-9-]{4,20})$/);
    if (linkMatch) {
      if (!groupId) {
        if (replyToken) {
          await replyLine(
            replyToken,
            '夫婦＋このボットのLINEグループに招待してから「連携 招待コード」と送ってください。',
            accessToken,
          );
        }
        continue;
      }
      const code = linkMatch[1].toUpperCase();
      const { data: hh } = await supabase
        .from('households')
        .update({ line_group_id: groupId })
        .eq('invite_code', code)
        .select('id, name')
        .maybeSingle();

      if (replyToken) {
        await replyLine(
          replyToken,
          hh
            ? `「${hh.name}」とこのトークを連携しました！\nこれから通知はこのチャットに届きます。普通の文章で予定・家計・タスクを操作できます。\n${appUrl}`
            : `招待コード「${code}」が見つかりませんでした。アプリの設定画面で招待コードを確認してください。`,
          accessToken,
        );
      }
      continue;
    }

    // 2. 世帯 & ユーザー特定
    let householdId: string | null = null;
    let senderUser: { id: string; display_name: string; party_role: 'husband' | 'wife' } | null = null;

    if (groupId) {
      const { data: hh } = await supabase
        .from('households')
        .select('id')
        .eq('line_group_id', groupId)
        .maybeSingle();
      householdId = hh?.id ?? null;
    }

    if (lineUserId) {
      const { data: u } = await supabase
        .from('users')
        .select('id, household_id, display_name, party_role')
        .eq('line_user_id', lineUserId)
        .maybeSingle();
      if (u) {
        senderUser = {
          id: u.id,
          display_name: u.display_name,
          party_role: u.party_role === 'wife' ? 'wife' : 'husband',
        };
        if (!householdId && u.household_id) householdId = u.household_id;
      }
    }

    if (!householdId) {
      if (!isGroup && replyToken) {
        await replyLine(replyToken, `まずはアプリを開いてグループを作成・参加してください。\n${appUrl}`, accessToken);
      }
      continue;
    }

    const { data: hhMembers } = await supabase
      .from('users')
      .select('id, display_name, party_role')
      .eq('household_id', householdId);

    const resolveAssigneeId = (role?: 'husband' | 'wife' | 'none') => {
      if (!role || role === 'none') return null;
      return (hhMembers ?? []).find((m) => m.party_role === role)?.id ?? null;
    };

    const senderName = senderUser?.display_name ?? 'メンバー';
    const senderRole = senderUser?.party_role ?? 'husband';
    const today = jstDateKey(0);

    const fast = parseFastRegex(text, senderRole, today);
    const replyParts: string[] = [];
    const summaries: string[] = [];

    if (fast === 'help') {
      replyParts.push(
        [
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
          '',
          `アプリ: ${appUrl}`,
        ].join('\n'),
      );
    } else {
      const actions =
        fast.length > 0 ? fast : await parseWithGemini(text, senderRole, geminiApiKey, geminiModel);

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
                  completed_by: senderUser?.id ?? null,
                  completed_at: new Date().toISOString(),
                })
                .eq('id', found.id);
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
                .update({
                  completed_by: senderUser?.id ?? null,
                  completed_at: nowIso,
                  due_date: nextDue,
                })
                .eq('id', found.id);
              summaries.push(`家事完了: ${found.title}`);
              replyParts.push(`「${found.title}」を完了（次回 ${nextDue}）`);
            } else {
              await supabase
                .from('tasks')
                .update({
                  is_completed: true,
                  completed_by: senderUser?.id ?? null,
                  completed_at: nowIso,
                })
                .eq('id', found.id);
              summaries.push(`タスク完了: ${found.title}`);
              replyParts.push(`タスク完了: ${found.title}`);
            }
          } else {
            replyParts.push(`「${kw}」に該当する未完了タスクは見つかりませんでした`);
          }
        } else if (act.type === 'dinner' && senderUser && (typeof act.needed === 'boolean' || act.clear)) {
          const val = act.clear ? null : (act.needed ?? null);
          await supabase.from('daily_statuses').upsert(
            {
              household_id: householdId,
              user_id: senderUser.id,
              target_date: today,
              dinner_needed: val,
            },
            { onConflict: 'user_id,target_date' },
          );
          const label = val === true ? 'いる' : val === false ? '不要' : '未定';
          summaries.push(`${senderName}: 夕飯${label}`);
          replyParts.push(`${senderName}の夕飯: ${label}`);
        } else if (act.type === 'return_time' && senderUser && (act.time?.trim() || act.clear)) {
          const val = act.clear ? null : act.time!.trim().slice(0, 24);
          await supabase.from('daily_statuses').upsert(
            {
              household_id: householdId,
              user_id: senderUser.id,
              target_date: today,
              return_time: val,
            },
            { onConflict: 'user_id,target_date' },
          );
          summaries.push(`${senderName}: 帰宅 ${val ?? '未定'}`);
          replyParts.push(`${senderName}の帰宅予定: ${val ?? '未定'}`);
        } else if (act.type === 'expense' && act.amount && act.amount > 0) {
          const payer: PartyId = act.payer ?? senderRole;
          const bearer: PartyId = act.bearer ?? 'house';
          const amount = Math.round(act.amount);
          const merchant = act.merchant?.trim() || 'チャット記録';
          const txDate = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : today;
          await supabase.from('transactions').insert({
            household_id: householdId,
            date: txDate,
            amount,
            merchant_name: merchant,
            category: act.category || '未分類',
            memo: act.memo?.trim() || 'LINEチャットより登録',
            payer_party: payer,
            bearer_party: bearer,
            payer_type: payer === 'house' ? 'shared_account' : 'user',
            paid_by: payer === 'house' ? null : (senderUser?.id ?? null),
            split_ratio_me: 50,
            is_settled: payer === bearer,
            source: 'manual',
            status: 'confirmed',
          });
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
              note: act.memo?.trim() || 'チャットより一括精算',
              settled_at: nowIso,
            });
            summaries.push(`一括精算完了 (${summary.unsettledIds.length}件)`);
            replyParts.push(
              `未精算${summary.unsettledIds.length}件を精算済みにしました\n${summary.transfers
                .map((tr) => `・${PARTY_LABELS[tr.from]} → ${PARTY_LABELS[tr.to]} ¥${tr.amount.toLocaleString('ja-JP')}`)
                .join('\n')}`,
            );
          }
        } else if (act.type === 'record_balance' && act.amount && act.amount >= 0) {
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
            created_by: senderUser?.id ?? null,
            start_at: timeStr
              ? `${targetDate}T${timeStr.padStart(5, '0')}:00+09:00`
              : `${targetDate}T00:00:00+09:00`,
            end_at: timeStr && endStr ? `${targetDate}T${endStr.padStart(5, '0')}:00+09:00` : null,
            is_all_day: !timeStr,
            recurrence_rule: rec,
            memo: act.memo?.trim() || 'LINEチャットより登録',
            source: 'app',
            is_details_revealed: true,
          });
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
            summaries.push(`予定削除: ${found.title}`);
            replyParts.push(`予定を削除しました: ${found.title}`);
          } else {
            replyParts.push(`「${act.keyword.trim()}」の予定が見つかりませんでした`);
          }
        } else if (act.type === 'feedback' && (act.title?.trim() || act.body?.trim())) {
          const fbTitle = (act.title?.trim() || text).slice(0, 120);
          const fbBody = (act.body?.trim() || text).trim();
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
                body: `${fbBody}\n\n---\n- 送信者: ${senderName}\n- 経由: LINEチャット\n- 原文: ${text}`,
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
            user_id: senderUser?.id ?? null,
            title: fbTitle,
            body: fbBody,
            category: fbCat,
            source: 'line',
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
                .select('title, start_at, is_all_day, source, is_details_revealed')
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
                const lbl = e.title;
                lines.push(`・${t} ${lbl}`);
              }
            } else {
              lines.push('■ 予定: なし');
            }
            if (act.target === 'today' && shops?.length) {
              lines.push('', '■ 買い物', ...shops.map((s) => `・${s.title}`));
            }
            lines.push('', appUrl);
            replyParts.push(lines.join('\n'));
          } else if (act.target === 'week') {
            const endKey = jstDateKey(6);
            const { data: evs } = await supabase
              .from('events')
              .select('title, start_at, is_all_day, source, is_details_revealed')
              .eq('household_id', householdId)
              .gte('start_at', `${today}T00:00:00+09:00`)
              .lte('start_at', `${endKey}T23:59:59+09:00`)
              .order('start_at');
            if (evs?.length) {
              const lines = ['【今週の予定】'];
              for (const e of evs) {
                const dt = new Date(e.start_at);
                const md = dt.toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Tokyo' });
                const tm = e.is_all_day
                  ? '終日'
                  : dt.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' });
                const lbl = e.title;
                lines.push(`・${md} ${tm} ${lbl}`);
              }
              replyParts.push(lines.join('\n'));
            } else {
              replyParts.push('今週の予定はありません');
            }
          } else if (act.target === 'shopping') {
            const { data: shops } = await supabase
              .from('tasks')
              .select('title')
              .eq('household_id', householdId)
              .eq('list_type', 'shopping')
              .eq('is_completed', false);
            replyParts.push(
              shops?.length ? `【買い物】\n${shops.map((s) => `・${s.title}`).join('\n')}` : '買い物リストは空です',
            );
          } else if (act.target === 'tasks') {
            const { data: ts } = await supabase
              .from('tasks')
              .select('title, list_type, due_date')
              .eq('household_id', householdId)
              .neq('list_type', 'shopping')
              .eq('is_completed', false)
              .order('due_date', { ascending: true });
            replyParts.push(
              ts?.length
                ? `【手続き・家事】\n${ts.map((t) => `・${t.title}${t.due_date ? `（${t.due_date}）` : ''}`).join('\n')}`
                : '未完了のタスクはありません',
            );
          } else if (act.target === 'settlement') {
            const { data: txs } = await supabase
              .from('transactions')
              .select('id, amount, payer_party, bearer_party, is_settled')
              .eq('household_id', householdId)
              .eq('is_settled', false);
            const { transfers } = computeTransfers(
              (txs ?? []) as { id: string; amount: number; payer_party: PartyId; bearer_party: PartyId; is_settled: boolean }[],
            );
            replyParts.push(
              transfers.length > 0
                ? `【未精算の立替】\n${transfers
                    .map((tr) => `・${PARTY_LABELS[tr.from]} → ${PARTY_LABELS[tr.to]} ¥${tr.amount.toLocaleString('ja-JP')}`)
                    .join('\n')}`
                : '未精算の立替はありません',
            );
          } else if (act.target === 'status') {
            const { data: sts } = await supabase
              .from('daily_statuses')
              .select('user_id, dinner_needed, return_time')
              .eq('household_id', householdId)
              .eq('target_date', today);
            const lines = ['【今日のステータス】'];
            for (const m of hhMembers ?? []) {
              const st = (sts ?? []).find((s) => s.user_id === m.id);
              const d = st?.dinner_needed === true ? '夕飯いる' : st?.dinner_needed === false ? '夕飯不要' : '夕飯未定';
              const r = st?.return_time || '帰宅未定';
              lines.push(`・${m.display_name}: ${d} / ${r}`);
            }
            replyParts.push(lines.join('\n'));
          } else if (act.target === 'balance') {
            const monthPrefix = today.slice(0, 7);
            const [{ data: hh }, { data: txs }] = await Promise.all([
              supabase.from('households').select('shared_balance_snapshots').eq('id', householdId).single(),
              supabase
                .from('transactions')
                .select('amount, bearer_party')
                .eq('household_id', householdId)
                .gte('date', `${monthPrefix}-01`),
            ]);
            const snap = Array.isArray(hh?.shared_balance_snapshots) ? hh.shared_balance_snapshots[0] : null;
            const houseTotal = (txs ?? [])
              .filter((t) => t.bearer_party === 'house')
              .reduce((sum, t) => sum + Number(t.amount || 0), 0);
            replyParts.push(
              [
                '【家計サマリー】',
                `・今月の家計支出: ¥${houseTotal.toLocaleString('ja-JP')}`,
                snap ? `・共通口座残高(${snap.month}): ¥${Number(snap.balance).toLocaleString('ja-JP')}` : '・共通口座残高: 未記録',
              ].join('\n'),
            );
          }
        }
      }
    }

    const actionSummary = summaries.length > 0 ? summaries.join(' / ') : null;
    const replyText = replyParts.length > 0 ? replyParts.join('\n') : null;

    await supabase.from('chat_messages').insert({
      household_id: householdId,
      sender_user_id: senderUser?.id ?? null,
      sender_name: senderName,
      sender_type: 'user',
      body: text,
      action_summary: actionSummary,
      source: 'line',
    });

    if (replyText) {
      await supabase.from('chat_messages').insert({
        household_id: householdId,
        sender_user_id: null,
        sender_name: 'Futari Bot',
        sender_type: 'bot',
        body: replyText,
        action_summary: actionSummary,
        source: 'line',
      });
      if (replyToken) {
        await replyLine(replyToken, replyText, accessToken);
      }
    }
  }

  return new Response('OK', { status: 200 });
});
