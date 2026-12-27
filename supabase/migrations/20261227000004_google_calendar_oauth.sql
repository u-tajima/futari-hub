-- Futari Hub: Google Calendar OAuth2 & Bidirectional Sync (Read / Create / Update / Delete)

alter table public.users
  add column if not exists google_connected boolean not null default false,
  add column if not exists google_email text;

alter table public.events
  add column if not exists google_event_id text,
  add column if not exists google_calendar_id text;

create unique index if not exists idx_events_google_unique
  on public.events(household_id, created_by, google_event_id)
  where google_event_id is not null;

-- OAuth トークン保存テーブル（RLS有効・クライアント直接アクセス不可、Edge Function service_role専用）
create table if not exists public.user_google_tokens (
  user_id uuid primary key references public.users(id) on delete cascade,
  google_email text,
  calendar_id text not null default 'primary',
  access_token text not null,
  refresh_token text,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.user_google_tokens enable row level security;
