// Supabase Edge Function: futari-mcp
// Gemini アプリ（gemini.google.com カスタムアプリ MCP）向けの Streamable HTTP MCP サーバー。
//
// 認証・セキュリティ設計:
// 1. OAuth 2.1 + PKCE (S256必須) + Dynamic Client Registration (RFC 7591)
//    + Protected Resource Metadata (RFC 9728) + Resource Indicators (RFC 8707)
//    + Refresh Token / Token Revocation (RFC 7009)
// 2. 直接 Bearer トークン (fhm_...) もサポート（設定画面発行・SHA-256ハッシュ保存）
// 3. セキュリティ強化:
//    - OAuth トークン (access 1h / refresh 90d) に tokenId を紐付け、設定画面からの削除で即時失効
//    - redirect_uri を Google/Gemini 公式ドメインへ厳格制限 + DCR client_id 署名バインド
//    - 認可コードを DB (mcp_oauth_codes) でアトミックなワンタイム使い捨て検証
//    - 同意画面の CSRF トークン検証 + CSP / X-Frame-Options によるクリックジャッキング防止
//    - 全14ツールに MCP Tool Annotations (readOnlyHint / destructiveHint) を付与
// 4. すべてのツール実行は _shared/householdDomain.ts の共通ドメイン層に委譲。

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
  'Access-Control-Allow-Methods': 'GET, POST, HEAD, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'authorization, content-type, accept, mcp-session-id, mcp-protocol-version, x-api-key',
  'Access-Control-Expose-Headers': 'www-authenticate, mcp-session-id',
};

const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);

const MCP_TOOLS = [
  {
    name: 'get_household_overview',
    description:
      '今日の予定・夫婦の夕飯/帰宅ステータス・未購入の買い物・期限間近タスク・今月の出費サマリーを一括取得する。',
    inputSchema: { type: 'object', properties: {} },
    annotations: {
      title: '今日のホーム状況を取得',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'list_events',
    description:
      'カレンダー予定一覧を取得する。range="today"|"tomorrow"|"week" または from/to (YYYY-MM-DD) を指定。',
    inputSchema: {
      type: 'object',
      properties: {
        range: { type: 'string', enum: ['today', 'tomorrow', 'week'] },
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
      },
    },
    annotations: {
      title: 'カレンダー予定を取得',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'manage_event',
    description: 'カレンダー予定を追加・変更・削除する。削除は取り消せないため慎重に使用する。',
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
    annotations: {
      title: 'カレンダー予定を追加・変更・削除',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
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
    annotations: {
      title: '買い物・家事・手続き一覧を取得',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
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
    annotations: {
      title: '買い物リストを更新',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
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
    annotations: {
      title: '手続き・家事タスクを追加・完了',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'update_daily_status',
    description: '今日の自分の夕飯要否（yes/no/unset）や帰宅予定（時刻/在宅/未定）を更新する。',
    inputSchema: {
      type: 'object',
      properties: {
        dinner: {
          type: 'string',
          enum: ['yes', 'no', 'unset'],
          description: '夕飯: yes=いる, no=不要, unset=未定に戻す',
        },
        return_time: { type: 'string', description: '例: 19:30頃 / 在宅 / 未定（空や未定でクリア）' },
      },
    },
    annotations: {
      title: '今日の夕飯・帰宅予定を更新',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'get_finance_summary',
    description:
      '指定月（既定は今月）の家計支出合計・カテゴリ内訳・未精算立替・共通口座残高・直近明細を取得する。',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM（省略時は今月）' },
      },
    },
    annotations: {
      title: '家計サマリーを取得',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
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
    annotations: {
      title: '支出・立替を記録',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'delete_expense',
    description:
      '直近の明細、またはキーワードに一致する最新の明細を削除する（破壊的操作のためユーザーの明示指示時のみ実行）。',
    inputSchema: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: '店名や用途（省略時は最新1件）' },
      },
    },
    annotations: {
      title: '家計明細を削除',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'settle_expenses',
    description:
      '未精算の立替をすべて一括精算済みに更新する（破壊的操作のためユーザーの明示指示時のみ実行）。',
    inputSchema: {
      type: 'object',
      properties: {
        memo: { type: 'string' },
      },
    },
    annotations: {
      title: '未精算立替を一括精算',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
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
    annotations: {
      title: '共通口座残高を記録',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'list_albums',
    description: 'ふたりのアルバム一覧（GoogleフォトURL・予定/家計リンク付き）を取得する。',
    inputSchema: { type: 'object', properties: {} },
    annotations: {
      title: 'アルバム一覧を取得',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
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
    annotations: {
      title: 'アプリ改修要望・バグを報告',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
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

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function randomHex(byteLen = 32): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  if (!timingSafeEqualStr(parts[1], expected)) return null;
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

// 許可された OAuth redirect_uri か厳格に検証（Open Redirect / 認可コード漏洩対策）
function isAllowedRedirectUri(rawUri: string): boolean {
  let u: URL;
  try {
    u = new URL(rawUri);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  if (
    host === 'gemini.google.com' ||
    host === 'vertexaisearch.cloud.google.com' ||
    host.endsWith('.google.com') ||
    host.endsWith('.googleapis.com') ||
    host === 'oauth-redirect.googleusercontent.com' ||
    host === 'oauth-redirect-sandbox.googleusercontent.com' ||
    host === 'oauth-redirect-test.googleusercontent.com'
  ) {
    return true;
  }
  return false;
}

// 公開ベース URL を安全に解決（リバースプロキシ経由時は許可済みオリジンのみ採用）
function resolvePublicBaseUrl(req: Request, fallbackSupabaseUrl: string): string {
  const envPublicUrl = (Deno.env.get('PUBLIC_MCP_URL') ?? '').trim().replace(/\/+$/, '');
  const headerOrigin = (req.headers.get('x-mcp-public-origin') ?? '').trim().replace(/\/+$/, '');

  if (headerOrigin) {
    if (envPublicUrl && headerOrigin === envPublicUrl) {
      return headerOrigin;
    }
    // Cloudflare Workers 上の futari-mcp 専用プロキシオリジンのみ許可（Host Header Injection 防止）
    if (/^https:\/\/futari-mcp[a-z0-9-]*\.[a-z0-9-]+\.workers\.dev$/i.test(headerOrigin)) {
      return headerOrigin;
    }
  }

  if (envPublicUrl) return envPublicUrl;
  return `${fallbackSupabaseUrl}/functions/v1/futari-mcp`;
}

async function verifyDcrClientRedirect(
  clientId: string,
  redirectUri: string,
  hmacSecret: string,
): Promise<boolean> {
  if (!isAllowedRedirectUri(redirectUri)) return false;
  if (!clientId.startsWith('fhc_')) {
    // 非 DCR クライアント（URLベース client_id 等）でも Google 公式リダイレクト先のみ許可
    return true;
  }
  const payload = await verifySignedToken<{ r: string[]; n?: string; iat: number }>(
    clientId.slice('fhc_'.length),
    hmacSecret,
  );
  if (!payload || !Array.isArray(payload.r)) return false;
  return payload.r.includes(redirectUri);
}

function renderOAuthConsentPage(params: {
  baseUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  csrfToken: string;
  error?: string;
}): Response {
  const html = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>Futari Hub MCP 連携</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif; background:#F2F2F7; color:#1C1C1E; display:flex; align-items:center; justify-content:center; min-height:100dvh; padding:20px; box-sizing:border-box; }
    .card { width:100%; max-width:390px; background:#fff; border-radius:20px; padding:26px 22px; box-shadow:0 8px 28px rgba(0,0,0,.06); }
    h1 { margin:0 0 8px; font-size:19px; }
    p { margin:0 0 14px; font-size:13px; line-height:1.6; color:#636366; }
    .note { background:#F2F2F7; padding:10px 12px; border-radius:10px; font-size:12px; color:#3A3A3C; margin-bottom:14px; }
    .err { background:#FEE2E2; color:#991B1B; padding:10px 12px; border-radius:10px; font-size:12px; margin-bottom:14px; }
    input[type=password], input[type=text] { width:100%; box-sizing:border-box; padding:12px 14px; border-radius:12px; border:1px solid #D1D1D6; font-size:14px; font-family:monospace; margin-bottom:14px; }
    button { width:100%; background:#0F766E; color:#fff; border:none; border-radius:12px; padding:13px; font-size:15px; font-weight:600; cursor:pointer; }
  </style>
</head>
<body>
  <form class="card" method="POST" action="${escapeHtml(params.baseUrl)}/authorize">
    <h1>Futari Hub と Gemini を連携</h1>
    <p>Futari Hub アプリの「設定 → Gemini (MCP) 連携」で発行した接続トークン（<code>fhm_...</code>）を入力してください。</p>
    <div class="note">連携後も、設定画面からトークンを削除すれば即座にアクセスを停止できます。</div>
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ''}
    <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
    <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
    <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
    <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
    <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
    <input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />
    <input type="hidden" name="csrf_token" value="${escapeHtml(params.csrfToken)}" />
    <input type="password" name="mcp_token" placeholder="fhm_..." required autocomplete="off" />
    <button type="submit">連携を許可する</button>
  </form>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://oauth-redirect.googleusercontent.com https://oauth-redirect-sandbox.googleusercontent.com https://oauth-redirect-test.googleusercontent.com https://vertexaisearch.cloud.google.com https://gemini.google.com; frame-ancestors 'none'",
    },
  });
}

interface ResolvedAuth {
  actor: HouseholdActor;
  tokenId: string;
}

async function resolveActorFromMcpToken(
  adminClient: ReturnType<typeof createClient>,
  rawToken: string,
): Promise<ResolvedAuth | null> {
  const token = rawToken.trim();
  if (!token || !token.startsWith('fhm_')) return null;

  const hash = await sha256Hex(token);
  const { data: row } = await adminClient
    .from('mcp_tokens')
    .select('id, household_id, user_id')
    .eq('token_hash', hash)
    .maybeSingle();

  if (!row?.id || !row.household_id || !row.user_id) return null;

  const { data: user } = await adminClient
    .from('users')
    .select('id, household_id, display_name, party_role')
    .eq('id', row.user_id)
    .eq('household_id', row.household_id)
    .maybeSingle();
  if (!user?.household_id) return null;

  await adminClient
    .from('mcp_tokens')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', row.id);

  return {
    tokenId: row.id,
    actor: {
      householdId: user.household_id,
      userId: user.id,
      displayName: user.display_name || 'メンバー',
      partyRole: user.party_role === 'wife' ? 'wife' : 'husband',
      source: 'mcp',
    },
  };
}

async function resolveActorFromBearer(
  adminClient: ReturnType<typeof createClient>,
  rawBearer: string,
  hmacSecret: string,
  expectedResource: string,
): Promise<ResolvedAuth | null> {
  const token = rawBearer.trim();
  if (!token) return null;

  // 1. OAuth 2.1 発行アクセストークン (fh_oauth_...) — 元の mcp_tokens が未失効かも毎回検証
  if (token.startsWith('fh_oauth_')) {
    const payload = await verifySignedToken<{
      typ?: string;
      tid?: string;
      uid: string;
      hhId: string;
      aud?: string;
      exp: number;
    }>(token.slice('fh_oauth_'.length), hmacSecret);
    if (!payload || Date.now() > payload.exp) return null;
    if (payload.typ && payload.typ !== 'access') return null;
    // 旧トークン（tid なし）はセキュリティ強化のため失効扱い
    if (!payload.tid) return null;
    if (payload.aud && payload.aud !== expectedResource) return null;

    // 即時失効チェック: mcp_tokens に残っているか確認
    const { data: tokenRow } = await adminClient
      .from('mcp_tokens')
      .select('id, household_id, user_id')
      .eq('id', payload.tid)
      .eq('user_id', payload.uid)
      .eq('household_id', payload.hhId)
      .maybeSingle();
    if (!tokenRow?.id) return null;

    const { data: user } = await adminClient
      .from('users')
      .select('id, household_id, display_name, party_role')
      .eq('id', payload.uid)
      .eq('household_id', payload.hhId)
      .maybeSingle();
    if (!user?.household_id) return null;

    await adminClient
      .from('mcp_tokens')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', tokenRow.id);

    return {
      tokenId: tokenRow.id,
      actor: {
        householdId: user.household_id,
        userId: user.id,
        displayName: user.display_name || 'メンバー',
        partyRole: user.party_role === 'wife' ? 'wife' : 'husband',
        source: 'mcp',
      },
    };
  }

  // 2. 直接発行 MCP トークン (fhm_...)
  return await resolveActorFromMcpToken(adminClient, token);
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
      args.list_type === 'shopping' || args.list_type === 'routine' || args.list_type === 'project'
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
          args.owner === 'me' || args.owner === 'partner' || args.owner === 'both' ? args.owner : 'both',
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
      feedback_category: args.category === 'bug' || args.category === 'ui' ? args.category : 'feature',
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

function unauthorizedResponse(baseUrl: string): Response {
  return new Response(JSON.stringify({ error: 'unauthorized' }), {
    status: 401,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'WWW-Authenticate': `Bearer realm="futari-hub", resource_metadata="${baseUrl}/.well-known/oauth-protected-resource", scope="futari:read futari:write"`,
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const hmacSecret = (
    Deno.env.get('MCP_HMAC_SECRET') ??
    Deno.env.get('LINE_AUTH_HMAC_SECRET') ??
    supabaseServiceKey.slice(0, 32)
  ).trim();
  const baseUrl = resolvePublicBaseUrl(req, supabaseUrl);

  const url = new URL(req.url);
  // /functions/v1/futari-mcp 以降のサブパスを抽出
  const subPath = url.pathname.replace(/^.*?\/futari-mcp/, '') || '/';

  // 0. Health check (GET /health)
  if (req.method === 'GET' && subPath === '/health') {
    return new Response(
      JSON.stringify({
        ok: true,
        name: 'futari-hub-mcp',
        version: '1.1.0',
        transport: 'streamable-http',
        toolsCount: MCP_TOOLS.length,
        oauthMetadata: `${baseUrl}/.well-known/oauth-protected-resource`,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  // 1. OAuth 2.1 Protected Resource Metadata (RFC 9728)
  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    subPath.startsWith('/.well-known/oauth-protected-resource')
  ) {
    const body = JSON.stringify({
      resource: baseUrl,
      authorization_servers: [baseUrl],
      bearer_methods_supported: ['header'],
      scopes_supported: ['futari:read', 'futari:write'],
      resource_name: 'Futari Hub',
    });
    return new Response(req.method === 'HEAD' ? null : body, {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // 2. OAuth 2.1 Authorization Server Metadata (RFC 8414)
  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    (subPath.startsWith('/.well-known/oauth-authorization-server') ||
      subPath.startsWith('/.well-known/openid-configuration'))
  ) {
    const body = JSON.stringify({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/authorize`,
      token_endpoint: `${baseUrl}/token`,
      registration_endpoint: `${baseUrl}/register`,
      revocation_endpoint: `${baseUrl}/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['futari:read', 'futari:write'],
    });
    return new Response(req.method === 'HEAD' ? null : body, {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // 3. Dynamic Client Registration (RFC 7591) — redirect_uris をホワイトリスト検証 + 署名付き client_id 発行
  if (req.method === 'POST' && subPath === '/register') {
    const body = (await req.json().catch(() => ({}))) as {
      client_name?: string;
      redirect_uris?: string[];
    };
    const rawUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
    const validUris = rawUris.filter((u): u is string => typeof u === 'string' && isAllowedRedirectUri(u));
    if (validUris.length === 0 || validUris.length !== rawUris.length) {
      return new Response(
        JSON.stringify({
          error: 'invalid_redirect_uri',
          error_description: 'Only official Google/Gemini HTTPS redirect URIs are allowed.',
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const clientName = String(body.client_name || 'Gemini Custom App').slice(0, 80);
    const signedClient = await createSignedToken(
      { r: validUris, n: clientName, iat: Math.floor(Date.now() / 1000) },
      hmacSecret,
    );
    const clientId = `fhc_${signedClient}`;

    return new Response(
      JSON.stringify({
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: clientName,
        redirect_uris: validUris,
        grant_types: ['authorization_code', 'refresh_token'],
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
      const codeChallengeMethod = (url.searchParams.get('code_challenge_method') ?? 'S256').toUpperCase();
      const resource = url.searchParams.get('resource') ?? baseUrl;

      if (!redirectUri || !(await verifyDcrClientRedirect(clientId, redirectUri, hmacSecret))) {
        return new Response('Invalid client_id or redirect_uri', { status: 400 });
      }
      if (!codeChallenge || codeChallengeMethod !== 'S256') {
        return new Response('PKCE S256 code_challenge is required', { status: 400 });
      }

      const csrfToken = await createSignedToken(
        {
          cid: clientId,
          ru: redirectUri,
          st: state,
          cc: codeChallenge,
          res: resource,
          exp: Date.now() + 10 * 60_000,
        },
        hmacSecret,
      );

      return renderOAuthConsentPage({
        baseUrl,
        clientId,
        redirectUri,
        state,
        codeChallenge,
        codeChallengeMethod,
        resource,
        csrfToken,
      });
    }

    if (req.method === 'POST') {
      const form = await req.formData();
      const clientId = String(form.get('client_id') ?? '');
      const redirectUri = String(form.get('redirect_uri') ?? '');
      const state = String(form.get('state') ?? '');
      const codeChallenge = String(form.get('code_challenge') ?? '');
      const codeChallengeMethod = String(form.get('code_challenge_method') ?? 'S256').toUpperCase();
      const resource = String(form.get('resource') ?? baseUrl);
      const csrfToken = String(form.get('csrf_token') ?? '');
      const mcpToken = String(form.get('mcp_token') ?? '').trim();

      if (!redirectUri || !(await verifyDcrClientRedirect(clientId, redirectUri, hmacSecret))) {
        return new Response('Invalid client_id or redirect_uri', { status: 400 });
      }
      if (!codeChallenge || codeChallengeMethod !== 'S256') {
        return new Response('PKCE S256 code_challenge is required', { status: 400 });
      }

      const csrfPayload = await verifySignedToken<{
        cid: string;
        ru: string;
        st: string;
        cc: string;
        res: string;
        exp: number;
      }>(csrfToken, hmacSecret);

      if (
        !csrfPayload ||
        Date.now() > csrfPayload.exp ||
        csrfPayload.cid !== clientId ||
        csrfPayload.ru !== redirectUri ||
        csrfPayload.st !== state ||
        csrfPayload.cc !== codeChallenge
      ) {
        return new Response('Invalid or expired consent session. Please restart login.', { status: 400 });
      }

      const auth = await resolveActorFromMcpToken(adminClient, mcpToken);
      if (!auth || !auth.actor.userId) {
        const nextCsrf = await createSignedToken(
          {
            cid: clientId,
            ru: redirectUri,
            st: state,
            cc: codeChallenge,
            res: resource,
            exp: Date.now() + 10 * 60_000,
          },
          hmacSecret,
        );
        return renderOAuthConsentPage({
          baseUrl,
          clientId,
          redirectUri,
          state,
          codeChallenge,
          codeChallengeMethod,
          resource,
          csrfToken: nextCsrf,
          error: 'トークンが無効です。Futari Hub の設定画面から発行したトークン（fhm_...）を確認してください。',
        });
      }

      // 期限切れの古い認可コードを軽量掃除
      await adminClient
        .from('mcp_oauth_codes')
        .delete()
        .lt('expires_at', new Date(Date.now() - 3600_000).toISOString());

      // 256-bit ワンタイム認可コードを生成し SHA-256 ハッシュのみ DB 保存（有効5分）
      const rawCode = `fhcode_${randomHex(32)}`;
      const codeHash = await sha256Hex(rawCode);
      const { error: insertErr } = await adminClient.from('mcp_oauth_codes').insert({
        code_hash: codeHash,
        token_id: auth.tokenId,
        user_id: auth.actor.userId,
        household_id: auth.actor.householdId,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        resource: resource || baseUrl,
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      });

      if (insertErr) {
        return new Response('Failed to issue authorization code', { status: 500 });
      }

      const cb = new URL(redirectUri);
      cb.searchParams.set('code', rawCode);
      if (state) cb.searchParams.set('state', state);
      return Response.redirect(cb.toString(), 302);
    }
  }

  // 5. OAuth Token Exchange (authorization_code with atomic one-time check + PKCE S256, and refresh_token)
  if (req.method === 'POST' && subPath === '/token') {
    const contentType = req.headers.get('content-type') ?? '';
    const params: Record<string, string> = {};
    if (contentType.includes('application/json')) {
      const j = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      for (const [k, v] of Object.entries(j)) params[k] = String(v ?? '');
    } else if (contentType.includes('application/x-www-form-urlencoded')) {
      const sp = new URLSearchParams(await req.text());
      for (const [k, v] of sp.entries()) params[k] = v;
    } else {
      const form = await req.formData().catch(() => new FormData());
      for (const [k, v] of form.entries()) params[k] = String(v ?? '');
    }

    const grantType = params.grant_type || 'authorization_code';
    const tokenHeaders = {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    };

    if (grantType === 'refresh_token') {
      const refreshToken = (params.refresh_token ?? '').trim();
      if (!refreshToken.startsWith('fh_ref_')) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400, headers: tokenHeaders });
      }
      const refPayload = await verifySignedToken<{
        typ: string;
        tid: string;
        uid: string;
        hhId: string;
        aud: string;
        exp: number;
      }>(refreshToken.slice('fh_ref_'.length), hmacSecret);
      if (!refPayload || refPayload.typ !== 'refresh' || Date.now() > refPayload.exp || !refPayload.tid) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400, headers: tokenHeaders });
      }

      // 元の mcp_tokens が未失効か検証
      const { data: tokenRow } = await adminClient
        .from('mcp_tokens')
        .select('id')
        .eq('id', refPayload.tid)
        .eq('user_id', refPayload.uid)
        .eq('household_id', refPayload.hhId)
        .maybeSingle();
      if (!tokenRow?.id) {
        return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Token revoked' }), {
          status: 400,
          headers: tokenHeaders,
        });
      }

      const accessExpiresIn = 3600; // 1 hour
      const refreshExpiresIn = 90 * 24 * 3600; // 90 days
      const aud = refPayload.aud || baseUrl;
      const signedAccess = await createSignedToken(
        {
          typ: 'access',
          tid: refPayload.tid,
          uid: refPayload.uid,
          hhId: refPayload.hhId,
          aud,
          exp: Date.now() + accessExpiresIn * 1000,
        },
        hmacSecret,
      );
      const signedRefresh = await createSignedToken(
        {
          typ: 'refresh',
          tid: refPayload.tid,
          uid: refPayload.uid,
          hhId: refPayload.hhId,
          aud,
          exp: Date.now() + refreshExpiresIn * 1000,
        },
        hmacSecret,
      );

      return new Response(
        JSON.stringify({
          access_token: `fh_oauth_${signedAccess}`,
          refresh_token: `fh_ref_${signedRefresh}`,
          token_type: 'Bearer',
          expires_in: accessExpiresIn,
          scope: 'futari:read futari:write',
        }),
        { status: 200, headers: tokenHeaders },
      );
    }

    if (grantType !== 'authorization_code') {
      return new Response(JSON.stringify({ error: 'unsupported_grant_type' }), {
        status: 400,
        headers: tokenHeaders,
      });
    }

    const code = (params.code ?? '').trim();
    const codeVerifier = (params.code_verifier ?? '').trim();
    const redirectUri = (params.redirect_uri ?? '').trim();
    const clientId = (params.client_id ?? '').trim();
    const resource = (params.resource ?? '').trim();

    if (!code || !codeVerifier) {
      return new Response(
        JSON.stringify({ error: 'invalid_request', error_description: 'code and code_verifier are required' }),
        { status: 400, headers: tokenHeaders },
      );
    }

    // アトミックに 1 回限り消費（used_at IS NULL AND expires_at > now()）
    const codeHash = await sha256Hex(code);
    const nowIso = new Date().toISOString();
    const { data: consumed } = await adminClient
      .from('mcp_oauth_codes')
      .update({ used_at: nowIso })
      .eq('code_hash', codeHash)
      .is('used_at', null)
      .gt('expires_at', nowIso)
      .select('token_id, user_id, household_id, client_id, redirect_uri, code_challenge, resource')
      .maybeSingle();

    if (!consumed) {
      return new Response(
        JSON.stringify({ error: 'invalid_grant', error_description: 'Authorization code is invalid, expired, or already used' }),
        { status: 400, headers: tokenHeaders },
      );
    }

    if (redirectUri && consumed.redirect_uri !== redirectUri) {
      return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'redirect_uri mismatch' }), {
        status: 400,
        headers: tokenHeaders,
      });
    }
    if (clientId && consumed.client_id && consumed.client_id !== clientId) {
      return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'client_id mismatch' }), {
        status: 400,
        headers: tokenHeaders,
      });
    }

    const computedChallenge = await sha256Base64Url(codeVerifier);
    if (!timingSafeEqualStr(computedChallenge, consumed.code_challenge)) {
      return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'PKCE verification failed' }), {
        status: 400,
        headers: tokenHeaders,
      });
    }

    // 元の mcp_tokens が未失効か最終確認
    const { data: tokenRow } = await adminClient
      .from('mcp_tokens')
      .select('id')
      .eq('id', consumed.token_id)
      .maybeSingle();
    if (!tokenRow?.id) {
      return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Underlying token revoked' }), {
        status: 400,
        headers: tokenHeaders,
      });
    }

    const accessExpiresIn = 3600; // 1 hour
    const refreshExpiresIn = 90 * 24 * 3600; // 90 days
    const aud = resource || consumed.resource || baseUrl;

    const signedAccess = await createSignedToken(
      {
        typ: 'access',
        tid: consumed.token_id,
        uid: consumed.user_id,
        hhId: consumed.household_id,
        aud,
        exp: Date.now() + accessExpiresIn * 1000,
      },
      hmacSecret,
    );
    const signedRefresh = await createSignedToken(
      {
        typ: 'refresh',
        tid: consumed.token_id,
        uid: consumed.user_id,
        hhId: consumed.household_id,
        aud,
        exp: Date.now() + refreshExpiresIn * 1000,
      },
      hmacSecret,
    );

    return new Response(
      JSON.stringify({
        access_token: `fh_oauth_${signedAccess}`,
        refresh_token: `fh_ref_${signedRefresh}`,
        token_type: 'Bearer',
        expires_in: accessExpiresIn,
        scope: 'futari:read futari:write',
      }),
      { status: 200, headers: tokenHeaders },
    );
  }

  // 5.5. OAuth Token Revocation (RFC 7009)
  if (req.method === 'POST' && subPath === '/revoke') {
    const contentType = req.headers.get('content-type') ?? '';
    let tok = '';
    if (contentType.includes('application/x-www-form-urlencoded')) {
      tok = new URLSearchParams(await req.text()).get('token') ?? '';
    } else if (contentType.includes('application/json')) {
      const j = (await req.json().catch(() => ({}))) as { token?: string };
      tok = String(j.token ?? '');
    } else {
      const form = await req.formData().catch(() => new FormData());
      tok = String(form.get('token') ?? '');
    }
    tok = tok.trim();
    if (tok.startsWith('fh_oauth_') || tok.startsWith('fh_ref_')) {
      const raw = tok.startsWith('fh_oauth_') ? tok.slice('fh_oauth_'.length) : tok.slice('fh_ref_'.length);
      const p = await verifySignedToken<{ tid?: string }>(raw, hmacSecret);
      if (p?.tid) {
        await adminClient.from('mcp_tokens').delete().eq('id', p.tid);
      }
    } else if (tok.startsWith('fhm_')) {
      const h = await sha256Hex(tok);
      await adminClient.from('mcp_tokens').delete().eq('token_hash', h);
    }
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (req.method === 'DELETE') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // 6. 認証検証（HEAD / GET / POST のルートアクセスはすべて認証必須・未認証は一貫して 401 + WWW-Authenticate）
  const authHeader = req.headers.get('Authorization') ?? '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const rawToken = bearerMatch?.[1]?.trim() ?? req.headers.get('x-api-key')?.trim() ?? '';

  const resolved = rawToken
    ? await resolveActorFromBearer(adminClient, rawToken, hmacSecret, baseUrl)
    : null;
  if (!resolved) {
    return unauthorizedResponse(baseUrl);
  }

  if (req.method === 'HEAD') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (req.method === 'GET') {
    // Streamable HTTP: GET SSE ストリームは未提供のため 405
    return new Response('SSE stream not supported on GET; use POST', {
      status: 405,
      headers: corsHeaders,
    });
  }

  // 7. Streamable HTTP MCP JSON-RPC Endpoint (POST)
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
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
    const requestedVersion =
      typeof body.params?.protocolVersion === 'string' ? body.params.protocolVersion : '';
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
      ? requestedVersion
      : '2025-03-26';
    return rpcOk({
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'futari-hub-mcp', version: '1.1.0' },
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
      const result = await handleMcpToolCall(adminClient, resolved.actor, toolName, toolArgs);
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
