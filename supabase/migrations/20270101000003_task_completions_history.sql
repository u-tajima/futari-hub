-- 20270101000003_task_completions_history.sql
-- 完了したタスク（単発・繰り返し双方）の履歴を永続保存するテーブル

create table if not exists public.task_completions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete set null,
  task_title text not null,
  list_type text not null default 'project',
  recurrence_rule text not null default 'none',
  completed_by uuid references public.users(id) on delete set null,
  completed_at timestamptz not null default now()
);

create index if not exists task_completions_household_completed_idx
  on public.task_completions (household_id, completed_at desc);

alter table public.task_completions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'task_completions' and policyname = 'task_completions_household_all'
  ) then
    create policy task_completions_household_all on public.task_completions
      for all to authenticated
      using (household_id = public.current_household_id())
      with check (household_id = public.current_household_id());
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'task_completions'
  ) then
    alter publication supabase_realtime add table public.task_completions;
  end if;
end $$;
