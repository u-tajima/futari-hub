-- 20261228000003_mcp_tokens.sql
-- Gemini アプリ（カスタムアプリ MCP）等からの外部接続用トークン管理テーブル
-- 平文トークンはDBに保存せず SHA-256 ハッシュ (token_hash) のみを保持する。

create table if not exists public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  label text not null default 'Gemini アプリ',
  token_hash text not null unique,
  token_prefix text not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists mcp_tokens_user_idx on public.mcp_tokens (user_id, created_at desc);
create index if not exists mcp_tokens_household_idx on public.mcp_tokens (household_id);

alter table public.mcp_tokens enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'mcp_tokens' and policyname = 'mcp_tokens_own_all'
  ) then
    create policy mcp_tokens_own_all on public.mcp_tokens
      for all to authenticated
      using (
        household_id = public.current_household_id()
        and user_id in (select id from public.users where auth_uid = auth.uid())
      )
      with check (
        household_id = public.current_household_id()
        and user_id in (select id from public.users where auth_uid = auth.uid())
      );
  end if;
end $$;
