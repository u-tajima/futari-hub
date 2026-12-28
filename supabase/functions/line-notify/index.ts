// Supabase Edge Function: line-notify
// 1. 手動通知: mode = 'manual'（JWT認証必須・自分の所属世帯グループまたは同世帯パートナーのみ送信許可）
// 2. 定時通知: mode = 'daily_digest'（CRON_SECRET 必須・fail-closed）

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function pushLineMessage(to: string, text: string, accessToken: string) {
  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      to,
      messages: [{ type: 'text', text: text.slice(0, 4900) }],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`LINE Messaging API error (${res.status}): ${errText}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const accessToken = (Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') ?? '').trim();
    if (!accessToken) {
      return new Response(JSON.stringify({ error: 'LINE_CHANNEL_ACCESS_TOKEN is not configured' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const payload = await req.json();

    // 1. 定時通知（毎朝8時）— CRON_SECRET 未設定・不一致は必ず拒否（fail-closed）
    if (payload.mode === 'daily_digest') {
      const cronSecret = (Deno.env.get('CRON_SECRET') ?? '').trim();
      const provided = (req.headers.get('x-cron-secret') ?? '').trim();
      if (!cronSecret || !provided || !constantTimeEqual(provided, cronSecret)) {
        return new Response(JSON.stringify({ error: 'Unauthorized cron call' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
      const threeDaysLater = new Date(Date.now() + 3 * 86400_000).toLocaleDateString('sv-SE', {
        timeZone: 'Asia/Tokyo',
      });

      const { data: households } = await adminClient
        .from('households')
        .select('id, line_group_id');
      let sentCount = 0;

      for (const h of households ?? []) {
        const [{ data: members }, { data: events }, { data: tasks }] = await Promise.all([
          adminClient.from('users').select('line_user_id, display_name').eq('household_id', h.id),
          adminClient
            .from('events')
            .select('title, start_at, is_all_day')
            .eq('household_id', h.id)
            .gte('start_at', `${today}T00:00:00+09:00`)
            .lte('start_at', `${today}T23:59:59+09:00`)
            .order('start_at'),
          adminClient
            .from('tasks')
            .select('title, due_date')
            .eq('household_id', h.id)
            .eq('is_completed', false)
            .not('due_date', 'is', null)
            .lte('due_date', threeDaysLater)
            .order('due_date'),
        ]);

        if (!events?.length && !tasks?.length) continue;

        const lines: string[] = [`[Futari Hub] ${today} のまとめ`];
        if (events?.length) {
          lines.push('', '■ 今日の予定');
          for (const e of events) {
            const time = e.is_all_day
              ? '終日'
              : new Date(e.start_at).toLocaleTimeString('ja-JP', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: 'Asia/Tokyo',
                });
            lines.push(`・${time} ${e.title}`);
          }
        }
        if (tasks?.length) {
          lines.push('', '■ 期限間近のタスク');
          for (const t of tasks) {
            lines.push(`・${t.title}（${t.due_date}まで）`);
          }
        }

        const text = lines.join('\n');

        if (h.line_group_id) {
          await pushLineMessage(h.line_group_id, text, accessToken);
          sentCount += 1;
        } else {
          for (const m of members ?? []) {
            if (m.line_user_id) {
              await pushLineMessage(m.line_user_id, text, accessToken);
              sentCount += 1;
            }
          }
        }

        await adminClient.from('chat_messages').insert({
          household_id: h.id,
          sender_user_id: null,
          sender_name: '朝のまとめ',
          sender_type: 'notification',
          body: text,
          source: 'line',
        });
      }

      return new Response(JSON.stringify({ ok: true, sentCount }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. 手動通知 — ログイン済みユーザー JWT 検証＋自分の所属世帯のみ送信許可
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData } = await userClient.auth.getUser();
    if (!authData.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: sender } = await adminClient
      .from('users')
      .select('id, household_id')
      .eq('auth_uid', authData.user.id)
      .single();

    if (!sender?.household_id) {
      return new Response(JSON.stringify({ error: 'Household not configured' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { message } = payload as { message?: string };
    if (!message?.trim()) {
      return new Response(JSON.stringify({ error: 'message is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 送信先は必ずサーバー側で自分の所属世帯から解決（クライアント指定の宛先は信用しない）
    const [{ data: hh }, { data: partners }] = await Promise.all([
      adminClient
        .from('households')
        .select('line_group_id')
        .eq('id', sender.household_id)
        .maybeSingle(),
      adminClient
        .from('users')
        .select('line_user_id')
        .eq('household_id', sender.household_id)
        .neq('id', sender.id),
    ]);

    const destination =
      hh?.line_group_id ||
      (partners ?? []).find((p) => Boolean(p.line_user_id))?.line_user_id ||
      null;

    if (!destination) {
      return new Response(
        JSON.stringify({ error: 'No LINE destination (group or partner) configured' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    await pushLineMessage(destination, message.trim(), accessToken);
    return new Response(
      JSON.stringify({
        ok: true,
        destinationType:
          destination.startsWith('C') || destination.startsWith('R') ? 'group' : 'user',
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
