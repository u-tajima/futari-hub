// Cloudflare Worker: futari-mcp
// Gemini カスタムアプリ（MCP）が要求するドメイン直下 /.well-known/oauth-protected-resource
// および /.well-known/oauth-authorization-server を標準 RFC 9728 / RFC 8414 形式で提供し、
// MCP 本体と OAuth 2.1 エンドポイントを Supabase Edge Function (futari-mcp) へ透過転送する。

interface Env {
  SUPABASE_MCP_ORIGIN: string;
}

const HOP_BY_HOP_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'cf-connecting-ip',
  'cf-ipcountry',
  'cf-ray',
  'cf-visitor',
]);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const incomingUrl = new URL(request.url);
    const upstreamBase = (env.SUPABASE_MCP_ORIGIN || '').replace(/\/+$/, '');
    if (!upstreamBase) {
      return new Response(JSON.stringify({ error: 'proxy_misconfigured' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const upstreamPath = incomingUrl.pathname === '/' ? '' : incomingUrl.pathname;
    const upstreamUrl = `${upstreamBase}${upstreamPath}${incomingUrl.search}`;

    const headers = new Headers();
    for (const [k, v] of request.headers.entries()) {
      if (!HOP_BY_HOP_HEADERS.has(k.toLowerCase())) {
        headers.set(k, v);
      }
    }
    headers.set('x-mcp-public-origin', `https://${incomingUrl.host}`);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

    try {
      const upstreamRes = await fetch(upstreamUrl, {
        method: request.method,
        headers,
        body: hasBody ? request.body : undefined,
        redirect: 'manual',
      });

      const resHeaders = new Headers(upstreamRes.headers);
      resHeaders.delete('content-encoding');
      resHeaders.delete('set-cookie');

      // Supabase Edge Functions ゲートウェイが HTML を text/plain + sandbox に書き換える仕様を補正
      if (incomingUrl.pathname === '/authorize' && upstreamRes.status === 200) {
        resHeaders.set('content-type', 'text/html; charset=utf-8');
        resHeaders.set(
          'content-security-policy',
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://oauth-redirect.googleusercontent.com https://oauth-redirect-sandbox.googleusercontent.com https://oauth-redirect-test.googleusercontent.com https://vertexaisearch.cloud.google.com https://gemini.google.com; frame-ancestors 'none'",
        );
      }

      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: resHeaders,
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'proxy_upstream_error',
          path: incomingUrl.pathname,
          method: request.method,
          message: err instanceof Error ? err.message : String(err),
        }),
      );
      return new Response(JSON.stringify({ error: 'bad_gateway' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  },
};
