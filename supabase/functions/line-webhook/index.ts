// Supabase Edge Function: line-webhook
// 薄い LINE トーク窓口アダプタ。
// 署名検証・世帯解決だけを担当し、実処理はすべて _shared/householdDomain.ts の共通ドメイン層へ委譲する。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import {
  buildHelpMessage,
  executeDomainActions,
  jstDateKey,
  parseFastRegex,
  parseWithGemini,
  type HouseholdActor,
} from '../_shared/householdDomain.ts';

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

    // 1. グループ連携コマンド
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

    // 2. 世帯 & ユーザー解決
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

    const actor: HouseholdActor = {
      householdId,
      userId: senderUser?.id ?? null,
      displayName: senderUser?.display_name ?? 'メンバー',
      partyRole: senderUser?.party_role ?? 'husband',
      source: 'line',
    };

    // 3. 共通ドメイン層で解析・実行
    const today = jstDateKey(0);
    const fast = parseFastRegex(text, actor.partyRole, today);
    let replyText: string | null = null;
    let actionSummary: string | null = null;

    if (fast === 'help') {
      replyText = buildHelpMessage(appUrl);
    } else {
      const actions =
        fast.length > 0 ? fast : await parseWithGemini(text, actor.partyRole, geminiApiKey, geminiModel);
      if (actions.length > 0) {
        const res = await executeDomainActions(supabase, actor, actions, { rawText: text, appUrl });
        replyText = res.replyParts.length > 0 ? res.replyParts.join('\n') : null;
        actionSummary = res.summaries.length > 0 ? res.summaries.join(' / ') : null;
      }
    }

    // 4. ログ保存 & LINE Reply
    await supabase.from('chat_messages').insert({
      household_id: householdId,
      sender_user_id: actor.userId,
      sender_name: actor.displayName,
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
