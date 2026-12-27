-- Futari Hub: Chat timeline & LINE Messaging API group/bot integration

alter table public.households
  add column if not exists line_group_id text,
  add column if not exists line_bot_url text;

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  sender_user_id uuid references public.users(id) on delete set null,
  sender_name text not null default 'システム',
  sender_type text not null check (sender_type in ('user', 'bot', 'notification')) default 'user',
  body text not null,
  action_summary text,
  source text not null check (source in ('app', 'line')) default 'app',
  created_at timestamptz not null default now()
);

create index if not exists idx_chat_messages_household_created
  on public.chat_messages(household_id, created_at desc);

alter table public.chat_messages enable row level security;

create policy "chat_messages_household_all"
  on public.chat_messages for all
  using (household_id = public.current_household_id())
  with check (household_id = public.current_household_id());

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages'
  ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
end $$;
