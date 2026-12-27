// Supabase Edge Function: google-calendar-oauth
// POST: 認証済みユーザー向けの Google OAuth 2.0 認可URLを発行
// GET : Google からのコールバックを受け取り、refresh_token / access_token を安全に保存
//
// 必要な環境変数 (Supabase Secrets):
// - GOOGLE_CLIENT_ID
// - GOOGLE_CLIENT_SECRET
// - LINE_AUTH_HMAC_SECRET (state署名鍵として再利用)
// - LINE_APP_URL (任意・既定 https://liff.line.me/2013448328-s2zSkKNM)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return atob(padded);
}

async function signState(payloadB64: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  return toBase64Url(new Uint8Array(sig));
}

function renderHtml(title: string, message: string, appUrl: string, isError = false): Response {
  const html = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif; background:#F2F2F7; color:#1C1C1E; display:flex; align-items:center; justify-content:center; min-height:100dvh; padding:24px; box-sizing:border-box; }
    .card { width:100%; max-width:380px; background:#fff; border-radius:20px; padding:28px 24px; text-align:center; box-shadow:0 8px 28px rgba(0,0,0,.06); }
    h1 { margin:0 0 10px; font-size:19px; color:${isError ? '#C94040' : '#1C1C1E'}; }
    p { margin:0 0 22px; font-size:14px; line-height:1.6; color:#636366; }
    a { display:block; background:#0F766E; color:#fff; text-decoration:none; font-weight:600; font-size:15px; padding:13px 16px; border-radius:12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${message}</p>
    <a href="${appUrl}">Futari Hub（LINE）へ戻る</a>
  </div>
</body>
</html>`;
  return new Response(html, {
    status: isError ? 400 : 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const googleClientId = (Deno.env.get('GOOGLE_CLIENT_ID') ?? '').trim();
  const googleClientSecret = (Deno.env.get('GOOGLE_CLIENT_SECRET') ?? '').trim();
  const stateSecret =
    (Deno.env.get('LINE_AUTH_HMAC_SECRET') ?? supabaseServiceKey.slice(0, 32)).trim();
  const appUrl = Deno.env.get('LINE_APP_URL') || 'https://liff.line.me/2013448328-s2zSkKNM';
  const redirectUri = `${supabaseUrl}/functions/v1/google-calendar-oauth`;

  // 1. POST: 認可URL生成
  if (req.method === 'POST') {
    try {
      if (!googleClientId || !googleClientSecret) {
        return new Response(
          JSON.stringify({
            error:
              'Supabase Secrets に GOOGLE_CLIENT_ID と GOOGLE_CLIENT_SECRET を設定してください',
          }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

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

      const { data: appUser } = await userClient
        .from('users')
        .select('id')
        .eq('auth_uid', authData.user.id)
        .single();

      if (!appUser?.id) {
        return new Response(JSON.stringify({ error: 'User profile not found' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const payloadJson = JSON.stringify({
        uid: appUser.id,
        exp: Date.now() + 15 * 60_000,
      });
      const payloadB64 = toBase64Url(new TextEncoder().encode(payloadJson));
      const sig = await signState(payloadB64, stateSecret);
      const state = `${payloadB64}.${sig}`;

      const params = new URLSearchParams({
        client_id: googleClientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope:
          'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/photospicker.mediaitems.readonly https://www.googleapis.com/auth/userinfo.email',
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        state,
      });

      return new Response(
        JSON.stringify({
          authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
          redirectUri,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    } catch (err) {
      return new Response(
        JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }
  }

  // 2. GET: Google からのコールバック
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const oauthError = url.searchParams.get('error');

  if (oauthError) {
    return renderHtml(
      '連携をキャンセルしました',
      `Google認証が完了しませんでした（${oauthError}）。アプリに戻ってやり直してください。`,
      appUrl,
      true,
    );
  }

  if (!code || !state) {
    return new Response(
      JSON.stringify({
        ok: true,
        configured: Boolean(googleClientId && googleClientSecret),
        redirectUri,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  try {
    const [payloadB64, sig] = state.split('.');
    if (!payloadB64 || !sig) throw new Error('Invalid state');
    const expectedSig = await signState(payloadB64, stateSecret);
    if (sig !== expectedSig) throw new Error('State signature mismatch');

    const decoded = JSON.parse(fromBase64Url(payloadB64)) as { uid: string; exp: number };
    if (!decoded.uid || Date.now() > decoded.exp) {
      throw new Error('認可セッションの有効期限が切れました。アプリからやり直してください。');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: googleClientId,
        client_secret: googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      throw new Error(`Token exchange failed: ${errText}`);
    }

    const tokenData = (await tokenRes.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };

    let googleEmail: string | null = null;
    try {
      const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (infoRes.ok) {
        const info = (await infoRes.json()) as { email?: string };
        googleEmail = info.email ?? null;
      }
    } catch {
      // email fetch is optional
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: existingToken } = await adminClient
      .from('user_google_tokens')
      .select('refresh_token')
      .eq('user_id', decoded.uid)
      .maybeSingle();

    const expiresAt = new Date(Date.now() + (tokenData.expires_in - 60) * 1000).toISOString();

    await adminClient.from('user_google_tokens').upsert({
      user_id: decoded.uid,
      google_email: googleEmail,
      calendar_id: 'primary',
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token ?? existingToken?.refresh_token ?? null,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    });

    await adminClient
      .from('users')
      .update({
        google_connected: true,
        google_email: googleEmail,
      })
      .eq('id', decoded.uid);

    return renderHtml(
      'Google連携完了',
      `${googleEmail ? `${googleEmail} との連携が完了しました。` : '連携が完了しました。'}アプリに戻ると Googleカレンダー同期 と Googleフォトからの写真選択 が利用できます。`,
      appUrl,
    );
  } catch (err) {
    return renderHtml(
      '連携エラー',
      err instanceof Error ? err.message : '不明なエラーが発生しました',
      appUrl,
      true,
    );
  }
});
