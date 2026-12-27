// Supabase Edge Function: google-calendar-api
// 認証済みユーザーの Google Calendar API v3 に対して以下を実行する:
// - action = 'sync'       : 予定を取得して events テーブルへ同期（新規は「Googleの予定」として詳細非表示）
// - action = 'create'     : Google カレンダーへ新規予定を作成し google_event_id を返す
// - action = 'update'     : Google カレンダー上の既存予定を編集（PATCH）
// - action = 'delete'     : Google カレンダー上の予定を削除（DELETE）
// - action = 'disconnect' : Google 連携解除

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface EventPayload {
  title: string;
  start_at: string;
  end_at?: string | null;
  is_all_day: boolean;
  memo?: string | null;
}

function addOneDayDateOnly(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10);
}

function toGoogleEventBody(ev: EventPayload) {
  if (ev.is_all_day) {
    const startDate = ev.start_at.slice(0, 10);
    return {
      summary: ev.title,
      description: ev.memo ?? '',
      start: { date: startDate },
      end: { date: addOneDayDateOnly(startDate) },
    };
  }

  const startIso = ev.start_at;
  const endIso =
    ev.end_at || new Date(new Date(startIso).getTime() + 60 * 60_000).toISOString();
  return {
    summary: ev.title,
    description: ev.memo ?? '',
    start: { dateTime: startIso, timeZone: 'Asia/Tokyo' },
    end: { dateTime: endIso, timeZone: 'Asia/Tokyo' },
  };
}

function parseGoogleDateTime(
  startObj?: { date?: string; dateTime?: string },
  endObj?: { date?: string; dateTime?: string },
): { startAt: string; endAt: string | null; isAllDay: boolean } | null {
  if (!startObj) return null;
  if (startObj.date) {
    return {
      startAt: `${startObj.date}T00:00:00+09:00`,
      endAt: null,
      isAllDay: true,
    };
  }
  if (startObj.dateTime) {
    return {
      startAt: startObj.dateTime,
      endAt: endObj?.dateTime ?? null,
      isAllDay: false,
    };
  }
  return null;
}

async function getValidAccessToken(
  adminClient: ReturnType<typeof createClient>,
  userId: string,
): Promise<{ accessToken: string; calendarId: string }> {
  const { data: tokenRow, error } = await adminClient
    .from('user_google_tokens')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !tokenRow) {
    throw new Error('Googleカレンダーが連携されていません');
  }

  const expiresMs = new Date(tokenRow.expires_at).getTime();
  if (Date.now() < expiresMs - 120_000) {
    return { accessToken: tokenRow.access_token, calendarId: tokenRow.calendar_id || 'primary' };
  }

  if (!tokenRow.refresh_token) {
    throw new Error('Googleの再連携が必要です（リフレッシュトークンなし）');
  }

  const clientId = (Deno.env.get('GOOGLE_CLIENT_ID') ?? '').trim();
  const clientSecret = (Deno.env.get('GOOGLE_CLIENT_SECRET') ?? '').trim();

  const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokenRow.refresh_token,
      grant_type: 'refresh_token',
    }),
  });

  if (!refreshRes.ok) {
    const errText = await refreshRes.text();
    throw new Error(`Googleトークン更新に失敗しました: ${errText}`);
  }

  const refreshed = (await refreshRes.json()) as {
    access_token: string;
    expires_in: number;
  };
  const newExpiresAt = new Date(Date.now() + (refreshed.expires_in - 60) * 1000).toISOString();

  await adminClient
    .from('user_google_tokens')
    .update({
      access_token: refreshed.access_token,
      expires_at: newExpiresAt,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId);

  return { accessToken: refreshed.access_token, calendarId: tokenRow.calendar_id || 'primary' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData } = await userClient.auth.getUser();
    if (!authData.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: appUser } = await adminClient
      .from('users')
      .select('id, household_id')
      .eq('auth_uid', authData.user.id)
      .single();

    if (!appUser?.id || !appUser.household_id) {
      return new Response(JSON.stringify({ error: 'Household not configured' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = (await req.json()) as {
      action: 'sync' | 'create' | 'update' | 'delete' | 'disconnect';
      eventId?: string;
      googleEventId?: string;
      event?: EventPayload;
    };

    if (body.action === 'disconnect') {
      await adminClient.from('user_google_tokens').delete().eq('user_id', appUser.id);
      await adminClient
        .from('users')
        .update({ google_connected: false, google_email: null })
        .eq('id', appUser.id);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { accessToken, calendarId } = await getValidAccessToken(adminClient, appUser.id);
    const calEncoded = encodeURIComponent(calendarId);

    // 1. SYNC (Google -> Futari Hub)
    if (body.action === 'sync') {
      const timeMin = new Date(Date.now() - 14 * 86400_000).toISOString();
      const timeMax = new Date(Date.now() + 60 * 86400_000).toISOString();
      const listUrl = `https://www.googleapis.com/calendar/v3/calendars/${calEncoded}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`;

      const listRes = await fetch(listUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!listRes.ok) {
        const errText = await listRes.text();
        throw new Error(`Google Calendar API error (${listRes.status}): ${errText}`);
      }

      const listData = (await listRes.json()) as {
        items?: Array<{
          id: string;
          status?: string;
          summary?: string;
          description?: string;
          start?: { date?: string; dateTime?: string };
          end?: { date?: string; dateTime?: string };
        }>;
      };

      const { data: existingRows } = await adminClient
        .from('events')
        .select('id, google_event_id, is_details_revealed')
        .eq('household_id', appUser.household_id)
        .eq('created_by', appUser.id)
        .not('google_event_id', 'is', null);

      const existingMap = new Map(
        (existingRows ?? []).map((r) => [r.google_event_id as string, r]),
      );

      let added = 0;
      let updated = 0;
      const seenGoogleIds = new Set<string>();

      for (const item of listData.items ?? []) {
        if (!item.id || item.status === 'cancelled') continue;
        const parsed = parseGoogleDateTime(item.start, item.end);
        if (!parsed) continue;
        seenGoogleIds.add(item.id);

        const rawTitle = item.summary?.trim() || '無題の予定';
        const rawMemo = item.description?.trim() || null;
        const existing = existingMap.get(item.id);

        if (existing) {
          const patch: Record<string, unknown> = {
            start_at: parsed.startAt,
            end_at: parsed.endAt,
            is_all_day: parsed.isAllDay,
            google_raw_title: rawTitle,
            google_raw_memo: rawMemo,
          };
          if (existing.is_details_revealed) {
            patch.title = rawTitle;
            patch.memo = rawMemo;
          }
          await adminClient.from('events').update(patch).eq('id', existing.id);
          updated += 1;
        } else {
          await adminClient.from('events').insert({
            household_id: appUser.household_id,
            title: 'Googleの予定',
            owner_type: 'me',
            created_by: appUser.id,
            start_at: parsed.startAt,
            end_at: parsed.endAt,
            is_all_day: parsed.isAllDay,
            recurrence_rule: 'none',
            memo: null,
            source: 'google',
            google_event_id: item.id,
            google_calendar_id: calendarId,
            google_raw_title: rawTitle,
            google_raw_memo: rawMemo,
            is_details_revealed: false,
          });
          added += 1;
        }
      }

      // Google側から消えた同期済み予定を掃除（対象期間内）
      for (const [gId, row] of existingMap.entries()) {
        if (!seenGoogleIds.has(gId)) {
          await adminClient
            .from('events')
            .delete()
            .eq('id', row.id)
            .gte('start_at', timeMin)
            .lte('start_at', timeMax);
        }
      }

      return new Response(JSON.stringify({ ok: true, added, updated }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. CREATE (Futari Hub -> Google)
    if (body.action === 'create' && body.event) {
      const createRes = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${calEncoded}/events`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(toGoogleEventBody(body.event)),
        },
      );
      if (!createRes.ok) {
        const errText = await createRes.text();
        throw new Error(`Google create failed (${createRes.status}): ${errText}`);
      }
      const created = (await createRes.json()) as { id: string };
      if (body.eventId && created.id) {
        await adminClient
          .from('events')
          .update({
            google_event_id: created.id,
            google_calendar_id: calendarId,
            google_raw_title: body.event.title,
            google_raw_memo: body.event.memo ?? null,
          })
          .eq('id', body.eventId);
      }
      return new Response(
        JSON.stringify({ ok: true, googleEventId: created.id, calendarId }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // 3. UPDATE (Futari Hub -> Google)
    if (body.action === 'update' && body.googleEventId && body.event) {
      const patchRes = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${calEncoded}/events/${encodeURIComponent(body.googleEventId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(toGoogleEventBody(body.event)),
        },
      );
      if (!patchRes.ok) {
        const errText = await patchRes.text();
        throw new Error(`Google update failed (${patchRes.status}): ${errText}`);
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 4. DELETE (Futari Hub -> Google)
    if (body.action === 'delete' && body.googleEventId) {
      const delRes = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${calEncoded}/events/${encodeURIComponent(body.googleEventId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
        const errText = await delRes.text();
        throw new Error(`Google delete failed (${delRes.status}): ${errText}`);
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Invalid action or parameters' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
