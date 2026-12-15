-- 0001 core: extensions, enums, helper functions, departments, profiles, sales_representatives
-- Security baseline: every table gets RLS enabled+forced and ALL privileges revoked from
-- anon/authenticated. Role-specific grants and policies are added in Part 04 (deny-by-default until then).
create extension if not exists btree_gist;

create type public.app_role as enum ('administrator','sales_operations','sales','warehouse','finance');
create type public.warehouse_status as enum ('Pending Preparation','Preparing','Ready for Collection');
create type public.delivery_status as enum ('Not Delivered','Delivered');
create type public.delivery_confirmation_status as enum ('Pending Confirmation','Confirmed');
create type public.payment_status as enum ('Pending','Confirmed');
create type public.order_status as enum ('New','Pending Preparation','Preparing','Ready for Collection','Delivered','Completed','Cancelled');
create type public.order_event_type as enum (
  'order_submitted','order_registered','warehouse_received','preparation_started','preparation_completed',
  'ready_for_collection','customer_handover','delivery_recorded','delivery_verified','delivery_verification_reversed',
  'payment_confirmed','payment_reversed','order_completed','order_reopened','order_cancelled',
  'department_reassigned','representative_reassigned','correction_applied','delay_reason_set','note_added',
  'sla_version_bound','order_imported');

-- Generic helpers --------------------------------------------------------------------------------
create or replace function public.tg_touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create or replace function public.tg_append_only() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only (% not permitted)', tg_table_name, tg_op using errcode = 'restrict_violation';
end $$;

create table public.departments (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[a-z][a-z0-9_]*$'),
  name        text not null check (length(btrim(name)) > 0),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger departments_touch before update on public.departments for each row execute function public.tg_touch_updated_at();

-- profiles: 1:1 with auth.users. Role is a column here; Part 04 prevents self-escalation.
create table public.profiles (
  id             uuid primary key references auth.users(id) on delete restrict,
  full_name      text not null check (length(btrim(full_name)) > 0),
  role           public.app_role not null,
  department_id  uuid references public.departments(id) on delete restrict,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index profiles_department_idx on public.profiles(department_id);
create index profiles_role_idx on public.profiles(role);
create trigger profiles_touch before update on public.profiles for each row execute function public.tg_touch_updated_at();

create table public.sales_representatives (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid unique references public.profiles(id) on delete restrict,  -- nullable: rep may have no login
  name        text not null check (length(btrim(name)) > 0),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index sales_reps_name_idx on public.sales_representatives(lower(name));
create trigger sales_reps_touch before update on public.sales_representatives for each row execute function public.tg_touch_updated_at();

do $$ declare t text; begin
  foreach t in array array['departments','profiles','sales_representatives'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop; end $$;
