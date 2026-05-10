-- Canonical schema changes now live in supabase/migrations/.
-- Keep this snapshot in sync with the latest migration for quick inspection.

create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null check (char_length(display_name) between 1 and 18),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.campaign_progress (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  unlocked_level_ids text[] not null default array['1']::text[],
  completed_level_ids text[] not null default array[]::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.leaderboard_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 18),
  level_id text not null,
  level_label text not null,
  time_seconds numeric(10, 2) not null check (time_seconds >= 0),
  completed_at timestamptz not null default now()
);

create index if not exists leaderboard_entries_level_time_idx
  on public.leaderboard_entries (level_id, time_seconds asc);

create index if not exists leaderboard_entries_user_completed_idx
  on public.leaderboard_entries (user_id, completed_at desc);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  initial_display_name text;
begin
  initial_display_name := left(trim(coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1), 'IranRunner')), 18);

  if initial_display_name = '' then
    initial_display_name := 'IranRunner';
  end if;

  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, initial_display_name)
  on conflict (id) do update
    set email = excluded.email,
        display_name = excluded.display_name,
        updated_at = now();

  insert into public.campaign_progress (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute procedure public.set_updated_at();

drop trigger if exists campaign_progress_set_updated_at on public.campaign_progress;
create trigger campaign_progress_set_updated_at
before update on public.campaign_progress
for each row execute procedure public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.campaign_progress enable row level security;
alter table public.leaderboard_entries enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own
on public.profiles
for select
to authenticated
using (auth.uid() = id);

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own
on public.profiles
for insert
to authenticated
with check (auth.uid() = id);

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own
on public.profiles
for update
to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists campaign_progress_select_own on public.campaign_progress;
create policy campaign_progress_select_own
on public.campaign_progress
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists campaign_progress_insert_own on public.campaign_progress;
create policy campaign_progress_insert_own
on public.campaign_progress
for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists campaign_progress_update_own on public.campaign_progress;
create policy campaign_progress_update_own
on public.campaign_progress
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists leaderboard_entries_select_public on public.leaderboard_entries;
create policy leaderboard_entries_select_public
on public.leaderboard_entries
for select
using (true);

drop policy if exists leaderboard_entries_insert_own on public.leaderboard_entries;
create policy leaderboard_entries_insert_own
on public.leaderboard_entries
for insert
to authenticated
with check (auth.uid() = user_id);
