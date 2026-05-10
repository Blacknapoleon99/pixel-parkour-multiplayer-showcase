alter table public.profiles
  add column if not exists access_tier text not null default 'pending' check (access_tier in ('pending', 'assistance', 'paid', 'supporter')),
  add column if not exists billing_status text not null default 'pending' check (billing_status in ('pending', 'waived', 'active')),
  add column if not exists needs_financial_assistance boolean not null default false,
  add column if not exists support_email text not null default 'Blacknapoleon99@gmail.com',
  add column if not exists stripe_customer_id text,
  add column if not exists last_checkout_session_id text,
  add column if not exists last_payment_completed_at timestamptz,
  add column if not exists donation_total_cents integer not null default 0 check (donation_total_cents >= 0);

update public.profiles
set
  access_tier = coalesce(nullif(access_tier, ''), 'pending'),
  billing_status = coalesce(nullif(billing_status, ''), 'pending'),
  support_email = coalesce(nullif(trim(support_email), ''), 'Blacknapoleon99@gmail.com'),
  donation_total_cents = greatest(coalesce(donation_total_cents, 0), 0);

create table if not exists public.billing_events (
  id uuid primary key default gen_random_uuid(),
  stripe_event_id text not null unique,
  user_id uuid not null references public.profiles(id) on delete cascade,
  checkout_session_id text,
  billing_kind text not null check (billing_kind in ('one_time_access', 'donation')),
  amount_cents integer not null default 0 check (amount_cents >= 0),
  currency text not null default 'usd',
  created_at timestamptz not null default now()
);

create index if not exists billing_events_user_created_idx
  on public.billing_events (user_id, created_at desc);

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

  return new;
end;
$$;

create or replace function public.protect_profile_system_fields()
returns trigger
language plpgsql
as $$
begin
  if auth.role() = 'authenticated' then
    new.email := old.email;
    new.access_tier := old.access_tier;
    new.billing_status := old.billing_status;
    new.needs_financial_assistance := old.needs_financial_assistance;
    new.support_email := old.support_email;
    new.stripe_customer_id := old.stripe_customer_id;
    new.last_checkout_session_id := old.last_checkout_session_id;
    new.last_payment_completed_at := old.last_payment_completed_at;
    new.donation_total_cents := old.donation_total_cents;
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_protect_system_fields on public.profiles;
create trigger profiles_protect_system_fields
before update on public.profiles
for each row execute procedure public.protect_profile_system_fields();

alter table public.billing_events enable row level security;

drop policy if exists billing_events_select_own on public.billing_events;
create policy billing_events_select_own
on public.billing_events
for select
to authenticated
using (auth.uid() = user_id);
