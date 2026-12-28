// Supabase Edge Function: sync-google-calendar
// 認証済みユーザーが指定した Google カレンダーの非公開 iCal URL (.ics) をサーバー側で取得し、
// 詳細非表示（title = 'Googleの予定', is_details_revealed = false）として events テーブルへ取り込む。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface ParsedIcsEvent {
  title: string;
  startAt: string;
  endAt: string | null;
  isAllDay: boolean;
  memo: string | null;
}

function parseIcsDate(raw: string): { iso: string; isAllDay: boolean } | null {
  const cleaned = raw.trim();
  const dateOnly = cleaned.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return { iso: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T00:00:00+09:00`, isAllDay: true };
  }
  const dt = cleaned.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (dt) {
    const [, y, m, d, hh, mm, ss, isUtc] = dt;
    if (isUtc) {
      const utc = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`);
      const jst = new Date(utc.getTime() + 9 * 3600_000);
      const jy = jst.getUTCFullYear();
      const jm = String(jst.getUTCMonth() + 1).padStart(2, '0');
      const jd = String(jst.getUTCDate()).padStart(2, '0');
      const jh = String(jst.getUTCHours()).padStart(2, '0');
      const jmin = String(jst.getUTCMinutes()).padStart(2, '0');
      return { iso: `${jy}-${jm}-${jd}T${jh}:${jmin}:00+09:00`, isAllDay: false };
    }
    return { iso: `${y}-${m}-${d}T${hh}:${mm}:${ss}+09:00`, isAllDay: false };
  }
  return null;
}

function parseIcs(icsText: string): ParsedIcsEvent[] {
  const lines = icsText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n');

  const events: ParsedIcsEvent[] = [];
  let inEvent = false;
  let summary = '';
  let description = '';
  let dtStart = '';
  let dtEnd = '';

  const unescape = (s: string) =>
    s.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\').trim();

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      summary = '';
      description = '';
      dtStart = '';
      dtEnd = '';
      continue;
    }
    if (line === 'END:VEVENT') {
      if (inEvent && dtStart) {
        const start = parseIcsDate(dtStart);
        const end = dtEnd ? parseIcsDate(dtEnd) : null;
        if (start) {
          events.push({
            title: summary ? unescape(summary) : '無題の予定',
            startAt: start.iso,
            endAt: start.isAllDay ? null : end?.iso ?? null,
            isAllDay: start.isAllDay,
            memo: description ? unescape(description) : null,
          });
        }
      }
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const prop = line.slice(0, idx).toUpperCase().split(';')[0];
    const val = line.slice(idx + 1);
    if (prop === 'SUMMARY') summary = val;
    else if (prop === 'DESCRIPTION') description = val;
    else if (prop === 'DTSTART') dtStart = val;
    else if (prop === 'DTEND') dtEnd = val;
  }

  // 直近 -7日 〜 +60日 に絞る
  const minMs = Date.now() - 7 * 86400_000;
  const maxMs = Date.now() + 60 * 86400_000;
  return events.filter((e) => {
    const t = new Date(e.startAt).getTime();
    return Number.isFinite(t) && t >= minMs && t <= maxMs;
  });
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

    const { icalUrl } = (await req.json()) as { icalUrl?: string };
    if (!icalUrl || !/^https:\/\/calendar\.google\.com\/calendar\/ical\//.test(icalUrl.trim())) {
      return new Response(
        JSON.stringify({
          error: 'Googleカレンダーの iCal URL (https://calendar.google.com/calendar/ical/...) を指定してください',
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData } = await userClient.auth.getUser();
    if (!userData.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: appUser } = await userClient
      .from('users')
      .select('id, household_id')
      .eq('auth_uid', userData.user.id)
      .single();

    if (!appUser?.household_id) {
      return new Response(JSON.stringify({ error: 'Household not configured' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // URLを保存
    await userClient
      .from('users')
      .update({ google_ical_url: icalUrl.trim() })
      .eq('id', appUser.id);

    const icsRes = await fetch(icalUrl.trim());
    if (!icsRes.ok) {
      throw new Error(`Google Calendar fetch failed (${icsRes.status})`);
    }
    const icsText = await icsRes.text();
    const parsed = parseIcs(icsText);

    const { data: existing } = await userClient
      .from('events')
      .select('start_at, google_raw_title, title')
      .eq('household_id', appUser.household_id)
      .eq('source', 'google');

    const sigs = new Set(
      (existing ?? []).map((e) => `${e.start_at}|${e.google_raw_title ?? e.title}`),
    );

    const toInsert = parsed
      .filter((item) => !sigs.has(`${item.startAt}|${item.title}`))
      .map((item) => ({
        household_id: appUser.household_id,
        title: item.title,
        owner_type: 'me',
        created_by: appUser.id,
        start_at: item.startAt,
        end_at: item.endAt,
        is_all_day: item.isAllDay,
        recurrence_rule: 'none',
        memo: item.memo,
        source: 'google',
        google_raw_title: item.title,
        google_raw_memo: item.memo,
        is_details_revealed: true,
      }));

    if (toInsert.length > 0) {
      const { error: insertErr } = await userClient.from('events').insert(toInsert);
      if (insertErr) throw insertErr;
    }

    return new Response(JSON.stringify({ ok: true, importedCount: toInsert.length }), {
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
