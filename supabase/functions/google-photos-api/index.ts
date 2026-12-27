// Supabase Edge Function: google-photos-api
// Google Photos Picker API (photospicker.googleapis.com/v1) を使って
// ユーザーが Google フォト上で選んだ写真を世帯アルバムへ安全に取り込む。
// - action = 'create_session' : Picker セッション作成 → pickerUri を返す
// - action = 'import_session' : 選択完了確認 → 画像(=w1280)を Supabase Storage へキャッシュし album_photos へ登録

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

async function getValidAccessToken(
  adminClient: ReturnType<typeof createClient>,
  userId: string,
): Promise<string> {
  const { data: tokenRow, error } = await adminClient
    .from('user_google_tokens')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !tokenRow) {
    throw new Error('Googleアカウントが連携されていません。設定またはカレンダーから連携してください。');
  }

  const expiresMs = new Date(tokenRow.expires_at).getTime();
  if (Date.now() < expiresMs - 120_000) {
    return tokenRow.access_token as string;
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

  return refreshed.access_token;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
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
      return new Response(JSON.stringify({ ok: false, error: 'Invalid session' }), {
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
      return new Response(JSON.stringify({ ok: false, error: 'Household not configured' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = (await req.json()) as {
      action: 'create_session' | 'import_session';
      sessionId?: string;
      albumId?: string;
    };

    const accessToken = await getValidAccessToken(adminClient, appUser.id);

    // 1. Picker セッション作成
    if (body.action === 'create_session') {
      const res = await fetch('https://photospicker.googleapis.com/v1/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });

      if (!res.ok) {
        const errText = await res.text();
        if (res.status === 403) {
          const scopeMissing =
            errText.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
            errText.includes('insufficient') ||
            errText.includes('PERMISSION_DENIED');
          return new Response(
            JSON.stringify({
              ok: false,
              needsReconnect: scopeMissing,
              error:
                'Google Photos Picker API の権限が不足しているか、Google Cloud で Photos Picker API が未有効です。API 有効化後に Google 再連携をお試しください。',
              detail: errText.slice(0, 300),
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
        throw new Error(`Photos Picker create failed (${res.status}): ${errText}`);
      }

      const session = (await res.json()) as {
        id: string;
        pickerUri: string;
        expireTime?: string;
      };

      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: session.id,
          pickerUri: session.pickerUri,
          expireTime: session.expireTime ?? null,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // 2. 選択済みメディアをアルバムへ取り込み
    if (body.action === 'import_session' && body.sessionId && body.albumId) {
      // アルバム所属確認
      const { data: album } = await adminClient
        .from('albums')
        .select('id, household_id, cover_photo_url')
        .eq('id', body.albumId)
        .eq('household_id', appUser.household_id)
        .maybeSingle();

      if (!album) {
        return new Response(JSON.stringify({ ok: false, error: '対象のアルバムが見つかりません' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const sessionRes = await fetch(
        `https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(body.sessionId)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );

      if (!sessionRes.ok) {
        const errText = await sessionRes.text();
        throw new Error(`Picker session check failed (${sessionRes.status}): ${errText}`);
      }

      const sessionData = (await sessionRes.json()) as { mediaItemsSet?: boolean };
      if (!sessionData.mediaItemsSet) {
        return new Response(JSON.stringify({ ok: true, ready: false, importedCount: 0 }), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const itemsRes = await fetch(
        `https://photospicker.googleapis.com/v1/mediaItems?sessionId=${encodeURIComponent(body.sessionId)}&pageSize=30`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );

      if (!itemsRes.ok) {
        const errText = await itemsRes.text();
        throw new Error(`Picker mediaItems failed (${itemsRes.status}): ${errText}`);
      }

      const itemsData = (await itemsRes.json()) as {
        mediaItems?: Array<{
          id: string;
          createTime?: string;
          type?: string;
          mediaFile?: {
            baseUrl?: string;
            mimeType?: string;
            filename?: string;
          };
        }>;
      };

      let importedCount = 0;
      let firstImportedUrl: string | null = null;

      for (const item of itemsData.mediaItems ?? []) {
        const baseUrl = item.mediaFile?.baseUrl;
        if (!baseUrl || item.type === 'VIDEO') continue;

        // 重複チェック
        const { data: dup } = await adminClient
          .from('album_photos')
          .select('id')
          .eq('album_id', album.id)
          .eq('google_media_id', item.id)
          .maybeSingle();
        if (dup) continue;

        // baseUrl から最適化サイズ(=w1280)を取得（Bearerトークン必須）
        const imgRes = await fetch(`${baseUrl}=w1280`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!imgRes.ok) continue;

        const bytes = new Uint8Array(await imgRes.arrayBuffer());
        const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
        const ext = contentType.includes('png')
          ? 'png'
          : contentType.includes('webp')
            ? 'webp'
            : 'jpg';
        const storagePath = `${appUser.household_id}/${album.id}/${crypto.randomUUID()}.${ext}`;

        const { error: uploadErr } = await adminClient.storage
          .from('album-photos')
          .upload(storagePath, bytes, { contentType, upsert: false });
        if (uploadErr) {
          console.error('[google-photos-api] storage upload failed:', uploadErr.message);
          continue;
        }

        const { data: pubData } = adminClient.storage
          .from('album-photos')
          .getPublicUrl(storagePath);
        const photoUrl = pubData.publicUrl;

        const { error: insErr } = await adminClient.from('album_photos').insert({
          household_id: appUser.household_id,
          album_id: album.id,
          storage_path: storagePath,
          photo_url: photoUrl,
          google_media_id: item.id,
          filename: item.mediaFile?.filename ?? null,
          mime_type: contentType,
          taken_at: item.createTime ?? null,
          added_by: appUser.id,
        });

        if (!insErr) {
          importedCount += 1;
          if (!firstImportedUrl) firstImportedUrl = photoUrl;
        }
      }

      if (firstImportedUrl && !album.cover_photo_url) {
        await adminClient
          .from('albums')
          .update({ cover_photo_url: firstImportedUrl, updated_at: new Date().toISOString() })
          .eq('id', album.id);
      }

      // セッションを片付け
      await fetch(
        `https://photospicker.googleapis.com/v1/sessions/${encodeURIComponent(body.sessionId)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } },
      ).catch(() => {});

      return new Response(
        JSON.stringify({ ok: true, ready: true, importedCount }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ ok: false, error: 'Invalid action or parameters' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : 'Unknown error',
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
