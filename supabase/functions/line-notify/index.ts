// Supabase Edge Function: line-notify
// 1. 手動通知: mode = 'manual'（JWT認証必須・自分の所属世帯グループまたは同世帯パートナーのみ送信許可）
// 2. 朝の定時通知: mode = 'daily_digest'（CRON_SECRET / Vault 検証必須・fail-closed）
// 3. 17:30 夕飯・帰宅リマインド: mode = 'evening_status_reminder'（未定メンバーがいる場合のみ通知）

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

async function verifyCronRequest(
  req: Request,
  adminClient: ReturnType<typeof createClient>,
): Promise<boolean> {
  const provided = (req.headers.get('x-cron-secret') ?? '').trim();
  if (!provided) return false;

  const envSecret = (Deno.env.get('CRON_SECRET') ?? '').trim();
  if (envSecret && constantTimeEqual(provided, envSecret)) {
    return true;
  }

  const { data, error } = await adminClient.rpc('verify_cron_secret', { p_secret: provided });
  return !error && data === true;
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
    const appUrl = (Deno.env.get('LINE_APP_URL') || 'https://liff.line.me/2013448328-s2zSkKNM').trim();

    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const payload = (await req.json().catch(() => ({}))) as {
      mode?: string;
      message?: string;
      dryRun?: boolean;
      force?: boolean;
    };

    // 1. 朝の定時通知（毎朝8時）— CRON_SECRET / Vault 検証必須（fail-closed）
    if (payload.mode === 'daily_digest') {
      if (!(await verifyCronRequest(req, adminClient))) {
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

    // 2. 17:30 夕飯・帰宅予定リマインド（未定のメンバーがいる世帯のみ通知）
    if (payload.mode === 'evening_status_reminder') {
      if (!(await verifyCronRequest(req, adminClient))) {
        return new Response(JSON.stringify({ error: 'Unauthorized cron call' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
      const todayStartIso = `${today}T00:00:00+09:00`;
      const dryRun = Boolean(payload.dryRun);
      const force = Boolean(payload.force);

      const { data: households } = await adminClient
        .from('households')
        .select('id, line_group_id');

      let sentCount = 0;
      const preview: Array<{ householdId: string; skipped?: string; targets: string[]; message?: string }> = [];

      for (const h of households ?? []) {
        const [{ data: members }, { data: statuses }, { data: existingReminder }] = await Promise.all([
          adminClient
            .from('users')
            .select('id, line_user_id, display_name')
            .eq('household_id', h.id),
          adminClient
            .from('daily_statuses')
            .select('user_id, dinner_needed, return_time')
            .eq('household_id', h.id)
            .eq('target_date', today),
          adminClient
            .from('chat_messages')
            .select('id')
            .eq('household_id', h.id)
            .eq('sender_name', '夕飯・帰宅リマインド')
            .gte('created_at', todayStartIso)
            .limit(1)
            .maybeSingle(),
        ]);

        if (!force && !dryRun && existingReminder?.id) {
          preview.push({ householdId: h.id, skipped: 'already_sent_today', targets: [] });
          continue;
        }

        const missingMembers: Array<{
          userId: string;
          lineUserId: string | null;
          displayName: string;
          missingItems: string[];
        }> = [];

        for (const m of members ?? []) {
          const st = (statuses ?? []).find((s) => s.user_id === m.id);
          const missing: string[] = [];
          if (st?.dinner_needed === null || st?.dinner_needed === undefined) {
            missing.push('夕飯');
          }
          if (!st?.return_time || !String(st.return_time).trim()) {
            missing.push('帰宅時間');
          }
          if (missing.length > 0) {
            missingMembers.push({
              userId: m.id,
              lineUserId: m.line_user_id ?? null,
              displayName: m.display_name || 'メンバー',
              missingItems: missing,
            });
          }
        }

        if (missingMembers.length === 0) {
          preview.push({ householdId: h.id, skipped: 'all_set', targets: [] });
          continue;
        }

        const lines = [
          '[Futari Hub] 今日の夕飯・帰宅予定が未定です',
          '',
          ...missingMembers.map((m) => `・${m.displayName}: ${m.missingItems.join('・')}`),
          '',
          'アプリから設定するか、トークで「夕飯いる、19時帰り」のように送ってください。',
          appUrl,
        ];
        const groupMessage = lines.join('\n');

        if (dryRun) {
          preview.push({
            householdId: h.id,
            targets: missingMembers.map((m) => `${m.displayName}(${m.missingItems.join('/')})`),
            message: groupMessage,
          });
          continue;
        }

        if (h.line_group_id) {
          await pushLineMessage(h.line_group_id, groupMessage, accessToken);
          sentCount += 1;
        } else {
          for (const m of missingMembers) {
            if (!m.lineUserId) continue;
            const personalText = [
              `[Futari Hub] 今日の${m.missingItems.join('・')}が未定です`,
              '',
              'アプリから設定するか、このトークで「夕飯いる、19時帰り」のように送ってください。',
              appUrl,
            ].join('\n');
            await pushLineMessage(m.lineUserId, personalText, accessToken);
            sentCount += 1;
          }
        }

        await adminClient.from('chat_messages').insert({
          household_id: h.id,
          sender_user_id: null,
          sender_name: '夕飯・帰宅リマインド',
          sender_type: 'notification',
          body: groupMessage,
          source: 'line',
        });

        preview.push({
          householdId: h.id,
          targets: missingMembers.map((m) => `${m.displayName}(${m.missingItems.join('/')})`),
        });
      }

      return new Response(
        JSON.stringify({ ok: true, today, dryRun, sentCount, preview }),
        {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    // 3. 手動通知 — ログイン済みユーザー JWT 検証＋自分の所属世帯のみ送信許可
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

    const { message } = payload;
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
