-- 20261228000001_feedback_and_unhide_google.sql
-- 1. AI要望ピックアップ用テーブル（GitHub Issue 連携＋バックアップ保存）
-- 2. 既存の Google カレンダー予定をすべて詳細表示状態へ移行（非表示機能廃止）

create table if not exists public.feedback_requests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade,
  user_id uuid references public.users(id) on delete set null,
  title text not null,
  body text not null,
  category text not null default 'feature' check (category in ('feature', 'bug', 'ui')),
  source text not null default 'app' check (source in ('app', 'line')),
  github_issue_number integer,
  github_issue_url text,
  created_at timestamptz not null default now()
);

create index if not exists feedback_requests_household_idx
  on public.feedback_requests (household_id, created_at desc);

alter table public.feedback_requests enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'feedback_requests' and policyname = 'feedback_requests_household_all'
  ) then
    create policy feedback_requests_household_all on public.feedback_requests
      for all to authenticated
      using (household_id = public.current_household_id())
      with check (household_id = public.current_household_id());
  end if;
end $$;

update public.events
set
  title = coalesce(nullif(google_raw_title, ''), title),
  memo = coalesce(google_raw_memo, memo),
  is_details_revealed = true
where source = 'google' and coalesce(is_details_revealed, false) = false;
