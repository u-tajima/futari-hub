// Supabase Edge Function: line-webhook
// LINE公式アカウント（Messaging API）からのWebhookを受信し、
// チャットメッセージからアプリを直接操作＋無料Reply APIで返信する。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

type PartyId = 'husband' | 'wife' | 'house';
const PARTY_LABELS: Record<PartyId, string> = { husband: '夫', wife: '妻', house: '家' };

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
    console.error('[line-webhook] LINE_CHANNEL_ACCESS_TOKEN is empty; cannot send LINE reply');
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
  } else {
    console.log('[line-webhook] Reply API succeeded (200)');
  }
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

  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({
        ok: true,
        hasAccessToken: accessToken.length > 0,
        hasChannelSecret: channelSecret.length > 0,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const rawBody = await req.text();
  if (channelSecret) {
    const valid = await verifySignature(rawBody, req.headers.get('x-line-signature'), channelSecret);
    if (!valid) {
      console.error('[line-webhook] Invalid X-Line-Signature');
      return new Response('Invalid signature', { status: 401 });
    }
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

    console.log(`[line-webhook] received text="${text}" isGroup=${isGroup} hasToken=${accessToken.length > 0}`);

    // 1. グループ連携コマンド: 連携 FTR-XXXX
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
            ? `「${hh.name}」とこのトークを連携しました！\nこれから通知はこのチャットに届きます。「ヘルプ」で操作一覧が見られます。\n${appUrl}`
            : `招待コード「${code}」が見つかりませんでした。アプリの設定画面で招待コードを確認してください。`,
          accessToken,
        );
      }
      continue;
    }

    // 2. 世帯 & 送信ユーザーを特定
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
          `まずはアプリを開いてグループを作成・参加してください。\n${appUrl}\n\nグループトークで使う場合は、グループに招待して「連携 招待コード」と送ってください。`,
          accessToken,
        );
      }
      continue;
    }

    const senderName = senderUser?.display_name ?? 'メンバー';
    const today = jstDateKey(0);
    let replyText: string | null = null;
    let actionSummary: string | null = null;

    // 3. コマンド解析（自然な表記揺れも吸収）
    if (/^(ヘルプ|help|\?|？|使い方|コマンド)$/i.test(text)) {
      replyText = [
        '【チャット操作コマンド】',
        '・買 牛乳、卵（買い物追加）',
        '・買った 牛乳（買い物完了）',
        '・夕飯 いる / いらない',
        '・帰宅 19:30',
        '・立替 3600 ドラッグストア',
        '・立替 夫→妻 1200 ランチ',
        '・予定 明日 19:00 ディナー',
        '・今日 / 買い物 / 精算',
        '',
        `アプリを開く: ${appUrl}`,
      ].join('\n');
    }

    // 買い物追加: 「買 牛乳」「買う 牛乳」「買い物 牛乳」「牛乳 買う」
    const buyPrefixMatch = text.match(/^(?:買|買う|買い物)[\s　:：]+(.+)$/s);
    const buySuffixMatch = !buyPrefixMatch ? text.match(/^(.+?)[\s　]*(?:を買う|買う|買って)$/) : null;
    const buyRaw = buyPrefixMatch?.[1] ?? buySuffixMatch?.[1] ?? null;
    if (!replyText && buyRaw) {
      const items = buyRaw
        .split(/[、,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0) {
        await supabase.from('tasks').insert(
          items.map((title) => ({
            household_id: householdId,
            list_type: 'shopping',
            title,
            is_completed: false,
            recurrence_rule: 'none',
            subtasks: [],
          })),
        );
        actionSummary = `買い物追加: ${items.join('、')}`;
        replyText = `買い物リストに追加しました\n・${items.join('\n・')}`;
      }
    }

    // 買い物完了: 「買った 牛乳」「牛乳 買った」
    const boughtPrefix = text.match(/^買った[\s　:：]+(.+)$/);
    const boughtSuffix = !boughtPrefix ? text.match(/^(.+?)[\s　]*(?:を買った|買った)$/) : null;
    const boughtKeyword = (boughtPrefix?.[1] ?? boughtSuffix?.[1] ?? '').trim();
    if (!replyText && boughtKeyword) {
      const { data: found } = await supabase
        .from('tasks')
        .select('id, title')
        .eq('household_id', householdId)
        .eq('list_type', 'shopping')
        .eq('is_completed', false)
        .ilike('title', `%${boughtKeyword}%`)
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
        actionSummary = `買い物完了: ${found.title}`;
        replyText = `「${found.title}」を購入済みにしました`;
      } else {
        replyText = `「${boughtKeyword}」は未購入リストに見つかりませんでした`;
      }
    }

    // 夕飯ステータス
    const dinnerMatch = text.match(/^(?:夕飯|夜ご飯|晩ご飯)[\s　]*(いる|要る|あり|必要|いらない|不要|なし)$/);
    if (!replyText && dinnerMatch && senderUser) {
      const needed = ['いる', '要る', 'あり', '必要'].includes(dinnerMatch[1]);
      await supabase.from('daily_statuses').upsert(
        {
          household_id: householdId,
          user_id: senderUser.id,
          target_date: today,
          dinner_needed: needed,
        },
        { onConflict: 'user_id,target_date' },
      );
      actionSummary = `${senderName}: 夕飯${needed ? 'いる' : '不要'}`;
      replyText = `${senderName}さんの今日の夕飯を「${needed ? 'いる' : '不要'}」に更新しました`;
    }

    // 帰宅予定
    const returnMatch = text.match(/^(?:帰宅|帰る)[\s　:：]+(.+)$/);
    if (!replyText && returnMatch && senderUser) {
      const timeVal = returnMatch[1].trim().slice(0, 24);
      await supabase.from('daily_statuses').upsert(
        {
          household_id: householdId,
          user_id: senderUser.id,
          target_date: today,
          return_time: timeVal,
        },
        { onConflict: 'user_id,target_date' },
      );
      actionSummary = `${senderName}: 帰宅 ${timeVal}`;
      replyText = `${senderName}さんの帰宅予定を「${timeVal}」に更新しました`;
    }

    // 立替記録: 立替 [夫→家] 3600 ドラッグストア
    const advMatch = text.match(
      /^(?:立替|たてかえ|建て替え|支出)[\s　]+(?:([夫妻家])[→\->ー]([夫妻家])[\s　]+)?([0-9,]+)円?(?:[\s　]+(.+))?$/,
    );
    if (!replyText && advMatch) {
      const payer: PartyId = advMatch[1]
        ? (toPartyId(advMatch[1]) ?? 'husband')
        : (senderUser?.party_role ?? 'husband');
      const bearer: PartyId = advMatch[2] ? (toPartyId(advMatch[2]) ?? 'house') : 'house';
      const amount = Number(advMatch[3].replace(/,/g, ''));
      const merchant = advMatch[4]?.trim() || 'チャット記録';
      if (Number.isFinite(amount) && amount > 0) {
        await supabase.from('transactions').insert({
          household_id: householdId,
          date: today,
          amount: Math.round(amount),
          merchant_name: merchant,
          category: '未分類',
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
        actionSummary = `立替 ${PARTY_LABELS[payer]}→${PARTY_LABELS[bearer]} ¥${amount.toLocaleString('ja-JP')} (${merchant})`;
        replyText = `記録しました\n${PARTY_LABELS[payer]} → ${PARTY_LABELS[bearer]} / ¥${amount.toLocaleString('ja-JP')}（${merchant}）`;
      }
    }

    // 予定追加
    const evMatch = text.match(
      /^予定[\s　]+(今日|明日|\d{1,2}\/\d{1,2})(?:[\s　]+(\d{1,2}:\d{2}))?[\s　]+(.+)$/,
    );
    if (!replyText && evMatch) {
      let targetDate = today;
      if (evMatch[1] === '明日') {
        targetDate = jstDateKey(1);
      } else if (evMatch[1].includes('/')) {
        const [m, d] = evMatch[1].split('/').map((n) => n.padStart(2, '0'));
        targetDate = `${today.slice(0, 4)}-${m}-${d}`;
      }
      const timeStr = evMatch[2];
      const title = evMatch[3].trim();
      const startAt = timeStr
        ? `${targetDate}T${timeStr.padStart(5, '0')}:00+09:00`
        : `${targetDate}T00:00:00+09:00`;

      await supabase.from('events').insert({
        household_id: householdId,
        title,
        owner_type: 'both',
        created_by: senderUser?.id ?? null,
        start_at: startAt,
        end_at: null,
        is_all_day: !timeStr,
        recurrence_rule: 'none',
        memo: 'LINEチャットより登録',
        source: 'app',
        is_details_revealed: true,
      });
      actionSummary = `予定追加: ${targetDate} ${timeStr ?? '終日'} ${title}`;
      replyText = `予定を追加しました\n${targetDate} ${timeStr ?? '終日'} ${title}`;
    }

    // 照会: 今日 / 買い物 / 精算
    if (!replyText && text === '今日') {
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
      if (shops?.length) {
        lines.push('', '■ 買い物', ...shops.map((s) => `・${s.title}`));
      }
      lines.push('', appUrl);
      replyText = lines.join('\n');
    }

    if (!replyText && text === '買い物') {
      const { data: shops } = await supabase
        .from('tasks')
        .select('title')
        .eq('household_id', householdId)
        .eq('list_type', 'shopping')
        .eq('is_completed', false);
      replyText = shops?.length
        ? `【買い物リスト】\n${shops.map((s) => `・${s.title}`).join('\n')}`
        : '買い物リストは空です';
    }

    if (!replyText && text === '精算') {
      const { data: txs } = await supabase
        .from('transactions')
        .select('amount, payer_party, bearer_party, is_settled')
        .eq('household_id', householdId)
        .eq('is_settled', false);
      const lines = formatSettlementLines(
        (txs ?? []) as { amount: number; payer_party: PartyId; bearer_party: PartyId; is_settled: boolean }[],
      );
      replyText = lines.length > 0 ? `【未精算の立替】\n${lines.join('\n')}` : '未精算の立替はありません';
    }

    // 4. アプリ内チャットログへ保存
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
