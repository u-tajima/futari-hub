// Supabase Edge Function: create-github-issue
// AI操作から拾ったアプリ改修要望・バグ報告を feedback_requests テーブルへ保存し、
// GITHUB_ISSUE_TOKEN が設定されていれば GitHub リポジトリへ自動で Issue を作成する。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const githubToken = (
    Deno.env.get('GITHUB_ISSUE_TOKEN') ??
    Deno.env.get('GITHUB_TOKEN') ??
    ''
  ).trim();
  const githubRepo = (Deno.env.get('GITHUB_REPO') ?? 'u-tajima/futari-hub').trim();

  if (req.method === 'GET') {
    return new Response(
      JSON.stringify({ ok: true, githubConfigured: githubToken.length > 0, repo: githubRepo }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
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
      .select('id, household_id, display_name')
      .eq('auth_uid', authData.user.id)
      .single();

    if (!appUser?.id) {
      return new Response(JSON.stringify({ ok: false, error: 'User not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const reqBody = (await req.json()) as {
      title?: string;
      body?: string;
      category?: 'feature' | 'bug' | 'ui';
      rawText?: string;
    };

    const title = (reqBody.title ?? '').trim().slice(0, 120) || 'アプリ改修要望';
    const category =
      reqBody.category === 'bug' || reqBody.category === 'ui' ? reqBody.category : 'feature';
    const detail = (reqBody.body ?? reqBody.rawText ?? title).trim();
    const issueBody = [
      detail,
      '',
      '---',
      `- 送信者: ${appUser.display_name ?? 'メンバー'}`,
      `- 経由: Futari Hub アプリ内AI操作`,
      reqBody.rawText ? `- 原文: ${reqBody.rawText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    let issueNumber: number | null = null;
    let issueUrl: string | null = null;

    if (githubToken) {
      const ghRes = await fetch(`https://api.github.com/repos/${githubRepo}/issues`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify({
          title: `[${category === 'bug' ? 'Bug' : category === 'ui' ? 'UI' : '要望'}] ${title}`,
          body: issueBody,
        }),
      });
      if (ghRes.ok) {
        const created = (await ghRes.json()) as { number?: number; html_url?: string };
        issueNumber = created.number ?? null;
        issueUrl = created.html_url ?? null;
      } else {
        console.error(`[create-github-issue] GitHub API (${ghRes.status}): ${await ghRes.text()}`);
      }
    }

    await adminClient.from('feedback_requests').insert({
      household_id: appUser.household_id,
      user_id: appUser.id,
      title,
      body: detail,
      category,
      source: 'app',
      github_issue_number: issueNumber,
      github_issue_url: issueUrl,
    });

    return new Response(
      JSON.stringify({ ok: true, issueNumber, issueUrl, savedToDb: true }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
