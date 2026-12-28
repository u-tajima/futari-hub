// Supabase Edge Function: futari-mcp
// Gemini アプリ（gemini.google.com カスタムアプリ MCP）向けの Streamable HTTP MCP サーバー。
// 認証は以下2方式の両方に対応:
// 1. 直接 Bearer トークン: Authorization: Bearer fhm_...（アプリ設定画面で発行）
// 2. OAuth 2.1 + PKCE + Dynamic Client Registration (RFC 7591) + Protected Resource Metadata (RFC 9728)
// すべてのツール実行は _shared/householdDomain.ts の共通ドメイン層に委譲（窓口とデータの疎結合）。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import {
  executeDomainActions,
  getFinanceSummary,
  getHouseholdOverview,
  jstDateKey,
  listHouseholdAlbums,
  listHouseholdEvents,
  listHouseholdTasks,
  type DomainAction,
  type HouseholdActor,
  type PartyId,
} from '../_shared/householdDomain.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, accept, mcp-session-id, mcp-protocol-version',
};

const MCP_TOOLS = [
  {
    name: 'get_household_overview',
    description: '今日の予定・夫婦の夕飯/帰宅ステータス・未購入の買い物・期限間近タスク・今月の出費サマリーを一括取得する。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_events',
    description: 'カレンダー予定一覧を取得する。range="today"|"tomorrow"|"week" または from/to (YYYY-MM-DD) を指定。',
    inputSchema: {
      type: 'object',
      properties: {
        range: { type: 'string', enum: ['today', 'tomorrow', 'week'] },
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
      },
    },
  },
  {
    name: 'manage_event',
    description: 'カレンダー予定を追加・変更・削除する。',
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['add', 'update', 'delete'] },
        title: { type: 'string', description: '追加時のタイトル、または変更・削除時の検索キーワード' },
        new_title: { type: 'string', description: '変更後のタイトル（任意）' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        start_time: { type: 'string', description: 'HH:MM（終日なら空）' },
        end_time: { type: 'string', description: 'HH:MM（任意）' },
        owner: { type: 'string', enum: ['me', 'partner', 'both'] },
        recurrence: { type: 'string', enum: ['none', 'weekly', 'monthly', 'yearly'] },
        memo: { type: 'string' },
      },
      required: ['operation', 'title'],
    },
  },
  {
    name: 'list_tasks',
    description: '買い物リスト・ルーティン家事・手続きタスクの一覧を取得する。',
    inputSchema: {
      type: 'object',
      properties: {
        list_type: { type: 'string', enum: ['shopping', 'routine', 'project', 'all'] },
        include_completed: { type: 'boolean' },
      },
    },
  },
  {
    name: 'manage_shopping',
    description: '買い物リストへ商品を追加・購入済みに変更・削除する。',
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['add', 'bought', 'delete'] },
        items: { type: 'array', items: { type: 'string' }, description: '品目名リスト' },
      },
      required: ['operation', 'items'],
    },
  },
  {
    name: 'manage_task',
    description: '手続きタスク追加・ルーティン家事追加・未完了タスクの完了を行う。',
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['add_project', 'add_routine', 'complete'] },
        title: { type: 'string', description: 'タスク名（complete時は検索キーワード）' },
        due_date: { type: 'string', description: 'YYYY-MM-DD（任意）' },
        assignee: { type: 'string', enum: ['husband', 'wife', 'none'] },
        recurrence: { type: 'string', enum: ['daily', 'weekly', 'biweekly', 'monthly'] },
        subtasks: { type: 'array', items: { type: 'string' } },
        memo: { type: 'string' },
      },
      required: ['operation', 'title'],
    },
  },
  {
    name: 'update_daily_status',
    description: '今日の自分の夕飯要否（yes/no/unset）や帰宅予定（時刻/在宅/未定）を更新する。',
    inputSchema: {
      type: 'object',
      properties: {
        dinner: { type: 'string', enum: ['yes', 'no', 'unset'], description: '夕飯: yes=いる, no=不要, unset=未定に戻す' },
        return_time: { type: 'string', description: '例: 19:30頃 / 在宅 / 未定（空や未定でクリア）' },
      },
    },
  },
  {
    name: 'get_finance_summary',
    description: '指定月（既定は今月）の家計支出合計・カテゴリ内訳・未精算立替・共通口座残高・直近明細を取得する。',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM（省略時は今月）' },
      },
    },
  },
  {
    name: 'record_expense',
    description: '家計の支出または立替を記録する（立替元・立替先は husband=夫, wife=妻, house=家）。',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'integer', description: '金額（円）' },
        merchant: { type: 'string', description: '店名・用途' },
        category: {
          type: 'string',
          enum: ['食費', '日用品', '外食', '光熱費', '交通', '住居・家具', '未分類'],
        },
        payer: { type: 'string', enum: ['husband', 'wife', 'house'], description: '立替元（払った人/口座）' },
        bearer: { type: 'string', enum: ['husband', 'wife', 'house'], description: '立替先（本来の負担）' },
        date: { type: 'string', description: 'YYYY-MM-DD（省略時は今日）' },
        memo: { type: 'string' },
      },
      required: ['amount', 'merchant'],
    },
  },
  {
    name: 'delete_expense',
    description: '直近の明細、またはキーワードに一致する最新の明細を削除する。',
    inputSchema: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: '店名や用途（省略時は最新1件）' },
      },
    },
  },
  {
    name: 'settle_expenses',
    description: '未精算の立替をすべて一括精算済みに更新する。',
    inputSchema: {
      type: 'object',
      properties: {
        memo: { type: 'string' },
      },
    },
  },
  {
    name: 'record_shared_balance',
    description: '今月の共通口座残高を記録する。',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'integer', description: '残高（円）' },
        memo: { type: 'string' },
      },
      required: ['amount'],
    },
  },
  {
    name: 'list_albums',
    description: 'ふたりのアルバム一覧（GoogleフォトURL・予定/家計リンク付き）を取得する。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'submit_app_feedback',
    description: 'ユーザーから Futari Hub アプリ自体の改修要望・UI改善・バグ報告があった際に記録・Issue登録する。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
        category: { type: 'string', enum: ['feature', 'bug', 'ui'] },
      },
      required: ['title', 'body'],
    },
  },
];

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

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Base64Url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return toBase64Url(new Uint8Array(digest));
}

async function hmacSign(payloadB64: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  return toBase64Url(new Uint8Array(sig));
}

async function createSignedToken(payload: Record<string, unknown>, secret: string): Promise<string> {
  const b64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSign(b64, secret);
  return `${b64}.${sig}`;
}

async function verifySignedToken<T>(token: string, secret: string): Promise<T | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = await hmacSign(parts[0], secret);
  if (parts[1] !== expected) return null;
  try {
    return JSON.parse(fromBase64Url(parts[0])) as T;
  } catch {
    return null;
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderOAuthConsentPage(params: {
  baseUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  error?: string;
}): Response {
  const html = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Futari Hub MCP 連携</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif; background:#F2F2F7; color:#1C1C1E; display:flex; align-items:center; justify-content:center; min-height:100dvh; padding:20px; box-sizing:border-box; }
    .card { width:100%; max-width:390px; background:#fff; border-radius:20px; padding:26px 22px; box-shadow:0 8px 28px rgba(0,0,0,.06); }
    h1 { margin:0 0 8px; font-size:19px; }
    p { margin:0 0 16px; font-size:13px; line-height:1.6; color:#636366; }
    .err { background:#FEE2E2; color:#991B1B; padding:10px 12px; border-radius:10px; font-size:12px; margin-bottom:14px; }
    input[type=password], input[type=text] { width:100%; box-sizing:border-box; padding:12px 14px; border-radius:12px; border:1px solid #D1D1D6; font-size:14px; font-family:monospace; margin-bottom:14px; }
    button { width:100%; background:#0F766E; color:#fff; border:none; border-radius:12px; padding:13px; font-size:15px; font-weight:600; cursor:pointer; }
  </style>
</head>
<body>
  <form class="card" method="POST" action="${escapeHtml(params.baseUrl)}/authorize">
    <h1>Futari Hub と Gemini を連携</h1>
    <p>Futari Hub アプリの「設定 → Gemini (MCP) 連携」で発行した接続トークン（<code>fhm_...</code>）を入力してください。</p>
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ''}
    <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
    <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
    <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
    <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
    <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
    <input type="password" name="mcp_token" placeholder="fhm_..." required autocomplete="off" />
    <button type="submit">連携を許可する</button>
  </form>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function resolveActorFromToken(
  adminClient: ReturnType<typeof createClient>,
  rawBearer: string,
  hmacSecret: string,
): Promise<HouseholdActor | null> {
  const token = rawBearer.trim();
  if (!token) return null;

  // 1. OAuth 2.1 発行アクセストークン (fh_oauth_...)
  if (token.startsWith('fh_oauth_')) {
    const payload = await verifySignedToken<{
      uid: string;
      hhId: string;
      exp: number;
    }>(token.slice('fh_oauth_'.length), hmacSecret);
    if (!payload || Date.now() > payload.exp) return null;

    const { data: user } = await adminClient
      .from('users')
      .select('id, household_id, display_name, party_role')
      .eq('id', payload.uid)
      .eq('household_id', payload.hhId)
      .maybeSingle();
    if (!user?.household_id) return null;

    return {
      householdId: user.household_id,
      userId: user.id,
      displayName: user.display_name || 'メンバー',
      partyRole: user.party_role === 'wife' ? 'wife' : 'husband',
      source: 'mcp',
    };
  }

  // 2. 直接発行 MCP トークン (fhm_...)
  const hash = await sha256Hex(token);
  const { data: row } = await adminClient
    .from('mcp_tokens')
    .select('id, household_id, user_id')
    .eq('token_hash', hash)
    .maybeSingle();

  if (!row?.household_id || !row.user_id) return null;

  const { data: user } = await adminClient
    .from('users')
    .select('id, household_id, display_name, party_role')
    .eq('id', row.user_id)
    .maybeSingle();
  if (!user?.household_id) return null;

  // 最終利用時刻を更新
  await adminClient
    .from('mcp_tokens')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', row.id);

  return {
    householdId: user.household_id,
    userId: user.id,
    displayName: user.display_name || 'メンバー',
    partyRole: user.party_role === 'wife' ? 'wife' : 'husband',
    source: 'mcp',
  };
}

async function handleMcpToolCall(
  adminClient: ReturnType<typeof createClient>,
  actor: HouseholdActor,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (name === 'get_household_overview') {
    return await getHouseholdOverview(adminClient, actor.householdId);
  }
  if (name === 'list_events') {
    const today = jstDateKey(0);
    let from = typeof args.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.from) ? args.from : today;
    let to = typeof args.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.to) ? args.to : from;
    if (args.range === 'tomorrow') {
      from = jstDateKey(1);
      to = from;
    } else if (args.range === 'week') {
      from = today;
      to = jstDateKey(6);
    }
    return { from, to, events: await listHouseholdEvents(adminClient, actor.householdId, from, to) };
  }
  if (name === 'list_tasks') {
    const lt =
      args.list_type === 'shopping' ||
      args.list_type === 'routine' ||
      args.list_type === 'project'
        ? args.list_type
        : 'all';
    return {
      tasks: await listHouseholdTasks(adminClient, actor.householdId, lt, Boolean(args.include_completed)),
    };
  }
  if (name === 'get_finance_summary') {
    return await getFinanceSummary(
      adminClient,
      actor.householdId,
      typeof args.month === 'string' ? args.month : undefined,
    );
  }
  if (name === 'list_albums') {
    return { albums: await listHouseholdAlbums(adminClient, actor.householdId) };
  }

  // Mutation tools → DomainAction へ変換して共通ドメイン層へ委譲
  const actions: DomainAction[] = [];

  if (name === 'manage_event') {
    const op = String(args.operation ?? '');
    const title = String(args.title ?? '').trim();
    if (op === 'add') {
      actions.push({
        type: 'event',
        title,
        date: typeof args.date === 'string' ? args.date : undefined,
        start_time: typeof args.start_time === 'string' ? args.start_time : undefined,
        end_time: typeof args.end_time === 'string' ? args.end_time : undefined,
        owner:
          args.owner === 'me' || args.owner === 'partner' || args.owner === 'both'
            ? args.owner
            : 'both',
        recurrence:
          args.recurrence === 'weekly' || args.recurrence === 'monthly' || args.recurrence === 'yearly'
            ? args.recurrence
            : 'none',
        memo: typeof args.memo === 'string' ? args.memo : undefined,
      });
    } else if (op === 'update') {
      actions.push({
        type: 'update_event',
        keyword: title,
        new_title: typeof args.new_title === 'string' ? args.new_title : undefined,
        date: typeof args.date === 'string' ? args.date : undefined,
        start_time: typeof args.start_time === 'string' ? args.start_time : undefined,
        end_time: typeof args.end_time === 'string' ? args.end_time : undefined,
      });
    } else if (op === 'delete') {
      actions.push({
        type: 'delete_event',
        keyword: title,
        date: typeof args.date === 'string' ? args.date : undefined,
      });
    }
  } else if (name === 'manage_shopping') {
    const op = String(args.operation ?? '');
    const items = Array.isArray(args.items) ? args.items.map(String).filter(Boolean) : [];
    if (op === 'add') actions.push({ type: 'buy', items });
    else if (op === 'bought') actions.push({ type: 'bought', items });
    else if (op === 'delete') {
      for (const kw of items) actions.push({ type: 'delete_shopping', keyword: kw });
    }
  } else if (name === 'manage_task') {
    const op = String(args.operation ?? '');
    const title = String(args.title ?? '').trim();
    const assignee =
      args.assignee === 'husband' || args.assignee === 'wife' || args.assignee === 'none'
        ? args.assignee
        : undefined;
    if (op === 'add_project') {
      actions.push({
        type: 'add_project',
        title,
        date: typeof args.due_date === 'string' ? args.due_date : undefined,
        assignee,
        subtasks: Array.isArray(args.subtasks) ? args.subtasks.map(String) : undefined,
        memo: typeof args.memo === 'string' ? args.memo : undefined,
      });
    } else if (op === 'add_routine') {
      actions.push({
        type: 'add_routine',
        title,
        date: typeof args.due_date === 'string' ? args.due_date : undefined,
        assignee,
        recurrence:
          args.recurrence === 'daily' ||
          args.recurrence === 'weekly' ||
          args.recurrence === 'biweekly' ||
          args.recurrence === 'monthly'
            ? args.recurrence
            : 'weekly',
        memo: typeof args.memo === 'string' ? args.memo : undefined,
      });
    } else if (op === 'complete') {
      actions.push({ type: 'complete_task', keyword: title });
    }
  } else if (name === 'update_daily_status') {
    if (args.dinner === 'yes') actions.push({ type: 'dinner', needed: true });
    else if (args.dinner === 'no') actions.push({ type: 'dinner', needed: false });
    else if (args.dinner === 'unset') actions.push({ type: 'dinner', clear: true });

    if (typeof args.return_time === 'string') {
      const rt = args.return_time.trim();
      if (!rt || rt === '未定') actions.push({ type: 'return_time', clear: true });
      else actions.push({ type: 'return_time', time: rt });
    }
  } else if (name === 'record_expense') {
    actions.push({
      type: 'expense',
      amount: Number(args.amount ?? 0),
      merchant: String(args.merchant ?? '記録'),
      category: typeof args.category === 'string' ? args.category : '未分類',
      payer:
        args.payer === 'husband' || args.payer === 'wife' || args.payer === 'house'
          ? (args.payer as PartyId)
          : actor.partyRole,
      bearer:
        args.bearer === 'husband' || args.bearer === 'wife' || args.bearer === 'house'
          ? (args.bearer as PartyId)
          : 'house',
      date: typeof args.date === 'string' ? args.date : undefined,
      memo: typeof args.memo === 'string' ? args.memo : undefined,
    });
  } else if (name === 'delete_expense') {
    actions.push({
      type: 'delete_expense',
      keyword: typeof args.keyword === 'string' ? args.keyword : '',
    });
  } else if (name === 'settle_expenses') {
    actions.push({
      type: 'settle',
      memo: typeof args.memo === 'string' ? args.memo : undefined,
    });
  } else if (name === 'record_shared_balance') {
    actions.push({
      type: 'record_balance',
      amount: Number(args.amount ?? 0),
      memo: typeof args.memo === 'string' ? args.memo : undefined,
    });
  } else if (name === 'submit_app_feedback') {
    actions.push({
      type: 'feedback',
      title: String(args.title ?? ''),
      body: String(args.body ?? ''),
      feedback_category:
        args.category === 'bug' || args.category === 'ui' ? args.category : 'feature',
    });
  } else {
    throw new Error(`Unknown tool: ${name}`);
  }

  const res = await executeDomainActions(adminClient, actor, actions);
  return {
    ok: true,
    summary: res.summaries.join(' / '),
    message: res.replyParts.join('\n') || '完了しました',
    mutatedSections: res.mutatedSections,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const hmacSecret = (
    Deno.env.get('LINE_AUTH_HMAC_SECRET') ?? supabaseServiceKey.slice(0, 32)
  ).trim();
  const baseUrl = `${supabaseUrl}/functions/v1/futari-mcp`;

  const url = new URL(req.url);
  // /functions/v1/futari-mcp 以降のサブパスを抽出
  const subPath = url.pathname.replace(/^.*?\/futari-mcp/, '') || '/';

  // 1. OAuth 2.1 Protected Resource Metadata (RFC 9728)
  if (req.method === 'GET' && subPath.startsWith('/.well-known/oauth-protected-resource')) {
    return new Response(
      JSON.stringify({
        resource: baseUrl,
        authorization_servers: [baseUrl],
        bearer_methods_supported: ['header'],
        scopes_supported: ['futari:read', 'futari:write'],
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  // 2. OAuth 2.1 Authorization Server Metadata (RFC 8414)
  if (
    req.method === 'GET' &&
    (subPath.startsWith('/.well-known/oauth-authorization-server') ||
      subPath.startsWith('/.well-known/openid-configuration'))
  ) {
    return new Response(
      JSON.stringify({
        issuer: baseUrl,
        authorization_endpoint: `${baseUrl}/authorize`,
        token_endpoint: `${baseUrl}/token`,
        registration_endpoint: `${baseUrl}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: ['futari:read', 'futari:write'],
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  // 3. Dynamic Client Registration (RFC 7591)
  if (req.method === 'POST' && subPath === '/register') {
    const body = (await req.json().catch(() => ({}))) as {
      client_name?: string;
      redirect_uris?: string[];
    };
    const redirectUris = Array.isArray(body.redirect_uris)
      ? body.redirect_uris.filter((u) => typeof u === 'string' && /^https:\/\//i.test(u))
      : [];
    if (redirectUris.length === 0) {
      return new Response(JSON.stringify({ error: 'invalid_redirect_uri' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const clientId = `fh_client_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    return new Response(
      JSON.stringify({
        client_id: clientId,
        client_name: body.client_name || 'Gemini Custom App',
        redirect_uris: redirectUris,
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
      { status: 201, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 4. OAuth Authorize Consent UI (GET / POST)
  if (subPath === '/authorize') {
    if (req.method === 'GET') {
      const clientId = url.searchParams.get('client_id') ?? '';
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      const state = url.searchParams.get('state') ?? '';
      const codeChallenge = url.searchParams.get('code_challenge') ?? '';
      const codeChallengeMethod = url.searchParams.get('code_challenge_method') ?? 'S256';
      if (!redirectUri || !/^https:\/\//i.test(redirectUri)) {
        return new Response('Invalid redirect_uri', { status: 400 });
      }
      return renderOAuthConsentPage({
        baseUrl,
        clientId,
        redirectUri,
        state,
        codeChallenge,
        codeChallengeMethod,
      });
    }

    if (req.method === 'POST') {
      const form = await req.formData();
      const clientId = String(form.get('client_id') ?? '');
      const redirectUri = String(form.get('redirect_uri') ?? '');
      const state = String(form.get('state') ?? '');
      const codeChallenge = String(form.get('code_challenge') ?? '');
      const codeChallengeMethod = String(form.get('code_challenge_method') ?? 'S256');
      const mcpToken = String(form.get('mcp_token') ?? '').trim();

      const actor = await resolveActorFromToken(adminClient, mcpToken, hmacSecret);
      if (!actor || !actor.userId) {
        return renderOAuthConsentPage({
          baseUrl,
          clientId,
          redirectUri,
          state,
          codeChallenge,
          codeChallengeMethod,
          error: 'トークンが無効です。Futari Hub の設定画面から発行したトークンを確認してください。',
        });
      }

      const code = await createSignedToken(
        {
          uid: actor.userId,
          hhId: actor.householdId,
          redirectUri,
          codeChallenge,
          exp: Date.now() + 5 * 60_000,
        },
        hmacSecret,
      );

      const cb = new URL(redirectUri);
      cb.searchParams.set('code', code);
      if (state) cb.searchParams.set('state', state);
      return Response.redirect(cb.toString(), 302);
    }
  }

  // 5. OAuth Token Exchange (PKCE S256)
  if (req.method === 'POST' && subPath === '/token') {
    const contentType = req.headers.get('content-type') ?? '';
    let code = '';
    let codeVerifier = '';
    let redirectUri = '';
    if (contentType.includes('application/json')) {
      const j = (await req.json().catch(() => ({}))) as Record<string, string>;
      code = j.code ?? '';
      codeVerifier = j.code_verifier ?? '';
      redirectUri = j.redirect_uri ?? '';
    } else {
      const form = await req.formData().catch(() => new FormData());
      code = String(form.get('code') ?? '');
      codeVerifier = String(form.get('code_verifier') ?? '');
      redirectUri = String(form.get('redirect_uri') ?? '');
    }

    const decoded = await verifySignedToken<{
      uid: string;
      hhId: string;
      redirectUri: string;
      codeChallenge: string;
      exp: number;
    }>(code, hmacSecret);

    if (!decoded || Date.now() > decoded.exp) {
      return new Response(JSON.stringify({ error: 'invalid_grant' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (redirectUri && decoded.redirectUri && redirectUri !== decoded.redirectUri) {
      return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'redirect_uri mismatch' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (decoded.codeChallenge) {
      const computed = await sha256Base64Url(codeVerifier);
      if (computed !== decoded.codeChallenge) {
        return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'PKCE verification failed' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    const expiresIn = 90 * 24 * 3600; // 90 days
    const signedAccess = await createSignedToken(
      {
        uid: decoded.uid,
        hhId: decoded.hhId,
        exp: Date.now() + expiresIn * 1000,
      },
      hmacSecret,
    );

    return new Response(
      JSON.stringify({
        access_token: `fh_oauth_${signedAccess}`,
        token_type: 'Bearer',
        expires_in: expiresIn,
        scope: 'futari:read futari:write',
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  // 6. Health check on GET / (return 405 for pure SSE stream requests per MCP Streamable HTTP spec)
  if (req.method === 'GET' && (subPath === '/' || subPath === '')) {
    const accept = req.headers.get('accept') ?? '';
    if (accept.includes('text/event-stream') && !accept.includes('text/html')) {
      return new Response('SSE stream not supported on GET; use POST', {
        status: 405,
        headers: corsHeaders,
      });
    }
    return new Response(
      JSON.stringify({
        ok: true,
        name: 'futari-hub-mcp',
        version: '1.0.0',
        transport: 'streamable-http',
        toolsCount: MCP_TOOLS.length,
        oauthMetadata: `${baseUrl}/.well-known/oauth-protected-resource`,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  if (req.method === 'DELETE') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // 7. Streamable HTTP MCP JSON-RPC Endpoint (POST)
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const rawToken = bearerMatch?.[1]?.trim() ?? req.headers.get('x-api-key')?.trim() ?? '';

  const actor = rawToken ? await resolveActorFromToken(adminClient, rawToken, hmacSecret) : null;
  if (!actor) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
        'WWW-Authenticate': `Bearer realm="futari-hub", resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
      },
    });
  }

  let body: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };
  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  const id = body.id ?? null;
  const method = body.method ?? '';

  // Notifications have no id and expect 202 Accepted
  if (method.startsWith('notifications/')) {
    return new Response(null, { status: 202, headers: corsHeaders });
  }

  const rpcOk = (result: unknown) =>
    new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  const rpcErr = (code: number, message: string) =>
    new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  if (method === 'initialize') {
    return rpcOk({
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'futari-hub-mcp', version: '1.0.0' },
    });
  }

  if (method === 'ping') {
    return rpcOk({});
  }

  if (method === 'tools/list') {
    return rpcOk({ tools: MCP_TOOLS });
  }

  if (method === 'tools/call') {
    const toolName = String(body.params?.name ?? '');
    const toolArgs = (body.params?.arguments ?? {}) as Record<string, unknown>;
    try {
      const result = await handleMcpToolCall(adminClient, actor, toolName, toolArgs);
      return rpcOk({
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      });
    } catch (err) {
      return rpcOk({
        isError: true,
        content: [
          {
            type: 'text',
            text: err instanceof Error ? err.message : 'Tool execution error',
          },
        ],
      });
    }
  }

  return rpcErr(-32601, `Method not found: ${method}`);
});
