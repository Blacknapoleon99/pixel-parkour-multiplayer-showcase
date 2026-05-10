create table if not exists public.player_progression (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  level integer not null default 1 check (level >= 1),
  current_xp integer not null default 0 check (current_xp >= 0),
  total_xp integer not null default 0 check (total_xp >= 0),
  unspent_talent_points integer not null default 0 check (unspent_talent_points >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.player_talents (
  user_id uuid not null references public.profiles(id) on delete cascade,
  talent_id text not null,
  rank integer not null default 1 check (rank >= 0),
  unlocked_at timestamptz not null default now(),
  primary key (user_id, talent_id)
);

create table if not exists public.player_ability_loadout (
  user_id uuid not null references public.profiles(id) on delete cascade,
  slot_index integer not null check (slot_index between 0 and 5),
  ability_id text,
  keybind text not null,
  is_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, slot_index)
);

create table if not exists public.player_ui_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  ability_bar_position text not null default 'bottom' check (ability_bar_position in ('top', 'bottom')),
  visible_slot_count integer not null default 4 check (visible_slot_count between 3 and 6),
  compact_mode boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists player_progression_set_updated_at on public.player_progression;
create trigger player_progression_set_updated_at
before update on public.player_progression
for each row execute procedure public.set_updated_at();

drop trigger if exists player_ui_preferences_set_updated_at on public.player_ui_preferences;
create trigger player_ui_preferences_set_updated_at
before update on public.player_ui_preferences
for each row execute procedure public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  initial_display_name text;
  initial_access_tier text;
  initial_billing_status text;
  initial_support_email text;
begin
  initial_display_name := left(trim(coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1), 'IranRunner')), 18);
  initial_access_tier := coalesce(new.raw_user_meta_data ->> 'access_tier', 'pending');
  initial_billing_status := coalesce(new.raw_user_meta_data ->> 'billing_status', 'pending');
  initial_support_email := left(trim(coalesce(new.raw_user_meta_data ->> 'support_email', 'Blacknapoleon99@gmail.com')), 255);

  if initial_display_name = '' then
    initial_display_name := 'IranRunner';
  end if;

  if initial_access_tier not in ('pending', 'assistance', 'paid', 'supporter') then
    initial_access_tier := 'pending';
  end if;

  if initial_billing_status not in ('pending', 'waived', 'active') then
    initial_billing_status := 'pending';
  end if;

  if initial_support_email = '' then
    initial_support_email := 'Blacknapoleon99@gmail.com';
  end if;

  insert into public.profiles (
    id,
    email,
    display_name,
    access_tier,
    billing_status,
    needs_financial_assistance,
    support_email
  )
  values (
    new.id,
    new.email,
    initial_display_name,
    initial_access_tier,
    initial_billing_status,
    coalesce((new.raw_user_meta_data ->> 'needs_financial_assistance')::boolean, false),
    initial_support_email
  )
  on conflict (id) do update
    set email = excluded.email,
        display_name = excluded.display_name,
        access_tier = excluded.access_tier,
        billing_status = excluded.billing_status,
        needs_financial_assistance = excluded.needs_financial_assistance,
        support_email = excluded.support_email,
        updated_at = now();

  insert into public.campaign_progress (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  insert into public.player_progression (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  insert into public.player_ui_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

alter table public.player_progression enable row level security;
alter table public.player_talents enable row level security;
alter table public.player_ability_loadout enable row level security;
alter table public.player_ui_preferences enable row level security;

drop policy if exists player_progression_select_own on public.player_progression;
create policy player_progression_select_own
on public.player_progression
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists player_progression_insert_own on public.player_progression;
create policy player_progression_insert_own
on public.player_progression
for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists player_progression_update_own on public.player_progression;
create policy player_progression_update_own
on public.player_progression
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists player_talents_select_own on public.player_talents;
create policy player_talents_select_own
on public.player_talents
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists player_talents_insert_own on public.player_talents;
create policy player_talents_insert_own
on public.player_talents
for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists player_talents_update_own on public.player_talents;
create policy player_talents_update_own
on public.player_talents
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists player_talents_delete_own on public.player_talents;
create policy player_talents_delete_own
on public.player_talents
for delete
to authenticated
using (auth.uid() = user_id);

drop policy if exists player_ability_loadout_select_own on public.player_ability_loadout;
create policy player_ability_loadout_select_own
on public.player_ability_loadout
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists player_ability_loadout_insert_own on public.player_ability_loadout;
create policy player_ability_loadout_insert_own
on public.player_ability_loadout
for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists player_ability_loadout_update_own on public.player_ability_loadout;
create policy player_ability_loadout_update_own
on public.player_ability_loadout
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists player_ability_loadout_delete_own on public.player_ability_loadout;
create policy player_ability_loadout_delete_own
on public.player_ability_loadout
for delete
to authenticated
using (auth.uid() = user_id);

drop policy if exists player_ui_preferences_select_own on public.player_ui_preferences;
create policy player_ui_preferences_select_own
on public.player_ui_preferences
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists player_ui_preferences_insert_own on public.player_ui_preferences;
create policy player_ui_preferences_insert_own
on public.player_ui_preferences
for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists player_ui_preferences_update_own on public.player_ui_preferences;
create policy player_ui_preferences_update_own
on public.player_ui_preferences
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);
