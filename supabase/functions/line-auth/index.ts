// Supabase Edge Function: line-auth
// LINEミニアプリ / LIFF の IDトークンを LINE公式 API で検証し、
// 対応する Supabase Auth セッション (access_token / refresh_token) と public.users レコードを返す。
//
// 必要な環境変数 (Supabase Secrets):
// - SUPABASE_URL
// - SUPABASE_ANON_KEY
// - SUPABASE_SERVICE_ROLE_KEY
// - LINE_CHANNEL_ID       (LINEミニアプリ / LINEログイン チャネルID)
// - LINE_AUTH_HMAC_SECRET (任意のランダムな長い秘密鍵)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

async function derivePassword(lineUserId: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`futari-hub:${lineUserId}`));
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `Fh!${hex.slice(0, 44)}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { idToken } = (await req.json()) as { idToken?: string };
    if (!idToken) {
      return new Response(JSON.stringify({ error: 'idToken is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const lineChannelId = Deno.env.get('LINE_CHANNEL_ID');
    const hmacSecret = Deno.env.get('LINE_AUTH_HMAC_SECRET');
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    if (!lineChannelId || !hmacSecret) {
      return new Response(
        JSON.stringify({ error: 'LINE_CHANNEL_ID and LINE_AUTH_HMAC_SECRET must be set' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    // 1. LINE公式エンドポイントで IDトークンを検証
    const verifyRes = await fetch('https://api.line.me/oauth2/v2.1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        id_token: idToken,
        client_id: lineChannelId,
      }),
    });

    if (!verifyRes.ok) {
      const errBody = await verifyRes.text();
      return new Response(JSON.stringify({ error: `LINE verify failed: ${errBody}` }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const linePayload = (await verifyRes.json()) as {
      sub: string;
      name?: string;
      picture?: string;
    };

    const lineUserId = linePayload.sub;
    const displayName = linePayload.name?.trim() || 'メンバー';
    const avatarUrl = linePayload.picture ?? null;

    const email = `line_${lineUserId.toLowerCase()}@futari-hub.internal`;
    const password = await derivePassword(lineUserId, hmacSecret);

    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 2. Supabase Auth ユーザーでサインイン（未登録なら自動作成）
    let signIn = await anonClient.auth.signInWithPassword({ email, password });

    if (signIn.error) {
      const created = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { line_user_id: lineUserId, display_name: displayName },
      });

      if (created.error && !created.error.message.toLowerCase().includes('already')) {
        throw created.error;
      }

      signIn = await anonClient.auth.signInWithPassword({ email, password });
      if (signIn.error) throw signIn.error;
    }

    const authUser = signIn.data.user;
    const session = signIn.data.session;
    if (!authUser || !session) {
      throw new Error('Failed to issue Supabase session');
    }

    // 3. public.users を upsert
    const { data: existing } = await adminClient
      .from('users')
      .select('*')
      .eq('line_user_id', lineUserId)
      .maybeSingle();

    let appUser = existing;
    if (!existing) {
      const { data: inserted, error: insertErr } = await adminClient
        .from('users')
        .insert({
          auth_uid: authUser.id,
          line_user_id: lineUserId,
          display_name: displayName,
          avatar_url: avatarUrl,
          party_role: 'husband',
          accent_color: '#0F766E',
        })
        .select('*')
        .single();
      if (insertErr) throw insertErr;
      appUser = inserted;
    } else {
      const { data: updated, error: updateErr } = await adminClient
        .from('users')
        .update({
          auth_uid: authUser.id,
          display_name: displayName,
          avatar_url: avatarUrl,
        })
        .eq('id', existing.id)
        .select('*')
        .single();
      if (updateErr) throw updateErr;
      appUser = updated;
    }

    return new Response(
      JSON.stringify({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        user: appUser,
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
