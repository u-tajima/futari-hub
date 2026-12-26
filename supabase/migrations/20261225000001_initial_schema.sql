-- Futari Hub: Initial Schema & RLS Migration
-- 夫婦2人専用の情報共有Webアプリ（LINE LIFF対応）

create extension if not exists "pgcrypto";

-- ============================================================
-- 1. households（世帯グループ）
-- ============================================================
create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'ふたりの家',
  invite_code text unique not null,
  shared_account_links jsonb not null default '[]'::jsonb,
  shared_balance_snapshots jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- ============================================================
-- 2. users（ユーザー）
-- ============================================================
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  auth_uid uuid unique references auth.users(id) on delete set null,
  household_id uuid references public.households(id) on delete set null,
  line_user_id text unique not null,
  display_name text not null,
  avatar_url text,
  accent_color text not null default '#1F4D3F',
  created_at timestamptz not null default now()
);

create index if not exists idx_users_household_id on public.users(household_id);

-- ============================================================
-- 3. events（予定）
-- ============================================================
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  owner_type text not null check (owner_type in ('me', 'partner', 'both')),
  created_by uuid references public.users(id) on delete set null,
  start_at timestamptz not null,
  end_at timestamptz,
  is_all_day boolean not null default false,
  recurrence_rule text check (recurrence_rule in ('none', 'weekly', 'monthly', 'yearly') or recurrence_rule is null),
  memo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_events_household_start on public.events(household_id, start_at);

-- ============================================================
-- 4. daily_statuses（クイックステータス: 夕飯・帰宅予定）
-- ============================================================
create table if not exists public.daily_statuses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  target_date date not null,
  dinner_needed boolean,
  return_time text,
  updated_at timestamptz not null default now(),
  unique (user_id, target_date)
);

create index if not exists idx_daily_statuses_household_date on public.daily_statuses(household_id, target_date);

-- ============================================================
-- 5. transactions（家計簿明細: 立替・現金・自動取込・CSV確定）
-- ============================================================
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  date date not null,
  amount integer not null check (amount > 0),
  merchant_name text, -- 仮計上時はNULLまたは「Visa加盟店」等
  category text not null default '食費',
  memo text,
  payer_type text not null check (payer_type in ('user', 'shared_account')),
  paid_by uuid references public.users(id) on delete set null,
  split_ratio_me integer not null default 50 check (split_ratio_me >= 0 and split_ratio_me <= 100),
  is_settled boolean not null default false,
  settled_at timestamptz,
  source text not null check (source in ('manual', 'email_auto', 'csv_import')) default 'manual',
  status text not null check (status in ('provisional', 'confirmed')) default 'confirmed',
  import_hash text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_transactions_household_date on public.transactions(household_id, date desc);
create index if not exists idx_transactions_provisional on public.transactions(household_id, status, amount, date);
create index if not exists idx_transactions_unsettled on public.transactions(household_id, payer_type, is_settled);

-- ============================================================
-- 6. settlements（精算履歴）
-- ============================================================
create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  from_user_id uuid references public.users(id) on delete set null,
  to_user_id uuid references public.users(id) on delete set null,
  amount integer not null check (amount >= 0),
  transaction_count integer not null default 0,
  note text,
  settled_at timestamptz not null default now()
);

create index if not exists idx_settlements_household_settled on public.settlements(household_id, settled_at desc);

-- ============================================================
-- 7. tasks（買い物リスト / ルーティン家事 / 手続き・プロジェクト）
-- ============================================================
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  list_type text not null check (list_type in ('shopping', 'routine', 'project')),
  title text not null,
  assignee_id uuid references public.users(id) on delete set null,
  due_date date,
  is_completed boolean not null default false,
  completed_by uuid references public.users(id) on delete set null,
  completed_at timestamptz,
  recurrence_rule text check (recurrence_rule in ('none', 'daily', 'weekly', 'biweekly', 'monthly') or recurrence_rule is null),
  subtasks jsonb not null default '[]'::jsonb,
  url text,
  memo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tasks_household_type on public.tasks(household_id, list_type, is_completed);
create index if not exists idx_tasks_household_due on public.tasks(household_id, due_date);

-- ============================================================
-- updated_at 自動更新トリガー
-- ============================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_events_updated_at on public.events;
create trigger trg_events_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

drop trigger if exists trg_daily_statuses_updated_at on public.daily_statuses;
create trigger trg_daily_statuses_updated_at
  before update on public.daily_statuses
  for each row execute function public.set_updated_at();

drop trigger if exists trg_transactions_updated_at on public.transactions;
create trigger trg_transactions_updated_at
  before update on public.transactions
  for each row execute function public.set_updated_at();

drop trigger if exists trg_tasks_updated_at on public.tasks;
create trigger trg_tasks_updated_at
  before update on public.tasks
  for each row execute function public.set_updated_at();

-- ============================================================
-- Helper Function: 現在の認証ユーザーの household_id を取得
-- ============================================================
create or replace function public.current_household_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select household_id
  from public.users
  where auth_uid = auth.uid()
  limit 1;
$$;

-- ============================================================
-- 世帯メンバー上限2名チェック（夫婦2人専用）
-- ============================================================
create or replace function public.enforce_max_two_members()
returns trigger
language plpgsql
as $$
declare
  member_count integer;
begin
  if new.household_id is null then
    return new;
  end if;

  select count(*) into member_count
  from public.users
  where household_id = new.household_id
    and id <> new.id;

  if member_count >= 2 then
    raise exception 'This household already has 2 members.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_users_max_two_members on public.users;
create trigger trg_users_max_two_members
  before insert or update of household_id on public.users
  for each row execute function public.enforce_max_two_members();

-- ============================================================
-- Row Level Security (RLS)
-- ============================================================
alter table public.households enable row level security;
alter table public.users enable row level security;
alter table public.events enable row level security;
alter table public.daily_statuses enable row level security;
alter table public.transactions enable row level security;
alter table public.settlements enable row level security;
alter table public.tasks enable row level security;

-- households
create policy "households_select_own"
  on public.households for select
  using (id = public.current_household_id());

create policy "households_insert_authenticated"
  on public.households for insert
  with check (auth.uid() is not null);

create policy "households_update_own"
  on public.households for update
  using (id = public.current_household_id());

-- users
create policy "users_select_household"
  on public.users for select
  using (auth_uid = auth.uid() or household_id = public.current_household_id());

create policy "users_insert_self"
  on public.users for insert
  with check (auth_uid = auth.uid());

create policy "users_update_self"
  on public.users for update
  using (auth_uid = auth.uid());

-- events
create policy "events_household_all"
  on public.events for all
  using (household_id = public.current_household_id())
  with check (household_id = public.current_household_id());

-- daily_statuses
create policy "daily_statuses_household_all"
  on public.daily_statuses for all
  using (household_id = public.current_household_id())
  with check (household_id = public.current_household_id());

-- transactions
create policy "transactions_household_all"
  on public.transactions for all
  using (household_id = public.current_household_id())
  with check (household_id = public.current_household_id());

-- settlements
create policy "settlements_household_all"
  on public.settlements for all
  using (household_id = public.current_household_id())
  with check (household_id = public.current_household_id());

-- tasks
create policy "tasks_household_all"
  on public.tasks for all
  using (household_id = public.current_household_id())
  with check (household_id = public.current_household_id());

-- ============================================================
-- 招待コードによるペアリング用 RPC（RLSを安全に経由）
-- ============================================================
create or replace function public.join_household_by_code(p_invite_code text)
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
  set household_id = v_household_id
  where auth_uid = auth.uid();

  return v_household_id;
end;
$$;

-- ============================================================
-- Realtime Publication（買い物リスト・ステータス・家計の即時同期）
-- ============================================================
alter publication supabase_realtime add table public.events;
alter publication supabase_realtime add table public.daily_statuses;
alter publication supabase_realtime add table public.transactions;
alter publication supabase_realtime add table public.tasks;
