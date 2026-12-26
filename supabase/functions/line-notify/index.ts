// Supabase Edge Function: line-notify
// 1. 手動通知: mode = 'manual'（買い物リスト更新・精算完了など、必要な時だけパートナーへ送信）
// 2. 定時通知: mode = 'daily_digest'（毎朝8時のCronで「今日の予定＋期限間近タスク」を配信）
//
// 必要な環境変数 (Supabase Secrets):
// - SUPABASE_URL
// - SUPABASE_SERVICE_ROLE_KEY
// - LINE_CHANNEL_ACCESS_TOKEN
// - CRON_SECRET (定時通知の認証用)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};

async function pushLineMessage(to: string, text: string, accessToken: string) {
  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      to,
      messages: [{ type: 'text', text }],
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
    const accessToken = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN');
    if (!accessToken) {
      return new Response(JSON.stringify({ error: 'LINE_CHANNEL_ACCESS_TOKEN is not configured' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const payload = await req.json();

    // 定時通知（毎朝8時）
    if (payload.mode === 'daily_digest') {
      const cronSecret = Deno.env.get('CRON_SECRET');
      if (cronSecret && req.headers.get('x-cron-secret') !== cronSecret) {
        return new Response(JSON.stringify({ error: 'Unauthorized cron call' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
      const threeDaysLater = new Date(Date.now() + 3 * 86400_000).toLocaleDateString('sv-SE', {
        timeZone: 'Asia/Tokyo',
      });

      const { data: households } = await supabase.from('households').select('id');
      let sentCount = 0;

      for (const h of households ?? []) {
        const [{ data: members }, { data: events }, { data: tasks }] = await Promise.all([
          supabase.from('users').select('line_user_id, display_name').eq('household_id', h.id),
          supabase
            .from('events')
            .select('title, start_at, is_all_day')
            .eq('household_id', h.id)
            .gte('start_at', `${today}T00:00:00+09:00`)
            .lte('start_at', `${today}T23:59:59+09:00`)
            .order('start_at'),
          supabase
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
        for (const m of members ?? []) {
          if (m.line_user_id) {
            await pushLineMessage(m.line_user_id, text, accessToken);
            sentCount += 1;
          }
        }
      }

      return new Response(JSON.stringify({ ok: true, sentCount }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 手動通知
    const { targetLineUserId, message } = payload as {
      targetLineUserId?: string;
      message?: string;
    };

    if (!targetLineUserId || !message?.trim()) {
      return new Response(JSON.stringify({ error: 'targetLineUserId and message are required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await pushLineMessage(targetLineUserId, message.trim(), accessToken);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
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
