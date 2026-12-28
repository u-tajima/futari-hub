-- 20261228000002_security_hardening.sql
-- 1. album-photos バケットを完全非公開 (public = false) に変更し、世帯メンバー限定の SELECT ポリシーを追加
-- 2. create_household_and_join / join_household_by_code に auth.uid() 必須チェック + 招待コード8桁化 + 1世帯2人上限ロックを追加

update storage.buckets
set public = false
where id = 'album-photos';

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'album_photos_storage_select'
  ) then
    create policy album_photos_storage_select on storage.objects
      for select to authenticated
      using (
        bucket_id = 'album-photos'
        and (storage.foldername(name))[1] = public.current_household_id()::text
      );
  end if;
end $$;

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
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  -- 8桁ランダムコード（約43億通り）
  v_code := 'FTR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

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
  v_other_members integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select id into v_household_id
  from public.households
  where upper(invite_code) = upper(trim(p_invite_code))
  limit 1;

  if v_household_id is null then
    raise exception '招待コードが見つかりません';
  end if;

  -- 1世帯あたり最大2人まで（すでに2人所属済みなら3人目の参加を拒否）
  select count(*) into v_other_members
  from public.users
  where household_id = v_household_id
    and auth_uid is distinct from auth.uid();

  if v_other_members >= 2 then
    raise exception 'このグループはすでに2人参加済みです';
  end if;

  update public.users
  set
    household_id = v_household_id,
    party_role = case when p_party_role in ('husband', 'wife') then p_party_role else 'wife' end
  where auth_uid = auth.uid();

  return v_household_id;
end;
$$;
