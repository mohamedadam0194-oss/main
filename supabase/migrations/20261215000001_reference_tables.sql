-- Part 02 / migration 1: extensions, helpers, reference tables.
-- Security posture: every table gets RLS enabled+forced and NO grants to anon/authenticated here.
-- Policies and grants are added in Part 04; until then only service_role / owner can touch data.
-- Extensions live in their own schema (Supabase convention) so their functions are never exposed in `public`.
-- gen_random_uuid() is built in (PostgreSQL 13+), so pgcrypto is not needed.
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

create or replace function public.tg_set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create or replace function public.tg_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'table %.% is append-only (% blocked); record a new event instead', tg_table_schema, tg_table_name, tg_op
    using errcode = 'restrict_violation';
end $$;

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z_]+$'),
  name text not null check (length(btrim(name)) > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
insert into public.departments (code, name) values
  ('sales', 'Sales'), ('sales_operations', 'Sales Operations'), ('warehouse', 'Warehouse'),
  ('finance', 'Finance'), ('administration', 'Administration');

-- One row per auth user. Role lives here (never in user-editable JWT metadata).
create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  full_name text not null check (length(btrim(full_name)) > 0),
  role text not null check (role in ('administrator','sales_operations','sales','warehouse','finance')),
  department_id uuid references public.departments (id) on delete restrict,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles for each row execute function public.tg_set_updated_at();

create table public.sales_representatives (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  code text unique,
  profile_id uuid unique references public.profiles (id) on delete restrict,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger sales_representatives_updated_at before update on public.sales_representatives for each row execute function public.tg_set_updated_at();

-- Versioned configuration (history = rows; never edited in place, new row with later effective_from).
create table public.app_settings (
  id uuid primary key default gen_random_uuid(),
  key text not null check (key ~ '^[a-z0-9_.]+$'),
  value jsonb not null,
  effective_from timestamptz not null default now(),
  set_by uuid references public.profiles (id) on delete restrict,
  reason text,
  created_at timestamptz not null default now(),
  unique (key, effective_from)
);
create trigger app_settings_append_only before update or delete on public.app_settings for each row execute function public.tg_append_only();

create table public.business_calendars (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null check (length(timezone) > 0),
  week_start smallint not null check (week_start between 0 and 6), -- 0 = Sunday
  mode text not null check (mode in ('elapsed','working')),
  effective_from timestamptz not null,
  active boolean not null default true,
  created_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (name, effective_from)
);
create table public.calendar_hours (
  calendar_id uuid not null references public.business_calendars (id) on delete restrict,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  primary key (calendar_id, weekday, start_time),
  check (end_time > start_time)
);
create table public.calendar_holidays (
  calendar_id uuid not null references public.business_calendars (id) on delete restrict,
  holiday_date date not null,
  name text not null,
  primary key (calendar_id, holiday_date)
);

alter table public.departments enable row level security;            alter table public.departments force row level security;
alter table public.profiles enable row level security;               alter table public.profiles force row level security;
alter table public.sales_representatives enable row level security;  alter table public.sales_representatives force row level security;
alter table public.app_settings enable row level security;           alter table public.app_settings force row level security;
alter table public.business_calendars enable row level security;     alter table public.business_calendars force row level security;
alter table public.calendar_hours enable row level security;         alter table public.calendar_hours force row level security;
alter table public.calendar_holidays enable row level security;      alter table public.calendar_holidays force row level security;
revoke all on all tables in schema public from anon, authenticated;
