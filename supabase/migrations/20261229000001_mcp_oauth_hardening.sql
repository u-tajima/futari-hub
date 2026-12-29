-- 20261229000001_mcp_oauth_hardening.sql
-- OAuth 2.1 認可コードのワンタイム使い捨て検証用テーブル。
-- 認可コード本体は保存せず SHA-256 ハッシュのみ保持し、使用時に used_at をアトミック更新する。
-- RLS 有効化・ポリシー未定義のため、service_role（Edge Function）のみアクセス可能。

create table if not exists public.mcp_oauth_codes (
  code_hash text primary key,
  token_id uuid not null references public.mcp_tokens(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  client_id text not null,
  redirect_uri text not null,
  code_challenge text not null,
  resource text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists mcp_oauth_codes_token_idx on public.mcp_oauth_codes (token_id);
create index if not exists mcp_oauth_codes_expires_idx on public.mcp_oauth_codes (expires_at);

alter table public.mcp_oauth_codes enable row level security;
