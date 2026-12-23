-- Run once in a new Supabase project (SQL Editor).
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,30}$'),
  display_name text not null check (char_length(display_name) between 1 and 60),
  bio text not null default '' check (char_length(bio) <= 500),
  is_public boolean not null default true
);
create table if not exists public.media_catalog (
  id uuid primary key default gen_random_uuid(),
  catalog_key text not null unique check (char_length(catalog_key) between 1 and 512),
  title text not null check (char_length(title) between 1 and 200),
  type text not null check (type in ('movie','tv')),
  year int check (year between 1888 and 2100),
  poster text,
  genres text[] not null default '{}',
  runtime int check (runtime > 0 and runtime <= 10000),
  overview text not null default '',
  creator text not null default ''
);
create table if not exists public.entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  media_id uuid not null references public.media_catalog(id) on delete cascade,
  status text not null check (status in ('watched','watching','planned')),
  rating numeric(3,1) check (rating between 0 and 10),
  watched_date date,
  review text not null default '' check (char_length(review) <= 3000),
  favorite boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id,media_id)
);
create index if not exists entries_user_idx on public.entries(user_id);
create index if not exists entries_media_idx on public.entries(media_id);

-- Profile creation for signup; handle is generated from the user ID,
-- and can later be changed in Settings.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles(id, username, display_name)
  values (new.id, 'u_' || substr(replace(new.id::text,'-',''),1,24),
    coalesce(nullif(left(trim(new.raw_user_meta_data->>'display_name'),60),''),'Кинолюбитель'))
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists cinestats_new_user on auth.users;
create trigger cinestats_new_user after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Populate profiles for any existing users.
insert into public.profiles(id,username,display_name)
select id, 'u_' || substr(replace(id::text,'-',''),1,24),
  coalesce(nullif(left(trim(raw_user_meta_data->>'display_name'),60),''),'Кинолюбитель')
from auth.users on conflict (id) do nothing;

alter table public.profiles enable row level security;
alter table public.media_catalog enable row level security;
alter table public.entries enable row level security;
revoke all on public.profiles,public.entries,public.media_catalog from anon;
revoke all on public.profiles,public.entries,public.media_catalog from authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert on public.media_catalog to authenticated;
grant select, insert, update, delete on public.entries to authenticated;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (is_public or id = auth.uid());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists media_read on public.media_catalog;
create policy media_read on public.media_catalog for select to authenticated using (true);
drop policy if exists media_insert on public.media_catalog;
create policy media_insert on public.media_catalog for insert to authenticated with check (true);

drop policy if exists entries_read on public.entries;
create policy entries_read on public.entries for select to authenticated using (
  user_id = auth.uid() or exists (select 1 from public.profiles p where p.id = user_id and p.is_public)
);
drop policy if exists entries_insert on public.entries;
create policy entries_insert on public.entries for insert to authenticated with check (user_id = auth.uid());
drop policy if exists entries_update on public.entries;
create policy entries_update on public.entries for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists entries_delete on public.entries;
create policy entries_delete on public.entries for delete to authenticated using (user_id = auth.uid());
