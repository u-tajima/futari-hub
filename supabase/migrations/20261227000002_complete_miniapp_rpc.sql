-- Futari Hub: Complete LINE Mini App RPCs, Privacy & Realtime setup

alter table public.users
  add column if not exists google_ical_url text;

-- 世帯作成 + 作成者を安全に所属させる RPC
create or replace function public.create_household_and_join(
  p_name text default 'ふたりの家',
  p_party_role text default 'husband'
)
returns public.households
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_household public.households;
begin
  v_code := 'FTR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));

  insert into public.households (name, invite_code, shared_account_links, shared_balance_snapshots)
  values (
    coalesce(nullif(trim(p_name), ''), 'ふたりの家'),
    v_code,
    '[
      {"id":"link-sbi","label":"共通口座 (住信SBI)","institution":"住信SBIネット銀行","url":"https://www.netbk.co.jp/contents/","kind":"bank"},
      {"id":"link-smbc","label":"共通カード (Vpass)","institution":"三井住友カード","url":"https://www.smbc-card.com/mem/index.jsp","kind":"card"}
    ]'::jsonb,
    '[]'::jsonb
  )
  returning * into v_household;

  update public.users
  set
    household_id = v_household.id,
    party_role = case when p_party_role in ('husband', 'wife') then p_party_role else 'husband' end
  where auth_uid = auth.uid();

  return v_household;
end;
$$;

-- 招待コードで参加 + ロール設定する RPC
create or replace function public.join_household_by_code(
  p_invite_code text,
  p_party_role text default 'wife'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_household_id uuid;
begin
  select id into v_household_id
  from public.households
  where upper(invite_code) = upper(trim(p_invite_code))
  limit 1;

  if v_household_id is null then
    raise exception 'Invalid invite code';
  end if;

  update public.users
  set
    household_id = v_household_id,
    party_role = case when p_party_role in ('husband', 'wife') then p_party_role else 'wife' end
  where auth_uid = auth.uid();

  return v_household_id;
end;
$$;

-- Realtime Publication へ不足テーブルを安全に追加
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'households'
  ) then
    alter publication supabase_realtime add table public.households;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'users'
  ) then
    alter publication supabase_realtime add table public.users;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'settlements'
  ) then
    alter publication supabase_realtime add table public.settlements;
  end if;
end $$;
