-- Futari Hub: Google Calendar privacy import & 3-party (husband/wife/house) settlement

alter table public.users
  add column if not exists party_role text check (party_role in ('husband', 'wife')) default 'husband';

alter table public.events
  add column if not exists source text check (source in ('app', 'google')) not null default 'app',
  add column if not exists google_raw_title text,
  add column if not exists google_raw_memo text,
  add column if not exists is_details_revealed boolean not null default true;

alter table public.transactions
  add column if not exists payer_party text check (payer_party in ('husband', 'wife', 'house')) not null default 'house',
  add column if not exists bearer_party text check (bearer_party in ('husband', 'wife', 'house')) not null default 'house';

alter table public.settlements
  add column if not exists transfers jsonb not null default '[]'::jsonb;
