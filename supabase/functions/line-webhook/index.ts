// Supabase Edge Function: line-webhook
// LINE公式アカウントからのWebhookを受信し、
// 1. 高速正規表現（0円） → 2. 最安AIモデル (gemini-3.5-flash-lite) による自由文→指定フォーマット変換
// でアプリを直接操作＋無料Reply APIで返信する。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

type PartyId = 'husband' | 'wife' | 'house';
const PARTY_LABELS: Record<PartyId, string> = { husband: '夫', wife: '妻', house: '家' };

interface ParsedAction {
  type: 'buy' | 'bought' | 'dinner' | 'return_time' | 'expense' | 'event' | 'query';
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
  title?: string;
  owner?: 'me' | 'partner' | 'both';
  target?: 'today' | 'shopping' | 'settlement';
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
            enum: ['buy', 'bought', 'dinner', 'return_time', 'expense', 'event', 'query'],
          },
          items: { type: 'array', items: { type: 'string' } },
          keyword: { type: 'string' },
          needed: { type: 'boolean' },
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
          title: { type: 'string' },
          owner: { type: 'string', enum: ['me', 'partner', 'both'] },
          target: { type: 'string', enum: ['today', 'shopping', 'settlement'] },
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
  if (!accessToken) {
    console.error('[line-webhook] LINE_CHANNEL_ACCESS_TOKEN is empty');
    return;
  }
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [{ type: 'text', text }],
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    console.error(`[line-webhook] Reply API failed (${res.status}): ${errText}`);
  }
}

async function parseWithGemini(
  text: string,
  senderRole: 'husband' | 'wife',
  apiKey: string,
  model: string,
): Promise<ParsedAction[]> {
  if (!apiKey || text.length > 300) return [];
  const now = new Date();
  const todayJst = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
  const weekdayJa = now.toLocaleDateString('ja-JP', { weekday: 'short', timeZone: 'Asia/Tokyo' });

  const systemInstruction = [
    'あなたは夫婦向け情報共有アプリのコマンド変換器です。自然文をアプリ操作JSONに変換します。',
    `基準日(JST): ${todayJst} (${weekdayJa}曜日)`,
    `発言者の役割: ${senderRole} (husband=夫, wife=妻)`,
    '- 1メッセージに複数指示があれば actions にすべて入れる。',
    '- 買い物依頼・追加 → type="buy", items=[...]',
    '- 購入済み報告 → type="bought", keyword="..."',
    '- 今日の夕飯要否 → type="dinner", needed=true/false',
    '- 帰宅時間連絡 → type="return_time", time="..."',
    '- 支出・立替報告 → type="expense", payer(既定は発言者), bearer(既定は"house"), amount(円), merchant, category',
    '- 予定登録 → type="event", date("YYYY-MM-DD"), start_time("HH:MM"または""), title, owner(既定は"both")',
    '- 確認質問（今日の予定/買い物リスト/精算額）→ type="query", target="today"|"shopping"|"settlement"',
    '- 雑談・挨拶・相槌など明確な操作意図がない場合は必ず {"actions": []} を返す。',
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
  if (text === '買い物') return [{ type: 'query', target: 'shopping' }];
  if (text === '精算') return [{ type: 'query', target: 'settlement' }];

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
  if (returnMatch) {
    return [{ type: 'return_time', time: returnMatch[1].trim().slice(0, 24) }];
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

function formatSettlementLines(
  txs: { amount: number; payer_party: PartyId; bearer_party: PartyId; is_settled: boolean }[],
): string[] {
  const pairs: [PartyId, PartyId][] = [
    ['house', 'husband'],
    ['house', 'wife'],
    ['wife', 'husband'],
  ];
  const map = new Map<string, number>();

  for (const tx of txs) {
    if (tx.is_settled || tx.payer_party === tx.bearer_party) continue;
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

  const lines: string[] = [];
  for (const [a, b] of pairs) {
    const net = Math.round(map.get(`${a}->${b}`) ?? 0);
    if (net > 0) lines.push(`・${PARTY_LABELS[a]} → ${PARTY_LABELS[b]} ¥${net.toLocaleString('ja-JP')}`);
    else if (net < 0)
      lines.push(`・${PARTY_LABELS[b]} → ${PARTY_LABELS[a]} ¥${Math.abs(net).toLocaleString('ja-JP')}`);
  }
  return lines;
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
            ? `「${hh.name}」とこのトークを連携しました！\nこれから通知はこのチャットに届きます。普通の文章で買い物や予定・立替も登録できます。\n${appUrl}`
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
        await replyLine(
          replyToken,
          `まずはアプリを開いてグループを作成・参加してください。\n${appUrl}`,
          accessToken,
        );
      }
      continue;
    }

    const senderName = senderUser?.display_name ?? 'メンバー';
    const senderRole = senderUser?.party_role ?? 'husband';
    const today = jstDateKey(0);

    // 3. 高速正規表現 → ヒットしなければ最安 Gemini モデルで自由文をコマンドJSON化
    const fast = parseFastRegex(text, senderRole, today);
    let replyParts: string[] = [];
    let summaries: string[] = [];

    if (fast === 'help') {
      replyParts.push(
        [
          '【チャット操作】普通の文章でもOK！',
          '例:',
          '・「帰りに牛乳と卵買ってきて」',
          '・「残業だから夕飯いらない、21時頃帰る」',
          '・「ドラッグストアで3600円立て替えた」',
          '・「明日の19時に渋谷でディナー予約した」',
          '・「今日」「買い物」「精算」',
          '',
          `アプリを開く: ${appUrl}`,
        ].join('\n'),
      );
    } else {
      const actions =
        fast.length > 0
          ? fast
          : await parseWithGemini(text, senderRole, geminiApiKey, geminiModel);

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
        } else if (act.type === 'bought' && act.keyword?.trim()) {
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
            await supabase
              .from('tasks')
              .update({
                is_completed: true,
                completed_by: senderUser?.id ?? null,
                completed_at: new Date().toISOString(),
              })
              .eq('id', found.id);
            summaries.push(`買い物完了: ${found.title}`);
            replyParts.push(`購入済みにしました: ${found.title}`);
          } else {
            replyParts.push(`「${kw}」は買い物リストに見つかりませんでした`);
          }
        } else if (act.type === 'dinner' && typeof act.needed === 'boolean' && senderUser) {
          await supabase.from('daily_statuses').upsert(
            {
              household_id: householdId,
              user_id: senderUser.id,
              target_date: today,
              dinner_needed: act.needed,
            },
            { onConflict: 'user_id,target_date' },
          );
          summaries.push(`${senderName}: 夕飯${act.needed ? 'いる' : '不要'}`);
          replyParts.push(`${senderName}の夕飯: ${act.needed ? 'いる' : '不要'}`);
        } else if (act.type === 'return_time' && act.time?.trim() && senderUser) {
          const val = act.time.trim().slice(0, 24);
          await supabase.from('daily_statuses').upsert(
            {
              household_id: householdId,
              user_id: senderUser.id,
              target_date: today,
              return_time: val,
            },
            { onConflict: 'user_id,target_date' },
          );
          summaries.push(`${senderName}: 帰宅 ${val}`);
          replyParts.push(`${senderName}の帰宅予定: ${val}`);
        } else if (act.type === 'expense' && act.amount && act.amount > 0) {
          const payer: PartyId = act.payer ?? senderRole;
          const bearer: PartyId = act.bearer ?? 'house';
          const amount = Math.round(act.amount);
          const merchant = act.merchant?.trim() || 'チャット記録';
          await supabase.from('transactions').insert({
            household_id: householdId,
            date: today,
            amount,
            merchant_name: merchant,
            category: act.category || '未分類',
            memo: 'LINEチャットより登録',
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
            `家計記録: ${PARTY_LABELS[payer]}→${PARTY_LABELS[bearer]} ¥${amount.toLocaleString('ja-JP')}（${merchant}）`,
          );
        } else if (act.type === 'event' && act.title?.trim()) {
          const targetDate = act.date && /^\d{4}-\d{2}-\d{2}$/.test(act.date) ? act.date : today;
          const timeStr = act.start_time && /^\d{1,2}:\d{2}$/.test(act.start_time) ? act.start_time : '';
          await supabase.from('events').insert({
            household_id: householdId,
            title: act.title.trim(),
            owner_type: act.owner ?? 'both',
            created_by: senderUser?.id ?? null,
            start_at: timeStr
              ? `${targetDate}T${timeStr.padStart(5, '0')}:00+09:00`
              : `${targetDate}T00:00:00+09:00`,
            end_at: null,
            is_all_day: !timeStr,
            recurrence_rule: 'none',
            memo: 'LINEチャットより登録',
            source: 'app',
            is_details_revealed: true,
          });
          summaries.push(`予定追加: ${targetDate} ${act.title.trim()}`);
          replyParts.push(`予定追加: ${targetDate} ${timeStr || '終日'} ${act.title.trim()}`);
        } else if (act.type === 'query') {
          if (act.target === 'today') {
            const [{ data: evs }, { data: shops }] = await Promise.all([
              supabase
                .from('events')
                .select('title, start_at, is_all_day, source, is_details_revealed')
                .eq('household_id', householdId)
                .gte('start_at', `${today}T00:00:00+09:00`)
                .lte('start_at', `${today}T23:59:59+09:00`)
                .order('start_at'),
              supabase
                .from('tasks')
                .select('title')
                .eq('household_id', householdId)
                .eq('list_type', 'shopping')
                .eq('is_completed', false),
            ]);
            const lines = [`【今日 ${today}】`];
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
                const label = e.source === 'google' && !e.is_details_revealed ? 'Googleの予定' : e.title;
                lines.push(`・${t} ${label}`);
              }
            } else {
              lines.push('■ 予定: なし');
            }
            if (shops?.length) lines.push('', '■ 買い物', ...shops.map((s) => `・${s.title}`));
            lines.push('', appUrl);
            replyParts.push(lines.join('\n'));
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
          } else if (act.target === 'settlement') {
            const { data: txs } = await supabase
              .from('transactions')
              .select('amount, payer_party, bearer_party, is_settled')
              .eq('household_id', householdId)
              .eq('is_settled', false);
            const lines = formatSettlementLines(
              (txs ?? []) as { amount: number; payer_party: PartyId; bearer_party: PartyId; is_settled: boolean }[],
            );
            replyParts.push(lines.length > 0 ? `【未精算の立替】\n${lines.join('\n')}` : '未精算の立替はありません');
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
