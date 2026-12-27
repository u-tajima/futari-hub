-- 20261227000005_albums_and_google_photos.sql
-- アルバム機能（Googleフォト Picker / 共有アルバム連携 + カレンダー予定・家計支出との相互連携）

create table if not exists public.albums (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  album_date date,
  memo text,
  google_photos_url text,
  cover_photo_url text,
  linked_event_id uuid references public.events(id) on delete set null,
  linked_transaction_id uuid references public.transactions(id) on delete set null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists albums_household_date_idx
  on public.albums (household_id, album_date desc nulls last, created_at desc);
create index if not exists albums_linked_event_idx
  on public.albums (linked_event_id) where linked_event_id is not null;
create index if not exists albums_linked_tx_idx
  on public.albums (linked_transaction_id) where linked_transaction_id is not null;

create table if not exists public.album_photos (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  album_id uuid not null references public.albums(id) on delete cascade,
  storage_path text,
  photo_url text not null,
  google_media_id text,
  filename text,
  mime_type text,
  taken_at timestamptz,
  caption text,
  added_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists album_photos_album_idx
  on public.album_photos (album_id, taken_at desc nulls last, created_at desc);
create index if not exists album_photos_household_idx
  on public.album_photos (household_id);
create unique index if not exists album_photos_album_google_media_uidx
  on public.album_photos (album_id, google_media_id) where google_media_id is not null;

alter table public.albums enable row level security;
alter table public.album_photos enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'albums' and policyname = 'albums_household_all'
  ) then
    create policy albums_household_all on public.albums
      for all to authenticated
      using (household_id = public.current_household_id())
      with check (household_id = public.current_household_id());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'album_photos' and policyname = 'album_photos_household_all'
  ) then
    create policy album_photos_household_all on public.album_photos
      for all to authenticated
      using (household_id = public.current_household_id())
      with check (household_id = public.current_household_id());
  end if;
end $$;

-- Supabase Storage bucket for cached Google Photos Picker & uploaded couple photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'album-photos',
  'album-photos',
  true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'album_photos_storage_insert'
  ) then
    create policy album_photos_storage_insert on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'album-photos'
        and (storage.foldername(name))[1] = public.current_household_id()::text
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'album_photos_storage_delete'
  ) then
    create policy album_photos_storage_delete on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'album-photos'
        and (storage.foldername(name))[1] = public.current_household_id()::text
      );
  end if;
end $$;

-- Realtime publication
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'albums'
  ) then
    alter publication supabase_realtime add table public.albums;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'album_photos'
  ) then
    alter publication supabase_realtime add table public.album_photos;
  end if;
end $$;
