-- ==============================================================================
-- NETRA Authentication & User Profiles Migration
-- Self-contained & idempotent: ensures app_role, user_profiles, helper
-- functions, automated provisioning trigger, backfill, and RLS policies.
-- ==============================================================================

begin;

-- 0. Ensure app_role enum exists even if run standalone
do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_role') then
    create type public.app_role as enum ('admin', 'investigator', 'analyst', 'viewer');
  end if;
end $$;

-- 1. Ensure user_profiles table has id (uuid FK -> auth.users), role, full_name, email
create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role public.app_role not null default 'viewer',
  full_name text,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles add column if not exists full_name text;
alter table public.user_profiles add column if not exists email text;

-- Helper functions required by RLS/role guard
create or replace function public.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.user_profiles where id = auth.uid()
$$;

create or replace function public.has_role(required public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_app_role() = any(required), false)
$$;

-- 2. Trigger function to automatically provision user_profile when a new user signs up in auth.users
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', 'Investigator'),
    new.email,
    'viewer'::app_role
  )
  on conflict (id) do update set
    full_name = coalesce(excluded.full_name, user_profiles.full_name),
    email = coalesce(excluded.email, user_profiles.email),
    updated_at = now();
  return new;
end;
$$;

-- Drop trigger if exists and recreate
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3. Row Level Security policies
alter table public.user_profiles enable row level security;

-- Read policy: users can read their own profile
drop policy if exists profile_self on public.user_profiles;
create policy profile_self on public.user_profiles
  for select to authenticated
  using (id = auth.uid());

-- Insert policy: authenticated users can initialize their own viewer profile if missing
drop policy if exists profile_self_insert on public.user_profiles;
create policy profile_self_insert on public.user_profiles
  for insert to authenticated
  with check (id = auth.uid() and role = 'viewer'::public.app_role);

-- Update policy: users can update their own profile details
drop policy if exists profile_self_update on public.user_profiles;
create policy profile_self_update on public.user_profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Backfill profiles for any existing auth.users rows created prior to this migration
insert into public.user_profiles (id, full_name, email, role)
select
  u.id,
  coalesce(u.raw_user_meta_data->>'full_name', 'Investigator'),
  u.email,
  'viewer'::public.app_role
from auth.users u
on conflict (id) do nothing;

-- Privilege guard: prevent users from self-escalating their role
create or replace function public.protect_user_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role and not public.has_role(array['admin']::app_role[]) then
    new.role = old.role; -- preserve previous role
  end if;
  return new;
end;
$$;

drop trigger if exists protect_user_role_trigger on public.user_profiles;
create trigger protect_user_role_trigger
  before update on public.user_profiles
  for each row execute function public.protect_user_role();

commit;
