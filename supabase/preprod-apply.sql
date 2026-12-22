-- Sales Operations: preprod apply script (migrations 1-25 concatenated in order).
-- Run ONCE on an EMPTY project in the Supabase SQL Editor. If 1-22 are already applied, run only files 23, 24 and 25 (20261215000023_kpi_facts_setbased.sql, 20261215000024_visibility_fast_path.sql,
-- 20261215000025_segments_skip_groups.sql) in that order; if only 1-13 are applied, run files 14-25 individually in order.

-- ===== supabase/migrations/20261215000001_reference_tables.sql =====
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

-- ===== supabase/migrations/20261215000002_orders.sql =====
-- Part 02 / migration 2: orders, assignments. Status domains per Part 03; allowed combinations enforced by CHECK.
create sequence public.order_number_seq start 1;

create table public.import_batches (  -- created here because orders reference it; details in migration 4
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.profiles (id) on delete restrict,
  file_name text not null,
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  format text not null check (format in ('xlsx','csv')),
  mode text not null check (mode in ('all_or_nothing','valid_rows_only')),
  outcome text not null default 'pending' check (outcome in ('pending','validated','committed','committed_valid_rows_only','failed','rolled_back')),
  rows_submitted int not null default 0 check (rows_submitted >= 0),
  rows_succeeded int not null default 0 check (rows_succeeded >= 0),
  rows_failed int not null default 0 check (rows_failed >= 0),
  rows_skipped int not null default 0 check (rows_skipped >= 0),
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique default ('SO-' || lpad(nextval('public.order_number_seq')::text, 7, '0')),
  external_source text,
  external_reference text,
  customer_name text not null check (length(btrim(customer_name)) > 0),
  customer_phone text not null check (length(btrim(customer_phone)) > 0),   -- text: keeps +, leading zeros
  sales_representative_id uuid not null references public.sales_representatives (id) on delete restrict,
  submitted_at timestamptz not null default now(),
  registered_at timestamptz,
  order_received_at timestamptz not null,
  expected_collection_at timestamptz,
  warehouse_status text check (warehouse_status in ('Pending Preparation','Preparing','Ready for Collection')),
  delivery_status text not null default 'Not Delivered' check (delivery_status in ('Not Delivered','Delivered')),
  delivery_confirmation_status text not null default 'Pending Confirmation' check (delivery_confirmation_status in ('Pending Confirmation','Confirmed')),
  payment_status text not null default 'Pending' check (payment_status in ('Pending','Confirmed')),
  order_status text not null default 'New' check (order_status in ('New','Pending Preparation','Preparing','Ready for Collection','Delivered','Completed','Cancelled')),
  responsible_department_id uuid references public.departments (id) on delete restrict,
  delay_reason text,
  order_description text not null check (length(btrim(order_description)) > 0),
  order_type text,                                                    -- optional; used for SLA applicability (OD-18)
  order_amount numeric(14,2) check (order_amount is null or order_amount >= 0),  -- NULL = unknown, never 0
  currency char(3) not null default 'EGP' check (currency ~ '^[A-Z]{3}$'),
  notes text,
  additional_info jsonb not null default '{}'::jsonb,
  source text not null default 'manual' check (source in ('manual','sales_submission','import')),
  import_batch_id uuid references public.import_batches (id) on delete restrict,
  import_row_number int check (import_row_number is null or import_row_number > 0),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1,
  archived_at timestamptz,
  constraint orders_external_ref_pair check ((external_source is null) = (external_reference is null)),
  constraint orders_import_provenance check ((source = 'import') = (import_batch_id is not null)),
  constraint orders_status_combination check (coalesce(
       (order_status = 'New'                 and warehouse_status is null                       and delivery_status = 'Not Delivered' and delivery_confirmation_status = 'Pending Confirmation' and payment_status = 'Pending')
    or (order_status = 'Pending Preparation' and warehouse_status = 'Pending Preparation'       and delivery_status = 'Not Delivered' and delivery_confirmation_status = 'Pending Confirmation' and payment_status = 'Pending')
    or (order_status = 'Preparing'           and warehouse_status = 'Preparing'                 and delivery_status = 'Not Delivered' and delivery_confirmation_status = 'Pending Confirmation' and payment_status = 'Pending')
    or (order_status = 'Ready for Collection' and warehouse_status = 'Ready for Collection'     and delivery_status = 'Not Delivered' and delivery_confirmation_status = 'Pending Confirmation' and payment_status = 'Pending')
    or (order_status = 'Delivered'           and warehouse_status = 'Ready for Collection'      and delivery_status = 'Delivered'
          and not (delivery_confirmation_status = 'Confirmed' and payment_status = 'Confirmed'))
    or (order_status = 'Completed'           and warehouse_status = 'Ready for Collection'      and delivery_status = 'Delivered' and delivery_confirmation_status = 'Confirmed' and payment_status = 'Confirmed')
    or (order_status = 'Cancelled'           and delivery_status = 'Not Delivered'              and delivery_confirmation_status = 'Pending Confirmation' and payment_status = 'Pending')
  , false)),
  constraint orders_chain_order check (
    registered_at is null or registered_at >= submitted_at
  )
);
create unique index orders_external_ref_uq on public.orders (external_source, external_reference) where external_source is not null;
create index orders_received_idx on public.orders (order_received_at desc);
create index orders_expected_idx on public.orders (expected_collection_at) where expected_collection_at is not null;
create index orders_status_idx on public.orders (order_status);
create index orders_warehouse_idx on public.orders (warehouse_status) where warehouse_status is not null;
create index orders_confirm_pay_idx on public.orders (delivery_confirmation_status, payment_status) where delivery_status = 'Delivered';
create index orders_dept_idx on public.orders (responsible_department_id);
create index orders_rep_idx on public.orders (sales_representative_id, order_received_at desc);
create index orders_phone_idx on public.orders (customer_phone);
create index orders_created_by_idx on public.orders (created_by);
create index orders_import_batch_idx on public.orders (import_batch_id) where import_batch_id is not null;
create index orders_open_idx on public.orders (order_received_at) where order_status not in ('Completed','Cancelled') and archived_at is null;
create index orders_customer_trgm on public.orders using gin (customer_name extensions.gin_trgm_ops);
create index orders_number_trgm on public.orders using gin (order_number extensions.gin_trgm_ops);

create or replace function public.tg_orders_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.order_number <> old.order_number or new.created_at <> old.created_at
       or new.created_by <> old.created_by or new.submitted_at <> old.submitted_at
       or new.source <> old.source or new.import_batch_id is distinct from old.import_batch_id then
      raise exception 'immutable order column changed' using errcode = 'restrict_violation';
    end if;
    new.updated_at := now();
    new.row_version := old.row_version + 1;
  end if;
  return new;
end $$;
create trigger orders_guard before update on public.orders for each row execute function public.tg_orders_guard();
create or replace function public.tg_orders_no_delete() returns trigger language plpgsql as $$
begin raise exception 'orders are never deleted; archive instead (archived_at)' using errcode = 'restrict_violation'; end $$;
create trigger orders_no_delete before delete on public.orders for each row execute function public.tg_orders_no_delete();

create table public.order_assignments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  kind text not null check (kind in ('sales_representative','department','user')),
  sales_representative_id uuid references public.sales_representatives (id) on delete restrict,
  department_id uuid references public.departments (id) on delete restrict,
  user_id uuid references public.profiles (id) on delete restrict,
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  actor_id uuid references public.profiles (id) on delete restrict,
  reason text,
  created_at timestamptz not null default now(),
  check (
    (kind = 'sales_representative' and sales_representative_id is not null and department_id is null and user_id is null) or
    (kind = 'department'           and department_id is not null and sales_representative_id is null and user_id is null) or
    (kind = 'user'                 and user_id is not null and sales_representative_id is null and department_id is null)),
  check (valid_to is null or valid_to >= valid_from)
);
create unique index order_assignments_open_uq on public.order_assignments (order_id, kind) where valid_to is null;
create index order_assignments_user_idx on public.order_assignments (user_id) where valid_to is null;
create index order_assignments_dept_idx on public.order_assignments (department_id) where valid_to is null;

alter table public.import_batches enable row level security;     alter table public.import_batches force row level security;
alter table public.orders enable row level security;             alter table public.orders force row level security;
alter table public.order_assignments enable row level security;  alter table public.order_assignments force row level security;
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- ===== supabase/migrations/20261215000003_events_confirmations.sql =====
-- Part 02 / migration 3: immutable event log, status history, stage snapshots, confirmations, payments, notes, audit.
create table public.order_stage_events (
  seq bigint generated always as identity unique,        -- total order for tie-breaking
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  event_type text not null check (event_type in (
    'order_submitted','order_created','order_registered','order_edited','warehouse_received','preparation_started',
    'preparation_completed','ready_for_collection','customer_handover','delivery_recorded','delivery_verified',
    'delivery_verification_reversed','payment_confirmed','payment_reversed','order_completed','order_reopened',
    'order_cancelled','order_uncancelled','rep_reassigned','department_reassigned','delay_reason_set',
    'correction_applied','delivery_reversed','note_added','duplicate_flagged','duplicate_overridden')),
  effective_at timestamptz not null,                       -- when it happened in the business
  recorded_at timestamptz not null default now(),          -- server write time
  actor_id uuid references public.profiles (id) on delete restrict,  -- NULL only for system events
  actor_role text not null check (actor_role in ('administrator','sales_operations','sales','warehouse','finance','system')),
  department_id uuid references public.departments (id) on delete restrict,   -- department at event time
  previous_values jsonb,
  new_values jsonb,
  reason text,
  notes text,
  idempotency_key text unique,
  corrects_event_id uuid references public.order_stage_events (id) on delete restrict,
  import_batch_id uuid references public.import_batches (id) on delete restrict,
  constraint events_actor_present check (actor_role = 'system' or actor_id is not null),
  constraint events_reason_required check (
    event_type not in ('delivery_verification_reversed','payment_reversed','order_cancelled','order_uncancelled',
                       'rep_reassigned','correction_applied','delivery_reversed','duplicate_overridden','delay_reason_set')
    or length(btrim(coalesce(reason, ''))) > 0),
  constraint events_correction_link check (event_type <> 'correction_applied' or corrects_event_id is not null)
);
create index events_order_idx on public.order_stage_events (order_id, effective_at, seq);
create index events_type_time_idx on public.order_stage_events (event_type, effective_at);
create index events_actor_idx on public.order_stage_events (actor_id, recorded_at desc);
create index events_recorded_idx on public.order_stage_events (recorded_at);
create index events_dept_idx on public.order_stage_events (department_id, event_type, effective_at);
create index events_corrects_idx on public.order_stage_events (corrects_event_id) where corrects_event_id is not null;
create trigger events_append_only before update or delete on public.order_stage_events for each row execute function public.tg_append_only();
create trigger events_no_truncate before truncate on public.order_stage_events for each statement execute function public.tg_append_only();

create table public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  domain text not null check (domain in ('order_status','warehouse_status','delivery_status','delivery_confirmation_status','payment_status')),
  from_value text,
  to_value text,
  event_id uuid not null references public.order_stage_events (id) on delete restrict,
  effective_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  actor_id uuid references public.profiles (id) on delete restrict,
  check (from_value is distinct from to_value)
);
create index status_history_order_idx on public.order_status_history (order_id, recorded_at);
create index status_history_domain_idx on public.order_status_history (domain, to_value, effective_at);
create trigger status_history_append_only before update or delete on public.order_status_history for each row execute function public.tg_append_only();

-- Configuration used by snapshots/SLA (migration 4 adds sla_settings; FK added there).
create table public.order_stage_snapshots (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  stage text not null check (stage in ('registration','warehouse_receipt','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment')),
  entered_event_id uuid not null references public.order_stage_events (id) on delete restrict,
  entered_at timestamptz not null,
  exited_event_id uuid references public.order_stage_events (id) on delete restrict,
  exited_at timestamptz,
  outcome text not null default 'open' check (outcome in ('open','completed','cancelled','reopened')),
  department_id uuid references public.departments (id) on delete restrict,
  sla_setting_id uuid,                                   -- FK to sla_settings added in migration 4
  target_seconds bigint check (target_seconds is null or target_seconds > 0),
  warning_seconds bigint check (warning_seconds is null or warning_seconds > 0),
  calendar_id uuid references public.business_calendars (id) on delete restrict,
  calendar_mode text check (calendar_mode in ('elapsed','working')),
  created_at timestamptz not null default now(),
  check ((outcome = 'open') = (exited_event_id is null)),
  check (exited_at is null or exited_at >= entered_at)
);
create unique index stage_snapshots_open_uq on public.order_stage_snapshots (order_id, stage) where outcome = 'open';
create index stage_snapshots_order_idx on public.order_stage_snapshots (order_id, stage, entered_at);
create index stage_snapshots_stage_idx on public.order_stage_snapshots (stage, outcome, entered_at);
create or replace function public.tg_snapshot_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'stage snapshots are never deleted' using errcode = 'restrict_violation'; end if;
  if new.order_id <> old.order_id or new.stage <> old.stage or new.entered_event_id <> old.entered_event_id or new.entered_at <> old.entered_at
     or new.sla_setting_id is distinct from old.sla_setting_id or new.target_seconds is distinct from old.target_seconds
     or new.warning_seconds is distinct from old.warning_seconds or new.calendar_id is distinct from old.calendar_id
     or new.calendar_mode is distinct from old.calendar_mode or new.department_id is distinct from old.department_id then
    raise exception 'stage snapshot entry data is immutable (only exit fields may change)' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger stage_snapshots_guard before update or delete on public.order_stage_snapshots for each row execute function public.tg_snapshot_guard();

create table public.delivery_confirmations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  action text not null check (action in ('confirmed','reversed')),
  actor_id uuid not null references public.profiles (id) on delete restrict,
  at timestamptz not null default now(),                  -- server time, never user supplied
  reason text,
  event_id uuid not null references public.order_stage_events (id) on delete restrict,
  check (action = 'confirmed' or length(btrim(coalesce(reason,''))) > 0)
);
create index delivery_conf_order_idx on public.delivery_confirmations (order_id, at);
create trigger delivery_conf_append_only before update or delete on public.delivery_confirmations for each row execute function public.tg_append_only();

create table public.payment_confirmations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  action text not null check (action in ('confirmed','reversed')),
  actor_id uuid not null references public.profiles (id) on delete restrict,
  at timestamptz not null default now(),
  reason text,
  amount numeric(14,2) check (amount is null or amount >= 0),     -- NULL = not recorded (not zero)
  currency char(3) check (currency is null or currency ~ '^[A-Z]{3}$'),
  method text,
  evidence_ref text,
  event_id uuid not null references public.order_stage_events (id) on delete restrict,
  check (action = 'confirmed' or length(btrim(coalesce(reason,''))) > 0),
  check (amount is null or currency is not null)
);
create index payment_conf_order_idx on public.payment_confirmations (order_id, at);
create trigger payment_conf_append_only before update or delete on public.payment_confirmations for each row execute function public.tg_append_only();

create table public.payments (                 -- actual receipts; reversals are separate rows
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  kind text not null default 'receipt' check (kind in ('receipt','reversal')),
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  received_at timestamptz not null,
  reference text,
  reverses_payment_id uuid references public.payments (id) on delete restrict,
  recorded_by uuid not null references public.profiles (id) on delete restrict,
  recorded_at timestamptz not null default now(),
  reason text,
  check ((kind = 'reversal') = (reverses_payment_id is not null)),
  check (kind = 'receipt' or length(btrim(coalesce(reason,''))) > 0)
);
create index payments_order_idx on public.payments (order_id, received_at);
create index payments_received_idx on public.payments (received_at);
create trigger payments_append_only before update or delete on public.payments for each row execute function public.tg_append_only();

create table public.operational_notes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  author_id uuid not null references public.profiles (id) on delete restrict,
  body text not null check (length(btrim(body)) > 0),
  visibility text not null default 'internal' check (visibility in ('internal','warehouse','finance','sales')),
  created_at timestamptz not null default now()
);
create index notes_order_idx on public.operational_notes (order_id, created_at);
create trigger notes_append_only before update or delete on public.operational_notes for each row execute function public.tg_append_only();

create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete restrict,
  action text not null,
  entity text,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index activity_actor_idx on public.activity_logs (actor_id, at desc);
create index activity_entity_idx on public.activity_logs (entity, entity_id, at);
create index activity_action_idx on public.activity_logs (action, at);
create trigger activity_append_only before update or delete on public.activity_logs for each row execute function public.tg_append_only();

do $$ declare t text; begin
  foreach t in array array['order_stage_events','order_status_history','order_stage_snapshots','delivery_confirmations','payment_confirmations','payments','operational_notes','activity_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop; end $$;
revoke all on all tables in schema public from anon, authenticated;

-- ===== supabase/migrations/20261215000004_sla_imports.sql =====
-- Part 02 / migration 4: SLA configuration (versioned), import errors, snapshot FK.
create table public.sla_settings (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments (id) on delete restrict,
  stage text not null check (stage in ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment')),
  order_type text,                                       -- NULL = applies to all order types
  target_value numeric(10,2) not null check (target_value > 0),
  unit text not null check (unit in ('minutes','hours','days')),
  warning_threshold_pct numeric(5,2) check (warning_threshold_pct is null or (warning_threshold_pct > 0 and warning_threshold_pct < 100)),
  effective_from timestamptz not null,
  active boolean not null default true,
  responsible_department_id uuid not null references public.departments (id) on delete restrict,
  calendar_id uuid references public.business_calendars (id) on delete restrict,
  supersedes_id uuid references public.sla_settings (id) on delete restrict,
  created_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now()
);
-- A rule version is identified by (dept, stage, order_type, effective_from); precedence documented in Part 09.
create unique index sla_settings_version_uq on public.sla_settings (department_id, stage, coalesce(order_type, ''), effective_from);
create index sla_settings_lookup_idx on public.sla_settings (stage, department_id, effective_from desc) where active;
create or replace function public.tg_sla_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'SLA versions are never deleted' using errcode = 'restrict_violation'; end if;
  if (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active') then
    raise exception 'SLA versions are immutable; insert a new version (only active may change)' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger sla_settings_immutable before update or delete on public.sla_settings for each row execute function public.tg_sla_immutable();

alter table public.order_stage_snapshots
  add constraint stage_snapshots_sla_fk foreign key (sla_setting_id) references public.sla_settings (id) on delete restrict;

create table public.import_errors (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.import_batches (id) on delete restrict,
  row_number int not null check (row_number > 0),
  column_name text,
  error_code text not null,
  message text not null,
  raw_value text,
  created_at timestamptz not null default now()
);
create index import_errors_batch_idx on public.import_errors (batch_id, row_number);
create index import_batches_operator_idx on public.import_batches (operator_id, created_at desc);
create index import_batches_hash_idx on public.import_batches (file_sha256);
do $$ declare t text; begin
  foreach t in array array['sla_settings','import_errors'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop; end $$;
revoke all on all tables in schema public from anon, authenticated;

-- ===== supabase/migrations/20261215000005_views.sql =====
-- Part 02 / migration 5: derived views (no stored duplicates). security_invoker so RLS of the caller applies.
create view public.v_current_valid_events with (security_invoker = on) as
select e.*
from public.order_stage_events e
where not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id)
  and not (e.event_type = 'delivery_verified' and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type in ('delivery_verification_reversed','delivery_reversed')))
  and not (e.event_type = 'payment_confirmed' and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type in ('payment_reversed','delivery_reversed')))
  and not (e.event_type in ('delivery_recorded','customer_handover') and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type = 'delivery_reversed'));

create view public.v_order_milestones with (security_invoker = on) as
select o.id as order_id,
  max(e.effective_at) filter (where e.event_type = 'order_registered')      as registered_at,
  max(e.effective_at) filter (where e.event_type = 'warehouse_received')    as warehouse_received_at,
  max(e.effective_at) filter (where e.event_type = 'preparation_started')   as preparation_started_at,
  max(e.effective_at) filter (where e.event_type = 'preparation_completed') as preparation_completed_at,
  max(e.effective_at) filter (where e.event_type = 'ready_for_collection')  as ready_at,
  max(e.effective_at) filter (where e.event_type = 'customer_handover')     as handover_at,
  max(e.effective_at) filter (where e.event_type = 'delivery_recorded')     as delivered_at,
  max(e.recorded_at)  filter (where e.event_type = 'delivery_verified')     as verified_at,
  max(e.recorded_at)  filter (where e.event_type = 'payment_confirmed')     as payment_confirmed_at,
  min(e.effective_at) filter (where e.event_type = 'order_completed')       as first_completed_at,
  max(e.effective_at) filter (where e.event_type = 'order_completed')       as latest_completed_at
from public.orders o
left join public.v_current_valid_events e on e.order_id = o.id
group by o.id;

create view public.v_orders_current with (security_invoker = on) as
select o.*, r.name as sales_representative_name, d.code as responsible_department_code, d.name as responsible_department_name,
       (o.order_status not in ('Completed','Cancelled')) as is_open,
       (o.delivery_status = 'Delivered' and o.delivery_confirmation_status = 'Pending Confirmation' and o.order_status <> 'Cancelled') as pending_delivery_confirmation,
       (o.delivery_status = 'Delivered' and o.payment_status = 'Pending' and o.order_status <> 'Cancelled') as pending_payment_confirmation
from public.orders o
join public.sales_representatives r on r.id = o.sales_representative_id
left join public.departments d on d.id = o.responsible_department_id;
revoke all on all tables in schema public from anon, authenticated;

-- Hardening: block TRUNCATE on every append-only table (row triggers do not fire for TRUNCATE).
do $$ declare t text; begin
  foreach t in array array['app_settings','order_status_history','delivery_confirmations','payment_confirmations','payments','operational_notes','activity_logs','order_stage_snapshots','sla_settings'] loop
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.tg_append_only()', t || '_no_truncate', t);
  end loop; end $$;

-- ===== supabase/migrations/20261215000006_transition_service.sql =====
-- Part 03: single authoritative transition service.
-- CANONICAL current state = orders.{order_status, warehouse_status, delivery_status, delivery_confirmation_status, payment_status, registered_at, responsible_department_id, delay_reason}.
-- CANONICAL history      = order_stage_events (append-only).
-- DERIVED (same transaction as the change): order_status_history, order_stage_snapshots, delivery/payment_confirmations, command_log.
-- Everything else (milestones, queues, KPIs) is computed from these by views.
-- Error codes (SQLSTATE): SO001 invalid_transition, SO002 stale_version, SO003 forbidden, SO004 validation, SO005 idempotency_conflict.

create table public.command_log (
  idempotency_key text primary key,
  order_id uuid not null references public.orders (id) on delete restrict,
  command text not null,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  result jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index command_log_order_idx on public.command_log (order_id, created_at);
create trigger command_log_append_only before update or delete on public.command_log for each row execute function public.tg_append_only();
create trigger command_log_no_truncate before truncate on public.command_log for each statement execute function public.tg_append_only();
alter table public.command_log enable row level security;
alter table public.command_log force row level security;
revoke all on public.command_log from anon, authenticated;

-- Block direct writes to lifecycle columns; only transition_order (which sets the flag for its own transaction) may change them.
create or replace function public.tg_orders_lifecycle_guard() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.transition_fn', true), '') <> 'on' then
    if tg_op = 'INSERT' then
      if new.order_status <> 'New' or new.warehouse_status is not null or new.delivery_status <> 'Not Delivered'
         or new.delivery_confirmation_status <> 'Pending Confirmation' or new.payment_status <> 'Pending' or new.registered_at is not null then
        raise exception 'orders must be created in state New; use transition_order' using errcode = 'SO001';
      end if;
    else
      if new.order_status is distinct from old.order_status or new.warehouse_status is distinct from old.warehouse_status
         or new.delivery_status is distinct from old.delivery_status
         or new.delivery_confirmation_status is distinct from old.delivery_confirmation_status
         or new.payment_status is distinct from old.payment_status or new.registered_at is distinct from old.registered_at
         or new.responsible_department_id is distinct from old.responsible_department_id or new.delay_reason is distinct from old.delay_reason then
        raise exception 'lifecycle columns can only be changed through transition_order' using errcode = 'SO001';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger orders_lifecycle_guard before insert or update on public.orders for each row execute function public.tg_orders_lifecycle_guard();

-- ---------- internal helpers (not executable by API roles) ----------
create or replace function public._so_event(p_order uuid, p_type text, p_eff timestamptz, p_rec timestamptz, p_actor uuid, p_role text,
  p_dept uuid, p_prev jsonb, p_new jsonb, p_reason text, p_corrects uuid default null) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, department_id, previous_values, new_values, reason, corrects_event_id)
  values (p_order, p_type, p_eff, p_rec, case when p_role = 'system' then null else p_actor end, p_role, p_dept, p_prev, p_new, p_reason, p_corrects)
  returning id into v;
  return v;
end $$;

create or replace function public._so_log_changes(p_old public.orders, p_new public.orders, p_event uuid, p_eff timestamptz, p_rec timestamptz, p_actor uuid) returns void language plpgsql as $$
begin
  if p_old.order_status is distinct from p_new.order_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'order_status',p_old.order_status,p_new.order_status,p_event,p_eff,p_rec,p_actor); end if;
  if p_old.warehouse_status is distinct from p_new.warehouse_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'warehouse_status',p_old.warehouse_status,p_new.warehouse_status,p_event,p_eff,p_rec,p_actor); end if;
  if p_old.delivery_status is distinct from p_new.delivery_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'delivery_status',p_old.delivery_status,p_new.delivery_status,p_event,p_eff,p_rec,p_actor); end if;
  if p_old.delivery_confirmation_status is distinct from p_new.delivery_confirmation_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'delivery_confirmation_status',p_old.delivery_confirmation_status,p_new.delivery_confirmation_status,p_event,p_eff,p_rec,p_actor); end if;
  if p_old.payment_status is distinct from p_new.payment_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'payment_status',p_old.payment_status,p_new.payment_status,p_event,p_eff,p_rec,p_actor); end if;
end $$;

create or replace function public._so_stage_open(p_order uuid, p_stage text, p_event uuid, p_at timestamptz, p_dept uuid) returns void language sql as $$
  insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at, department_id)
  select p_order, p_stage, p_event, p_at, p_dept
  where not exists (select 1 from public.order_stage_snapshots s where s.order_id = p_order and s.stage = p_stage and s.outcome = 'open');
$$;
create or replace function public._so_stage_close(p_order uuid, p_stage text, p_event uuid, p_at timestamptz, p_outcome text) returns void language sql as $$
  update public.order_stage_snapshots set exited_event_id = p_event, exited_at = greatest(p_at, entered_at), outcome = p_outcome
  where order_id = p_order and stage = p_stage and outcome = 'open';
$$;
-- completed stage later invalidated by a reversal: mark superseded and open a fresh interval
create or replace function public._so_stage_reopen(p_order uuid, p_stage text, p_event uuid, p_at timestamptz, p_dept uuid) returns void language plpgsql as $$
begin
  update public.order_stage_snapshots set outcome = 'reopened'
  where order_id = p_order and stage = p_stage and outcome = 'completed'
    and id = (select id from public.order_stage_snapshots where order_id = p_order and stage = p_stage order by entered_at desc, created_at desc limit 1);
  perform public._so_stage_open(p_order, p_stage, p_event, p_at, p_dept);
end $$;
create or replace function public._so_fail(p_code text, p_msg text) returns void language plpgsql as $$
begin raise exception '%', p_msg using errcode = p_code; end $$;

create or replace function public._so_allowed(p_role text, p_command text) returns boolean language sql immutable as $$
  select case p_command
    when 'register'              then p_role in ('administrator','sales_operations')
    when 'warehouse_receive'     then p_role in ('administrator','warehouse')
    when 'start_preparation'     then p_role in ('administrator','warehouse')
    when 'complete_preparation'  then p_role in ('administrator','warehouse')
    when 'mark_ready'            then p_role in ('administrator','warehouse')
    when 'record_handover'       then p_role in ('administrator','warehouse','sales_operations')
    when 'record_delivery'       then p_role in ('administrator','warehouse','sales_operations')
    when 'verify_delivery'       then p_role in ('administrator','sales_operations')
    when 'reverse_verification'  then p_role in ('administrator','sales_operations')
    when 'confirm_payment'       then p_role in ('administrator','finance')
    when 'reverse_payment'       then p_role in ('administrator','finance')
    when 'cancel'                then p_role in ('administrator','sales_operations','sales')  -- sales: own New orders only (checked in function)
    when 'uncancel'              then p_role = 'administrator'
    when 'reverse_delivery'      then p_role = 'administrator'
    when 'apply_correction'      then p_role = 'administrator'
    when 'reassign_department'   then p_role in ('administrator','sales_operations')
    when 'set_delay_reason'      then p_role in ('administrator','sales_operations','warehouse')
    else false end;
$$;

-- latest valid milestone time for an order (any lifecycle event)
create or replace function public._so_last_milestone(p_order uuid) returns timestamptz language sql stable as $$
  select max(effective_at) from public.v_current_valid_events
  where order_id = p_order and event_type in ('order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded');
$$;
create or replace function public._so_has_valid(p_order uuid, p_type text) returns boolean language sql stable as $$
  select exists (select 1 from public.v_current_valid_events where order_id = p_order and event_type = p_type);
$$;


-- Row scope (Part 04): which orders a role may act on. Authorisation by role is checked first, then scope.
create or replace function public._so_in_scope(p_actor uuid, p_role text, p_order public.orders, p_command text) returns boolean language sql stable as $$
  select coalesce(case
    when p_role in ('administrator','sales_operations') then true
    when p_role = 'warehouse' then
      case when p_command = 'warehouse_receive' then true
           when p_command in ('start_preparation','complete_preparation','mark_ready','record_handover','record_delivery','set_delay_reason') then
             (p_order.responsible_department_id = (select id from public.departments where code = 'warehouse')
              or exists (select 1 from public.order_assignments a where a.order_id = p_order.id and a.kind = 'user' and a.user_id = p_actor and a.valid_to is null))
           else false end
    when p_role = 'finance' then p_command in ('confirm_payment','reverse_payment')
         and (p_order.delivery_status = 'Delivered' or exists (select 1 from public.payment_confirmations pc where pc.order_id = p_order.id))
    when p_role = 'sales' then p_command = 'cancel'          -- ownership + New-only enforced inside the function
    else false end, false);   -- NULL (e.g. order without department) must mean "not in scope", never "allowed"
$$;

-- ---------- the transition service ----------
create or replace function public.transition_order(
  p_order_id uuid, p_command text, p_actor_id uuid, p_idempotency_key text,
  p_expected_version integer default null, p_effective_at timestamptz default null,
  p_reason text default null, p_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prof public.profiles%rowtype; o public.orders%rowtype; old public.orders%rowtype; cl public.command_log%rowtype;
  v_now timestamptz; v_eff timestamptz; v_ev uuid; v_ev2 uuid; v_events uuid[] := '{}';
  v_dept uuid; v_role text; v_result jsonb; v_prev jsonb; v_last timestamptz; v_target public.order_stage_events%rowtype;
  v_cancel public.order_stage_events%rowtype; s record;
begin
  perform set_config('app.transition_fn', 'on', true);
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then perform public._so_fail('SO004', 'idempotency key is required'); end if;
  select * into prof from public.profiles where id = p_actor_id and active;
  if not found then perform public._so_fail('SO003', 'forbidden: unknown or inactive actor'); end if;
  v_role := prof.role;
  if not public._so_allowed(v_role, p_command) then
    perform public._so_fail('SO003', format('forbidden: role %s may not run %s', v_role, p_command));
  end if;

  select * into o from public.orders where id = p_order_id for update;      -- serialises all writers of this order
  if not found then perform public._so_fail('SO004', 'order not found'); end if;

  if public._so_in_scope(p_actor_id, v_role, o, p_command) is not true then
    perform public._so_fail('SO003', format('forbidden: order is outside the scope of role %s for %s', v_role, p_command));
  end if;

  select * into cl from public.command_log where idempotency_key = p_idempotency_key;
  if found then
    if cl.order_id <> o.id or cl.command <> p_command or cl.actor_id <> p_actor_id then
      perform public._so_fail('SO005', 'idempotency key already used for a different request');
    end if;
    return cl.result || jsonb_build_object('replayed', true);
  end if;

  if p_expected_version is not null and o.row_version <> p_expected_version then
    perform public._so_fail('SO002', format('stale_version: expected %s, current %s', p_expected_version, o.row_version));
  end if;
  if o.archived_at is not null then perform public._so_fail('SO001', 'order is archived'); end if;

  v_now := clock_timestamp();
  if p_command in ('verify_delivery','reverse_verification','confirm_payment','reverse_payment') and p_effective_at is not null then
    perform public._so_fail('SO004', 'confirmation timestamps are server time only');
  end if;
  v_eff := coalesce(p_effective_at, v_now);
  if v_eff > v_now + interval '1 second' then perform public._so_fail('SO004', 'effective time cannot be in the future'); end if;
  if p_command in ('register','warehouse_receive','start_preparation','complete_preparation','mark_ready','record_handover','record_delivery') then
    v_last := public._so_last_milestone(o.id);
    if v_last is not null and v_eff < v_last then
      perform public._so_fail('SO004', 'effective time precedes an earlier recorded stage');
    end if;
  end if;
  old := o;
  v_dept := o.responsible_department_id;

  if p_command = 'register' then
    if o.order_status <> 'New' then perform public._so_fail('SO001', format('invalid_transition: register requires New, order is %s', o.order_status)); end if;
    if o.registered_at is not null then perform public._so_fail('SO001', 'invalid_transition: order already registered'); end if;
    update public.orders set registered_at = greatest(v_eff, submitted_at) where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'order_registered', v_eff, v_now, p_actor_id, v_role, v_dept, jsonb_build_object('registered_at', null), jsonb_build_object('registered_at', o.registered_at), null);
    perform public._so_stage_close(o.id, 'registration', v_ev, v_eff, 'completed');
    perform public._so_stage_open(o.id, 'warehouse_receipt', v_ev, v_eff, v_dept);

  elsif p_command = 'warehouse_receive' then
    if o.order_status <> 'New' or o.registered_at is null then perform public._so_fail('SO001', format('invalid_transition: warehouse_receive requires a registered New order (status %s, registered=%s)', o.order_status, o.registered_at is not null)); end if;
    select id into v_dept from public.departments where code = 'warehouse';
    update public.orders set order_status = 'Pending Preparation', warehouse_status = 'Pending Preparation', responsible_department_id = v_dept where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'warehouse_received', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
    if old.responsible_department_id is distinct from v_dept then
      v_ev2 := public._so_event(o.id, 'department_reassigned', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.responsible_department_id), to_jsonb(v_dept), 'warehouse receipt');
      v_events := v_events || v_ev2;
    end if;
    perform public._so_stage_close(o.id, 'warehouse_receipt', v_ev, v_eff, 'completed');
    perform public._so_stage_open(o.id, 'preparation_start', v_ev, v_eff, v_dept);

  elsif p_command = 'start_preparation' then
    if o.order_status <> 'Pending Preparation' then perform public._so_fail('SO001', format('invalid_transition: start_preparation requires Pending Preparation, order is %s', o.order_status)); end if;
    update public.orders set order_status = 'Preparing', warehouse_status = 'Preparing' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'preparation_started', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
    perform public._so_stage_close(o.id, 'preparation_start', v_ev, v_eff, 'completed');
    perform public._so_stage_open(o.id, 'preparation_completion', v_ev, v_eff, v_dept);

  elsif p_command = 'complete_preparation' then
    if o.order_status <> 'Preparing' then perform public._so_fail('SO001', format('invalid_transition: complete_preparation requires Preparing, order is %s', o.order_status)); end if;
    if public._so_has_valid(o.id, 'preparation_completed') then perform public._so_fail('SO001', 'invalid_transition: preparation already completed'); end if;
    v_ev := public._so_event(o.id, 'preparation_completed', v_eff, v_now, p_actor_id, v_role, v_dept, null, jsonb_build_object('milestone', 'preparation_completed'), null);
    perform public._so_stage_close(o.id, 'preparation_completion', v_ev, v_eff, 'completed');

  elsif p_command = 'mark_ready' then
    if o.order_status <> 'Preparing' then perform public._so_fail('SO001', format('invalid_transition: mark_ready requires Preparing, order is %s', o.order_status)); end if;
    if not public._so_has_valid(o.id, 'preparation_completed') then          -- AMB-03: complete + ready recorded together
      v_ev2 := public._so_event(o.id, 'preparation_completed', v_eff, v_now, p_actor_id, v_role, v_dept, null, jsonb_build_object('milestone', 'preparation_completed'), null);
      v_events := v_events || v_ev2;
      perform public._so_stage_close(o.id, 'preparation_completion', v_ev2, v_eff, 'completed');
    end if;
    update public.orders set order_status = 'Ready for Collection', warehouse_status = 'Ready for Collection' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'ready_for_collection', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
    perform public._so_stage_open(o.id, 'ready_to_delivery', v_ev, v_eff, v_dept);

  elsif p_command = 'record_handover' then
    if o.order_status <> 'Ready for Collection' then perform public._so_fail('SO001', format('invalid_transition: record_handover requires Ready for Collection, order is %s', o.order_status)); end if;
    if public._so_has_valid(o.id, 'customer_handover') then perform public._so_fail('SO001', 'invalid_transition: handover already recorded'); end if;
    v_ev := public._so_event(o.id, 'customer_handover', v_eff, v_now, p_actor_id, v_role, v_dept, null, jsonb_build_object('milestone', 'customer_handover'), null);

  elsif p_command = 'record_delivery' then
    if o.order_status <> 'Ready for Collection' then perform public._so_fail('SO001', format('invalid_transition: record_delivery requires Ready for Collection, order is %s', o.order_status)); end if;
    if not public._so_has_valid(o.id, 'customer_handover') then
      if coalesce((p_payload ->> 'with_handover')::boolean, false) then
        v_ev2 := public._so_event(o.id, 'customer_handover', v_eff, v_now, p_actor_id, v_role, v_dept, null, jsonb_build_object('milestone', 'customer_handover'), null);
        v_events := v_events || v_ev2;
      else
        perform public._so_fail('SO001', 'invalid_transition: handover must be recorded before delivery');
      end if;
    end if;
    update public.orders set order_status = 'Delivered', delivery_status = 'Delivered' where id = o.id returning * into o;   -- confirmation stays Pending, payment untouched
    v_ev := public._so_event(o.id, 'delivery_recorded', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
    perform public._so_stage_close(o.id, 'ready_to_delivery', v_ev, v_eff, 'completed');
    perform public._so_stage_open(o.id, 'delivery_to_verification', v_ev, v_eff, v_dept);
    perform public._so_stage_open(o.id, 'delivery_to_payment', v_ev, v_eff, v_dept);

  elsif p_command = 'verify_delivery' then
    if o.delivery_status <> 'Delivered' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: verification requires a delivered order'); end if;
    if o.delivery_confirmation_status = 'Confirmed' then perform public._so_fail('SO001', 'invalid_transition: delivery already confirmed'); end if;
    update public.orders set delivery_confirmation_status = 'Confirmed', order_status = case when payment_status = 'Confirmed' then 'Completed' else order_status end where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'delivery_verified', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.delivery_confirmation_status), to_jsonb(o.delivery_confirmation_status), null);
    insert into public.delivery_confirmations (order_id, action, actor_id, at, event_id) values (o.id, 'confirmed', p_actor_id, v_now, v_ev);
    perform public._so_stage_close(o.id, 'delivery_to_verification', v_ev, v_now, 'completed');

  elsif p_command = 'reverse_verification' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to reverse verification'); end if;
    if o.delivery_confirmation_status <> 'Confirmed' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: delivery is not confirmed'); end if;
    update public.orders set delivery_confirmation_status = 'Pending Confirmation', order_status = 'Delivered' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'delivery_verification_reversed', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.delivery_confirmation_status), to_jsonb(o.delivery_confirmation_status), p_reason);
    insert into public.delivery_confirmations (order_id, action, actor_id, at, reason, event_id) values (o.id, 'reversed', p_actor_id, v_now, p_reason, v_ev);
    perform public._so_stage_reopen(o.id, 'delivery_to_verification', v_ev, v_now, v_dept);
    if old.order_status = 'Completed' then v_events := v_events || public._so_event(o.id, 'order_reopened', v_now, v_now, p_actor_id, 'system', v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null); end if;

  elsif p_command = 'confirm_payment' then
    if o.delivery_status <> 'Delivered' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: payment can only be confirmed after delivery'); end if;
    if o.payment_status = 'Confirmed' then perform public._so_fail('SO001', 'invalid_transition: payment already confirmed'); end if;
    if (p_payload ->> 'amount') is not null and ((p_payload ->> 'amount')::numeric < 0 or coalesce(p_payload ->> 'currency', o.currency) !~ '^[A-Z]{3}$') then perform public._so_fail('SO004', 'invalid payment amount or currency'); end if;
    update public.orders set payment_status = 'Confirmed', order_status = case when delivery_confirmation_status = 'Confirmed' then 'Completed' else order_status end where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'payment_confirmed', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.payment_status), jsonb_build_object('payment_status', o.payment_status, 'amount', p_payload -> 'amount'), null);
    insert into public.payment_confirmations (order_id, action, actor_id, at, amount, currency, method, evidence_ref, event_id)
      values (o.id, 'confirmed', p_actor_id, v_now, (p_payload ->> 'amount')::numeric, case when p_payload ->> 'amount' is null then null else coalesce(p_payload ->> 'currency', o.currency) end, p_payload ->> 'method', p_payload ->> 'evidence_ref', v_ev);
    perform public._so_stage_close(o.id, 'delivery_to_payment', v_ev, v_now, 'completed');

  elsif p_command = 'reverse_payment' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to reverse payment'); end if;
    if o.payment_status <> 'Confirmed' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: payment is not confirmed'); end if;
    update public.orders set payment_status = 'Pending', order_status = 'Delivered' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'payment_reversed', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.payment_status), to_jsonb(o.payment_status), p_reason);
    insert into public.payment_confirmations (order_id, action, actor_id, at, reason, event_id) values (o.id, 'reversed', p_actor_id, v_now, p_reason, v_ev);
    perform public._so_stage_reopen(o.id, 'delivery_to_payment', v_ev, v_now, v_dept);
    if old.order_status = 'Completed' then v_events := v_events || public._so_event(o.id, 'order_reopened', v_now, v_now, p_actor_id, 'system', v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null); end if;

  elsif p_command = 'cancel' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to cancel'); end if;
    if o.order_status not in ('New','Pending Preparation','Preparing','Ready for Collection') then
      perform public._so_fail('SO001', format('invalid_transition: cannot cancel an order that is %s', o.order_status));
    end if;
    if v_role = 'sales' and not (o.order_status = 'New' and exists (select 1 from public.sales_representatives r where r.id = o.sales_representative_id and r.profile_id = p_actor_id)) then
      perform public._so_fail('SO003', 'forbidden: Sales may cancel only their own orders that are still New');
    end if;
    update public.orders set order_status = 'Cancelled' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'order_cancelled', v_now, v_now, p_actor_id, v_role, v_dept,
              jsonb_build_object('order_status', old.order_status, 'warehouse_status', old.warehouse_status), to_jsonb(o.order_status), p_reason);
    for s in select stage from public.order_stage_snapshots where order_id = o.id and outcome = 'open' loop
      perform public._so_stage_close(o.id, s.stage, v_ev, v_now, 'cancelled');
    end loop;

  elsif p_command = 'uncancel' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to reinstate'); end if;
    if o.order_status <> 'Cancelled' then perform public._so_fail('SO001', 'invalid_transition: order is not cancelled'); end if;
    select * into v_cancel from public.order_stage_events where order_id = o.id and event_type = 'order_cancelled' order by seq desc limit 1;
    update public.orders set order_status = v_cancel.previous_values ->> 'order_status' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'order_uncancelled', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), p_reason);
    perform public._so_stage_open(o.id,
      case o.order_status when 'New' then (case when o.registered_at is null then 'registration' else 'warehouse_receipt' end)
        when 'Pending Preparation' then 'preparation_start'
        when 'Preparing' then (case when public._so_has_valid(o.id, 'preparation_completed') then 'ready_to_delivery' else 'preparation_completion' end)
        else 'ready_to_delivery' end, v_ev, v_now, v_dept);

  elsif p_command = 'reverse_delivery' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to reverse delivery'); end if;
    if o.delivery_status <> 'Delivered' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: order is not delivered'); end if;
    v_prev := jsonb_build_object('order_status', o.order_status, 'delivery_status', o.delivery_status, 'delivery_confirmation_status', o.delivery_confirmation_status, 'payment_status', o.payment_status);
    select * into v_target from public.v_current_valid_events where order_id = o.id and event_type = 'delivery_recorded' order by seq desc limit 1;
    update public.orders set order_status = 'Ready for Collection', delivery_status = 'Not Delivered', delivery_confirmation_status = 'Pending Confirmation', payment_status = 'Pending' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'delivery_reversed', v_now, v_now, p_actor_id, v_role, v_dept, v_prev,
              jsonb_build_object('order_status', o.order_status, 'delivery_status', o.delivery_status, 'delivery_confirmation_status', o.delivery_confirmation_status, 'payment_status', o.payment_status), p_reason, v_target.id);
    if old.delivery_confirmation_status = 'Confirmed' then
      insert into public.delivery_confirmations (order_id, action, actor_id, at, reason, event_id) values (o.id, 'reversed', p_actor_id, v_now, 'cascade: ' || p_reason, v_ev);
    end if;
    if old.payment_status = 'Confirmed' then
      insert into public.payment_confirmations (order_id, action, actor_id, at, reason, event_id) values (o.id, 'reversed', p_actor_id, v_now, 'cascade: ' || p_reason, v_ev);
    end if;
    for s in select stage from public.order_stage_snapshots where order_id = o.id and stage in ('delivery_to_verification','delivery_to_payment') and outcome = 'open' loop
      perform public._so_stage_close(o.id, s.stage, v_ev, v_now, 'cancelled');
    end loop;
    update public.order_stage_snapshots set outcome = 'reopened' where order_id = o.id and stage in ('delivery_to_verification','delivery_to_payment','ready_to_delivery') and outcome = 'completed';
    perform public._so_stage_open(o.id, 'ready_to_delivery', v_ev, v_now, v_dept);
    if old.order_status = 'Completed' then v_events := v_events || public._so_event(o.id, 'order_reopened', v_now, v_now, p_actor_id, 'system', v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null); end if;

  elsif p_command = 'apply_correction' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required for a correction'); end if;
    select * into v_target from public.v_current_valid_events where id = (p_payload ->> 'event_id')::uuid and order_id = o.id;
    if not found or v_target.event_type not in ('order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded') then
      perform public._so_fail('SO004', 'correction target must be a current valid lifecycle event of this order');
    end if;
    if p_effective_at is null or p_effective_at > v_now + interval '1 second' or p_effective_at < o.order_received_at then
      perform public._so_fail('SO004', 'corrected effective time is missing, in the future, or before order receipt');
    end if;
    v_ev := public._so_event(o.id, 'correction_applied', p_effective_at, v_now, p_actor_id, v_role, v_dept,
              jsonb_build_object('event_type', v_target.event_type, 'effective_at', v_target.effective_at), jsonb_build_object('event_type', v_target.event_type, 'effective_at', p_effective_at), p_reason, v_target.id);
    v_events := v_events || public._so_event(o.id, v_target.event_type, p_effective_at, v_now, p_actor_id, v_role, v_target.department_id, v_target.previous_values, v_target.new_values, 'correction of ' || v_target.id::text);

  elsif p_command = 'reassign_department' then
    v_dept := (p_payload ->> 'department_id')::uuid;
    if v_dept is null or not exists (select 1 from public.departments where id = v_dept and active) then perform public._so_fail('SO004', 'valid department_id required'); end if;
    if o.responsible_department_id = v_dept then perform public._so_fail('SO001', 'invalid_transition: department unchanged'); end if;
    if o.order_status in ('Completed','Cancelled') then perform public._so_fail('SO001', 'invalid_transition: closed orders cannot be reassigned'); end if;
    update public.orders set responsible_department_id = v_dept where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'department_reassigned', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.responsible_department_id), to_jsonb(v_dept), p_reason);
    update public.order_assignments set valid_to = v_now where order_id = o.id and kind = 'department' and valid_to is null;
    insert into public.order_assignments (order_id, kind, department_id, valid_from, actor_id, reason) values (o.id, 'department', v_dept, v_now, p_actor_id, p_reason);

  elsif p_command = 'set_delay_reason' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a delay reason is required'); end if;
    if o.order_status in ('Completed','Cancelled') then perform public._so_fail('SO001', 'invalid_transition: closed orders have no delay reason'); end if;
    update public.orders set delay_reason = p_reason where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'delay_reason_set', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.delay_reason), to_jsonb(p_reason), p_reason);

  else
    perform public._so_fail('SO004', format('unknown command %s', p_command));
  end if;

  -- Completion bookkeeping: the status flip to Completed happens in the same UPDATE as the second confirmation (CHECK forbids
  -- an intermediate 'Delivered + both confirmed' row); here we only record the system completion event exactly once per transition.
  if o.order_status = 'Completed' and old.order_status <> 'Completed' then
    v_events := v_events || public._so_event(o.id, 'order_completed', v_now, v_now, p_actor_id, 'system', o.responsible_department_id, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
  end if;

  perform public._so_log_changes(old, o, v_ev, v_eff, v_now, p_actor_id);
  v_result := jsonb_build_object('order_id', o.id, 'command', p_command, 'order_status', o.order_status, 'warehouse_status', o.warehouse_status,
    'delivery_status', o.delivery_status, 'delivery_confirmation_status', o.delivery_confirmation_status, 'payment_status', o.payment_status,
    'row_version', o.row_version, 'event_id', v_ev, 'extra_event_ids', to_jsonb(v_events), 'replayed', false);
  insert into public.command_log (idempotency_key, order_id, command, actor_id, result) values (p_idempotency_key, o.id, p_command, p_actor_id, v_result);
  return v_result;
end $$;

-- Only the server-side service role may execute the service; helpers are internal.
revoke all on function public.transition_order(uuid, text, uuid, text, integer, timestamptz, text, jsonb) from public, anon, authenticated;
revoke all on function public._so_event(uuid,text,timestamptz,timestamptz,uuid,text,uuid,jsonb,jsonb,text,uuid) from public, anon, authenticated;
revoke all on function public._so_log_changes(public.orders,public.orders,uuid,timestamptz,timestamptz,uuid) from public, anon, authenticated;
revoke all on function public._so_stage_open(uuid,text,uuid,timestamptz,uuid) from public, anon, authenticated;
revoke all on function public._so_stage_close(uuid,text,uuid,timestamptz,text) from public, anon, authenticated;
revoke all on function public._so_stage_reopen(uuid,text,uuid,timestamptz,uuid) from public, anon, authenticated;
revoke all on function public._so_fail(text,text) from public, anon, authenticated;
revoke all on function public._so_allowed(text,text) from public, anon, authenticated;
revoke all on function public._so_in_scope(uuid,text,public.orders,text) from public, anon, authenticated;
revoke all on function public._so_last_milestone(uuid) from public, anon, authenticated;
revoke all on function public._so_has_valid(uuid,text) from public, anon, authenticated;
grant execute on function public.transition_order(uuid, text, uuid, text, integer, timestamptz, text, jsonb) to service_role;

-- ===== supabase/migrations/20261215000007_permissions.sql =====
-- Part 04: least-privilege access model.
-- * anon: NO access to anything. authenticated: NO direct access to base tables, except SELECT on non-sensitive reference tables.
-- * Reads go through *_api views: row-scoped by the caller's role (looked up in public.profiles by auth.uid(); JWT claims are never trusted)
--   and field-masked per role. Views are owner-executed + security_barrier, so base-table RLS cannot be bypassed by callers.
-- * Writes happen only through service_role-only SECURITY DEFINER functions (transition_order, add_operational_note, admin_upsert_profile, ...)
--   called by the trusted server with an actor id taken from the verified session.
alter default privileges revoke execute on functions from public;

create schema if not exists app_private;
revoke all on schema app_private from public;

create or replace function app_private.role_of(p_uid uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select role from public.profiles where id = p_uid and active
$$;
create or replace function app_private.app_role() returns text language sql stable security definer set search_path = public, pg_temp as $$
  select app_private.role_of(auth.uid())
$$;
create or replace function app_private.order_visible_for(p_uid uuid, o public.orders) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(case app_private.role_of(p_uid)
    when 'administrator' then true
    when 'sales_operations' then true
    when 'sales' then exists (select 1 from public.sales_representatives r where r.id = o.sales_representative_id and r.profile_id = p_uid)
    when 'warehouse' then o.responsible_department_id = (select id from public.departments where code = 'warehouse')
                          or (o.order_status = 'New' and o.registered_at is not null)   -- registered work waiting for warehouse receipt (Part 07)
                          or exists (select 1 from public.order_assignments a where a.order_id = o.id and a.kind = 'user' and a.user_id = p_uid and a.valid_to is null)
    when 'finance' then o.delivery_status = 'Delivered' or exists (select 1 from public.payment_confirmations pc where pc.order_id = o.id)
    else false end, false)
$$;
create or replace function app_private.order_visible(o public.orders) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app_private.order_visible_for(auth.uid(), o)
$$;
-- field policy (OD-11 defaults): phone hidden from finance; amounts hidden from warehouse; notes/additional info/external refs internal only
create or replace function app_private.can_see_phone(r text) returns boolean language sql immutable as $$ select r in ('administrator','sales_operations','sales','warehouse') $$;
create or replace function app_private.can_see_amount(r text) returns boolean language sql immutable as $$ select r in ('administrator','sales_operations','sales','finance') $$;
create or replace function app_private.can_see_internal(r text) returns boolean language sql immutable as $$ select r in ('administrator','sales_operations','sales') $$;
create or replace function app_private.can_export(r text, resource text) returns boolean language sql immutable as $$
  select case resource
    when 'orders'    then r in ('administrator','sales_operations','sales','warehouse','finance')
    when 'history'   then r in ('administrator','sales_operations')
    when 'analytics' then r in ('administrator','sales_operations')
    when 'finance'   then r in ('administrator','finance')
    when 'imports'   then r in ('administrator','sales_operations')
    when 'users'     then r = 'administrator'
    else false end
$$;

-- ---------- API views (the only surface exposed to authenticated users) ----------
create view public.orders_api with (security_barrier = true) as
select o.id, o.order_number, o.customer_name,
  case when app_private.can_see_phone(app_private.app_role()) then o.customer_phone end as customer_phone,
  o.sales_representative_id, r.name as sales_representative_name,
  o.submitted_at, o.registered_at, o.order_received_at, o.expected_collection_at,
  o.warehouse_status, o.delivery_status, o.delivery_confirmation_status, o.payment_status, o.order_status,
  o.responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name,
  o.delay_reason, o.order_description, o.order_type,
  case when app_private.can_see_amount(app_private.app_role()) then o.order_amount end as order_amount,
  o.currency,
  case when app_private.can_see_internal(app_private.app_role()) then o.notes end as notes,
  case when app_private.can_see_internal(app_private.app_role()) then o.additional_info end as additional_info,
  case when app_private.app_role() in ('administrator','sales_operations') then o.external_source end as external_source,
  case when app_private.app_role() in ('administrator','sales_operations') then o.external_reference end as external_reference,
  o.source, o.created_by, o.created_at, o.updated_at, o.row_version, o.archived_at, o.import_batch_id, o.import_row_number
from public.orders o
join public.sales_representatives r on r.id = o.sales_representative_id
left join public.departments d on d.id = o.responsible_department_id
where app_private.order_visible(o);

create view public.order_events_api with (security_barrier = true) as
select e.id, e.seq, e.order_id, e.event_type, e.effective_at, e.recorded_at, e.actor_id, e.actor_role, e.department_id,
  case when app_private.app_role() <> 'warehouse' then e.previous_values end as previous_values,
  case when app_private.app_role() <> 'warehouse' then e.new_values end as new_values,
  e.reason, e.corrects_event_id
from public.order_stage_events e join public.orders o on o.id = e.order_id
where app_private.order_visible(o);

create view public.order_status_history_api with (security_barrier = true) as
select h.* from public.order_status_history h join public.orders o on o.id = h.order_id where app_private.order_visible(o);
create view public.order_stage_snapshots_api with (security_barrier = true) as
select s.id, s.order_id, s.stage, s.entered_at, s.exited_at, s.outcome, s.department_id, s.target_seconds, s.warning_seconds, s.calendar_mode
from public.order_stage_snapshots s join public.orders o on o.id = s.order_id where app_private.order_visible(o);
create view public.delivery_confirmations_api with (security_barrier = true) as
select c.* from public.delivery_confirmations c join public.orders o on o.id = c.order_id where app_private.order_visible(o);
create view public.payment_confirmations_api with (security_barrier = true) as
select c.id, c.order_id, c.action, c.actor_id, c.at, c.reason,
  case when app_private.app_role() in ('administrator','finance') then c.amount end as amount,
  case when app_private.app_role() in ('administrator','finance') then c.currency end as currency,
  case when app_private.app_role() in ('administrator','finance') then c.method end as method,
  case when app_private.app_role() in ('administrator','finance') then c.evidence_ref end as evidence_ref,
  c.event_id
from public.payment_confirmations c join public.orders o on o.id = c.order_id
where app_private.app_role() in ('administrator','finance','sales_operations') and app_private.order_visible(o);
create view public.payments_api with (security_barrier = true) as
select p.* from public.payments p join public.orders o on o.id = p.order_id
where app_private.app_role() in ('administrator','finance') and app_private.order_visible(o);
create view public.order_assignments_api with (security_barrier = true) as
select a.* from public.order_assignments a where app_private.app_role() in ('administrator','sales_operations');
create view public.operational_notes_api with (security_barrier = true) as
select n.* from public.operational_notes n join public.orders o on o.id = n.order_id
where app_private.order_visible(o) and (
  app_private.app_role() in ('administrator','sales_operations') or n.author_id = auth.uid()
  or n.visibility = case app_private.app_role() when 'sales' then 'sales' when 'warehouse' then 'warehouse' when 'finance' then 'finance' end);
create view public.profiles_api with (security_barrier = true) as
select p.id, p.full_name, p.role, p.department_id, p.active from public.profiles p where app_private.app_role() is not null;
create view public.activity_logs_api with (security_barrier = true) as
select l.* from public.activity_logs l where app_private.app_role() = 'administrator';
create view public.import_batches_api with (security_barrier = true) as
select b.* from public.import_batches b where app_private.app_role() in ('administrator','sales_operations');
create view public.import_errors_api with (security_barrier = true) as
select e.* from public.import_errors e where app_private.app_role() in ('administrator','sales_operations');

-- non-sensitive reference tables: readable by signed-in users via explicit RLS policy, never writable by API roles
create policy ref_read on public.departments for select to authenticated using (true);
create policy ref_read on public.sales_representatives for select to authenticated using (true);
create policy ref_read on public.sla_settings for select to authenticated using (true);
create policy ref_read on public.business_calendars for select to authenticated using (true);
create policy ref_read on public.calendar_hours for select to authenticated using (true);
create policy ref_read on public.calendar_holidays for select to authenticated using (true);
create policy ref_read on public.app_settings for select to authenticated using (true);

revoke all on all tables in schema public from anon, authenticated;
grant select on public.departments, public.sales_representatives, public.sla_settings, public.business_calendars,
  public.calendar_hours, public.calendar_holidays, public.app_settings to authenticated;
grant select on public.orders_api, public.order_events_api, public.order_status_history_api, public.order_stage_snapshots_api,
  public.delivery_confirmations_api, public.payment_confirmations_api, public.payments_api, public.order_assignments_api,
  public.operational_notes_api, public.profiles_api, public.activity_logs_api, public.import_batches_api, public.import_errors_api to authenticated;
-- service_role keeps full table rights for trusted server code (it bypasses RLS by Supabase design)
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant usage on schema app_private to service_role;

-- ---------- profiles: no role escalation from end-user sessions ----------
create or replace function public.tg_profiles_guard() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and (new.id <> old.id or new.role <> old.role or new.active <> old.active) then
    raise exception 'role, status and id of a profile can only be changed by an administrator through admin_upsert_profile' using errcode = 'SO003';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles for each row execute function public.tg_profiles_guard();

-- ---------- service-role-only write functions ----------
create or replace function public.admin_upsert_profile(p_actor uuid, p_user uuid, p_full_name text, p_role text, p_department uuid, p_active boolean default true)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare prev public.profiles%rowtype; result public.profiles%rowtype; admins int;
begin
  if app_private.role_of(p_actor) is distinct from 'administrator' then raise exception 'forbidden: administrators only' using errcode = 'SO003'; end if;
  if p_role not in ('administrator','sales_operations','sales','warehouse','finance') then raise exception 'validation: unknown role' using errcode = 'SO004'; end if;
  if length(btrim(coalesce(p_full_name, ''))) = 0 then raise exception 'validation: full name required' using errcode = 'SO004'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'validation: auth user does not exist' using errcode = 'SO004'; end if;
  select * into prev from public.profiles where id = p_user for update;
  if found and prev.role = 'administrator' and prev.active and (p_role <> 'administrator' or not p_active) then
    select count(*) into admins from public.profiles where role = 'administrator' and active and id <> p_user;
    if admins = 0 then raise exception 'validation: at least one active administrator must remain' using errcode = 'SO004'; end if;
  end if;
  insert into public.profiles (id, full_name, role, department_id, active) values (p_user, p_full_name, p_role, p_department, p_active)
  on conflict (id) do update set full_name = excluded.full_name, role = excluded.role, department_id = excluded.department_id, active = excluded.active
  returning * into result;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor,
    case when prev.id is null then 'profile_created' when prev.role <> result.role then 'role_changed' when prev.active <> result.active then 'profile_status_changed' else 'profile_updated' end,
    'profile', p_user::text, jsonb_build_object('previous', to_jsonb(prev) - 'created_at' - 'updated_at', 'new', to_jsonb(result) - 'created_at' - 'updated_at'));
  return jsonb_build_object('id', result.id, 'role', result.role, 'active', result.active);
end $$;

create or replace function public.add_operational_note(p_order uuid, p_actor uuid, p_body text, p_visibility text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.orders%rowtype; v_role text; n public.operational_notes%rowtype; v_own text;
begin
  v_role := app_private.role_of(p_actor);
  if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if length(btrim(coalesce(p_body, ''))) = 0 or p_visibility not in ('internal','warehouse','finance','sales') then raise exception 'validation: body and valid visibility required' using errcode = 'SO004'; end if;
  if length(btrim(coalesce(p_idempotency_key, ''))) = 0 then raise exception 'validation: idempotency key required' using errcode = 'SO004'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found or not app_private.order_visible_for(p_actor, o) then raise exception 'forbidden: order not accessible' using errcode = 'SO003'; end if;
  v_own := case v_role when 'sales' then 'sales' when 'warehouse' then 'warehouse' when 'finance' then 'finance' else null end;
  if v_role not in ('administrator','sales_operations') and p_visibility is distinct from v_own then
    raise exception 'forbidden: role may only write % notes', v_role using errcode = 'SO003';
  end if;
  if exists (select 1 from public.order_stage_events where idempotency_key = 'note:' || p_idempotency_key) then
    raise exception 'idempotency_conflict: note request already processed' using errcode = 'SO005';
  end if;
  insert into public.operational_notes (order_id, author_id, body, visibility) values (p_order, p_actor, p_body, p_visibility) returning * into n;
  insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, department_id, new_values, idempotency_key)
    values (p_order, 'note_added', clock_timestamp(), clock_timestamp(), p_actor, v_role, o.responsible_department_id, jsonb_build_object('note_id', n.id, 'visibility', p_visibility), 'note:' || p_idempotency_key);
  return jsonb_build_object('note_id', n.id);
end $$;

-- Export gate: permission by role + audit row; data itself must be read through the *_api views so masks/scope apply.
create or replace function public.authorize_export(p_actor uuid, p_resource text, p_format text, p_filters jsonb, p_row_count integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text;
begin
  v_role := app_private.role_of(p_actor);
  if v_role is null or not app_private.can_export(v_role, p_resource) then
    -- return (not raise) so the audit row of the denied attempt is committed; the server turns allowed=false into HTTP 403
    insert into public.activity_logs (actor_id, action, entity, detail) values (p_actor, 'export_denied', p_resource, jsonb_build_object('format', p_format, 'role', v_role));
    return jsonb_build_object('allowed', false, 'role', v_role);
  end if;
  if p_format not in ('xlsx','csv') then raise exception 'validation: format must be xlsx or csv' using errcode = 'SO004'; end if;
  insert into public.activity_logs (actor_id, action, entity, detail) values (p_actor, 'export_generated', p_resource,
    jsonb_build_object('format', p_format, 'filters', coalesce(p_filters, '{}'::jsonb), 'row_count', p_row_count, 'role', v_role));
  return jsonb_build_object('allowed', true, 'role', v_role);
end $$;

revoke all on function public.admin_upsert_profile(uuid,uuid,text,text,uuid,boolean) from public, anon, authenticated;
revoke all on function public.add_operational_note(uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.authorize_export(uuid,text,text,jsonb,integer) from public, anon, authenticated;
grant execute on function public.admin_upsert_profile(uuid,uuid,text,text,uuid,boolean) to service_role;
grant execute on function public.add_operational_note(uuid,uuid,text,text,text) to service_role;
grant execute on function public.authorize_export(uuid,text,text,jsonb,integer) to service_role;
revoke all on all functions in schema public from anon, authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on all functions in schema app_private to service_role;
-- Postgres checks functions inside a view as the CALLER, so the view helpers need EXECUTE. app_private is not an API-exposed schema
-- (PostgREST serves public only), so these are not reachable as RPC endpoints; they only reveal the caller's own role / row visibility.
grant usage on schema app_private to authenticated;
grant execute on function app_private.app_role(), app_private.order_visible(public.orders), app_private.can_see_phone(text),
  app_private.can_see_amount(text), app_private.can_see_internal(text) to authenticated;

-- ===== supabase/migrations/20261215000008_order_management.sql =====
-- Part 06 / migration 8: order creation (Sales submission, Sales Ops registration) and editing, with duplicate rules.
-- Writes happen only through service_role-only SECURITY DEFINER functions; the actor id comes from the verified server session.
-- Duplicate rules (defaults OD-07, unconfirmed by the owner):
--   confirmed duplicate = same external source + reference (database unique index; reported as SO006, never created)
--   suspected duplicate = same normalised phone + customer name + received date (Africa/Cairo) + description (blocked unless explicitly overridden with a reason)
-- Concurrency: an advisory transaction lock per fingerprint / per idempotency key serialises racing submissions.

-- ---------- duplicate fingerprint, always consistent via trigger ----------
alter table public.orders add column duplicate_fingerprint text;

create or replace function public._so_fingerprint(p_name text, p_phone text, p_received timestamptz, p_description text) returns text
language sql immutable as $$
  select md5(
    regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') || '|' ||
    lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g')) || '|' ||
    to_char(p_received at time zone 'Africa/Cairo', 'YYYY-MM-DD') || '|' ||
    lower(regexp_replace(btrim(coalesce(p_description, '')), '\s+', ' ', 'g')))
$$;

create or replace function public.tg_orders_fingerprint() returns trigger language plpgsql as $$
begin
  new.duplicate_fingerprint := public._so_fingerprint(new.customer_name, new.customer_phone, new.order_received_at, new.order_description);
  return new;
end $$;
create trigger orders_fingerprint before insert or update on public.orders for each row execute function public.tg_orders_fingerprint();
update public.orders set duplicate_fingerprint = public._so_fingerprint(customer_name, customer_phone, order_received_at, order_description);
create index orders_fingerprint_idx on public.orders (duplicate_fingerprint);

-- ---------- shared validation ----------
create or replace function public._so_validate_order(p_name text, p_phone text, p_received timestamptz, p_expected timestamptz,
  p_description text, p_amount numeric, p_notes text, p_ext_source text, p_ext_ref text) returns void language plpgsql as $$
declare v_digits int;
begin
  if length(btrim(coalesce(p_name, ''))) = 0 or length(p_name) > 200 then perform public._so_fail('SO004', 'validation: customer name is required (max 200 characters)'); end if;
  v_digits := length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'));
  if p_phone !~ '^[0-9+()\-\s]+$' or v_digits < 7 or v_digits > 15 then perform public._so_fail('SO004', 'validation: phone must have 7 to 15 digits'); end if;
  if length(btrim(coalesce(p_description, ''))) = 0 or length(p_description) > 4000 then perform public._so_fail('SO004', 'validation: order description is required (max 4000 characters)'); end if;
  if p_received is null or p_received > clock_timestamp() + interval '5 minutes' then perform public._so_fail('SO004', 'validation: received date cannot be in the future'); end if;
  if p_received < timestamptz '2000-01-01' then perform public._so_fail('SO004', 'validation: received date is implausibly old'); end if;
  if p_expected is not null and (p_expected < p_received or p_expected > timestamptz '2100-01-01') then perform public._so_fail('SO004', 'validation: expected collection date must not be before the received date'); end if;
  if p_amount is not null and (p_amount < 0 or p_amount >= 1e12) then perform public._so_fail('SO004', 'validation: amount must be zero or more'); end if;
  if p_notes is not null and length(p_notes) > 4000 then perform public._so_fail('SO004', 'validation: notes are too long'); end if;
  if (p_ext_source is null) <> (p_ext_ref is null) or length(coalesce(p_ext_source, 'x')) > 100 or length(coalesce(p_ext_ref, 'x')) > 200
     or (p_ext_source is not null and (length(btrim(p_ext_source)) = 0 or length(btrim(p_ext_ref)) = 0)) then
    perform public._so_fail('SO004', 'validation: external source and reference must be given together');
  end if;
end $$;

-- ---------- create ----------
create or replace function public.create_order(
  p_actor uuid, p_idempotency_key text, p_rep uuid, p_customer_name text, p_customer_phone text, p_received_at timestamptz,
  p_description text, p_expected_collection_at timestamptz default null, p_notes text default null, p_additional_info jsonb default '{}'::jsonb,
  p_amount numeric default null, p_order_type text default null, p_external_source text default null, p_external_reference text default null,
  p_register boolean default false, p_override_duplicate boolean default false, p_override_reason text default null,
  p_import_batch uuid default null, p_import_row integer default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prof public.profiles%rowtype; r public.sales_representatives%rowtype; o public.orders%rowtype; v_fp text; v_now timestamptz := clock_timestamp();
  v_matches jsonb; v_visible jsonb; v_total int; v_ev uuid; v_ref_dup uuid; v_existing uuid; v_reg jsonb;
begin
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) < 8 then perform public._so_fail('SO004', 'validation: idempotency key is required'); end if;
  select * into prof from public.profiles where id = p_actor and active;
  if not found then perform public._so_fail('SO003', 'forbidden: unknown or inactive actor'); end if;
  if prof.role not in ('administrator','sales_operations','sales') then perform public._so_fail('SO003', format('forbidden: role %s may not create orders', prof.role)); end if;

  perform pg_advisory_xact_lock(hashtextextended('create:' || p_idempotency_key, 0));
  select order_id into v_existing from public.order_stage_events where idempotency_key = 'create:' || p_idempotency_key;
  if found then
    select * into o from public.orders where id = v_existing;
    if o.created_by <> p_actor then perform public._so_fail('SO005', 'idempotency key already used for a different request'); end if;
    return jsonb_build_object('created', true, 'replayed', true, 'order_id', o.id, 'order_number', o.order_number, 'duplicate', null);
  end if;

  select * into r from public.sales_representatives where id = p_rep and active;
  if not found then perform public._so_fail('SO004', 'validation: unknown or inactive sales representative'); end if;
  if prof.role = 'sales' and r.profile_id is distinct from p_actor then perform public._so_fail('SO003', 'forbidden: Sales may only submit orders for their own representative record'); end if;
  if p_register and prof.role = 'sales' then perform public._so_fail('SO003', 'forbidden: only Sales Operations or an administrator may register an order'); end if;
  if jsonb_typeof(coalesce(p_additional_info, '{}'::jsonb)) <> 'object' then perform public._so_fail('SO004', 'validation: additional information must be a set of named fields'); end if;
  perform public._so_validate_order(p_customer_name, p_customer_phone, p_received_at, p_expected_collection_at, p_description, p_amount, p_notes, p_external_source, p_external_reference);

  -- confirmed duplicate: same external reference. Never created, never overridable.
  if p_external_source is not null then
    perform pg_advisory_xact_lock(hashtextextended('ext:' || p_external_source || '|' || p_external_reference, 0));
    select id into v_ref_dup from public.orders where external_source = p_external_source and external_reference = p_external_reference;
    if found then
      insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'duplicate_confirmed_blocked', 'order', v_ref_dup::text, jsonb_build_object('external_source', p_external_source));
      return jsonb_build_object('created', false, 'duplicate', 'confirmed', 'matches', jsonb_build_array(jsonb_build_object('order_id', v_ref_dup, 'order_number', (select order_number from public.orders where id = v_ref_dup))), 'visible_matches', 1, 'total_matches', 1);
    end if;
  end if;

  -- suspected duplicate: serialise racing submissions with the same fingerprint, then look.
  v_fp := public._so_fingerprint(p_customer_name, p_customer_phone, p_received_at, p_description);
  perform pg_advisory_xact_lock(hashtextextended('fp:' || v_fp, 0));
  select coalesce(jsonb_agg(jsonb_build_object('order_id', x.id, 'order_number', x.order_number)), '[]'::jsonb), count(*)::int,
         coalesce(jsonb_agg(jsonb_build_object('order_id', x.id, 'order_number', x.order_number)) filter (where app_private.order_visible_for(p_actor, x)), '[]'::jsonb)
    into v_matches, v_total, v_visible
    from public.orders x where x.duplicate_fingerprint = v_fp and x.order_status <> 'Cancelled';
  if v_total > 0 then
    if not coalesce(p_override_duplicate, false) then
      insert into public.activity_logs (actor_id, action, entity, detail) values (p_actor, 'duplicate_suspected_blocked', 'order', jsonb_build_object('matches', v_total));
      -- only orders the actor may see are named; others are counted so no data leaks across owners
      return jsonb_build_object('created', false, 'duplicate', 'suspected', 'matches', v_visible, 'visible_matches', jsonb_array_length(v_visible), 'total_matches', v_total);
    end if;
    if length(btrim(coalesce(p_override_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required to override a suspected duplicate'); end if;
  end if;

  insert into public.orders (customer_name, customer_phone, sales_representative_id, submitted_at, order_received_at, expected_collection_at, order_description,
      order_type, order_amount, notes, additional_info, source, created_by, external_source, external_reference, import_batch_id, import_row_number)
  values (btrim(p_customer_name), btrim(p_customer_phone), p_rep, v_now, p_received_at, p_expected_collection_at, btrim(p_description),
      nullif(btrim(coalesce(p_order_type, '')), ''), p_amount, nullif(btrim(coalesce(p_notes, '')), ''), coalesce(p_additional_info, '{}'::jsonb),
      case when p_import_batch is not null then 'import' when prof.role = 'sales' then 'sales_submission' else 'manual' end, p_actor, p_external_source, p_external_reference, p_import_batch, p_import_row)
  returning * into o;

  insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, new_values, idempotency_key)
  values (o.id, case when prof.role = 'sales' then 'order_submitted' else 'order_created' end, v_now, v_now, p_actor, prof.role,
    jsonb_build_object('customer_name', o.customer_name, 'sales_representative_id', o.sales_representative_id, 'order_received_at', o.order_received_at,
      'expected_collection_at', o.expected_collection_at, 'order_amount', o.order_amount) || case when p_import_batch is not null then jsonb_build_object('import_batch_id', p_import_batch, 'import_row', p_import_row) else '{}'::jsonb end, 'create:' || p_idempotency_key)
  returning id into v_ev;

  perform public._so_stage_open(o.id, 'registration', v_ev, v_now, null);   -- the registration SLA clock starts at submission (Part 09)
  if v_total > 0 then
    perform public._so_event(o.id, 'duplicate_overridden', v_now, v_now, p_actor, prof.role, null, null, jsonb_build_object('matches', v_matches), btrim(p_override_reason));
  end if;
  if p_register then
    v_reg := public.transition_order(o.id, 'register', p_actor, 'create-reg:' || p_idempotency_key);
  end if;
  select * into o from public.orders where id = o.id;
  return jsonb_build_object('created', true, 'replayed', false, 'order_id', o.id, 'order_number', o.order_number, 'row_version', o.row_version,
    'registered', o.registered_at is not null, 'duplicate', case when v_total > 0 then 'overridden' else null end);
end $$;

-- ---------- edit (non-lifecycle fields only) ----------
create or replace function public.update_order(
  p_order uuid, p_actor uuid, p_expected_version integer, p_changes jsonb, p_reason text default null,
  p_override_duplicate boolean default false, p_override_reason text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prof public.profiles%rowtype; o public.orders%rowtype; n public.orders%rowtype; k text; v_prev jsonb := '{}'; v_new jsonb := '{}';
  v_allowed text[] := array['customer_name','customer_phone','order_description','order_received_at','expected_collection_at','notes','additional_info','order_amount','order_type','sales_representative_id'];
  v_fp text; v_total int; v_now timestamptz := clock_timestamp(); v_rep_changed boolean := false; v_ev uuid;
begin
  select * into prof from public.profiles where id = p_actor and active;
  if not found then perform public._so_fail('SO003', 'forbidden: unknown or inactive actor'); end if;
  if prof.role not in ('administrator','sales_operations','sales') then perform public._so_fail('SO003', format('forbidden: role %s may not edit orders', prof.role)); end if;
  if jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then perform public._so_fail('SO004', 'validation: no changes given'); end if;
  for k in select jsonb_object_keys(p_changes) loop
    if not (k = any (v_allowed)) then perform public._so_fail('SO004', format('validation: field %s cannot be edited here (statuses change only through actions)', k)); end if;
  end loop;

  select * into o from public.orders where id = p_order for update;
  if not found or not app_private.order_visible_for(p_actor, o) then perform public._so_fail('SO003', 'forbidden: order not accessible'); end if;
  if p_expected_version is null or o.row_version <> p_expected_version then
    perform public._so_fail('SO002', format('stale_version: expected %s, current %s', p_expected_version, o.row_version));
  end if;
  if prof.role = 'sales' and (o.registered_at is not null or o.order_status <> 'New') then
    perform public._so_fail('SO003', 'forbidden: Sales may edit their own orders only until they are registered');
  end if;
  if o.order_status in ('Completed','Cancelled') then
    if prof.role <> 'administrator' then perform public._so_fail('SO003', format('forbidden: %s orders can only be corrected by an administrator', lower(o.order_status))); end if;
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required to change a completed or cancelled order'); end if;
  end if;
  if p_changes ? 'sales_representative_id' and prof.role = 'sales' then perform public._so_fail('SO003', 'forbidden: Sales may not reassign the representative'); end if;
  if o.archived_at is not null then perform public._so_fail('SO001', 'order is archived'); end if;

  n := o;
  if p_changes ? 'customer_name' then n.customer_name := btrim(p_changes->>'customer_name'); end if;
  if p_changes ? 'customer_phone' then n.customer_phone := btrim(p_changes->>'customer_phone'); end if;
  if p_changes ? 'order_description' then n.order_description := btrim(p_changes->>'order_description'); end if;
  if p_changes ? 'order_received_at' then n.order_received_at := (p_changes->>'order_received_at')::timestamptz; end if;
  if p_changes ? 'expected_collection_at' then n.expected_collection_at := (p_changes->>'expected_collection_at')::timestamptz; end if;
  if p_changes ? 'notes' then n.notes := nullif(btrim(coalesce(p_changes->>'notes', '')), ''); end if;
  if p_changes ? 'additional_info' then
    if jsonb_typeof(p_changes->'additional_info') <> 'object' then perform public._so_fail('SO004', 'validation: additional information must be a set of named fields'); end if;
    n.additional_info := p_changes->'additional_info';
  end if;
  if p_changes ? 'order_amount' then n.order_amount := (p_changes->>'order_amount')::numeric; end if;
  if p_changes ? 'order_type' then n.order_type := nullif(btrim(coalesce(p_changes->>'order_type', '')), ''); end if;
  if p_changes ? 'sales_representative_id' then
    if not exists (select 1 from public.sales_representatives where id = (p_changes->>'sales_representative_id')::uuid and active) then perform public._so_fail('SO004', 'validation: unknown or inactive sales representative'); end if;
    n.sales_representative_id := (p_changes->>'sales_representative_id')::uuid; v_rep_changed := n.sales_representative_id is distinct from o.sales_representative_id;
  end if;
  perform public._so_validate_order(n.customer_name, n.customer_phone, n.order_received_at, n.expected_collection_at, n.order_description, n.order_amount, n.notes, n.external_source, n.external_reference);
  if v_rep_changed and length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required to reassign the sales representative'); end if;

  -- record only what actually changed
  foreach k in array v_allowed loop
    if to_jsonb(n) -> k is distinct from to_jsonb(o) -> k then v_prev := v_prev || jsonb_build_object(k, to_jsonb(o) -> k); v_new := v_new || jsonb_build_object(k, to_jsonb(n) -> k); end if;
  end loop;
  if v_new = '{}'::jsonb then return jsonb_build_object('changed', false, 'order_id', o.id, 'row_version', o.row_version); end if;

  v_fp := public._so_fingerprint(n.customer_name, n.customer_phone, n.order_received_at, n.order_description);
  if v_fp is distinct from o.duplicate_fingerprint then
    perform pg_advisory_xact_lock(hashtextextended('fp:' || v_fp, 0));
    select count(*)::int into v_total from public.orders x where x.duplicate_fingerprint = v_fp and x.id <> o.id and x.order_status <> 'Cancelled';
    if v_total > 0 then
      if not coalesce(p_override_duplicate, false) then return jsonb_build_object('changed', false, 'duplicate', 'suspected', 'total_matches', v_total); end if;
      if length(btrim(coalesce(p_override_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required to override a suspected duplicate'); end if;
    end if;
  end if;

  update public.orders set customer_name = n.customer_name, customer_phone = n.customer_phone, order_description = n.order_description,
    order_received_at = n.order_received_at, expected_collection_at = n.expected_collection_at, notes = n.notes, additional_info = n.additional_info,
    order_amount = n.order_amount, order_type = n.order_type, sales_representative_id = n.sales_representative_id where id = o.id;
  v_ev := public._so_event(o.id, case when v_rep_changed and (v_new - 'sales_representative_id') = '{}'::jsonb then 'rep_reassigned' else 'order_edited' end,
    v_now, v_now, p_actor, prof.role, o.responsible_department_id, v_prev, v_new, nullif(btrim(coalesce(p_reason, '')), ''));
  if coalesce(v_total, 0) > 0 and coalesce(p_override_duplicate, false) then
    perform public._so_event(o.id, 'duplicate_overridden', v_now, v_now, p_actor, prof.role, o.responsible_department_id, null, jsonb_build_object('matches', v_total), btrim(p_override_reason));
  end if;
  return jsonb_build_object('changed', true, 'order_id', o.id, 'row_version', o.row_version + 1, 'event_id', v_ev);
end $$;

revoke all on function public._so_fingerprint(text,text,timestamptz,text) from public, anon, authenticated;
revoke all on function public._so_validate_order(text,text,timestamptz,timestamptz,text,numeric,text,text,text) from public, anon, authenticated;
revoke all on function public.create_order(uuid,text,uuid,text,text,timestamptz,text,timestamptz,text,jsonb,numeric,text,text,text,boolean,boolean,text,uuid,integer) from public, anon, authenticated;
revoke all on function public.update_order(uuid,uuid,integer,jsonb,text,boolean,text) from public, anon, authenticated;
grant execute on function public.create_order(uuid,text,uuid,text,text,timestamptz,text,timestamptz,text,jsonb,numeric,text,text,text,boolean,boolean,text,uuid,integer) to service_role;
grant execute on function public.update_order(uuid,uuid,integer,jsonb,text,boolean,text) to service_role;

-- ===== supabase/migrations/20261215000009_pending_queues.sql =====
-- Part 07 / migration 9: pending-order queues as filtered views over the same orders (no copies, no stored duplicates).
-- Queues: New, Pending Warehouse Preparation, Preparing, Ready for Collection, Delayed, Pending Delivery Confirmation, Pending Payment Confirmation.
-- An order can be in several queues (Delivered with both checks open; any open order can also be delayed). total_unique counts each order once.
-- Time rules are elapsed calendar time for now; SLA targets / business-hours calendars arrive with Part 09 (defaults OD-21: approaching = within 24h of expected
-- collection, long wait = more than 48h in the current stage).
-- Row scope and masking reuse app_private.order_visible (role + auth.uid()).

-- Owner-executed copies of the Part 02 event/milestone views. The public originals are security_invoker (a belt-and-braces default for anyone who ever grants
-- SELECT on them), which makes them unusable from the owner-executed *_api views for API roles that have no table access. tests/db/queues.test.ts asserts
-- the copies return exactly the same rows as the originals, so the logic cannot silently drift.
create view app_private.valid_events as
select e.*
from public.order_stage_events e
where not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id)
  and not (e.event_type = 'delivery_verified' and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type in ('delivery_verification_reversed','delivery_reversed')))
  and not (e.event_type = 'payment_confirmed' and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type in ('payment_reversed','delivery_reversed')))
  and not (e.event_type in ('delivery_recorded','customer_handover') and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type = 'delivery_reversed'));

create view app_private.order_milestones as
select o.id as order_id,
  max(e.effective_at) filter (where e.event_type = 'order_registered')      as registered_at,
  max(e.effective_at) filter (where e.event_type = 'warehouse_received')    as warehouse_received_at,
  max(e.effective_at) filter (where e.event_type = 'preparation_started')   as preparation_started_at,
  max(e.effective_at) filter (where e.event_type = 'preparation_completed') as preparation_completed_at,
  max(e.effective_at) filter (where e.event_type = 'ready_for_collection')  as ready_at,
  max(e.effective_at) filter (where e.event_type = 'customer_handover')     as handover_at,
  max(e.effective_at) filter (where e.event_type = 'delivery_recorded')     as delivered_at,
  max(e.recorded_at)  filter (where e.event_type = 'delivery_verified')     as verified_at,
  max(e.recorded_at)  filter (where e.event_type = 'payment_confirmed')     as payment_confirmed_at,
  min(e.effective_at) filter (where e.event_type = 'order_completed')       as first_completed_at,
  max(e.effective_at) filter (where e.event_type = 'order_completed')       as latest_completed_at
from public.orders o
left join app_private.valid_events e on e.order_id = o.id
group by o.id;
revoke all on app_private.valid_events, app_private.order_milestones from public, anon, authenticated;

create view public.order_milestones_api with (security_barrier = true) as
select m.* from app_private.order_milestones m join public.orders o on o.id = m.order_id where app_private.order_visible(o);

create view public.pending_queue_api with (security_barrier = true) as
with base as (
  select o.id, o.order_number, o.customer_name, o.sales_representative_id, r.name as sales_representative_name,
    o.submitted_at, o.registered_at, o.order_received_at, o.expected_collection_at,
    o.order_status, o.warehouse_status, o.delivery_status, o.delivery_confirmation_status, o.payment_status,
    o.responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name,
    o.delay_reason, o.row_version, o.updated_at,
    m.preparation_completed_at, m.handover_at,
    case o.order_status when 'New' then coalesce(o.registered_at, o.submitted_at) when 'Pending Preparation' then m.warehouse_received_at
      when 'Preparing' then m.preparation_started_at when 'Ready for Collection' then m.ready_at when 'Delivered' then m.delivered_at end as stage_since,
    (o.expected_collection_at is not null and o.expected_collection_at < now() and o.delivery_status = 'Not Delivered') as collection_overdue,
    (o.expected_collection_at is not null and o.expected_collection_at >= now() and o.expected_collection_at < now() + interval '24 hours' and o.delivery_status = 'Not Delivered') as collection_approaching,
    (select max(e.effective_at) from app_private.valid_events e where e.order_id = o.id and e.event_type = 'delay_reason_set') as delay_reason_at
  from public.orders o
  join public.sales_representatives r on r.id = o.sales_representative_id
  left join public.departments d on d.id = o.responsible_department_id
  left join app_private.order_milestones m on m.order_id = o.id
  where o.order_status not in ('Completed', 'Cancelled') and o.archived_at is null and app_private.order_visible(o)
)
select b.*,
  (b.registered_at is not null and b.order_status = 'New') as newly_registered,
  (b.order_status = 'New') as q_new,
  (b.order_status = 'Pending Preparation') as q_pending_preparation,
  (b.order_status = 'Preparing') as q_preparing,
  (b.order_status = 'Ready for Collection') as q_ready,
  (b.delay_reason is not null or b.collection_overdue) as q_delayed,
  (b.delivery_status = 'Delivered' and b.delivery_confirmation_status = 'Pending Confirmation') as q_pending_delivery_confirmation,
  (b.delivery_status = 'Delivered' and b.payment_status = 'Pending') as q_pending_payment,
  greatest(0, extract(epoch from now() - b.stage_since))::bigint as waiting_seconds,
  (b.stage_since is not null and now() - b.stage_since > interval '48 hours') as long_wait,
  case when b.delay_reason is not null or b.collection_overdue
       then greatest(0, extract(epoch from now() - least(case when b.collection_overdue then b.expected_collection_at end, b.delay_reason_at)))::bigint end as delay_seconds
from base b;

create view public.pending_queue_counts_api with (security_barrier = true) as
select * from (
select count(*)::int as total_unique,
  (count(*) filter (where q_new))::int as new_orders,
  (count(*) filter (where q_new and newly_registered))::int as new_registered,
  (count(*) filter (where q_pending_preparation))::int as pending_preparation,
  (count(*) filter (where q_preparing))::int as preparing,
  (count(*) filter (where q_ready))::int as ready_for_collection,
  (count(*) filter (where q_delayed))::int as delayed,
  (count(*) filter (where q_pending_delivery_confirmation))::int as pending_delivery_confirmation,
  (count(*) filter (where q_pending_payment))::int as pending_payment,
  (count(*) filter (where q_pending_delivery_confirmation and q_pending_payment))::int as both_checks_pending,
  (count(*) filter (where collection_overdue))::int as collection_overdue,
  (count(*) filter (where collection_approaching))::int as collection_approaching,
  (count(*) filter (where long_wait))::int as long_wait
from public.pending_queue_api) t
where app_private.app_role() is not null;     -- an unknown or inactive caller gets no row (an aggregate alone would return a row of zeros)

revoke all on public.order_milestones_api, public.pending_queue_api, public.pending_queue_counts_api from public, anon, authenticated;
grant select on public.order_milestones_api, public.pending_queue_api, public.pending_queue_counts_api to authenticated;
grant select on public.order_milestones_api, public.pending_queue_api, public.pending_queue_counts_api to service_role;

-- ===== supabase/migrations/20261215000010_delivered_sections.sql =====
-- Part 08 / migration 10: page 3 data — delivered orders split into "Pending Confirmation" and "Confirmed" over the same records.
-- Both confirmations are independent fields on the order; this view only reads them. All changes still go through transition_order.
-- Row scope reuses app_private.order_visible. Payment amount/method/evidence are visible to administrator and finance only (same rule as payment_confirmations_api).

create view public.delivered_queue_api with (security_barrier = true) as
select o.id, o.order_number, o.customer_name, o.sales_representative_id, r.name as sales_representative_name,
  o.order_received_at, m.delivered_at, o.order_status, o.delivery_confirmation_status, o.payment_status, o.row_version, o.updated_at,
  o.responsible_department_id, d.code as responsible_department_code,
  (o.delivery_confirmation_status = 'Pending Confirmation') as section_pending,
  (o.delivery_confirmation_status = 'Confirmed') as section_confirmed,
  dc.at as confirmed_at, dc.actor_id as confirmed_by,
  rv.at as last_reversal_at, rv.actor_id as last_reversal_by, rv.reason as last_reversal_reason,
  pc.at as payment_confirmed_at, pc.actor_id as payment_confirmed_by,
  case when app_private.app_role() in ('administrator','finance') then pc.amount end as payment_amount,
  case when app_private.app_role() in ('administrator','finance') then pc.currency end as payment_currency,
  case when app_private.app_role() in ('administrator','finance') then pc.method end as payment_method,
  case when app_private.app_role() in ('administrator','finance') then pc.evidence_ref end as payment_evidence
from public.orders o
join public.sales_representatives r on r.id = o.sales_representative_id
left join public.departments d on d.id = o.responsible_department_id
left join app_private.order_milestones m on m.order_id = o.id
left join lateral (select c.at, c.actor_id from public.delivery_confirmations c where c.order_id = o.id and c.action = 'confirmed' order by c.at desc, c.id desc limit 1) dc
  on o.delivery_confirmation_status = 'Confirmed'
left join lateral (select c.at, c.actor_id, c.reason from public.delivery_confirmations c where c.order_id = o.id and c.action = 'reversed' order by c.at desc, c.id desc limit 1) rv
  on o.delivery_confirmation_status = 'Pending Confirmation'
left join lateral (select c.at, c.actor_id, c.amount, c.currency, c.method, c.evidence_ref from public.payment_confirmations c where c.order_id = o.id and c.action = 'confirmed' order by c.at desc, c.id desc limit 1) pc
  on o.payment_status = 'Confirmed'
where o.delivery_status = 'Delivered' and o.order_status in ('Delivered', 'Completed') and o.archived_at is null and app_private.order_visible(o);

create view public.delivered_queue_counts_api with (security_barrier = true) as
select * from (
  select count(*)::int as total, (count(*) filter (where section_pending))::int as pending_confirmation, (count(*) filter (where section_confirmed))::int as confirmed,
    (count(*) filter (where payment_status = 'Pending'))::int as payment_pending, (count(*) filter (where payment_status = 'Confirmed'))::int as payment_confirmed
  from public.delivered_queue_api) t
where app_private.app_role() is not null;

revoke all on public.delivered_queue_api, public.delivered_queue_counts_api from public, anon, authenticated;
grant select on public.delivered_queue_api, public.delivered_queue_counts_api to authenticated;
grant select on public.delivered_queue_api, public.delivered_queue_counts_api to service_role;

-- ===== supabase/migrations/20261215000011_sla.sql =====
-- Part 09 / migration 11: SLA configuration, snapshots at stage entry, classification, performance, settings-driven warnings.
-- Nothing here hardcodes a business target. Targets come from public.sla_settings (versioned, immutable except `active`); the warning windows used on the
-- pending page come from public.app_settings. Where no rule/config exists the result is "unavailable", never "within".
--
-- Stage clocks (entry -> end), measured on order_stage_snapshots:
--   registration            order submitted (order creation)            -> registered
--   preparation_start       received by warehouse                       -> preparation started
--   preparation_completion  preparation started                         -> preparation completed (mark_ready records it together with readiness)
--   ready_to_delivery       ready for collection                        -> delivery recorded
--   delivery_to_verification delivery recorded                          -> delivery verified
--   delivery_to_payment     delivery recorded                           -> payment confirmed
--   (registered -> received by warehouse has no SLA stage: AMB-05.)
-- Rule precedence at stage entry (ties broken top to bottom):
--   1. rules whose order_type equals the order's order_type beat rules with order_type NULL ("all types")
--   2. rules for the order's responsible department at entry beat rules for the stage owner department (registration & verification: Sales Operations;
--      preparation/ready: Warehouse; payment: Finance)
--   3. for the same dept/stage/type, the version with the latest effective_from <= entry time wins; if that newest version is inactive the key has NO rule
--      (so it falls through to less specific keys, and finally to "unavailable")
-- A snapshot copies target, warning, calendar id and mode at entry and is immutable afterwards (tg_snapshot_guard), so later configuration changes never
-- alter existing stage intervals. Classes: within | approaching | breached (open) and completed_within | completed_outside (closed) | unavailable.
-- Boundaries: elapsed == target is NOT breached; approaching starts at elapsed >= warning; closed intervals are "within" when elapsed <= target.
-- Working calendars: weekly hours per weekday in the calendar's timezone, minus holidays. A calendar that is used by a rule or snapshot is locked; change it by
-- creating a new calendar version. Unit "days" is only allowed for elapsed (calendar-less) rules because a working "day" is ambiguous.

-- ---------- helpers ----------
create or replace function app_private.setting_number(p_key text) returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select (value #>> '{}')::numeric from public.app_settings where key = p_key and effective_from <= now() order by effective_from desc, created_at desc limit 1
$$;

create or replace function app_private.sla_classify(p_target bigint, p_warning bigint, p_elapsed bigint, p_closed boolean) returns text language sql immutable as $$
  select case
    when p_target is null or p_elapsed is null then 'unavailable'
    when p_closed then case when p_elapsed <= p_target then 'completed_within' else 'completed_outside' end
    when p_elapsed > p_target then 'breached'
    when p_warning is not null and p_elapsed >= p_warning then 'approaching'
    else 'within' end
$$;

create or replace function app_private.working_seconds(p_cal uuid, p_from timestamptz, p_to timestamptz) returns bigint
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz text; d date; d_from date; d_to date; total numeric := 0; h record; s timestamptz; e timestamptz;
begin
  if p_to <= p_from then return 0; end if;
  select timezone into tz from public.business_calendars where id = p_cal;
  if tz is null or not exists (select 1 from public.calendar_hours where calendar_id = p_cal) then return null; end if;     -- insufficient configuration
  d_from := (p_from at time zone tz)::date; d_to := (p_to at time zone tz)::date;
  if d_to - d_from > 3660 then return null; end if;
  for d in select g::date from generate_series(d_from::timestamp, d_to::timestamp, interval '1 day') g loop
    if exists (select 1 from public.calendar_holidays where calendar_id = p_cal and holiday_date = d) then continue; end if;
    for h in select start_time, end_time from public.calendar_hours where calendar_id = p_cal and weekday = extract(dow from d)::int loop
      s := (d + h.start_time) at time zone tz; e := (d + h.end_time) at time zone tz;
      total := total + greatest(0, extract(epoch from least(e, p_to) - greatest(s, p_from)));
    end loop;
  end loop;
  return floor(total)::bigint;
end $$;

create or replace function app_private.add_working_seconds(p_cal uuid, p_from timestamptz, p_seconds bigint) returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz text; d date; d_from date; remaining numeric := p_seconds; h record; s timestamptz; e timestamptz; avail numeric; n int := 0;
begin
  select timezone into tz from public.business_calendars where id = p_cal;
  if tz is null or not exists (select 1 from public.calendar_hours where calendar_id = p_cal) then return null; end if;
  d_from := (p_from at time zone tz)::date;
  for d in select g::date from generate_series(d_from::timestamp, (d_from + 3660)::timestamp, interval '1 day') g loop
    if exists (select 1 from public.calendar_holidays where calendar_id = p_cal and holiday_date = d) then continue; end if;
    for h in select start_time, end_time from public.calendar_hours where calendar_id = p_cal and weekday = extract(dow from d)::int order by start_time loop
      s := greatest((d + h.start_time) at time zone tz, p_from); e := (d + h.end_time) at time zone tz;
      if e <= s then continue; end if;
      avail := extract(epoch from e - s);
      if remaining <= avail then return s + make_interval(secs => remaining::double precision); end if;
      remaining := remaining - avail;
    end loop;
  end loop;
  return null;
end $$;

create or replace function app_private.sla_elapsed(p_cal uuid, p_mode text, p_from timestamptz, p_to timestamptz) returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_mode = 'working' then app_private.working_seconds(p_cal, p_from, p_to) else floor(greatest(0, extract(epoch from p_to - p_from)))::bigint end
$$;

create or replace function app_private.sla_deadline(p_from timestamptz, p_target bigint, p_cal uuid, p_mode text) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_target is null then null
              when p_mode = 'working' then app_private.add_working_seconds(p_cal, p_from, p_target)
              else p_from + make_interval(secs => p_target::double precision) end
$$;

-- ---------- calendars: immutable once used ----------
create or replace function public.tg_calendar_lock() returns trigger language plpgsql as $$
declare cal uuid := coalesce(new.calendar_id, old.calendar_id);
begin
  if exists (select 1 from public.sla_settings where calendar_id = cal) or exists (select 1 from public.order_stage_snapshots where calendar_id = cal) then
    raise exception 'this calendar is in use by SLA rules or stage records; create a new calendar version instead' using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end $$;
create trigger calendar_hours_lock before insert or update or delete on public.calendar_hours for each row execute function public.tg_calendar_lock();
create trigger calendar_holidays_lock before insert or update or delete on public.calendar_holidays for each row execute function public.tg_calendar_lock();
create or replace function public.tg_calendar_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'calendars are never deleted' using errcode = 'restrict_violation'; end if;
  if (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active') then raise exception 'calendar versions are immutable; only active may change' using errcode = 'restrict_violation'; end if;
  return new;
end $$;
create trigger business_calendars_immutable before update or delete on public.business_calendars for each row execute function public.tg_calendar_immutable();

-- ---------- rule resolution at stage entry (internal) ----------
create or replace function public._so_sla_resolve(p_stage text, p_dept uuid, p_order_type text, p_at timestamptz,
  out o_rule uuid, out o_target bigint, out o_warning bigint, out o_calendar uuid, out o_mode text) returns record language plpgsql stable as $$
declare v_owner uuid; r public.sla_settings%rowtype; cal public.business_calendars%rowtype;
begin
  select id into v_owner from public.departments where code = case p_stage when 'registration' then 'sales_operations' when 'preparation_start' then 'warehouse'
    when 'preparation_completion' then 'warehouse' when 'ready_to_delivery' then 'warehouse' when 'delivery_to_verification' then 'sales_operations'
    when 'delivery_to_payment' then 'finance' end;
  if v_owner is null then return; end if;                    -- not an SLA stage
  select latest.* into r from (
    select distinct on (x.department_id, coalesce(x.order_type, '')) x.*
    from public.sla_settings x
    where x.stage = p_stage and x.effective_from <= p_at and (x.order_type is null or x.order_type = p_order_type) and (x.department_id = v_owner or x.department_id = p_dept)
    order by x.department_id, coalesce(x.order_type, ''), x.effective_from desc, x.created_at desc
  ) latest
  where latest.active
  order by (latest.order_type is not null) desc, (latest.department_id = p_dept) desc nulls last, latest.effective_from desc limit 1;
  if not found then return; end if;
  o_rule := r.id;
  o_target := greatest(1, round(r.target_value * case r.unit when 'minutes' then 60 when 'hours' then 3600 else 86400 end)::bigint);
  if r.warning_threshold_pct is not null then o_warning := greatest(1, least(o_target - 1, round(o_target * r.warning_threshold_pct / 100)::bigint)); if o_warning < 1 then o_warning := null; end if; end if;
  if r.calendar_id is not null then
    select * into cal from public.business_calendars where id = r.calendar_id;
    o_calendar := cal.id; o_mode := cal.mode;
  else o_mode := 'elapsed'; end if;
end $$;

create or replace function public._so_stage_open(p_order uuid, p_stage text, p_event uuid, p_at timestamptz, p_dept uuid) returns void language plpgsql as $$
declare ot text; v_rule uuid; v_target bigint; v_warning bigint; v_cal uuid; v_mode text;
begin
  if exists (select 1 from public.order_stage_snapshots s where s.order_id = p_order and s.stage = p_stage and s.outcome = 'open') then return; end if;
  select order_type into ot from public.orders where id = p_order;
  select o_rule, o_target, o_warning, o_calendar, o_mode into v_rule, v_target, v_warning, v_cal, v_mode from public._so_sla_resolve(p_stage, p_dept, ot, p_at);
  insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at, department_id, sla_setting_id, target_seconds, warning_seconds, calendar_id, calendar_mode)
  values (p_order, p_stage, p_event, p_at, p_dept, v_rule, v_target, v_warning, v_cal, v_mode);
end $$;

-- ---------- administrator functions (service role only; audited) ----------
create or replace function public._so_admin_only(p_actor uuid) returns void language plpgsql as $$
begin
  if app_private.role_of(p_actor) is distinct from 'administrator' then raise exception 'forbidden: administrators only' using errcode = 'SO003'; end if;
end $$;

create or replace function public.admin_save_sla_rule(p_actor uuid, p_department uuid, p_stage text, p_order_type text, p_value numeric, p_unit text, p_warning_pct numeric,
  p_effective_from timestamptz, p_responsible uuid, p_calendar uuid default null, p_active boolean default true, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_prev uuid; v_id uuid; cal public.business_calendars%rowtype; v_type text := nullif(btrim(coalesce(p_order_type, '')), '');
begin
  perform public._so_admin_only(p_actor);
  if p_stage not in ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment') then perform public._so_fail('SO004', 'validation: unknown SLA stage'); end if;
  if not exists (select 1 from public.departments where id = p_department and active) or not exists (select 1 from public.departments where id = p_responsible and active) then perform public._so_fail('SO004', 'validation: unknown or inactive department'); end if;
  if p_value is null or p_value <= 0 or p_value > 99999999 then perform public._so_fail('SO004', 'validation: target must be greater than zero'); end if;
  if p_unit not in ('minutes','hours','days') then perform public._so_fail('SO004', 'validation: unit must be minutes, hours or days'); end if;
  if p_warning_pct is not null and (p_warning_pct <= 0 or p_warning_pct >= 100) then perform public._so_fail('SO004', 'validation: warning threshold must be between 0 and 100 percent'); end if;
  if p_effective_from is null or p_effective_from > now() + interval '5 years' then perform public._so_fail('SO004', 'validation: a valid effective date is required'); end if;
  if v_type is not null and length(v_type) > 100 then perform public._so_fail('SO004', 'validation: order type is too long'); end if;
  if p_calendar is not null then
    select * into cal from public.business_calendars where id = p_calendar and active;
    if not found then perform public._so_fail('SO004', 'validation: unknown or inactive calendar'); end if;
    if cal.effective_from > p_effective_from then perform public._so_fail('SO004', 'validation: the calendar is not yet in force on the rule’s effective date'); end if;
    if cal.mode = 'working' and p_unit = 'days' then perform public._so_fail('SO004', 'validation: use hours or minutes with a working-hours calendar (a working day is ambiguous)'); end if;
  end if;
  if exists (select 1 from public.sla_settings where department_id = p_department and stage = p_stage and coalesce(order_type, '') = coalesce(v_type, '') and effective_from = p_effective_from) then
    perform public._so_fail('SO004', 'validation: a version with this department, stage, order type and effective date already exists');
  end if;
  select id into v_prev from public.sla_settings where department_id = p_department and stage = p_stage and coalesce(order_type, '') = coalesce(v_type, '') and effective_from < p_effective_from order by effective_from desc limit 1;
  insert into public.sla_settings (department_id, stage, order_type, target_value, unit, warning_threshold_pct, effective_from, active, responsible_department_id, calendar_id, supersedes_id, created_by)
  values (p_department, p_stage, v_type, p_value, p_unit, p_warning_pct, p_effective_from, coalesce(p_active, true), p_responsible, p_calendar, v_prev, p_actor) returning id into v_id;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'sla_rule_saved', 'sla_settings', v_id::text,
    jsonb_build_object('stage', p_stage, 'department_id', p_department, 'order_type', v_type, 'value', p_value, 'unit', p_unit, 'warning_pct', p_warning_pct, 'effective_from', p_effective_from, 'supersedes', v_prev, 'reason', p_reason));
  return jsonb_build_object('id', v_id, 'supersedes', v_prev);
end $$;

create or replace function public.admin_set_sla_active(p_actor uuid, p_rule uuid, p_active boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._so_admin_only(p_actor);
  if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required'); end if;
  update public.sla_settings set active = p_active where id = p_rule;
  if not found then perform public._so_fail('SO004', 'validation: unknown rule'); end if;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'sla_rule_active_changed', 'sla_settings', p_rule::text, jsonb_build_object('active', p_active, 'reason', p_reason));
  return jsonb_build_object('id', p_rule, 'active', p_active);
end $$;

create or replace function public.admin_save_calendar(p_actor uuid, p_name text, p_timezone text, p_week_start smallint, p_mode text, p_effective_from timestamptz,
  p_hours jsonb default '[]', p_holidays jsonb default '[]') returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; h jsonb; v_wd int; v_s time; v_e time; hd jsonb;
begin
  perform public._so_admin_only(p_actor);
  if length(btrim(coalesce(p_name, ''))) = 0 or length(p_name) > 100 then perform public._so_fail('SO004', 'validation: calendar name is required'); end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then perform public._so_fail('SO004', 'validation: unknown time zone'); end if;
  if p_mode not in ('elapsed','working') then perform public._so_fail('SO004', 'validation: mode must be elapsed or working'); end if;
  if p_week_start is null or p_week_start not between 0 and 6 then perform public._so_fail('SO004', 'validation: week start must be 0 (Sunday) to 6'); end if;
  if p_effective_from is null then perform public._so_fail('SO004', 'validation: effective date is required'); end if;
  if jsonb_typeof(p_hours) <> 'array' or jsonb_typeof(p_holidays) <> 'array' then perform public._so_fail('SO004', 'validation: hours and holidays must be lists'); end if;
  if p_mode = 'working' and jsonb_array_length(p_hours) = 0 then perform public._so_fail('SO004', 'validation: a working-hours calendar needs at least one working period'); end if;
  if p_mode = 'elapsed' and (jsonb_array_length(p_hours) > 0 or jsonb_array_length(p_holidays) > 0) then perform public._so_fail('SO004', 'validation: an elapsed-time calendar has no hours or holidays'); end if;
  if exists (select 1 from public.business_calendars where name = p_name and effective_from = p_effective_from) then perform public._so_fail('SO004', 'validation: a calendar with this name and effective date already exists'); end if;
  insert into public.business_calendars (name, timezone, week_start, mode, effective_from, created_by) values (btrim(p_name), p_timezone, p_week_start, p_mode, p_effective_from, p_actor) returning id into v_id;
  for h in select * from jsonb_array_elements(p_hours) loop
    v_wd := (h ->> 'weekday')::int; v_s := (h ->> 'start')::time; v_e := (h ->> 'end')::time;
    if v_wd not between 0 and 6 or v_e <= v_s then perform public._so_fail('SO004', 'validation: each period needs a weekday 0-6 and an end after its start'); end if;
    if exists (select 1 from public.calendar_hours where calendar_id = v_id and weekday = v_wd and v_s < end_time and v_e > start_time) then perform public._so_fail('SO004', 'validation: working periods on the same weekday must not overlap'); end if;
    insert into public.calendar_hours (calendar_id, weekday, start_time, end_time) values (v_id, v_wd, v_s, v_e);
  end loop;
  for hd in select * from jsonb_array_elements(p_holidays) loop
    if length(btrim(coalesce(hd ->> 'name', ''))) = 0 then perform public._so_fail('SO004', 'validation: each holiday needs a name'); end if;
    insert into public.calendar_holidays (calendar_id, holiday_date, name) values (v_id, (hd ->> 'date')::date, btrim(hd ->> 'name'));
  end loop;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'calendar_saved', 'business_calendars', v_id::text,
    jsonb_build_object('name', p_name, 'mode', p_mode, 'timezone', p_timezone, 'periods', jsonb_array_length(p_hours), 'holidays', jsonb_array_length(p_holidays)));
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.admin_set_setting(p_actor uuid, p_key text, p_value numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._so_admin_only(p_actor);
  if p_key not in ('collection_approaching_hours','long_wait_hours') then perform public._so_fail('SO004', 'validation: unknown setting'); end if;
  if p_value is not null and (p_value <= 0 or p_value > 8760) then perform public._so_fail('SO004', 'validation: value must be between 0 and 8760 hours (or empty to switch the warning off)'); end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required'); end if;
  insert into public.app_settings (key, value, effective_from, set_by, reason) values (p_key, coalesce(to_jsonb(p_value), 'null'::jsonb), clock_timestamp(), p_actor, btrim(p_reason));
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'setting_changed', 'app_settings', p_key, jsonb_build_object('value', p_value, 'reason', p_reason));
  return jsonb_build_object('key', p_key, 'value', p_value);
end $$;

-- ---------- monitoring views ----------
create view app_private.sla_intervals as
select x.*, app_private.sla_classify(x.target_seconds, x.warning_seconds, x.elapsed_seconds, not x.is_open) as sla_class
from (
  select s.id as snapshot_id, s.order_id, s.stage, s.entered_at, s.exited_at, s.outcome, s.department_id, s.sla_setting_id, s.target_seconds, s.warning_seconds, s.calendar_id, s.calendar_mode,
    (s.outcome = 'open') as is_open, st.responsible_department_id,
    app_private.sla_elapsed(s.calendar_id, s.calendar_mode, s.entered_at, coalesce(s.exited_at, now())) as elapsed_seconds,
    app_private.sla_deadline(s.entered_at, s.target_seconds, s.calendar_id, s.calendar_mode) as deadline_at
  from public.order_stage_snapshots s left join public.sla_settings st on st.id = s.sla_setting_id
  where s.outcome in ('open', 'completed') and s.stage in ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment')
) x;
revoke all on app_private.sla_intervals from public, anon, authenticated;

create view public.sla_stage_status_api with (security_barrier = true) as
select i.snapshot_id, i.order_id, o.order_number, i.stage, i.entered_at, i.exited_at, i.is_open, i.target_seconds, i.warning_seconds, i.calendar_mode,
  case when i.calendar_mode = 'working' then 'working hours' else 'elapsed calendar time' end as time_basis,
  i.elapsed_seconds, i.deadline_at, i.sla_class,
  coalesce(i.responsible_department_id, i.department_id) as responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name
from app_private.sla_intervals i join public.orders o on o.id = i.order_id
left join public.departments d on d.id = coalesce(i.responsible_department_id, i.department_id)
where app_private.order_visible(o);

create view public.sla_performance_api with (security_barrier = true) as
select i.stage, coalesce(i.responsible_department_id, i.department_id) as responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name,
  (i.entered_at at time zone 'Africa/Cairo')::date as entered_day,
  count(*)::int as intervals,
  (count(*) filter (where i.sla_class = 'within'))::int as within_sla,
  (count(*) filter (where i.sla_class = 'approaching'))::int as approaching,
  (count(*) filter (where i.sla_class = 'breached'))::int as breached,
  (count(*) filter (where i.sla_class = 'completed_within'))::int as completed_within,
  (count(*) filter (where i.sla_class = 'completed_outside'))::int as completed_outside,
  (count(*) filter (where i.sla_class = 'unavailable'))::int as unavailable,
  coalesce(sum(i.elapsed_seconds) filter (where not i.is_open and i.sla_class <> 'unavailable'), 0)::bigint as closed_elapsed_seconds,
  (count(*) filter (where not i.is_open and i.sla_class <> 'unavailable'))::int as closed_measured
from app_private.sla_intervals i join public.orders o on o.id = i.order_id
left join public.departments d on d.id = coalesce(i.responsible_department_id, i.department_id)
where app_private.order_visible(o)
group by i.stage, coalesce(i.responsible_department_id, i.department_id), d.code, d.name, (i.entered_at at time zone 'Africa/Cairo')::date;

-- ---------- pending queues rebuilt on settings + SLA ----------
drop view public.pending_queue_counts_api;
drop view public.pending_queue_api;

create view public.pending_queue_api with (security_barrier = true) as
with cfg as (select app_private.setting_number('collection_approaching_hours') as approaching_h, app_private.setting_number('long_wait_hours') as long_h),
base as (
  select o.id, o.order_number, o.customer_name, o.sales_representative_id, r.name as sales_representative_name,
    o.submitted_at, o.registered_at, o.order_received_at, o.expected_collection_at,
    o.order_status, o.warehouse_status, o.delivery_status, o.delivery_confirmation_status, o.payment_status,
    o.responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name,
    o.delay_reason, o.row_version, o.updated_at, m.preparation_completed_at, m.handover_at,
    case o.order_status when 'New' then coalesce(o.registered_at, o.submitted_at) when 'Pending Preparation' then m.warehouse_received_at
      when 'Preparing' then m.preparation_started_at when 'Ready for Collection' then m.ready_at when 'Delivered' then m.delivered_at end as stage_since,
    (o.expected_collection_at is not null and o.expected_collection_at < now() and o.delivery_status = 'Not Delivered') as collection_overdue,
    (cfg.approaching_h is not null and o.expected_collection_at is not null and o.expected_collection_at >= now()
       and o.expected_collection_at < now() + make_interval(hours => cfg.approaching_h::int) and o.delivery_status = 'Not Delivered') as collection_approaching,
    cfg.long_h as long_wait_hours,
    (select max(e.effective_at) from app_private.valid_events e where e.order_id = o.id and e.event_type = 'delay_reason_set') as delay_reason_at,
    sla.stage as sla_stage, coalesce(sla.sla_class, 'unavailable') as sla_class, sla.deadline_at as sla_deadline_at, sla.elapsed_seconds as sla_elapsed_seconds, sla.target_seconds as sla_target_seconds, sla.calendar_mode as sla_calendar_mode
  from public.orders o
  cross join cfg
  join public.sales_representatives r on r.id = o.sales_representative_id
  left join public.departments d on d.id = o.responsible_department_id
  left join app_private.order_milestones m on m.order_id = o.id
  left join lateral (
    select i.* from app_private.sla_intervals i where i.order_id = o.id and i.is_open
    order by case i.sla_class when 'breached' then 4 when 'approaching' then 3 when 'within' then 2 else 1 end desc, i.deadline_at nulls last limit 1
  ) sla on true
  where o.order_status not in ('Completed', 'Cancelled') and o.archived_at is null and app_private.order_visible(o)
)
select b.id, b.order_number, b.customer_name, b.sales_representative_id, b.sales_representative_name, b.submitted_at, b.registered_at, b.order_received_at, b.expected_collection_at,
  b.order_status, b.warehouse_status, b.delivery_status, b.delivery_confirmation_status, b.payment_status, b.responsible_department_id, b.responsible_department_code,
  b.responsible_department_name, b.delay_reason, b.row_version, b.updated_at, b.preparation_completed_at, b.handover_at, b.stage_since, b.collection_overdue, b.collection_approaching, b.delay_reason_at,
  (b.registered_at is not null and b.order_status = 'New') as newly_registered,
  (b.order_status = 'New') as q_new,
  (b.order_status = 'Pending Preparation') as q_pending_preparation,
  (b.order_status = 'Preparing') as q_preparing,
  (b.order_status = 'Ready for Collection') as q_ready,
  (b.delay_reason is not null or b.collection_overdue or b.sla_class = 'breached') as q_delayed,
  (b.delivery_status = 'Delivered' and b.delivery_confirmation_status = 'Pending Confirmation') as q_pending_delivery_confirmation,
  (b.delivery_status = 'Delivered' and b.payment_status = 'Pending') as q_pending_payment,
  greatest(0, extract(epoch from now() - b.stage_since))::bigint as waiting_seconds,
  (b.long_wait_hours is not null and b.stage_since is not null and now() - b.stage_since > make_interval(hours => b.long_wait_hours::int)) as long_wait,
  case when b.delay_reason is not null or b.collection_overdue or b.sla_class = 'breached'
       then greatest(0, extract(epoch from now() - least(case when b.collection_overdue then b.expected_collection_at end, b.delay_reason_at,
              case when b.sla_class = 'breached' then b.sla_deadline_at end)))::bigint end as delay_seconds,
  b.sla_class, b.sla_stage, b.sla_deadline_at, b.sla_elapsed_seconds, b.sla_target_seconds, b.sla_calendar_mode,
  (b.sla_class = 'breached') as sla_breached
from base b;

create view public.pending_queue_counts_api with (security_barrier = true) as
select * from (
  select count(*)::int as total_unique,
    (count(*) filter (where q_new))::int as new_orders, (count(*) filter (where q_new and newly_registered))::int as new_registered,
    (count(*) filter (where q_pending_preparation))::int as pending_preparation, (count(*) filter (where q_preparing))::int as preparing,
    (count(*) filter (where q_ready))::int as ready_for_collection, (count(*) filter (where q_delayed))::int as delayed,
    (count(*) filter (where q_pending_delivery_confirmation))::int as pending_delivery_confirmation, (count(*) filter (where q_pending_payment))::int as pending_payment,
    (count(*) filter (where q_pending_delivery_confirmation and q_pending_payment))::int as both_checks_pending,
    (count(*) filter (where collection_overdue))::int as collection_overdue, (count(*) filter (where collection_approaching))::int as collection_approaching,
    (count(*) filter (where long_wait))::int as long_wait,
    (count(*) filter (where sla_class = 'breached'))::int as sla_breached, (count(*) filter (where sla_class = 'approaching'))::int as sla_approaching,
    (count(*) filter (where sla_class = 'within'))::int as sla_within, (count(*) filter (where sla_class = 'unavailable'))::int as sla_unavailable
  from public.pending_queue_api) t
where app_private.app_role() is not null;

-- ---------- grants ----------
revoke all on public.sla_stage_status_api, public.sla_performance_api, public.pending_queue_api, public.pending_queue_counts_api from public, anon, authenticated;
grant select on public.sla_stage_status_api, public.sla_performance_api, public.pending_queue_api, public.pending_queue_counts_api to authenticated, service_role;
-- functions evaluated inside the owner-executed views are checked against the caller (see Part 04 notes)
grant execute on function app_private.setting_number(text), app_private.sla_classify(bigint,bigint,bigint,boolean), app_private.working_seconds(uuid,timestamptz,timestamptz),
  app_private.add_working_seconds(uuid,timestamptz,bigint), app_private.sla_elapsed(uuid,text,timestamptz,timestamptz), app_private.sla_deadline(timestamptz,bigint,uuid,text) to authenticated;
revoke all on function public._so_sla_resolve(text,uuid,text,timestamptz), public._so_admin_only(uuid) from public, anon, authenticated;
revoke all on function public.admin_save_sla_rule(uuid,uuid,text,text,numeric,text,numeric,timestamptz,uuid,uuid,boolean,text), public.admin_set_sla_active(uuid,uuid,boolean,text),
  public.admin_save_calendar(uuid,text,text,smallint,text,timestamptz,jsonb,jsonb), public.admin_set_setting(uuid,text,numeric,text) from public, anon, authenticated;
grant execute on function public.admin_save_sla_rule(uuid,uuid,text,text,numeric,text,numeric,timestamptz,uuid,uuid,boolean,text), public.admin_set_sla_active(uuid,uuid,boolean,text),
  public.admin_save_calendar(uuid,text,text,smallint,text,timestamptz,jsonb,jsonb), public.admin_set_setting(uuid,text,numeric,text) to service_role;

-- ===== supabase/migrations/20261215000012_import_batches.sql =====
-- Part 10 / migration 12: transactional order import with an explicit outcome, row-level reasons, history and retry protection.
-- The server parses and validates the file (src/lib/import) and sends every row, including rows it already rejected, to import_orders_batch.
-- The database validates AGAIN through create_order (same rules as the order form, duplicates, scope) so a tampered request cannot bypass any rule.
-- Modes: all_or_nothing — any failed or skipped row rejects the whole batch (outcome failed, nothing imported);
--        valid_rows_only — valid rows are imported, the rest are listed as failed/skipped (outcome committed_valid_rows_only). Never silent: counts and reasons are stored.
-- A unexpected database failure aborts the whole function: no orders and no batch row are written, and the same idempotency key can be retried safely.

alter table public.import_batches add column result jsonb, add column register_orders boolean not null default false, add column default_external_source text;

create or replace function public.import_orders_batch(
  p_actor uuid, p_key text, p_file_name text, p_sha256 text, p_format text, p_mode text, p_register boolean, p_default_source text, p_allow_reimport boolean, p_rows jsonb
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prof public.profiles%rowtype; b public.import_batches%rowtype; v_batch uuid := gen_random_uuid(); v_prev uuid;
  r jsonb; d jsonb; e jsonb; rn int; v_rep uuid; v_res jsonb; v_codes text[]; v_sqlstate text; v_msg text;
  v_submitted int; v_ok int := 0; v_failed int := 0; v_skipped int := 0; v_rejected boolean := false;
  v_errors jsonb := '[]'::jsonb; v_created jsonb := '[]'::jsonb; v_outcome text; v_result jsonb; v_src text; v_ref text;
begin
  select * into prof from public.profiles where id = p_actor and active;
  if not found then perform public._so_fail('SO003', 'forbidden: unknown or inactive actor'); end if;
  if prof.role not in ('administrator','sales_operations') then perform public._so_fail('SO003', format('forbidden: role %s may not import orders', prof.role)); end if;
  if p_key is null or length(btrim(p_key)) < 8 then perform public._so_fail('SO004', 'validation: idempotency key is required'); end if;
  if p_format not in ('xlsx','csv') or p_mode not in ('all_or_nothing','valid_rows_only') then perform public._so_fail('SO004', 'validation: unknown format or mode'); end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then perform public._so_fail('SO004', 'validation: file checksum is required'); end if;
  if length(btrim(coalesce(p_file_name, ''))) = 0 or length(p_file_name) > 255 then perform public._so_fail('SO004', 'validation: file name is required'); end if;
  if jsonb_typeof(p_rows) <> 'array' then perform public._so_fail('SO004', 'validation: rows must be a list'); end if;
  v_submitted := jsonb_array_length(p_rows);
  if v_submitted = 0 then perform public._so_fail('SO004', 'validation: the file has no data rows'); end if;
  if v_submitted > 5000 then perform public._so_fail('SO004', 'validation: at most 5000 rows per import'); end if;

  perform pg_advisory_xact_lock(hashtextextended('import:' || p_key, 0));
  select * into b from public.import_batches where idempotency_key = p_key;
  if found then
    if b.operator_id <> p_actor then perform public._so_fail('SO005', 'idempotency key already used for a different request'); end if;
    return coalesce(b.result, '{}'::jsonb) || jsonb_build_object('replayed', true);
  end if;
  if not coalesce(p_allow_reimport, false) then
    select id into v_prev from public.import_batches where file_sha256 = p_sha256 and outcome in ('committed','committed_valid_rows_only') order by created_at desc limit 1;
    if found then return jsonb_build_object('blocked', 'file_already_imported', 'batch_id', v_prev, 'imported', false); end if;
  end if;

  insert into public.import_batches (id, operator_id, file_name, file_sha256, format, mode, outcome, rows_submitted, idempotency_key, register_orders, default_external_source)
  values (v_batch, p_actor, p_file_name, p_sha256, p_format, p_mode, 'pending', v_submitted, p_key, coalesce(p_register, false), nullif(btrim(coalesce(p_default_source, '')), ''));

  begin   -- everything below up to the end of this block is undone if the batch is rejected
    for r in select value from jsonb_array_elements(p_rows) loop
      rn := (r ->> 'row')::int;
      if rn is null or rn < 1 then perform public._so_fail('SO004', 'validation: every row needs a row number'); end if;
      if jsonb_array_length(coalesce(r -> 'errors', '[]'::jsonb)) > 0 then
        select array_agg(x ->> 'code') into v_codes from jsonb_array_elements(r -> 'errors') x;
        if v_codes <@ array['duplicate_in_file','duplicate_confirmed','duplicate_suspected'] then v_skipped := v_skipped + 1; else v_failed := v_failed + 1; end if;
        for e in select value from jsonb_array_elements(r -> 'errors') loop v_errors := v_errors || jsonb_build_array(e || jsonb_build_object('row', rn)); end loop;
        continue;
      end if;
      d := r -> 'data';
      begin   -- per-row savepoint
        v_src := nullif(btrim(coalesce(d ->> 'external_source', '')), ''); v_ref := nullif(btrim(coalesce(d ->> 'external_reference', '')), '');
        if v_ref is not null and v_src is null then v_src := nullif(btrim(coalesce(p_default_source, '')), ''); end if;
        if v_ref is not null and v_src is null then perform public._so_fail('SO004', 'validation: an external reference needs an external source (set a default source for the import)'); end if;
        v_rep := (d ->> 'rep_id')::uuid;
        v_res := public.create_order(p_actor, 'imp:' || p_key || ':' || rn, v_rep, d ->> 'customer_name', d ->> 'customer_phone', (d ->> 'received_at')::timestamptz, d ->> 'description',
          nullif(d ->> 'expected_collection_at', '')::timestamptz, nullif(d ->> 'notes', ''), coalesce(d -> 'additional_info', '{}'::jsonb), nullif(d ->> 'amount', '')::numeric, nullif(d ->> 'order_type', ''),
          v_src, case when v_src is null then null else v_ref end, coalesce(p_register, false), coalesce((d ->> 'override_duplicate')::boolean, false), nullif(d ->> 'override_reason', ''), v_batch, rn);
        if (v_res ->> 'created')::boolean then
          v_ok := v_ok + 1; if jsonb_array_length(v_created) < 100 then v_created := v_created || jsonb_build_array(jsonb_build_object('row', rn, 'order_id', v_res ->> 'order_id', 'order_number', v_res ->> 'order_number')); end if;
        else
          v_skipped := v_skipped + 1;
          v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', rn, 'column', case when v_res ->> 'duplicate' = 'confirmed' then 'external_reference' else null end,
            'code', 'duplicate_' || (v_res ->> 'duplicate'), 'message', case when v_res ->> 'duplicate' = 'confirmed' then 'An order with this external reference already exists' else 'An order with the same customer phone, name, date and details already exists' end
              || coalesce(' (' || (v_res -> 'matches' -> 0 ->> 'order_number') || ')', '')));
        end if;
      exception when others then
        get stacked diagnostics v_sqlstate = returned_sqlstate, v_msg = message_text;
        v_failed := v_failed + 1;
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', rn, 'column', null,
          'code', case v_sqlstate when 'SO004' then 'invalid' when 'SO003' then 'forbidden' else 'database_error' end,
          'message', case when v_sqlstate = 'SO004' and v_msg like 'validation: %' then substr(v_msg, 13) when v_sqlstate = 'SO003' then 'Not allowed for this row' else 'The row could not be saved' end));
      end;
    end loop;
    if p_mode = 'all_or_nothing' and (v_failed + v_skipped) > 0 then raise exception 'batch rejected' using errcode = 'SO009'; end if;
  exception when sqlstate 'SO009' then
    v_rejected := true; v_ok := 0; v_created := '[]'::jsonb;
  end;

  v_outcome := case when v_ok = 0 then 'failed' when v_failed + v_skipped > 0 then 'committed_valid_rows_only' else 'committed' end;
  insert into public.import_errors (batch_id, row_number, column_name, error_code, message, raw_value)
  select v_batch, (x ->> 'row')::int, x ->> 'column', coalesce(x ->> 'code', 'invalid'), left(coalesce(x ->> 'message', 'invalid'), 500), left(x ->> 'raw', 200)
  from jsonb_array_elements(v_errors) x;
  v_result := jsonb_build_object('batch_id', v_batch, 'outcome', v_outcome, 'mode', p_mode, 'submitted', v_submitted, 'succeeded', v_ok, 'failed', v_failed, 'skipped', v_skipped,
    'rejected', v_rejected, 'replayed', false, 'errors_total', jsonb_array_length(v_errors), 'created', v_created);
  update public.import_batches set outcome = v_outcome, rows_succeeded = v_ok, rows_failed = v_failed, rows_skipped = v_skipped, completed_at = clock_timestamp(), result = v_result where id = v_batch;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'import_batch', 'import_batches', v_batch::text,
    jsonb_build_object('outcome', v_outcome, 'mode', p_mode, 'format', p_format, 'submitted', v_submitted, 'succeeded', v_ok, 'failed', v_failed, 'skipped', v_skipped));
  return v_result;
end $$;

create view public.import_history_api with (security_barrier = true) as
select b.id, b.file_name, b.format, b.mode, b.outcome, b.rows_submitted, b.rows_succeeded, b.rows_failed, b.rows_skipped, b.register_orders, b.created_at, b.completed_at,
  b.operator_id, p.full_name as operator_name, coalesce((b.result ->> 'rejected')::boolean, false) as rejected
from public.import_batches b left join public.profiles p on p.id = b.operator_id
where app_private.app_role() in ('administrator','sales_operations');

revoke all on public.import_history_api from public, anon, authenticated;
grant select on public.import_history_api to authenticated, service_role;
revoke all on function public.import_orders_batch(uuid,text,text,text,text,text,boolean,text,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.import_orders_batch(uuid,text,text,text,text,text,boolean,text,boolean,jsonb) to service_role;

-- ===== supabase/migrations/20261215000013_realtime.sql =====
-- Part 11 / migration 13: Realtime synchronisation by scoped, data-free invalidation signals.
-- Design (docs/analysis/07-realtime.md): the business tables are NOT published to Realtime (publishing them would either bypass the Part 04 field masks and row
-- scope, or require opening direct table access). Instead every change appends a tiny signal row to public.sync_events — scope, entity, optional order id, time,
-- never any customer, phone, amount, note or status value. sync_events IS in the supabase_realtime publication; Realtime evaluates its row-level-security policy
-- per subscriber, so a user only ever receives signals for scopes they belong to. Clients react by re-reading through the permission-aware *_api views
-- (safe invalidation). The strictly increasing id gives de-duplication, ordering and gap-free "what did I miss" replay after a reconnect.
-- Scopes: staff (administrator, sales_operations) | warehouse | finance | user:<id> (a Sales rep's own orders, assigned warehouse users, role changes) | config.

create table public.sync_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  tx bigint not null default txid_current(),
  scope text not null check (scope in ('staff','warehouse','finance','user','config')),
  scope_id uuid,
  entity text not null check (entity in ('orders','timeline','confirmations','notes','assignments','config','imports','session')),
  order_id uuid,
  check ((scope = 'user') = (scope_id is not null))
);
create index sync_events_at_idx on public.sync_events (at);
-- one signal per (transaction, scope, entity, order): multi-event transitions do not flood subscribers
create unique index sync_events_dedupe_uq on public.sync_events (tx, scope, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid), entity, coalesce(order_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.sync_events enable row level security; alter table public.sync_events force row level security;

create or replace function app_private.sync_visible(p_scope text, p_scope_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case p_scope
    when 'staff' then app_private.app_role() in ('administrator','sales_operations')
    when 'warehouse' then app_private.app_role() = 'warehouse'
    when 'finance' then app_private.app_role() = 'finance'
    when 'user' then p_scope_id = auth.uid() and app_private.app_role() is not null
    when 'config' then app_private.app_role() is not null
    else false end
$$;
create policy sync_read on public.sync_events for select to authenticated using (app_private.sync_visible(scope, scope_id));
revoke all on public.sync_events from public, anon, authenticated;
grant select on public.sync_events to authenticated;
grant all on public.sync_events to service_role;
grant execute on function app_private.sync_visible(text, uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then alter publication supabase_realtime add table public.sync_events; end if;
end $$;

-- ---------- emitters ----------
create or replace function app_private.emit_sync(p_scope text, p_scope_id uuid, p_entity text, p_order uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id bigint;
begin
  insert into public.sync_events (scope, scope_id, entity, order_id) values (p_scope, p_scope_id, p_entity, p_order) on conflict do nothing returning id into v_id;
  if v_id is not null and v_id % 200 = 0 then          -- opportunistic retention: signals are only needed for reconnect replay
    delete from public.sync_events where id in (select id from public.sync_events where at < now() - interval '2 days' order by id limit 1000);
  end if;
end $$;

-- scopes that can see an order right now (mirrors app_private.order_visible_for, expressed per scope instead of per user)
create or replace function app_private.order_scopes(o public.orders) returns table (scope text, scope_id uuid) language sql stable security definer set search_path = public, pg_temp as $$
  select 'staff', null::uuid where o.id is not null
  union select 'user', r.profile_id from public.sales_representatives r where r.id = o.sales_representative_id and r.profile_id is not null
  union select 'warehouse', null::uuid where o.id is not null and (o.responsible_department_id = (select id from public.departments where code = 'warehouse') or (o.order_status = 'New' and o.registered_at is not null))
  union select 'finance', null::uuid where o.id is not null and (o.delivery_status = 'Delivered' or exists (select 1 from public.payment_confirmations pc where pc.order_id = o.id))
  union select 'user', a.user_id from public.order_assignments a where a.order_id = o.id and a.kind = 'user' and a.valid_to is null and a.user_id is not null
$$;

-- a change can also REMOVE visibility (reversal, reassignment): notify the scopes of the old state as well as the new one
create or replace function app_private.emit_order(p_entity text, p_old public.orders, p_new public.orders) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare s record; oid uuid := coalesce(p_new.id, p_old.id);
begin
  for s in select distinct x.scope, x.scope_id from (
      select * from app_private.order_scopes(p_new) where p_new.id is not null
      union select * from app_private.order_scopes(p_old) where p_old.id is not null) x loop
    perform app_private.emit_sync(s.scope, s.scope_id, p_entity, oid);
  end loop;
end $$;

create or replace function public.tg_sync_orders() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then perform app_private.emit_order('orders', null, new); else perform app_private.emit_order('orders', old, new); end if;
  return null;
end $$;
create trigger sync_orders after insert or update on public.orders for each row execute function public.tg_sync_orders();

create or replace function public.tg_sync_child() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.orders; v_entity text := tg_argv[0];
begin
  select * into o from public.orders where id = new.order_id;
  if found then perform app_private.emit_order(v_entity, o, o); end if;
  if tg_table_name = 'order_assignments' then                       -- the person who just gained or lost an assignment must hear about it too
    if new.user_id is not null then perform app_private.emit_sync('user', new.user_id, 'orders', new.order_id); end if;
    if tg_op = 'UPDATE' and old.user_id is not null then perform app_private.emit_sync('user', old.user_id, 'orders', new.order_id); end if;
  end if;
  return null;
end $$;
create trigger sync_events_child after insert on public.order_stage_events for each row execute function public.tg_sync_child('timeline');
create trigger sync_delivery_conf after insert on public.delivery_confirmations for each row execute function public.tg_sync_child('confirmations');
create trigger sync_payment_conf after insert on public.payment_confirmations for each row execute function public.tg_sync_child('confirmations');
create trigger sync_notes after insert on public.operational_notes for each row execute function public.tg_sync_child('notes');
create trigger sync_assignments after insert or update on public.order_assignments for each row execute function public.tg_sync_child('assignments');

create or replace function public.tg_sync_config() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin perform app_private.emit_sync('config', null, 'config', null); return null; end $$;
create trigger sync_sla after insert or update on public.sla_settings for each row execute function public.tg_sync_config();
create trigger sync_calendars after insert or update on public.business_calendars for each row execute function public.tg_sync_config();
create trigger sync_app_settings after insert or update on public.app_settings for each row execute function public.tg_sync_config();

create or replace function public.tg_sync_imports() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin perform app_private.emit_sync('staff', null, 'imports', null); return null; end $$;
create trigger sync_imports after insert or update on public.import_batches for each row execute function public.tg_sync_imports();

create or replace function public.tg_sync_profiles() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' or new.role is distinct from old.role or new.active is distinct from old.active or new.department_id is distinct from old.department_id then
    perform app_private.emit_sync('user', new.id, 'session', null);          -- the affected user re-reads their permissions at once
  end if;
  return null;
end $$;
create trigger sync_profiles after insert or update on public.profiles for each row execute function public.tg_sync_profiles();

revoke all on function app_private.emit_sync(text, uuid, text, uuid), app_private.order_scopes(public.orders), app_private.emit_order(text, public.orders, public.orders) from public, anon, authenticated;
revoke all on function public.tg_sync_orders(), public.tg_sync_child(), public.tg_sync_config(), public.tg_sync_imports(), public.tg_sync_profiles() from public, anon, authenticated;

-- ===== supabase/migrations/20261215000014_kpi_engine.sql =====
-- Part 12 / migration 14: shared KPI metric layer (single definition used by cards, charts, tables, drill-downs and exports).
-- Everything is derived from the ORDER EVENT LOG (never from updated_at, never from status columns), per order, with an "as-of" cutoff:
--   mode 'asof'    : state as it was at the end of the range (cutoff = p_to) — a reversal only counts from the moment it was recorded
--   mode 'current' : what is true today about the events in the range
-- app_private.kpi_members returns, for ONE set of filters, every (metric, segment, order) membership; counts, averages, ratios and drill-downs are all
-- aggregates/selections of that one set, so a number can never disagree with the order list behind it. Rows are limited to orders the ACTOR may see
-- (order_visible_for); the functions are service-role only and the server passes the verified session user as the actor.
-- Formal definitions: docs/analysis/03-kpi-dictionary.md and src/lib/kpi/dictionary.ts.

-- latest valid time of an event type for an order as of a cutoff. "valid" = not replaced by an authorised correction, and not undone by a reversal
-- event of the listed types that was RECORDED before the cutoff (a reversal recorded later does not rewrite earlier history). Use 'eff' (effective time)
-- for lifecycle events and 'rec' (server record time) for confirmations.
create or replace function app_private.kpi_event_at(p_order uuid, p_type text, p_use text, p_cutoff timestamptz, p_reversals text[]) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case p_use when 'rec' then e.recorded_at else e.effective_at end
  from public.order_stage_events e
  where e.order_id = p_order and e.event_type = p_type
    and (case p_use when 'rec' then e.recorded_at else e.effective_at end) < p_cutoff
    and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id)
    and not exists (select 1 from public.order_stage_events r where r.order_id = e.order_id and r.event_type = any (p_reversals) and r.seq > e.seq and r.recorded_at < p_cutoff)
  order by e.seq desc limit 1
$$;

create or replace function app_private.kpi_facts(p_actor uuid, p_cutoff timestamptz default 'infinity')
returns table (order_id uuid, order_number text, rep_id uuid, dept_id uuid, received_at timestamptz, created_at timestamptz, expected_at timestamptz,
  registered_at timestamptz, wh_received_at timestamptz, prep_start_at timestamptz, prep_done_at timestamptz, ready_at timestamptz, handover_at timestamptz,
  delivered_at timestamptz, verified_at timestamptz, paid_at timestamptz, cancelled_at timestamptz, completed_at timestamptz,
  warehouse_status text, delivery_status text, verification_status text, payment_status text, sla_class text, sla_breach boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.*,
    (case when s.delivered_at is not null and s.verified_at is not null and s.paid_at is not null then greatest(s.delivered_at, s.verified_at, s.paid_at) end),
    (case when s.ready_at is not null then 'Ready for Collection' when s.prep_start_at is not null then 'Preparing' when s.wh_received_at is not null then 'Pending Preparation' end),
    (case when s.delivered_at is not null then 'Delivered' else 'Not Delivered' end),
    (case when s.verified_at is not null then 'Confirmed' else 'Pending Confirmation' end),
    (case when s.paid_at is not null then 'Confirmed' else 'Pending' end),
    (select case when bool_or(i.is_open and i.sla_class = 'breached') then 'breached' when bool_or(i.is_open and i.sla_class = 'approaching') then 'approaching'
                 when bool_or(i.is_open and i.sla_class = 'within') then 'within' when bool_or(not i.is_open and i.sla_class = 'completed_outside') then 'completed_outside'
                 when bool_or(not i.is_open and i.sla_class = 'completed_within') then 'completed_within' else 'unavailable' end
       from app_private.sla_intervals i where i.order_id = s.order_id),
    exists (select 1 from public.order_stage_snapshots n where n.order_id = s.order_id and n.outcome in ('open','completed')
              and n.stage in ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment')
              and n.target_seconds is not null and n.entered_at < p_cutoff and (n.exited_at is null or n.exited_at >= p_cutoff)
              and app_private.sla_elapsed(n.calendar_id, n.calendar_mode, n.entered_at, least(p_cutoff, now())) > n.target_seconds)
  from (
    select o.id as order_id, o.order_number, o.sales_representative_id as rep_id, o.responsible_department_id as dept_id, o.order_received_at as received_at, o.created_at, o.expected_collection_at as expected_at,
      app_private.kpi_event_at(o.id, 'order_registered', 'eff', p_cutoff, '{}') as registered_at,
      app_private.kpi_event_at(o.id, 'warehouse_received', 'eff', p_cutoff, '{}') as wh_received_at,
      app_private.kpi_event_at(o.id, 'preparation_started', 'eff', p_cutoff, '{}') as prep_start_at,
      app_private.kpi_event_at(o.id, 'preparation_completed', 'eff', p_cutoff, '{}') as prep_done_at,
      app_private.kpi_event_at(o.id, 'ready_for_collection', 'eff', p_cutoff, '{}') as ready_at,
      app_private.kpi_event_at(o.id, 'customer_handover', 'eff', p_cutoff, array['delivery_reversed']) as handover_at,
      app_private.kpi_event_at(o.id, 'delivery_recorded', 'eff', p_cutoff, array['delivery_reversed']) as delivered_at,
      app_private.kpi_event_at(o.id, 'delivery_verified', 'rec', p_cutoff, array['delivery_verification_reversed','delivery_reversed']) as verified_at,
      app_private.kpi_event_at(o.id, 'payment_confirmed', 'rec', p_cutoff, array['payment_reversed','delivery_reversed']) as paid_at,
      app_private.kpi_event_at(o.id, 'order_cancelled', 'eff', p_cutoff, array['order_uncancelled']) as cancelled_at
    from public.orders o where o.archived_at is null and o.created_at < p_cutoff and app_private.order_visible_for(p_actor, o)
  ) s
$$;

create or replace function app_private.kpi_members(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  clock timestamptz := case when p_mode = 'current' then now() else p_to end;
  basis text := coalesce(p_filters ->> 'basis', 'received_at');
  inc_cancelled boolean := coalesce((p_filters ->> 'include_cancelled')::boolean, false);
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if basis not in ('received_at','created_at') then raise exception 'validation: basis must be received_at or created_at' using errcode = 'SO004'; end if;
  return query
  with f as (
    select x.*, case when basis = 'created_at' then x.created_at else x.received_at end as b
    from app_private.kpi_facts(p_actor, c) x
    where (inc_cancelled or x.cancelled_at is null)
      and (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  d as (select * from f where f.delivered_at >= p_from and f.delivered_at < p_to),                       -- deliveries in range (throughput population)
  late_sla as (select distinct i.order_id as oid from app_private.sla_intervals i where i.sla_class = 'completed_outside' and i.exited_at >= p_from and i.exited_at < p_to)
  select 'received', 'orders', f.order_id, f.order_number, null::numeric, f.b from f where f.b >= p_from and f.b < p_to
  union all select 'received', 'cancelled', f.order_id, f.order_number, null, f.b from f where inc_cancelled and f.cancelled_at is not null and f.b >= p_from and f.b < p_to
  union all select 'delivered', 'orders', d.order_id, d.order_number, null, d.delivered_at from d
  union all select 'pending', 'orders', f.order_id, f.order_number, null, f.b from f where f.b < p_to and f.completed_at is null and f.cancelled_at is null
  union all select 'delivery_completion', 'denominator', f.order_id, f.order_number, null, f.b from f where f.b >= p_from and f.b < p_to
  union all select 'delivery_completion', 'numerator', f.order_id, f.order_number, null, f.delivered_at from f where f.b >= p_from and f.b < p_to and f.delivered_at is not null
  union all select 'delivery_completion', 'not_delivered', f.order_id, f.order_number, null, f.b from f where f.b >= p_from and f.b < p_to and f.delivered_at is null
  union all select 'delivery_confirmation', 'denominator', d.order_id, d.order_number, null, d.delivered_at from d
  union all select 'delivery_confirmation', 'numerator', d.order_id, d.order_number, null, d.verified_at from d where d.verified_at is not null
  union all select 'delivery_confirmation', 'pending_confirmation', d.order_id, d.order_number, null, d.delivered_at from d where d.verified_at is null
  union all select 'payment_confirmation', 'denominator', d.order_id, d.order_number, null, d.delivered_at from d
  union all select 'payment_confirmation', 'numerator', d.order_id, d.order_number, null, d.paid_at from d where d.paid_at is not null
  union all select 'payment_confirmation', 'pending_payment', d.order_id, d.order_number, null, d.delivered_at from d where d.paid_at is null
  union all select 'completed', 'orders', f.order_id, f.order_number, null, f.completed_at from f where f.completed_at >= p_from and f.completed_at < p_to
  union all select 'on_time_delivery', 'denominator', d.order_id, d.order_number, null, d.delivered_at from d where d.expected_at is not null
  union all select 'on_time_delivery', 'numerator', d.order_id, d.order_number, extract(epoch from d.expected_at - d.delivered_at), d.delivered_at from d where d.expected_at is not null and d.delivered_at <= d.expected_at
  union all select 'on_time_delivery', 'late', d.order_id, d.order_number, extract(epoch from d.delivered_at - d.expected_at), d.delivered_at from d where d.expected_at is not null and d.delivered_at > d.expected_at
  union all select 'on_time_delivery', 'excluded_no_deadline', d.order_id, d.order_number, null, d.delivered_at from d where d.expected_at is null
  -- durations: only valid pairs (both events present, end not before start) are averaged; invalid and missing pairs are listed, never averaged
  union all select 'avg_preparation', case when f.prep_start_at is null then 'missing' when f.ready_at < f.prep_start_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.ready_at >= f.prep_start_at then extract(epoch from f.ready_at - f.prep_start_at) end, f.ready_at from f where f.ready_at >= p_from and f.ready_at < p_to
  union all select 'avg_delivery', case when f.ready_at is null then 'missing' when f.delivered_at < f.ready_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.delivered_at >= f.ready_at then extract(epoch from f.delivered_at - f.ready_at) end, f.delivered_at from d f
  union all select 'avg_verification', case when f.delivered_at is null then 'missing' when f.verified_at < f.delivered_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.verified_at >= f.delivered_at then extract(epoch from f.verified_at - f.delivered_at) end, f.verified_at from f where f.verified_at >= p_from and f.verified_at < p_to
  union all select 'avg_payment', case when f.delivered_at is null then 'missing' when f.paid_at < f.delivered_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.paid_at >= f.delivered_at then extract(epoch from f.paid_at - f.delivered_at) end, f.paid_at from f where f.paid_at >= p_from and f.paid_at < p_to
  union all select 'avg_cycle', case when f.completed_at < f.b then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.completed_at >= f.b then extract(epoch from f.completed_at - f.b) end, f.completed_at from f where f.completed_at >= p_from and f.completed_at < p_to
  -- processing = preparation start -> ready; waiting = receipt -> start, ready -> delivered, delivered -> completion (verification and payment overlap, never summed)  [OD-10 default]
  union all select 'avg_processing', case when f.wh_received_at is null or f.prep_start_at is null or f.ready_at is null or f.ready_at < f.prep_start_at or f.prep_start_at < f.wh_received_at or f.delivered_at < f.ready_at
      then 'insufficient_evidence' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.wh_received_at is not null and f.prep_start_at is not null and f.ready_at is not null and f.ready_at >= f.prep_start_at and f.prep_start_at >= f.wh_received_at and f.delivered_at >= f.ready_at
      then extract(epoch from f.ready_at - f.prep_start_at) end, f.completed_at from f where f.completed_at >= p_from and f.completed_at < p_to
  union all select 'avg_waiting', case when f.wh_received_at is null or f.prep_start_at is null or f.ready_at is null or f.ready_at < f.prep_start_at or f.prep_start_at < f.wh_received_at or f.delivered_at < f.ready_at
      then 'insufficient_evidence' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.wh_received_at is not null and f.prep_start_at is not null and f.ready_at is not null and f.ready_at >= f.prep_start_at and f.prep_start_at >= f.wh_received_at and f.delivered_at >= f.ready_at
      then extract(epoch from (f.prep_start_at - f.wh_received_at) + (f.delivered_at - f.ready_at) + (f.completed_at - f.delivered_at)) end, f.completed_at from f where f.completed_at >= p_from and f.completed_at < p_to
  -- delayed: still incomplete at the cutoff AND (expected collection date passed with nothing delivered OR an open SLA stage is over its target)
  union all select 'delayed', 'orders', f.order_id, f.order_number, null, coalesce(f.expected_at, f.b) from f
    where f.b < p_to and f.completed_at is null and f.cancelled_at is null and ((f.expected_at is not null and f.expected_at < clock and f.delivered_at is null) or f.sla_breach)
  union all select 'delayed', 'past_deadline', f.order_id, f.order_number, extract(epoch from clock - f.expected_at), f.expected_at from f
    where f.b < p_to and f.completed_at is null and f.cancelled_at is null and f.expected_at is not null and f.expected_at < clock and f.delivered_at is null
  union all select 'delayed', 'sla_breach', f.order_id, f.order_number, null, f.b from f where f.b < p_to and f.completed_at is null and f.cancelled_at is null and f.sla_breach
  -- completed late (history): delivered after the expected collection date, or a stage that ended in range outside its SLA
  union all select 'completed_late', 'orders', f.order_id, f.order_number, null, f.delivered_at from f
    where (f.delivered_at >= p_from and f.delivered_at < p_to and f.expected_at is not null and f.delivered_at > f.expected_at) or f.order_id in (select ls.oid from late_sla ls)
  union all select 'completed_late', 'late_deadline', d.order_id, d.order_number, extract(epoch from d.delivered_at - d.expected_at), d.delivered_at from d where d.expected_at is not null and d.delivered_at > d.expected_at
  union all select 'completed_late', 'late_sla', f.order_id, f.order_number, null, f.delivered_at from f where f.order_id in (select ls.oid from late_sla ls);
end $$;

-- aggregate view of the sets: one row per (metric, segment)
create or replace function public.kpi_segments(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('metric', m.metric, 'segment', m.segment, 'n', m.n, 'measured', m.measured, 'avg_seconds', m.avg_s, 'sum_seconds', m.sum_s) order by m.metric, m.segment), '[]'::jsonb) into r
  from (select k.metric, k.segment, count(distinct k.order_id)::int as n, count(k.value_seconds)::int as measured, avg(k.value_seconds) as avg_s, sum(k.value_seconds) as sum_s
        from app_private.kpi_members(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k group by k.metric, k.segment) m;
  return jsonb_build_object('segments', r, 'sla_configured', exists (select 1 from public.sla_settings where active), 'mode', p_mode, 'from', p_from, 'to', p_to);
end $$;

create or replace function public.kpi_drilldown(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof',
  p_limit integer default 50, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k where k.metric = p_metric and k.segment = p_segment order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

revoke all on function app_private.kpi_event_at(uuid,text,text,timestamptz,text[]), app_private.kpi_facts(uuid,timestamptz), app_private.kpi_members(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
revoke all on function public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_drilldown(uuid,text,text,timestamptz,timestamptz,jsonb,text,integer,integer) from public, anon, authenticated;
grant execute on function app_private.kpi_event_at(uuid,text,text,timestamptz,text[]), app_private.kpi_facts(uuid,timestamptz), app_private.kpi_members(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
grant execute on function public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_drilldown(uuid,text,text,timestamptz,timestamptz,jsonb,text,integer,integer) to service_role;

-- ===== supabase/migrations/20261215000015_dashboard_metrics.sql =====
-- Part 13 / migration 15: dashboard metric extensions on top of the Part 12 engine.
-- Same rules as migration 14: sets of orders per (metric, segment), scoped to the ACTOR, service-role only. Nothing here reads updated_at.
--   cancelled              orders cancelled (valid cancellation as of the cutoff) with the cancellation time inside the range
--   verification_events / payment_events   confirmations RECORDED inside the range (event throughput, any delivery date)
--   trend_delivery_rate / trend_payment_rate   cohort numerators/denominators placed at the COHORT time, so a per-bucket rate never mixes cohorts
--   ops                    operational snapshot at the cutoff (in_warehouse, ready_for_collection, waiting_collection, delivered_unverified,
--                          delivered_awaiting_payment, approaching_sla, delayed_dept:<code>) — overlapping classifications are intentional and documented
-- Plus: time series (Cairo day/week(Sunday)/month buckets, zero-filled), per-representative figures and monetary sums from real records only.

create or replace function app_private.kpi_members_ext(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  clock timestamptz := case when p_mode = 'current' then now() else p_to end;
  basis text := coalesce(p_filters ->> 'basis', 'received_at');
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if basis not in ('received_at','created_at') then raise exception 'validation: basis must be received_at or created_at' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.*, case when basis = 'created_at' then x.created_at else x.received_at end as b, dp.code as dept_code
    from app_private.kpi_facts(p_actor, c) x left join public.departments dp on dp.id = x.dept_id
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (select * from a where a.cancelled_at is null),
  d as (select * from f where f.delivered_at >= p_from and f.delivered_at < p_to),
  open_ as (select * from f where f.b < p_to and f.completed_at is null)
  select 'cancelled', 'orders', a.order_id, a.order_number, null::numeric, a.cancelled_at from a where a.cancelled_at >= p_from and a.cancelled_at < p_to
  union all select 'verification_events', 'confirmed', f.order_id, f.order_number, null, f.verified_at from f where f.verified_at >= p_from and f.verified_at < p_to
  union all select 'payment_events', 'confirmed', f.order_id, f.order_number, null, f.paid_at from f where f.paid_at >= p_from and f.paid_at < p_to
  union all select 'trend_delivery_rate', 'denominator', f.order_id, f.order_number, null, f.b from f where f.b >= p_from and f.b < p_to
  union all select 'trend_delivery_rate', 'numerator', f.order_id, f.order_number, null, f.b from f where f.b >= p_from and f.b < p_to and f.delivered_at is not null
  union all select 'trend_payment_rate', 'denominator', d.order_id, d.order_number, null, d.delivered_at from d
  union all select 'trend_payment_rate', 'numerator', d.order_id, d.order_number, null, d.delivered_at from d where d.paid_at is not null
  union all select 'ops', 'in_warehouse', o.order_id, o.order_number, null, o.wh_received_at from open_ o where o.wh_received_at is not null and o.ready_at is null and o.delivered_at is null
  union all select 'ops', 'ready_for_collection', o.order_id, o.order_number, null, o.ready_at from open_ o where o.ready_at is not null and o.delivered_at is null
  union all select 'ops', 'waiting_collection', o.order_id, o.order_number, null, o.ready_at from open_ o where o.ready_at is not null and o.handover_at is null and o.delivered_at is null
  union all select 'ops', 'delivered_unverified', o.order_id, o.order_number, null, o.delivered_at from open_ o where o.delivered_at is not null and o.verified_at is null
  union all select 'ops', 'delivered_awaiting_payment', o.order_id, o.order_number, null, o.delivered_at from open_ o where o.delivered_at is not null and o.paid_at is null
  union all select 'ops', 'approaching_sla', o.order_id, o.order_number, null, o.b from open_ o where o.sla_class = 'approaching'
  union all select 'ops', 'delayed_dept:' || coalesce(o.dept_code, 'unassigned'), o.order_id, o.order_number, null, coalesce(o.expected_at, o.b) from open_ o
    where (o.expected_at is not null and o.expected_at < clock and o.delivered_at is null) or o.sla_breach;
end $$;

create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select * from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode)
$$;

-- segments / drill-down now read the combined set (same signatures as migration 14)
create or replace function public.kpi_segments(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('metric', m.metric, 'segment', m.segment, 'n', m.n, 'measured', m.measured, 'avg_seconds', m.avg_s, 'sum_seconds', m.sum_s) order by m.metric, m.segment), '[]'::jsonb) into r
  from (select k.metric, k.segment, count(distinct k.order_id)::int as n, count(k.value_seconds)::int as measured, avg(k.value_seconds) as avg_s, sum(k.value_seconds) as sum_s
        from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k group by k.metric, k.segment) m;
  return jsonb_build_object('segments', r, 'sla_configured', exists (select 1 from public.sla_settings where active), 'mode', p_mode, 'from', p_from, 'to', p_to);
end $$;

create or replace function public.kpi_drilldown(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof',
  p_limit integer default 50, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k where k.metric = p_metric and k.segment = p_segment order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function app_private.kpi_bucket(ts timestamp, b text) returns date language sql immutable as $$
  select case b when 'day' then ts::date when 'week' then ts::date - extract(dow from ts)::int when 'month' then date_trunc('month', ts)::date end
$$;

-- Time series. p_specs = [{key, metric, segments[], bucket: day|week|month}]. Buckets are Africa/Cairo calendar days, Sunday-start weeks and months;
-- the first/last bucket may be partial: only events inside [from, to) are counted. The axis is zero-filled so "no events" is a visible 0, never a gap.
create or replace function public.kpi_series(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 30 then raise exception 'validation: specs must be a non-empty array (max 30)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'segment', r.segment, 'n', r.n)), '[]'::jsonb) into v_rows from (
    with m as materialized (select * from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k where k.at >= p_from and k.at < p_to),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segments text[], bucket text))
    select sp.key, app_private.kpi_bucket(m.at at time zone tz, sp.bucket) as bk, m.segment, count(distinct m.order_id)::int as n
    from sp join m on m.metric = sp.metric and m.segment = any (sp.segments) group by 1, 2, 3) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

-- Per representative: received, delivered (event), completed (event) and the delivery-completion cohort. Reps with no activity in range are not listed.
create or replace function public.kpi_by_rep(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.received desc, t.name), '[]'::jsonb) into r from (
    select o.sales_representative_id as rep_id, coalesce(sr.name, 'Unassigned') as name,
      count(distinct k.order_id) filter (where k.metric = 'received')::int as received,
      count(distinct k.order_id) filter (where k.metric = 'delivered')::int as delivered,
      count(distinct k.order_id) filter (where k.metric = 'completed')::int as completed,
      count(distinct k.order_id) filter (where k.metric = 'delivery_completion' and k.segment = 'denominator')::int as cohort,
      count(distinct k.order_id) filter (where k.metric = 'delivery_completion' and k.segment = 'numerator')::int as cohort_delivered
    from app_private.kpi_members(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k
    join public.orders o on o.id = k.order_id left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where (k.metric, k.segment) in (('received','orders'),('delivered','orders'),('completed','orders'),('delivery_completion','denominator'),('delivery_completion','numerator'))
    group by o.sales_representative_id, sr.name) t;
  return r;
end $$;

-- Money: only from real records, only for roles that may see amounts. Confirmed = the amount on the latest (non-reversed) payment confirmation of each
-- order in the payment-confirmation numerator; pending = order_amount of delivered orders still awaiting payment. NULL amounts are counted, never summed as 0.
create or replace function public.kpi_money(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if not app_private.can_see_amount(app_private.role_of(p_actor)) then return jsonb_build_object('visible', false, 'currencies', '[]'::jsonb); end if;
  with m as materialized (select distinct k.segment, k.order_id from app_private.kpi_members(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k
                          where k.metric = 'payment_confirmation' and k.segment in ('numerator','pending_payment')),
  pay as (select distinct on (pc.order_id) pc.order_id, pc.action, pc.amount, pc.currency from public.payment_confirmations pc where pc.order_id in (select order_id from m) order by pc.order_id, pc.at desc, pc.id desc),
  rows_ as (
    select 'confirmed' as kind, m.order_id, p.amount, p.currency from m left join pay p on p.order_id = m.order_id and p.action = 'confirmed' where m.segment = 'numerator'
    union all select 'pending', m.order_id, o.order_amount, o.currency from m join public.orders o on o.id = m.order_id where m.segment = 'pending_payment')
  select jsonb_build_object('visible', true, 'currencies', coalesce(jsonb_agg(jsonb_build_object('currency', x.cur, 'confirmed_amount', x.ca, 'confirmed_with_amount', x.cn, 'pending_amount', x.pa, 'pending_with_amount', x.pn) order by x.cur), '[]'::jsonb),
      'confirmed_without_amount', (select count(*) from rows_ where kind = 'confirmed' and amount is null), 'pending_without_amount', (select count(*) from rows_ where kind = 'pending' and amount is null)) into r
  from (select currency as cur, coalesce(sum(amount) filter (where kind = 'confirmed'), 0) as ca, count(*) filter (where kind = 'confirmed' and amount is not null)::int as cn,
               coalesce(sum(amount) filter (where kind = 'pending'), 0) as pa, count(*) filter (where kind = 'pending' and amount is not null)::int as pn
        from rows_ where amount is not null group by currency) x;
  return r;
end $$;

revoke all on function app_private.kpi_members_ext(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_members_all(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_bucket(timestamp,text) from public, anon, authenticated;
revoke all on function public.kpi_series(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_by_rep(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_money(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function app_private.kpi_members_ext(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_members_all(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_bucket(timestamp,text) to service_role;
grant execute on function public.kpi_series(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_by_rep(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_money(uuid,timestamptz,timestamptz,jsonb,text) to service_role;

-- Drill-down for ONE chart bucket: the same set as the number, narrowed to members whose event time lies in [p_at_from, p_at_to).
create or replace function public.kpi_drilldown_window(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_at_from timestamptz, p_at_to timestamptz,
  p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  if p_at_from is null or p_at_to is null or p_at_to <= p_at_from then raise exception 'validation: bucket must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k
    where k.metric = p_metric and k.segment = p_segment and k.at >= p_at_from and k.at < p_at_to order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;
revoke all on function public.kpi_drilldown_window(uuid,text,text,timestamptz,timestamptz,timestamptz,timestamptz,jsonb,text,integer,integer) from public, anon, authenticated;
grant execute on function public.kpi_drilldown_window(uuid,text,text,timestamptz,timestamptz,timestamptz,timestamptz,jsonb,text,integer,integer) to service_role;

-- ===== supabase/migrations/20261215000016_sales_analytics.sql =====
-- Part 14 / migration 16: Sales analytics on top of the Part 12/13 engine. Same rules: sets of orders per (metric, segment), scoped to the ACTOR, service-role only.
--   submitted / orders          orders whose Sales submission time (orders.submitted_at) is in the range — an intake count: orders later cancelled stay submitted
--   sub_to_wh / valid_pairs     submission -> warehouse receipt, for orders whose warehouse receipt is in the range (value = seconds); end-before-start pairs are listed as invalid_pairs
--   order_value / recorded|missing   non-cancelled submitted orders with / without a recorded order_amount (value = the amount). NEVER collected revenue.
-- Plus per-representative aggregates and per-representative time series. Nothing here reads updated_at.

create or replace function app_private.kpi_members_sales(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.*, o.submitted_at, o.order_amount
    from app_private.kpi_facts(p_actor, c) x join public.orders o on o.id = x.order_id
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (select * from a where a.cancelled_at is null)
  select 'submitted', 'orders', a.order_id, a.order_number, null::numeric, a.submitted_at from a where a.submitted_at >= p_from and a.submitted_at < p_to
  union all select 'order_value', 'recorded', f.order_id, f.order_number, f.order_amount::numeric, f.submitted_at from f where f.submitted_at >= p_from and f.submitted_at < p_to and f.order_amount is not null
  union all select 'order_value', 'missing', f.order_id, f.order_number, null, f.submitted_at from f where f.submitted_at >= p_from and f.submitted_at < p_to and f.order_amount is null
  union all select 'sub_to_wh', case when f.wh_received_at < f.submitted_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.wh_received_at >= f.submitted_at then extract(epoch from f.wh_received_at - f.submitted_at) end, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to;
end $$;

create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select * from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode)
$$;

-- One row per representative that has any activity in the range, plus whether the actor may see amounts.
create or replace function public.kpi_sales_by_rep(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_visible boolean; r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  v_visible := app_private.can_see_amount(app_private.role_of(p_actor));
  with m as materialized (
    select k.metric, k.segment, k.order_id, k.value_seconds, o.sales_representative_id as rep, o.currency
    from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k join public.orders o on o.id = k.order_id
    where (k.metric, k.segment) in (('submitted','orders'),('delivered','orders'),('pending','orders'),('completed','orders'),('cancelled','orders'),('delayed','orders'),
      ('delivery_completion','denominator'),('delivery_completion','numerator'),('avg_processing','valid_pairs'),('avg_cycle','valid_pairs'),('sub_to_wh','valid_pairs'),('sub_to_wh','invalid_pairs'),
      ('order_value','recorded'),('order_value','missing'))),
  agg as (
    select m.rep,
      count(distinct order_id) filter (where metric = 'submitted')::int as submitted, count(distinct order_id) filter (where metric = 'delivered')::int as delivered,
      count(distinct order_id) filter (where metric = 'pending')::int as pending, count(distinct order_id) filter (where metric = 'completed')::int as completed,
      count(distinct order_id) filter (where metric = 'cancelled')::int as cancelled, count(distinct order_id) filter (where metric = 'delayed')::int as delayed,
      count(distinct order_id) filter (where metric = 'delivery_completion' and segment = 'denominator')::int as cohort,
      count(distinct order_id) filter (where metric = 'delivery_completion' and segment = 'numerator')::int as cohort_delivered,
      avg(value_seconds) filter (where metric = 'avg_processing') as processing_avg, count(value_seconds) filter (where metric = 'avg_processing')::int as processing_n,
      avg(value_seconds) filter (where metric = 'avg_cycle') as cycle_avg, count(value_seconds) filter (where metric = 'avg_cycle')::int as cycle_n,
      avg(value_seconds) filter (where metric = 'sub_to_wh' and segment = 'valid_pairs') as sub_wh_avg, count(value_seconds) filter (where metric = 'sub_to_wh' and segment = 'valid_pairs')::int as sub_wh_n,
      count(distinct order_id) filter (where metric = 'sub_to_wh' and segment = 'invalid_pairs')::int as sub_wh_invalid,
      count(distinct order_id) filter (where metric = 'order_value')::int as value_orders, count(distinct order_id) filter (where metric = 'order_value' and segment = 'recorded')::int as value_recorded
    from m group by m.rep),
  money as (
    select x.rep, jsonb_agg(jsonb_build_object('currency', x.currency, 'total', x.total, 'n', x.n) order by x.currency) as cur
    from (select rep, currency, sum(value_seconds) as total, count(distinct order_id)::int as n from m where metric = 'order_value' and segment = 'recorded' group by rep, currency) x group by x.rep)
  select jsonb_agg(jsonb_build_object('rep_id', a.rep, 'name', coalesce(sr.name, 'Unassigned'), 'submitted', a.submitted, 'delivered', a.delivered, 'pending', a.pending, 'completed', a.completed, 'cancelled', a.cancelled, 'delayed', a.delayed,
      'cohort', a.cohort, 'cohort_delivered', a.cohort_delivered, 'processing_avg', a.processing_avg, 'processing_n', a.processing_n, 'cycle_avg', a.cycle_avg, 'cycle_n', a.cycle_n,
      'sub_wh_avg', a.sub_wh_avg, 'sub_wh_n', a.sub_wh_n, 'sub_wh_invalid', a.sub_wh_invalid, 'value_orders', case when v_visible then a.value_orders end, 'value_recorded', case when v_visible then a.value_recorded end,
      'value', case when v_visible then coalesce(mo.cur, '[]'::jsonb) end) order by a.submitted desc, sr.name) into r
  from agg a left join public.sales_representatives sr on sr.id = a.rep left join money mo on mo.rep is not distinct from a.rep;
  return jsonb_build_object('rows', coalesce(r, '[]'::jsonb), 'money_visible', v_visible);
end $$;

-- Time series per representative. p_specs = [{key, metric, segments[], bucket}], p_reps = optional list of representatives (null = every visible one).
create or replace function public.kpi_rep_series(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_reps uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 10 then raise exception 'validation: specs must be a non-empty array (max 10)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if p_reps is not null and cardinality(p_reps) > 12 then raise exception 'validation: at most 12 representatives can be compared' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'rep_id', r.rep, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'segment', r.segment, 'n', r.n)), '[]'::jsonb) into v_rows from (
    with m as materialized (select k.*, o.sales_representative_id as rep from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k join public.orders o on o.id = k.order_id
                            where k.at >= p_from and k.at < p_to and (p_reps is null or o.sales_representative_id = any (p_reps))),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segments text[], bucket text))
    select sp.key, m.rep, app_private.kpi_bucket(m.at at time zone tz, sp.bucket) as bk, m.segment, count(distinct m.order_id)::int as n
    from sp join m on m.metric = sp.metric and m.segment = any (sp.segments) group by 1, 2, 3, 4) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

revoke all on function app_private.kpi_members_sales(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
revoke all on function public.kpi_sales_by_rep(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_rep_series(uuid,jsonb,timestamptz,timestamptz,jsonb,text,uuid[]) from public, anon, authenticated;
grant execute on function app_private.kpi_members_sales(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
grant execute on function public.kpi_sales_by_rep(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_rep_series(uuid,jsonb,timestamptz,timestamptz,jsonb,text,uuid[]) to service_role;

-- ===== supabase/migrations/20261215000017_warehouse_delivery_analytics.sql =====
-- Part 15 / migration 17: warehouse and delivery analytics on top of the Part 12-14 engine. Same rules: sets of orders per (metric, segment), scoped to the ACTOR, service-role only.
-- Warehouse sets (events replayed as of the cutoff, latest valid event per type; endpoints that are missing or in the wrong order are LISTED, never averaged or zero-filled):
--   wh_received/orders        warehouse receipt in the range            wh_ready/orders   ready for collection in the range
--   wh_completion             cohort received by the warehouse in the range: denominator, numerator = ready by the cutoff
--   wh_receipt                registration -> warehouse receipt         wh_wait           warehouse receipt -> preparation start (the wait BEFORE preparation)
--   wh_open/<stage>           position at the cutoff: awaiting_receipt | awaiting_start | preparing | awaiting_collection (the stage follows the latest event the order has, so an order
--                             ready without a registration record is still warehouse work); value = age in that stage
--   wh_delayed/orders|in:<stage>   open warehouse-stage orders past the expected date (value = how long overdue) or over an SLA target
-- Plus generic statistics (min/mean/median/max), per-bucket means, histograms by value, per-representative counts and a value-windowed drill-down.

create or replace function app_private.kpi_members_wh(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  clock timestamptz := case when p_mode = 'current' then now() else p_to end;
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.* from app_private.kpi_facts(p_actor, c) x
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (select * from a where a.cancelled_at is null),
  o as (   -- open warehouse work at the cutoff, with its current stage and the time it entered it
    select f.*, case when f.ready_at is not null then 'awaiting_collection' when f.prep_start_at is not null then 'preparing' when f.wh_received_at is not null then 'awaiting_start' else 'awaiting_receipt' end as stage,
      case when f.ready_at is not null then f.ready_at when f.prep_start_at is not null then f.prep_start_at when f.wh_received_at is not null then f.wh_received_at else f.registered_at end as entered_at
    from f where f.delivered_at is null and (f.ready_at is not null or f.prep_start_at is not null or f.wh_received_at is not null or f.registered_at is not null)),
  od as (select o.*, ((o.expected_at is not null and o.expected_at < clock) or o.sla_breach) as is_delayed from o)
  select 'wh_received', 'orders', f.order_id, f.order_number, null::numeric, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to
  union all select 'wh_ready', 'orders', f.order_id, f.order_number, null, f.ready_at from f where f.ready_at >= p_from and f.ready_at < p_to
  union all select 'wh_completion', 'denominator', f.order_id, f.order_number, null, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to
  union all select 'wh_completion', 'numerator', f.order_id, f.order_number, null, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to and f.ready_at is not null
  union all select 'wh_receipt', case when f.registered_at is null then 'missing' when f.wh_received_at < f.registered_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.registered_at is not null and f.wh_received_at >= f.registered_at then extract(epoch from f.wh_received_at - f.registered_at) end, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to
  union all select 'wh_wait', case when f.wh_received_at is null then 'missing' when f.prep_start_at < f.wh_received_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.wh_received_at is not null and f.prep_start_at >= f.wh_received_at then extract(epoch from f.prep_start_at - f.wh_received_at) end, f.prep_start_at from f where f.prep_start_at >= p_from and f.prep_start_at < p_to
  union all select 'wh_open', o.stage, o.order_id, o.order_number, case when clock >= o.entered_at then extract(epoch from clock - o.entered_at) end, o.entered_at from o where o.entered_at < p_to
  union all select 'wh_delayed', 'orders', d.order_id, d.order_number, case when d.expected_at is not null and d.expected_at < clock then extract(epoch from clock - d.expected_at) end, coalesce(d.expected_at, d.entered_at) from od d where d.entered_at < p_to and d.is_delayed
  union all select 'wh_delayed', 'in:' || d.stage, d.order_id, d.order_number, case when d.expected_at is not null and d.expected_at < clock then extract(epoch from clock - d.expected_at) end, coalesce(d.expected_at, d.entered_at) from od d where d.entered_at < p_to and d.is_delayed;
end $$;

create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select * from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode)
$$;

-- min / mean / median / max over the valid values of each requested set (one value per order). n counts orders in the set, measured those with a value.
create or replace function public.kpi_stats(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 30 then raise exception 'validation: specs must be a non-empty array (max 30)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       d as (select distinct on (sp.key, m.order_id) sp.key, m.order_id, m.value_seconds from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id),
       s as (select key, count(*)::int as n, count(value_seconds)::int as measured, min(value_seconds) as mn, avg(value_seconds) as av, max(value_seconds) as mx,
                    percentile_cont(0.5) within group (order by value_seconds) as p50, sum(value_seconds) as sm from d group by key)
  select jsonb_object_agg(sp.key, jsonb_build_object('n', coalesce(s.n, 0), 'measured', coalesce(s.measured, 0), 'min', s.mn, 'avg', s.av, 'median', s.p50, 'max', s.mx, 'sum', s.sm)) into r
  from sp left join s on s.key = sp.key;
  return coalesce(r, '{}'::jsonb);
end $$;

-- Per-bucket counts and means of the values of a set (Cairo day / Sunday-week / month, zero-filled axis; buckets with no value have n = 0 and a NULL mean — never 0).
create or replace function public.kpi_series_stats(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 20 then raise exception 'validation: specs must be a non-empty array (max 20)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'n', r.n, 'measured', r.measured, 'avg', r.av, 'max', r.mx)), '[]'::jsonb) into v_rows from (
    with m as materialized (select * from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k where k.at >= p_from and k.at < p_to),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text, bucket text)),
         d as (select distinct on (sp.key, m.order_id) sp.key, sp.bucket, m.order_id, m.value_seconds, m.at from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id, m.at desc)
    select d.key, app_private.kpi_bucket(d.at at time zone tz, d.bucket) as bk, count(*)::int as n, count(d.value_seconds)::int as measured, avg(d.value_seconds) as av, max(d.value_seconds) as mx from d group by 1, 2) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

-- Distribution of values: bins [e0,e1), [e1,e2) ... [e_last, +inf). Values below e0 are reported as `below`; orders without a value as `without_value`.
create or replace function public.kpi_histogram(p_actor uuid, p_specs jsonb, p_edges numeric[], p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; i int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_edges is null or cardinality(p_edges) not between 2 and 20 then raise exception 'validation: 2 to 20 bin edges are required' using errcode = 'SO004'; end if;
  for i in 2..cardinality(p_edges) loop if p_edges[i] <= p_edges[i - 1] then raise exception 'validation: bin edges must be strictly increasing' using errcode = 'SO004'; end if; end loop;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 10 then raise exception 'validation: specs must be a non-empty array (max 10)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       d as (select distinct on (sp.key, m.order_id) sp.key, m.order_id, m.value_seconds as v from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id),
       bins as (select sp.key, g.i, p_edges[g.i] as lo, case when g.i < cardinality(p_edges) then p_edges[g.i + 1] end as hi from sp cross join generate_series(1, cardinality(p_edges)) g(i)),
       cnt as (select b.key, b.i, b.lo, b.hi, (select count(*) from d where d.key = b.key and d.v >= b.lo and (b.hi is null or d.v < b.hi))::int as n from bins b)
  select jsonb_object_agg(k.key, jsonb_build_object(
      'bins', (select jsonb_agg(jsonb_build_object('from', c.lo, 'to', c.hi, 'n', c.n) order by c.i) from cnt c where c.key = k.key),
      'below', (select count(*) from d where d.key = k.key and d.v < p_edges[1])::int,
      'without_value', (select count(*) from d where d.key = k.key and d.v is null)::int,
      'total', (select count(*) from d where d.key = k.key)::int)) into r
  from (select distinct key from sp) k;
  return coalesce(r, '{}'::jsonb);
end $$;

-- Per-representative counts for any list of sets, e.g. delivered / verified / unverified per representative.
create or replace function public.kpi_rep_counts(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 20 then raise exception 'validation: specs must be a non-empty array (max 20)' using errcode = 'SO004'; end if;
  with m as materialized (select k.metric, k.segment, k.order_id, o.sales_representative_id as rep from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k join public.orders o on o.id = k.order_id),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       g as (select m.rep, sp.key, count(distinct m.order_id)::int as n from sp join m on m.metric = sp.metric and m.segment = sp.segment group by m.rep, sp.key)
  select coalesce(jsonb_agg(jsonb_build_object('rep_id', g.rep, 'name', coalesce(sr.name, 'Unassigned'), 'key', g.key, 'n', g.n) order by sr.name, g.key), '[]'::jsonb) into r from g left join public.sales_representatives sr on sr.id = g.rep;
  return r;
end $$;

-- Drill-down for one histogram bin: members of the set whose value lies in [p_v_from, p_v_to) (p_v_to NULL = no upper bound).
create or replace function public.kpi_drilldown_value(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_v_from numeric, p_v_to numeric,
  p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  if p_v_from is null or (p_v_to is not null and p_v_to <= p_v_from) then raise exception 'validation: value window must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k
    where k.metric = p_metric and k.segment = p_segment and k.value_seconds >= p_v_from and (p_v_to is null or k.value_seconds < p_v_to) order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.value_seconds desc nulls last, t.order_number)
                   from (select * from s order by value_seconds desc nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

revoke all on function app_private.kpi_members_wh(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
revoke all on function public.kpi_stats(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_series_stats(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_histogram(uuid,jsonb,numeric[],timestamptz,timestamptz,jsonb,text),
  public.kpi_rep_counts(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_drilldown_value(uuid,text,text,timestamptz,timestamptz,numeric,numeric,jsonb,text,integer,integer) from public, anon, authenticated;
grant execute on function app_private.kpi_members_wh(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
grant execute on function public.kpi_stats(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_series_stats(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_histogram(uuid,jsonb,numeric[],timestamptz,timestamptz,jsonb,text),
  public.kpi_rep_counts(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_drilldown_value(uuid,text,text,timestamptz,timestamptz,numeric,numeric,jsonb,text,integer,integer) to service_role;

-- ===== supabase/migrations/20261215000018_finance_analytics.sql =====
-- Part 16 / migration 18: Finance analytics. Same rules as migrations 14-17: sets of orders per (metric, segment), scoped to the ACTOR, service-role only; nothing reads updated_at.
-- MONEY RULES (OD-55..60, defaults pending owner confirmation):
--   order value        orders.order_amount (what was entered on the order)                 visible to roles that may see amounts (administrator, sales_operations, sales, finance)
--   confirmed receipt  the amount on the in-force payment confirmation record, in ITS OWN currency   visible to administrator and finance only (as payment_confirmations_api already enforces)
--   receipts ledger    public.payments (partial receipts; reversal rows subtract)                      administrator and finance only
--   outstanding balance  delivered, not yet payment-confirmed order: order value - net ledger receipts in the order's currency (never below 0).
--                      Unsupported when the ledger holds another currency or a negative net: listed, never summed. A CONFIRMED order is settled by Finance's confirmation: a smaller receipt is a
--                      variance to explain, never a collectible balance (no partial-settlement rule is approved).
--   Missing amounts are counted, never zero; a recorded 0 is a genuine zero. Currencies are never added together. Totals state their coverage.
--   Reversals: a receipt exists only while the latest valid confirmation event is not reversed, AS OF the cutoff; repeated confirmations count once (the latest record in force).
-- Also closes two permission gaps found while reviewing: money-valued sets from Part 14 (order_value) and this part are only released by kpi_members_all to roles allowed to see them,
-- and kpi_money (Part 13) now reads the confirmation record as of the cutoff and releases confirmed amounts to administrator and finance only.

create or replace function app_private.kpi_fin_rows(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (order_id uuid, order_number text, delivered_at timestamptz, verified_at timestamptz, paid_at timestamptz, cancelled_at timestamptz, order_amount numeric, order_ccy text,
  rec_amount numeric, rec_ccy text, has_record boolean, reversed_now boolean, ledger_same numeric, ledger_other boolean, pay_target bigint, pay_warning bigint, pay_elapsed bigint, clock timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  v_clock timestamptz := case when p_mode = 'current' then now() else p_to end;
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.*, o.order_amount as amt, o.currency::text as occy
    from app_private.kpi_facts(p_actor, c) x join public.orders o on o.id = x.order_id
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  )
  select a.order_id, a.order_number, a.delivered_at, a.verified_at, a.paid_at, a.cancelled_at, a.amt, a.occy,
    rc.amount, rc.currency::text, (rc.order_id is not null),
    (a.paid_at is null and exists (select 1 from public.order_stage_events e where e.order_id = a.order_id and e.event_type = 'payment_reversed' and e.recorded_at < c)),
    coalesce(l.net_same, 0), coalesce(l.other, false), sn.target_seconds, sn.warning_seconds,
    case when sn.id is not null then app_private.sla_elapsed(sn.calendar_id, sn.calendar_mode, sn.entered_at, least(c, now())) end, v_clock
  from a
  left join lateral (select pc.order_id, pc.amount, pc.currency from public.payment_confirmations pc where pc.order_id = a.order_id and pc.action = 'confirmed' and pc.at < c order by pc.at desc, pc.id desc limit 1) rc on a.paid_at is not null
  left join lateral (select sum(case when p.currency = a.occy then case p.kind when 'receipt' then p.amount else - p.amount end end) as net_same, coalesce(bool_or(p.currency <> a.occy), false) as other
                     from public.payments p where p.order_id = a.order_id and p.received_at < c) l on true
  left join lateral (select s.* from public.order_stage_snapshots s where s.order_id = a.order_id and s.stage = 'delivery_to_payment' and s.entered_at < c and (s.exited_at is null or s.exited_at >= c) order by s.entered_at desc limit 1) sn
    on a.paid_at is null and a.delivered_at is not null;
end $$;

create or replace function app_private.kpi_members_fin(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
begin
  return query
  with r as materialized (select * from app_private.kpi_fin_rows(p_actor, p_from, p_to, p_filters, p_mode)),
  f as (select * from r where r.cancelled_at is null),
  d as (select * from f where f.delivered_at >= p_from and f.delivered_at < p_to),
  pend as (select f.*, case when f.clock >= f.delivered_at then extract(epoch from f.clock - f.delivered_at) end as age,
                  app_private.sla_classify(f.pay_target, f.pay_warning, f.pay_elapsed, false) as cls from f where f.delivered_at is not null and f.paid_at is null),
  conf as (select * from f where f.paid_at >= p_from and f.paid_at < p_to)
  select 'fin_status', case when d.paid_at is not null then 'confirmed' when d.reversed_now then 'reversed' when d.verified_at is not null then 'pending_verified' else 'pending_unverified' end, d.order_id, d.order_number, null::numeric, d.delivered_at from d
  union all select 'fin_confirmed', 'orders', x.order_id, x.order_number, null, x.paid_at from conf x
  union all select 'fin_confirmed', case when x.verified_at is null then 'verification_pending' else 'verification_confirmed' end, x.order_id, x.order_number, null, x.paid_at from conf x
  union all select 'fin_pending', 'orders', p.order_id, p.order_number, p.age, p.delivered_at from pend p
  union all select 'fin_pending', case when p.verified_at is null then 'verification_pending' else 'verification_confirmed' end, p.order_id, p.order_number, p.age, p.delivered_at from pend p
  union all select 'fin_pending', 'with_target', p.order_id, p.order_number, p.age, p.delivered_at from pend p where p.cls <> 'unavailable'
  union all select 'fin_pending', 'approaching', p.order_id, p.order_number, p.age, p.delivered_at from pend p where p.cls = 'approaching'
  union all select 'fin_pending', 'overdue', p.order_id, p.order_number, p.age, p.delivered_at from pend p where p.cls = 'breached'
  union all select 'fin_value', case when d.order_amount is null then 'missing' else 'recorded' end, d.order_id, d.order_number, d.order_amount, d.delivered_at from d
  union all select 'fin_receipt', case when x.rec_amount is null then 'missing' else 'recorded' end, x.order_id, x.order_number, x.rec_amount, x.paid_at from conf x
  union all select 'fin_receipt', 'currency_mismatch', x.order_id, x.order_number, x.rec_amount, x.paid_at from conf x where x.rec_amount is not null and x.rec_ccy <> x.order_ccy
  union all select 'fin_receipt', 'variance', x.order_id, x.order_number, x.rec_amount - x.order_amount, x.paid_at from conf x where x.rec_amount is not null and x.order_amount is not null and x.rec_ccy = x.order_ccy and x.rec_amount <> x.order_amount
  union all select 'fin_balance', case when p.order_amount is null then 'missing' when p.ledger_other or p.ledger_same < 0 then 'unsupported' else 'recorded' end, p.order_id, p.order_number,
      case when p.order_amount is not null and not p.ledger_other and p.ledger_same >= 0 then greatest(p.order_amount - p.ledger_same, 0) end, p.delivered_at from pend p
  union all select 'fin_balance', 'overpaid', p.order_id, p.order_number, p.ledger_same - p.order_amount, p.delivered_at from pend p where p.order_amount is not null and not p.ledger_other and p.ledger_same > p.order_amount
  union all select 'fin_ledger', 'orders', x.order_id, x.order_number, null, (select max(p.received_at) from public.payments p where p.order_id = x.order_id and p.received_at >= p_from and p.received_at < p_to and p.received_at < c)
    from f x where exists (select 1 from public.payments p where p.order_id = x.order_id and p.received_at >= p_from and p.received_at < p_to and p.received_at < c);
end $$;

-- The single choke point: money-valued sets are released only to the roles that may see them. Everything (segments, drill-downs, series, stats, histograms) reads this function.
create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_role text := coalesce(app_private.role_of(p_actor), '');
begin
  return query
  select u.* from (
    select * from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode)
    union all select * from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode)
    union all select * from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode)
    union all select * from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode)
    union all select * from app_private.kpi_members_fin(p_actor, p_from, p_to, p_filters, p_mode)) u
  where case when u.metric in ('order_value', 'fin_value') then app_private.can_see_amount(v_role)
             when u.metric in ('fin_receipt', 'fin_balance', 'fin_ledger') then v_role in ('administrator', 'finance') else true end;
end $$;

-- Totals per currency, from the same per-order rows as the sets (so a total always reconciles to its listed orders). NULL blocks are not visible to the caller's role.
create or replace function public.kpi_finance_money(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_role text; v_value boolean; v_rec boolean; r jsonb; c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  v_value := app_private.can_see_amount(v_role); v_rec := v_role in ('administrator', 'finance');
  if not v_value then return jsonb_build_object('order_value_visible', false, 'receipts_visible', false, 'currencies', '[]'::jsonb); end if;
  with rows_ as materialized (select * from app_private.kpi_fin_rows(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)),
  f as (select * from rows_ where cancelled_at is null),
  ov as (select order_ccy as ccy, sum(order_amount) as total, count(order_amount)::int as n from f where delivered_at >= p_from and delivered_at < p_to group by order_ccy),
  pv as (select order_ccy as ccy, sum(order_amount) as total, count(order_amount)::int as n from f where delivered_at is not null and paid_at is null group by order_ccy),
  rc as (select rec_ccy as ccy, sum(rec_amount) as total, count(rec_amount)::int as n from f where v_rec and paid_at >= p_from and paid_at < p_to and rec_amount is not null group by rec_ccy),
  bl as (select order_ccy as ccy, sum(greatest(order_amount - ledger_same, 0)) as total, count(*)::int as n, count(*) filter (where ledger_same > order_amount)::int as overpaid
         from f where v_rec and delivered_at is not null and paid_at is null and order_amount is not null and not ledger_other and ledger_same >= 0 group by order_ccy),
  lg as (select p.currency::text as ccy, sum(case p.kind when 'receipt' then p.amount else - p.amount end) as total, count(distinct p.order_id)::int as n
         from public.payments p join f on f.order_id = p.order_id where v_rec and p.received_at >= p_from and p.received_at < p_to and p.received_at < c group by p.currency),
  cc as (select ccy from ov union select ccy from pv union select ccy from rc union select ccy from bl union select ccy from lg)
  select jsonb_build_object('order_value_visible', true, 'receipts_visible', v_rec, 'payment_sla_configured', exists (select 1 from public.sla_settings where active and stage = 'delivery_to_payment'),
    'currencies', coalesce(jsonb_agg(jsonb_build_object('currency', cc.ccy,
      'order_value', (select jsonb_build_object('total', ov.total, 'n', ov.n) from ov where ov.ccy = cc.ccy), 'pending_value', (select jsonb_build_object('total', pv.total, 'n', pv.n) from pv where pv.ccy = cc.ccy),
      'receipts', (select jsonb_build_object('total', rc.total, 'n', rc.n) from rc where rc.ccy = cc.ccy), 'balance', (select jsonb_build_object('total', bl.total, 'n', bl.n, 'overpaid', bl.overpaid) from bl where bl.ccy = cc.ccy),
      'ledger', (select jsonb_build_object('total', lg.total, 'n', lg.n) from lg where lg.ccy = cc.ccy)) order by cc.ccy), '[]'::jsonb)) into r
  from cc;
  return coalesce(r, jsonb_build_object('order_value_visible', true, 'receipts_visible', v_rec, 'payment_sla_configured', false, 'currencies', '[]'::jsonb));
end $$;

-- Collections per bucket: confirmed receipts (by confirmation time, in-force record, own currency) and ledger receipts (by received_at, net of reversals). Administrator and finance only.
create or replace function public.kpi_collections_series(p_actor uuid, p_bucket text, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_role text; v_axis jsonb; v_rows jsonb; v_first date; v_last date; v_step interval; v_n int; c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_bucket not in ('day','week','month') then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  v_first := app_private.kpi_bucket(p_from at time zone tz, p_bucket); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, p_bucket);
  v_step := case p_bucket when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
  select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step); if v_n > 400 then raise exception 'validation: % buckets is too many (max 400)', v_n using errcode = 'SO004'; end if;
  select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) into v_axis from generate_series(v_first::timestamp, v_last::timestamp, v_step) g;
  if v_role not in ('administrator', 'finance') then return jsonb_build_object('receipts_visible', false, 'axis', v_axis, 'rows', '[]'::jsonb); end if;
  with rows_ as materialized (select * from app_private.kpi_fin_rows(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)), f as (select * from rows_ where cancelled_at is null),
  conf as (select app_private.kpi_bucket(f.paid_at at time zone tz, p_bucket) as bk, f.rec_ccy as ccy, sum(f.rec_amount) as total, count(f.rec_amount)::int as n_recorded, count(*) filter (where f.rec_amount is null)::int as n_missing
           from f where f.paid_at >= p_from and f.paid_at < p_to group by 1, 2),
  led as (select app_private.kpi_bucket(p.received_at at time zone tz, p_bucket) as bk, p.currency::text as ccy, sum(case p.kind when 'receipt' then p.amount else - p.amount end) as total, count(distinct p.order_id)::int as n
          from public.payments p join f on f.order_id = p.order_id where p.received_at >= p_from and p.received_at < p_to and p.received_at < c group by 1, 2)
  select coalesce(jsonb_agg(x.j), '[]'::jsonb) into v_rows from (
    select jsonb_build_object('kind', 'confirmed', 'bucket', to_char(bk, 'YYYY-MM-DD'), 'currency', ccy, 'total', total, 'n_recorded', n_recorded, 'n_missing', n_missing) as j from conf
    union all select jsonb_build_object('kind', 'ledger', 'bucket', to_char(bk, 'YYYY-MM-DD'), 'currency', ccy, 'total', total, 'n_recorded', n, 'n_missing', 0) from led) x;
  return jsonb_build_object('receipts_visible', true, 'axis', v_axis, 'rows', v_rows);
end $$;

-- Part 13's dashboard panel: same shape as before, now (a) as of the cutoff, (b) confirmed amounts for administrator and finance only.
create or replace function public.kpi_money(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_role text; v_rec boolean; r jsonb;
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if not app_private.can_see_amount(v_role) then return jsonb_build_object('visible', false, 'receipts_visible', false, 'currencies', '[]'::jsonb); end if; v_rec := v_role in ('administrator', 'finance');
  with rows_ as materialized (select * from app_private.kpi_fin_rows(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)), f as (select * from rows_ where cancelled_at is null),
  conf as (select rec_ccy as cur, sum(rec_amount) as total, count(rec_amount)::int as n from f where v_rec and delivered_at >= p_from and delivered_at < p_to and paid_at is not null and rec_amount is not null group by rec_ccy),
  pen as (select order_ccy as cur, sum(order_amount) as total, count(order_amount)::int as n from f where delivered_at >= p_from and delivered_at < p_to and delivered_at is not null and paid_at is null and order_amount is not null group by order_ccy),
  cc as (select cur from conf union select cur from pen)
  select jsonb_build_object('visible', true, 'receipts_visible', v_rec,
    'currencies', coalesce((select jsonb_agg(jsonb_build_object('currency', cc.cur, 'confirmed_amount', coalesce(conf.total, 0), 'confirmed_with_amount', coalesce(conf.n, 0), 'pending_amount', coalesce(pen.total, 0), 'pending_with_amount', coalesce(pen.n, 0)) order by cc.cur)
                            from cc left join conf on conf.cur = cc.cur left join pen on pen.cur = cc.cur), '[]'::jsonb),
    'confirmed_without_amount', case when v_rec then (select count(*) from f where delivered_at >= p_from and delivered_at < p_to and paid_at is not null and rec_amount is null) end,
    'pending_without_amount', (select count(*) from f where delivered_at >= p_from and delivered_at < p_to and delivered_at is not null and paid_at is null and order_amount is null)) into r;
  return r;
end $$;

revoke all on function app_private.kpi_fin_rows(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_members_fin(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
revoke all on function public.kpi_finance_money(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_collections_series(uuid,text,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function app_private.kpi_fin_rows(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_members_fin(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
grant execute on function public.kpi_finance_money(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_collections_series(uuid,text,timestamptz,timestamptz,jsonb,text) to service_role;

-- ===== supabase/migrations/20261215000019_efficiency_analytics.sql =====
-- Part 17 / migration 19: end-to-end operational efficiency. Same engine rules as migrations 14-18: sets of orders per (metric, segment), scoped to the ACTOR, service-role only.
-- The five stages (completed durations reuse the Part 12/15 sets; this migration adds what they lack):
--   s1 warehouse receipt -> preparation start        wh_wait            (waiting)
--   s2 preparation start -> ready for collection     avg_preparation    (active; split into start -> prep completed = active and completed -> ready = hand-off wait ONLY when preparation_completed exists)
--   s3 ready -> delivered                            avg_delivery       (waiting for the customer; ready -> handover and handover -> delivery recorded shown only when a handover exists)
--   s4 delivered -> internal verification            avg_verification   (waiting)      s5 delivered -> payment confirmation   avg_payment   (waiting)      s4 and s5 OVERLAP.
-- New sets:
--   ee_open/s1..s5      position at the cutoff, value = age in the stage (a reopened verification/payment stage restarts its clock at the reversal)
--   ee_target/s*, ee_delayed/s*   open stages that have an SLA target (snapshot taken at entry) / are past it   -> unavailable (not zero) when there is no target
--   ee_within/s*, ee_outside/s*   stages completed in the period against the target that applied at entry (value = elapsed)
--   ee_prep_active, ee_prep_lag, ee_ready_handover, ee_handover_delivery   sub-intervals, valid/invalid/missing like every pair
--   ee_cohort   MATCHED cohort: orders that completed in the period with receipt, start, ready, delivery, verification and payment all present and in order.
--               segments s1..s5, cycle (receipt -> completion), post (delivery -> completion = elapsed time of the overlapping s4/s5), post_ver / post_pay / post_tie
--               (post time attributed to whichever confirmation finished LAST: the overlap-safe, additive attribution), orders, excluded (completed but not matchable)
--   identity per matched order: cycle = s1 + s2 + s3 + post.  s4 + s5 is NEVER added: it double counts the overlap.

create or replace function app_private.kpi_members_ee(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  v_clock timestamptz := case when p_mode = 'current' then now() else p_to end;
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.* from app_private.kpi_facts(p_actor, c) x
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (
    select a.*,
      greatest(a.delivered_at, (select max(e.recorded_at) from public.order_stage_events e where e.order_id = a.order_id and e.event_type = 'delivery_verification_reversed' and e.recorded_at < c)) as ver_entry,
      greatest(a.delivered_at, (select max(e.recorded_at) from public.order_stage_events e where e.order_id = a.order_id and e.event_type = 'payment_reversed' and e.recorded_at < c)) as pay_entry
    from a where a.cancelled_at is null),
  s as (   -- stage snapshots: the interval that is open at the cutoff, and the ones completed in the period, mapped to s1..s5
    select f.order_id, f.order_number, m.k, n.entered_at, n.exited_at, n.outcome, n.target_seconds, n.warning_seconds, n.calendar_id, n.calendar_mode
    from f join public.order_stage_snapshots n on n.order_id = f.order_id
    join (values ('preparation_start','s1'),('preparation_completion','s2'),('ready_to_delivery','s3'),('delivery_to_verification','s4'),('delivery_to_payment','s5')) m(stage, k) on m.stage = n.stage),
  so as (select distinct on (s.order_id, s.k) s.*, app_private.sla_elapsed(s.calendar_id, s.calendar_mode, s.entered_at, least(c, now())) as el from s
         where s.entered_at < c and (s.exited_at is null or s.exited_at >= c) order by s.order_id, s.k, s.entered_at desc),
  sc as (select s.*, app_private.sla_elapsed(s.calendar_id, s.calendar_mode, s.entered_at, s.exited_at) as el from s where s.outcome = 'completed' and s.exited_at >= p_from and s.exited_at < p_to and s.exited_at < c and s.target_seconds is not null),
  op as (   -- open at the cutoff, one stage per order and chain position
    select f.order_id, f.order_number, 's1' as k, f.wh_received_at as entered from f where f.wh_received_at is not null and f.prep_start_at is null and f.ready_at is null and f.delivered_at is null
    union all select f.order_id, f.order_number, 's2', f.prep_start_at from f where f.prep_start_at is not null and f.ready_at is null and f.delivered_at is null
    union all select f.order_id, f.order_number, 's3', f.ready_at from f where f.ready_at is not null and f.delivered_at is null
    union all select f.order_id, f.order_number, 's4', f.ver_entry from f where f.delivered_at is not null and f.verified_at is null
    union all select f.order_id, f.order_number, 's5', f.pay_entry from f where f.delivered_at is not null and f.paid_at is null),
  co as (   -- completed in the period
    select f.*, (f.wh_received_at is not null and f.prep_start_at is not null and f.ready_at is not null and f.wh_received_at <= f.prep_start_at and f.prep_start_at <= f.ready_at and f.ready_at <= f.delivered_at
                 and f.delivered_at <= f.verified_at and f.delivered_at <= f.paid_at) as matched
    from f where f.completed_at >= p_from and f.completed_at < p_to)
  select 'ee_open', op.k, op.order_id, op.order_number, case when v_clock >= op.entered then extract(epoch from v_clock - op.entered) end, op.entered from op where op.entered < p_to
  union all select 'ee_target', so.k, so.order_id, so.order_number, null::numeric, so.entered_at from so where so.exited_at is null and so.target_seconds is not null
  union all select 'ee_delayed', so.k, so.order_id, so.order_number, extract(epoch from v_clock - so.entered_at), so.entered_at from so where so.exited_at is null and app_private.sla_classify(so.target_seconds, so.warning_seconds, so.el, false) = 'breached'
  union all select 'ee_within', sc.k, sc.order_id, sc.order_number, sc.el, sc.exited_at from sc where sc.el <= sc.target_seconds
  union all select 'ee_outside', sc.k, sc.order_id, sc.order_number, sc.el, sc.exited_at from sc where sc.el > sc.target_seconds
  union all select 'ee_prep_active', case when f.prep_start_at is null then 'missing' when f.prep_done_at < f.prep_start_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
      case when f.prep_start_at is not null and f.prep_done_at >= f.prep_start_at then extract(epoch from f.prep_done_at - f.prep_start_at) end, f.prep_done_at from f where f.prep_done_at >= p_from and f.prep_done_at < p_to
  union all select 'ee_prep_lag', case when f.prep_done_at is null then 'missing' when f.ready_at < f.prep_done_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
      case when f.prep_done_at is not null and f.ready_at >= f.prep_done_at then extract(epoch from f.ready_at - f.prep_done_at) end, f.ready_at from f where f.ready_at >= p_from and f.ready_at < p_to
  union all select 'ee_ready_handover', case when f.ready_at is null then 'missing' when f.handover_at < f.ready_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
      case when f.ready_at is not null and f.handover_at >= f.ready_at then extract(epoch from f.handover_at - f.ready_at) end, f.handover_at from f where f.handover_at >= p_from and f.handover_at < p_to
  union all select 'ee_handover_delivery', case when f.handover_at is null then 'missing' when f.delivered_at < f.handover_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
      case when f.handover_at is not null and f.delivered_at >= f.handover_at then extract(epoch from f.delivered_at - f.handover_at) end, f.delivered_at from f where f.delivered_at >= p_from and f.delivered_at < p_to and f.handover_at is not null
  union all select 'ee_cohort', 'orders', co.order_id, co.order_number, extract(epoch from co.completed_at - co.wh_received_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 'excluded', co.order_id, co.order_number, null, co.completed_at from co where not co.matched
  union all select 'ee_cohort', 's1', co.order_id, co.order_number, extract(epoch from co.prep_start_at - co.wh_received_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 's2', co.order_id, co.order_number, extract(epoch from co.ready_at - co.prep_start_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 's3', co.order_id, co.order_number, extract(epoch from co.delivered_at - co.ready_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 's4', co.order_id, co.order_number, extract(epoch from co.verified_at - co.delivered_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 's5', co.order_id, co.order_number, extract(epoch from co.paid_at - co.delivered_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 'cycle', co.order_id, co.order_number, extract(epoch from co.completed_at - co.wh_received_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 'post', co.order_id, co.order_number, extract(epoch from co.completed_at - co.delivered_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', case when co.verified_at > co.paid_at then 'post_ver' when co.paid_at > co.verified_at then 'post_pay' else 'post_tie' end, co.order_id, co.order_number, extract(epoch from co.completed_at - co.delivered_at), co.completed_at from co where co.matched;
end $$;

-- Which family computes a metric. Calls that need one metric compute only its family (a drill-down used to recompute every family).
create or replace function app_private.kpi_metric_group(p_metric text) returns text language sql immutable as $$
  select case
    when p_metric in ('received','delivered','pending','delivery_completion','delivery_confirmation','payment_confirmation','completed','on_time_delivery','avg_preparation','avg_delivery','avg_verification','avg_payment','avg_cycle','avg_processing','avg_waiting','delayed','completed_late') then 'base'
    when p_metric in ('cancelled','verification_events','payment_events','trend_delivery_rate','trend_payment_rate','ops') then 'ext'
    when p_metric in ('submitted','order_value','sub_to_wh') then 'sales'
    when p_metric like 'wh\_%' then 'wh' when p_metric like 'fin\_%' then 'fin' when p_metric like 'ee\_%' then 'ee'
    else 'all' end
$$;

-- p_metrics NULL = every family. Money-valued sets are released only to roles allowed to see them, whichever family or function asks.
create or replace function app_private.kpi_members_for(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text, p_metrics text[])
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_role text := coalesce(app_private.role_of(p_actor), '');
  g text[] := case when p_metrics is null then array['base','ext','sales','wh','fin','ee'] else (select array_agg(distinct app_private.kpi_metric_group(x)) from unnest(p_metrics) x) end;
  v_all boolean := p_metrics is null or 'all' = any (case when p_metrics is null then array['base'] else (select array_agg(app_private.kpi_metric_group(x)) from unnest(p_metrics) x) end);
  v_amt boolean := app_private.can_see_amount(v_role); v_rec boolean := v_role in ('administrator', 'finance');
begin
  if v_all then g := array['base','ext','sales','wh','fin','ee']; end if;
  if 'base' = any (g) then return query select u.* from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'ext' = any (g) then return query select u.* from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'sales' = any (g) then return query select u.* from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics)) and (u.metric <> 'order_value' or v_amt); end if;
  if 'wh' = any (g) then return query select u.* from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'fin' = any (g) then return query select u.* from app_private.kpi_members_fin(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics))
      and case when u.metric = 'fin_value' then v_amt when u.metric in ('fin_receipt', 'fin_balance', 'fin_ledger') then v_rec else true end; end if;
  if 'ee' = any (g) then return query select u.* from app_private.kpi_members_ee(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
end $$;

create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$ select * from app_private.kpi_members_for(p_actor, p_from, p_to, p_filters, p_mode, null) $$;

revoke all on function app_private.kpi_members_ee(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function app_private.kpi_members_ee(uuid,timestamptz,timestamptz,jsonb,text) to service_role;

-- Calls that need particular metrics compute only those families (same results; see kpi_members_for).
create or replace function public.kpi_drilldown(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof',
  p_limit integer default 50, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, array[p_metric]) k where k.metric = p_metric and k.segment = p_segment order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function public.kpi_drilldown_window(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_at_from timestamptz, p_at_to timestamptz,
  p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  if p_at_from is null or p_at_to is null or p_at_to <= p_at_from then raise exception 'validation: bucket must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, array[p_metric]) k
    where k.metric = p_metric and k.segment = p_segment and k.at >= p_at_from and k.at < p_at_to order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function public.kpi_drilldown_value(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_v_from numeric, p_v_to numeric,
  p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  if p_v_from is null or (p_v_to is not null and p_v_to <= p_v_from) then raise exception 'validation: value window must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, array[p_metric]) k
    where k.metric = p_metric and k.segment = p_segment and k.value_seconds >= p_v_from and (p_v_to is null or k.value_seconds < p_v_to) order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.value_seconds desc nulls last, t.order_number)
                   from (select * from s order by value_seconds desc nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function public.kpi_stats(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 30 then raise exception 'validation: specs must be a non-empty array (max 30)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x))),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       d as (select distinct on (sp.key, m.order_id) sp.key, m.order_id, m.value_seconds from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id),
       s as (select key, count(*)::int as n, count(value_seconds)::int as measured, min(value_seconds) as mn, avg(value_seconds) as av, max(value_seconds) as mx,
                    percentile_cont(0.5) within group (order by value_seconds) as p50, sum(value_seconds) as sm from d group by key)
  select jsonb_object_agg(sp.key, jsonb_build_object('n', coalesce(s.n, 0), 'measured', coalesce(s.measured, 0), 'min', s.mn, 'avg', s.av, 'median', s.p50, 'max', s.mx, 'sum', s.sm)) into r
  from sp left join s on s.key = sp.key;
  return coalesce(r, '{}'::jsonb);
end $$;

create or replace function public.kpi_histogram(p_actor uuid, p_specs jsonb, p_edges numeric[], p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; i int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_edges is null or cardinality(p_edges) not between 2 and 20 then raise exception 'validation: 2 to 20 bin edges are required' using errcode = 'SO004'; end if;
  for i in 2..cardinality(p_edges) loop if p_edges[i] <= p_edges[i - 1] then raise exception 'validation: bin edges must be strictly increasing' using errcode = 'SO004'; end if; end loop;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 10 then raise exception 'validation: specs must be a non-empty array (max 10)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x))),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       d as (select distinct on (sp.key, m.order_id) sp.key, m.order_id, m.value_seconds as v from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id),
       bins as (select sp.key, g.i, p_edges[g.i] as lo, case when g.i < cardinality(p_edges) then p_edges[g.i + 1] end as hi from sp cross join generate_series(1, cardinality(p_edges)) g(i)),
       cnt as (select b.key, b.i, b.lo, b.hi, (select count(*) from d where d.key = b.key and d.v >= b.lo and (b.hi is null or d.v < b.hi))::int as n from bins b)
  select jsonb_object_agg(k.key, jsonb_build_object(
      'bins', (select jsonb_agg(jsonb_build_object('from', c.lo, 'to', c.hi, 'n', c.n) order by c.i) from cnt c where c.key = k.key),
      'below', (select count(*) from d where d.key = k.key and d.v < p_edges[1])::int,
      'without_value', (select count(*) from d where d.key = k.key and d.v is null)::int,
      'total', (select count(*) from d where d.key = k.key)::int)) into r
  from (select distinct key from sp) k;
  return coalesce(r, '{}'::jsonb);
end $$;

create or replace function public.kpi_series(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 30 then raise exception 'validation: specs must be a non-empty array (max 30)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'segment', r.segment, 'n', r.n)), '[]'::jsonb) into v_rows from (
    with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x)) k where k.at >= p_from and k.at < p_to),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segments text[], bucket text))
    select sp.key, app_private.kpi_bucket(m.at at time zone tz, sp.bucket) as bk, m.segment, count(distinct m.order_id)::int as n
    from sp join m on m.metric = sp.metric and m.segment = any (sp.segments) group by 1, 2, 3) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

create or replace function public.kpi_series_stats(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 20 then raise exception 'validation: specs must be a non-empty array (max 20)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'n', r.n, 'measured', r.measured, 'avg', r.av, 'max', r.mx)), '[]'::jsonb) into v_rows from (
    with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x)) k where k.at >= p_from and k.at < p_to),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text, bucket text)),
         d as (select distinct on (sp.key, m.order_id) sp.key, sp.bucket, m.order_id, m.value_seconds, m.at from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id, m.at desc)
    select d.key, app_private.kpi_bucket(d.at at time zone tz, d.bucket) as bk, count(*)::int as n, count(d.value_seconds)::int as measured, avg(d.value_seconds) as av, max(d.value_seconds) as mx from d group by 1, 2) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

create or replace function public.kpi_rep_counts(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 20 then raise exception 'validation: specs must be a non-empty array (max 20)' using errcode = 'SO004'; end if;
  with m as materialized (select k.metric, k.segment, k.order_id, o.sales_representative_id as rep from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x)) k join public.orders o on o.id = k.order_id),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       g as (select m.rep, sp.key, count(distinct m.order_id)::int as n from sp join m on m.metric = sp.metric and m.segment = sp.segment group by m.rep, sp.key)
  select coalesce(jsonb_agg(jsonb_build_object('rep_id', g.rep, 'name', coalesce(sr.name, 'Unassigned'), 'key', g.key, 'n', g.n) order by sr.name, g.key), '[]'::jsonb) into r from g left join public.sales_representatives sr on sr.id = g.rep;
  return r;
end $$;

create or replace function public.kpi_rep_series(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_reps uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 10 then raise exception 'validation: specs must be a non-empty array (max 10)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if p_reps is not null and cardinality(p_reps) > 12 then raise exception 'validation: at most 12 representatives can be compared' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'rep_id', r.rep, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'segment', r.segment, 'n', r.n)), '[]'::jsonb) into v_rows from (
    with m as materialized (select k.*, o.sales_representative_id as rep from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x)) k join public.orders o on o.id = k.order_id
                            where k.at >= p_from and k.at < p_to and (p_reps is null or o.sales_representative_id = any (p_reps))),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segments text[], bucket text))
    select sp.key, m.rep, app_private.kpi_bucket(m.at at time zone tz, sp.bucket) as bk, m.segment, count(distinct m.order_id)::int as n
    from sp join m on m.metric = sp.metric and m.segment = any (sp.segments) group by 1, 2, 3, 4) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

create or replace function public.kpi_sales_by_rep(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_visible boolean; r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  v_visible := app_private.can_see_amount(app_private.role_of(p_actor));
  with m as materialized (
    select k.metric, k.segment, k.order_id, k.value_seconds, o.sales_representative_id as rep, o.currency
    from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, array['submitted','delivered','pending','completed','cancelled','delayed','delivery_completion','avg_processing','avg_cycle','sub_to_wh','order_value']) k join public.orders o on o.id = k.order_id
    where (k.metric, k.segment) in (('submitted','orders'),('delivered','orders'),('pending','orders'),('completed','orders'),('cancelled','orders'),('delayed','orders'),
      ('delivery_completion','denominator'),('delivery_completion','numerator'),('avg_processing','valid_pairs'),('avg_cycle','valid_pairs'),('sub_to_wh','valid_pairs'),('sub_to_wh','invalid_pairs'),
      ('order_value','recorded'),('order_value','missing'))),
  agg as (
    select m.rep,
      count(distinct order_id) filter (where metric = 'submitted')::int as submitted, count(distinct order_id) filter (where metric = 'delivered')::int as delivered,
      count(distinct order_id) filter (where metric = 'pending')::int as pending, count(distinct order_id) filter (where metric = 'completed')::int as completed,
      count(distinct order_id) filter (where metric = 'cancelled')::int as cancelled, count(distinct order_id) filter (where metric = 'delayed')::int as delayed,
      count(distinct order_id) filter (where metric = 'delivery_completion' and segment = 'denominator')::int as cohort,
      count(distinct order_id) filter (where metric = 'delivery_completion' and segment = 'numerator')::int as cohort_delivered,
      avg(value_seconds) filter (where metric = 'avg_processing') as processing_avg, count(value_seconds) filter (where metric = 'avg_processing')::int as processing_n,
      avg(value_seconds) filter (where metric = 'avg_cycle') as cycle_avg, count(value_seconds) filter (where metric = 'avg_cycle')::int as cycle_n,
      avg(value_seconds) filter (where metric = 'sub_to_wh' and segment = 'valid_pairs') as sub_wh_avg, count(value_seconds) filter (where metric = 'sub_to_wh' and segment = 'valid_pairs')::int as sub_wh_n,
      count(distinct order_id) filter (where metric = 'sub_to_wh' and segment = 'invalid_pairs')::int as sub_wh_invalid,
      count(distinct order_id) filter (where metric = 'order_value')::int as value_orders, count(distinct order_id) filter (where metric = 'order_value' and segment = 'recorded')::int as value_recorded
    from m group by m.rep),
  money as (
    select x.rep, jsonb_agg(jsonb_build_object('currency', x.currency, 'total', x.total, 'n', x.n) order by x.currency) as cur
    from (select rep, currency, sum(value_seconds) as total, count(distinct order_id)::int as n from m where metric = 'order_value' and segment = 'recorded' group by rep, currency) x group by x.rep)
  select jsonb_agg(jsonb_build_object('rep_id', a.rep, 'name', coalesce(sr.name, 'Unassigned'), 'submitted', a.submitted, 'delivered', a.delivered, 'pending', a.pending, 'completed', a.completed, 'cancelled', a.cancelled, 'delayed', a.delayed,
      'cohort', a.cohort, 'cohort_delivered', a.cohort_delivered, 'processing_avg', a.processing_avg, 'processing_n', a.processing_n, 'cycle_avg', a.cycle_avg, 'cycle_n', a.cycle_n,
      'sub_wh_avg', a.sub_wh_avg, 'sub_wh_n', a.sub_wh_n, 'sub_wh_invalid', a.sub_wh_invalid, 'value_orders', case when v_visible then a.value_orders end, 'value_recorded', case when v_visible then a.value_recorded end,
      'value', case when v_visible then coalesce(mo.cur, '[]'::jsonb) end) order by a.submitted desc, sr.name) into r
  from agg a left join public.sales_representatives sr on sr.id = a.rep left join money mo on mo.rep is not distinct from a.rep;
  return jsonb_build_object('rows', coalesce(r, '[]'::jsonb), 'money_visible', v_visible);
end $$;

revoke all on function app_private.kpi_metric_group(text), app_private.kpi_members_for(uuid,timestamptz,timestamptz,jsonb,text,text[]) from public, anon, authenticated;
grant execute on function app_private.kpi_metric_group(text), app_private.kpi_members_for(uuid,timestamptz,timestamptz,jsonb,text,text[]) to service_role;

-- ===== supabase/migrations/20261215000020_bottleneck_analytics.sql =====
-- Part 18 / migration 20: bottlenecks and delay analysis. Same engine rules as migrations 14-19: sets of orders per (metric, segment), scoped to the ACTOR, service-role only.
-- DEFINITIONS (OD-67..75, defaults pending owner confirmation)
--   delayed order        exactly Part 12's: open at the cutoff and (past its expected collection date with nothing delivered, OR an open SLA stage past its target). bn_delayed/orders = delayed/orders.
--   stage of a delay     registration (before warehouse receipt) | s1 receipt->start | s2 start->ready | s3 ready->delivered | s4 waiting for verification | s5 waiting for payment.
--                        Past-the-date delays sit in the stage the order is in; SLA delays sit in the stage whose target was exceeded. An order can sit in more than one stage/department (s4 and s5 overlap):
--                        rows are NOT additive across stages or departments; the order total is separate.
--   department           the order's responsible department AT THE TIME the stage began (department_id of the stage-entering event), 'unassigned' when none was recorded. Never today's department.
--   delay                time past the limit: now - expected date, or elapsed - SLA target (the larger when both apply).
--   delay onset          an order whose expected date fell in the period and which was not delivered at that moment (bn_onset; department/stage as of that moment). Basis of trends and comparisons.
--   repeat delay         an order with two or more DELAY EPISODES. An episode is an undelivered interval that overlaps the time past the expected date: it ends at a delivery, and a reversed delivery
--                        starts a new one (bn_repeat).
--   unusually long wait  an OPEN stage whose age exceeds Q3 + 1.5 x IQR (Tukey fence) of the completed durations of that stage over the 90 days ending at the period end, only when that
--                        baseline has at least 10 completed durations (bo_outlier). Fewer: reported as insufficient evidence, never guessed.
--   stage durations by department  completed stage durations attributed to the department at stage entry (bn_dur: dur:<stage>:<dept>).

create or replace function app_private.kpi_event_dept(p_order uuid, p_type text, p_cutoff timestamptz) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select e.department_id from public.order_stage_events e where e.order_id = p_order and e.event_type = p_type and e.effective_at < p_cutoff
    and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id) order by e.seq desc limit 1
$$;

create or replace function app_private.kpi_delay_episodes(p_order uuid, p_expected timestamptz, p_cutoff timestamptz) returns int
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare n int := 0; delivered boolean := false; s timestamptz := '-infinity'; e record;
begin
  if p_expected is null then return 0; end if;
  for e in select x.event_type, x.effective_at, x.recorded_at from public.order_stage_events x where x.order_id = p_order and x.event_type in ('delivery_recorded', 'delivery_reversed') and x.recorded_at < p_cutoff
           and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = x.id) order by x.seq loop
    if e.event_type = 'delivery_recorded' then
      if not delivered then if greatest(s, p_expected) < least(e.effective_at, p_cutoff) then n := n + 1; end if; delivered := true; end if;
    elsif delivered then delivered := false; s := e.recorded_at;
    end if;
  end loop;
  if not delivered and greatest(s, p_expected) < p_cutoff then n := n + 1; end if;
  return n;
end $$;

create or replace function app_private.kpi_members_bn(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  v_clock timestamptz := case when p_mode = 'current' then now() else p_to end;
  basis text := coalesce(p_filters ->> 'basis', 'received_at');
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if basis not in ('received_at','created_at') then raise exception 'validation: basis must be received_at or created_at' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.*, case when basis = 'created_at' then x.created_at else x.received_at end as b
    from app_private.kpi_facts(p_actor, c) x
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (select * from a where a.cancelled_at is null),
  stg(k, entering, snap) as (values ('registration', 'order_registered', 'registration'), ('s1', 'warehouse_received', 'preparation_start'), ('s2', 'preparation_started', 'preparation_completion'),
                                    ('s3', 'ready_for_collection', 'ready_to_delivery'), ('s4', 'delivery_recorded', 'delivery_to_verification'), ('s5', 'delivery_recorded', 'delivery_to_payment')),
  dl as (select f.* from f where f.b < p_to and f.completed_at is null and ((f.expected_at is not null and f.expected_at < v_clock and f.delivered_at is null) or f.sla_breach)),
  rw as (
    select dl.order_id, dl.order_number, case when dl.ready_at is not null then 's3' when dl.prep_start_at is not null then 's2' when dl.wh_received_at is not null then 's1' else 'registration' end as k,
           extract(epoch from v_clock - dl.expected_at) as delay, dl.expected_at as at from dl where dl.expected_at is not null and dl.expected_at < v_clock and dl.delivered_at is null
    union all
    select dl.order_id, dl.order_number, m.k, greatest(x.el - n.target_seconds, 0)::numeric, n.entered_at
    from dl join public.order_stage_snapshots n on n.order_id = dl.order_id and n.entered_at < c and (n.exited_at is null or n.exited_at >= c) and n.outcome in ('open', 'completed') and n.target_seconds is not null
    join stg m on m.snap = n.stage cross join lateral (select app_private.sla_elapsed(n.calendar_id, n.calendar_mode, n.entered_at, least(c, now())) as el) x where x.el > n.target_seconds),
  ds as (select r.order_id, r.order_number, r.k, max(r.delay) as delay, min(r.at) as at from rw r group by 1, 2, 3),
  dd as (select ds.*, coalesce((select dp.code from public.departments dp where dp.id = app_private.kpi_event_dept(ds.order_id, g.entering, c)), 'unassigned') as dept from ds join stg g on g.k = ds.k),
  oo as (select dd.order_id, dd.order_number, max(dd.delay) as delay, min(dd.at) as at from dd group by 1, 2),
  od as (select dd.order_id, dd.order_number, dd.dept, max(dd.delay) as delay, min(dd.at) as at from dd group by 1, 2, 3),
  dur as (
    select 's1' as k, f.order_id, f.order_number, extract(epoch from f.prep_start_at - f.wh_received_at) as v, f.prep_start_at as at, 'warehouse_received' as entering from f where f.prep_start_at >= p_from and f.prep_start_at < p_to and f.wh_received_at is not null and f.prep_start_at >= f.wh_received_at
    union all select 's2', f.order_id, f.order_number, extract(epoch from f.ready_at - f.prep_start_at), f.ready_at, 'preparation_started' from f where f.ready_at >= p_from and f.ready_at < p_to and f.prep_start_at is not null and f.ready_at >= f.prep_start_at
    union all select 's3', f.order_id, f.order_number, extract(epoch from f.delivered_at - f.ready_at), f.delivered_at, 'ready_for_collection' from f where f.delivered_at >= p_from and f.delivered_at < p_to and f.ready_at is not null and f.delivered_at >= f.ready_at
    union all select 's4', f.order_id, f.order_number, extract(epoch from f.verified_at - f.delivered_at), f.verified_at, 'delivery_recorded' from f where f.verified_at >= p_from and f.verified_at < p_to and f.delivered_at is not null and f.verified_at >= f.delivered_at
    union all select 's5', f.order_id, f.order_number, extract(epoch from f.paid_at - f.delivered_at), f.paid_at, 'delivery_recorded' from f where f.paid_at >= p_from and f.paid_at < p_to and f.delivered_at is not null and f.paid_at >= f.delivered_at),
  ons as (
    select f.order_id, f.order_number, f.expected_at,
      coalesce((select dp.code from public.departments dp where dp.id = (select e.department_id from public.order_stage_events e where e.order_id = f.order_id and e.department_id is not null and e.effective_at <= f.expected_at and e.recorded_at < c
                                                                         and not exists (select 1 from public.order_stage_events k where k.corrects_event_id = e.id) order by e.effective_at desc, e.seq desc limit 1)), 'unassigned') as dept,
      coalesce((select case e.event_type when 'warehouse_received' then 's1' when 'preparation_started' then 's2' when 'preparation_completed' then 's2' when 'ready_for_collection' then 's3' when 'customer_handover' then 's3' else 'registration' end
                from public.order_stage_events e where e.order_id = f.order_id and e.event_type in ('order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover') and e.effective_at <= f.expected_at and e.recorded_at < c
                  and not exists (select 1 from public.order_stage_events k where k.corrects_event_id = e.id) order by e.effective_at desc, e.seq desc limit 1), 'registration') as stage
    from f where f.expected_at >= p_from and f.expected_at < p_to and f.expected_at < v_clock and (f.delivered_at is null or f.delivered_at > f.expected_at)),
  rep as (select f.order_id, f.order_number, f.expected_at, app_private.kpi_delay_episodes(f.order_id, f.expected_at, c) as eps from f where f.expected_at >= p_from and f.expected_at < p_to and f.expected_at < v_clock)
  select 'bn_delayed', 'orders', oo.order_id, oo.order_number, oo.delay, coalesce(oo.at, p_to) from oo
  union all select 'bn_delayed', 'stage:' || dd.k, dd.order_id, dd.order_number, dd.delay, coalesce(dd.at, p_to) from dd
  union all select 'bn_delayed', 'dept:' || od.dept, od.order_id, od.order_number, od.delay, coalesce(od.at, p_to) from od
  union all select 'bn_delayed', 'cell:' || dd.dept || ':' || dd.k, dd.order_id, dd.order_number, dd.delay, coalesce(dd.at, p_to) from dd
  union all select 'bn_dur', 'dur:' || d.k || ':' || coalesce((select dp.code from public.departments dp where dp.id = app_private.kpi_event_dept(d.order_id, d.entering, c)), 'unassigned'), d.order_id, d.order_number, d.v, d.at from dur d
  union all select 'bn_onset', 'orders', o.order_id, o.order_number, null::numeric, o.expected_at from ons o
  union all select 'bn_onset', 'dept:' || o.dept, o.order_id, o.order_number, null, o.expected_at from ons o
  union all select 'bn_onset', 'stage:' || o.stage, o.order_id, o.order_number, null, o.expected_at from ons o
  union all select 'bn_repeat', 'repeat', r.order_id, r.order_number, null, r.expected_at from rep r where r.eps >= 2
  union all select 'bn_repeat', case when r.eps = 2 then 'episodes_2' else 'episodes_3plus' end, r.order_id, r.order_number, null, r.expected_at from rep r where r.eps >= 2;
end $$;

-- Baseline for "unusually long wait": quartiles of the completed durations of each stage over the p_days days ending at p_to.
create or replace function app_private.kpi_stage_baseline(p_actor uuid, p_to timestamptz, p_filters jsonb, p_mode text, p_days int default 90)
returns table (stage text, n int, q1 numeric, med numeric, q3 numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.k, count(*)::int, percentile_cont(0.25) within group (order by x.value_seconds), percentile_cont(0.5) within group (order by x.value_seconds), percentile_cont(0.75) within group (order by x.value_seconds)
  from (select distinct on (u.metric, u.order_id) u.metric, u.order_id, u.value_seconds from app_private.kpi_members_for(p_actor, p_to - make_interval(days => p_days), p_to, p_filters, p_mode, array['wh_wait','avg_preparation','avg_delivery','avg_verification','avg_payment']) u
        where u.segment = 'valid_pairs' and u.value_seconds is not null order by u.metric, u.order_id) x
  join (values ('wh_wait','s1'),('avg_preparation','s2'),('avg_delivery','s3'),('avg_verification','s4'),('avg_payment','s5')) m(metric, k) on m.metric = x.metric group by m.k
$$;

create or replace function app_private.kpi_members_bo(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  return query
  with b as (select * from app_private.kpi_stage_baseline(p_actor, p_to, p_filters, p_mode) where n >= 10 and q3 + 1.5 * (q3 - q1) > 0)
  select 'bo_outlier', o.segment, o.order_id, o.order_number, o.value_seconds, o.at
  from app_private.kpi_members_ee(p_actor, p_from, p_to, p_filters, p_mode) o join b on b.stage = o.segment
  where o.metric = 'ee_open' and o.value_seconds > b.q3 + 1.5 * (b.q3 - b.q1);
end $$;

create or replace function public.kpi_stage_baseline(p_actor uuid, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('stage', b.stage, 'n', b.n, 'q1', b.q1, 'median', b.med, 'q3', b.q3, 'fence', b.q3 + 1.5 * (b.q3 - b.q1), 'enough', b.n >= 10) order by b.stage)
                   from app_private.kpi_stage_baseline(p_actor, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) b), '[]'::jsonb);
end $$;

create or replace function app_private.kpi_metric_group(p_metric text) returns text language sql immutable as $$
  select case
    when p_metric in ('received','delivered','pending','delivery_completion','delivery_confirmation','payment_confirmation','completed','on_time_delivery','avg_preparation','avg_delivery','avg_verification','avg_payment','avg_cycle','avg_processing','avg_waiting','delayed','completed_late') then 'base'
    when p_metric in ('cancelled','verification_events','payment_events','trend_delivery_rate','trend_payment_rate','ops') then 'ext'
    when p_metric in ('submitted','order_value','sub_to_wh') then 'sales'
    when p_metric like 'wh\_%' then 'wh' when p_metric like 'fin\_%' then 'fin' when p_metric like 'ee\_%' then 'ee' when p_metric like 'bn\_%' then 'bn' when p_metric like 'bo\_%' then 'bo'
    else 'all' end
$$;

create or replace function app_private.kpi_members_for(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text, p_metrics text[])
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_role text := coalesce(app_private.role_of(p_actor), '');
  g text[] := case when p_metrics is null then array['base','ext','sales','wh','fin','ee','bn','bo'] else (select array_agg(distinct app_private.kpi_metric_group(x)) from unnest(p_metrics) x) end;
  v_amt boolean := app_private.can_see_amount(v_role); v_rec boolean := v_role in ('administrator', 'finance');
begin
  if 'all' = any (g) then g := array['base','ext','sales','wh','fin','ee','bn','bo']; end if;
  if 'base' = any (g) then return query select u.* from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'ext' = any (g) then return query select u.* from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'sales' = any (g) then return query select u.* from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics)) and (u.metric <> 'order_value' or v_amt); end if;
  if 'wh' = any (g) then return query select u.* from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'fin' = any (g) then return query select u.* from app_private.kpi_members_fin(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics))
      and case when u.metric = 'fin_value' then v_amt when u.metric in ('fin_receipt', 'fin_balance', 'fin_ledger') then v_rec else true end; end if;
  if 'ee' = any (g) then return query select u.* from app_private.kpi_members_ee(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'bn' = any (g) then return query select u.* from app_private.kpi_members_bn(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'bo' = any (g) then return query select u.* from app_private.kpi_members_bo(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
end $$;

revoke all on function app_private.kpi_event_dept(uuid,text,timestamptz), app_private.kpi_delay_episodes(uuid,timestamptz,timestamptz), app_private.kpi_members_bn(uuid,timestamptz,timestamptz,jsonb,text),
  app_private.kpi_stage_baseline(uuid,timestamptz,jsonb,text,int), app_private.kpi_members_bo(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function app_private.kpi_event_dept(uuid,text,timestamptz), app_private.kpi_delay_episodes(uuid,timestamptz,timestamptz), app_private.kpi_members_bn(uuid,timestamptz,timestamptz,jsonb,text),
  app_private.kpi_stage_baseline(uuid,timestamptz,jsonb,text,int), app_private.kpi_members_bo(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
revoke all on function public.kpi_stage_baseline(uuid,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function public.kpi_stage_baseline(uuid,timestamptz,jsonb,text) to service_role;

-- ===== supabase/migrations/20261215000021_history_reports.sql =====
-- Part 19 / migration 21: complete history, state reconstruction, activity log and report-order listings. Service-role only; every function takes the verified session user as actor and
-- sees only orders that user may see (order_visible_for). Masks follow the API views: event old/new values are hidden from the warehouse role; activity logs are administrator-only.
-- RECONSTRUCTION (OD-76): the event log is append-only, so any past state can be rebuilt. Two bases:
--   'recorded'  the state AS IT WAS KNOWN at T: only events recorded before T, and only corrections recorded before T apply (a correction made later does not rewrite what was known then);
--   'corrected' what happened before T as we understand it TODAY: events effective before T, with every correction applied.
-- Reversals apply only when they happened before T in the basis' own sense (recorded before T / effective before T).

create or replace function app_private.hist_at(p_order uuid, p_type text, p_as_of timestamptz, p_basis text, p_reversals text[]) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select e.effective_at from public.order_stage_events e
  where e.order_id = p_order and e.event_type = p_type
    and case p_basis when 'recorded' then e.recorded_at < p_as_of and e.effective_at < p_as_of and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id and c.recorded_at < p_as_of)
                     else e.effective_at < p_as_of and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id) end
    and not exists (select 1 from public.order_stage_events r where r.order_id = e.order_id and r.event_type = any (p_reversals) and r.seq > e.seq and case p_basis when 'recorded' then r.recorded_at < p_as_of else r.effective_at < p_as_of end)
  order by e.seq desc limit 1
$$;

create or replace function app_private.history_state(p_actor uuid, p_as_of timestamptz, p_basis text)
returns table (order_id uuid, order_number text, customer_name text, rep_id uuid, rep_name text, dept_code text, current_status text, registered_at timestamptz, wh_received_at timestamptz, prep_start_at timestamptz, ready_at timestamptz,
  delivered_at timestamptz, verified_at timestamptz, paid_at timestamptz, cancelled_at timestamptz, status_at text, verification_at text, payment_at text, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_basis not in ('recorded', 'corrected') then raise exception 'validation: basis must be recorded or corrected' using errcode = 'SO004'; end if;
  return query
  select s.order_id, s.order_number, s.customer_name, s.rep_id, s.rep_name, s.dept_code, s.current_status, s.registered_at, s.wh_received_at, s.prep_start_at, s.ready_at, s.delivered_at, s.verified_at, s.paid_at, s.cancelled_at,
    case when s.cancelled_at is not null then 'Cancelled' when s.delivered_at is not null and s.verified_at is not null and s.paid_at is not null then 'Completed' when s.delivered_at is not null then 'Delivered'
         when s.ready_at is not null then 'Ready for Collection' when s.prep_start_at is not null then 'Preparing' when s.wh_received_at is not null then 'Pending Preparation' when s.registered_at is not null then 'Registered' else 'New' end,
    case when s.delivered_at is not null and s.verified_at is not null then 'Confirmed' else 'Pending Confirmation' end, case when s.delivered_at is not null and s.paid_at is not null then 'Confirmed' else 'Pending' end, s.created_at
  from (select o.id as order_id, o.order_number, o.customer_name, o.sales_representative_id as rep_id, sr.name as rep_name,
      (select dp.code from public.departments dp where dp.id = (select e.department_id from public.order_stage_events e where e.order_id = o.id and e.department_id is not null
          and case p_basis when 'recorded' then e.recorded_at < p_as_of and e.effective_at < p_as_of else e.effective_at < p_as_of end order by e.effective_at desc, e.seq desc limit 1)) as dept_code, o.order_status as current_status,
      app_private.hist_at(o.id, 'order_registered', p_as_of, p_basis, '{}') as registered_at, app_private.hist_at(o.id, 'warehouse_received', p_as_of, p_basis, '{}') as wh_received_at, app_private.hist_at(o.id, 'preparation_started', p_as_of, p_basis, '{}') as prep_start_at,
      app_private.hist_at(o.id, 'ready_for_collection', p_as_of, p_basis, '{}') as ready_at, app_private.hist_at(o.id, 'delivery_recorded', p_as_of, p_basis, array['delivery_reversed']) as delivered_at,
      app_private.hist_at(o.id, 'delivery_verified', p_as_of, p_basis, array['delivery_verification_reversed', 'delivery_reversed']) as verified_at, app_private.hist_at(o.id, 'payment_confirmed', p_as_of, p_basis, array['payment_reversed', 'delivery_reversed']) as paid_at,
      app_private.hist_at(o.id, 'order_cancelled', p_as_of, p_basis, array['order_uncancelled']) as cancelled_at, o.created_at
    from public.orders o left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where o.created_at < p_as_of and app_private.order_visible_for(p_actor, o)) s;
end $$;


create or replace function public.history_snapshot(p_actor uuid, p_as_of timestamptz, p_basis text default 'recorded', p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with s as materialized (select * from app_private.history_state(p_actor, p_as_of, p_basis) x
    where (f ->> 'order' is null or x.order_number ilike '%' || (f ->> 'order') || '%') and (f ->> 'customer' is null or x.customer_name ilike '%' || (f ->> 'customer') || '%')
      and (f ->> 'rep' is null or x.rep_id = (f ->> 'rep')::uuid) and (f ->> 'dept' is null or x.dept_code = f ->> 'dept') and (f ->> 'status' is null or x.status_at = f ->> 'status')
      and (f ->> 'verification' is null or x.verification_at = f ->> 'verification') and (f ->> 'payment' is null or x.payment_at = f ->> 'payment')),
  pg as (select * from s order by s.created_at desc, s.order_number limit p_limit offset p_offset)
  select (select count(*) from s)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.created_at desc, pg.order_number), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'rows', r, 'as_of', p_as_of, 'basis', p_basis);
end $$;

-- Orders whose reconstructed state differs between two moments (e.g. before and after a reversal).
create or replace function public.history_diff(p_actor uuid, p_t1 timestamptz, p_t2 timestamptz, p_basis text default 'recorded', p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  if p_t2 <= p_t1 then raise exception 'validation: the second moment must be after the first' using errcode = 'SO004'; end if;
  with a as materialized (select * from app_private.history_state(p_actor, p_t1, p_basis)), b as materialized (select * from app_private.history_state(p_actor, p_t2, p_basis)),
  d as (select b.order_id, b.order_number, b.customer_name, b.rep_name, a.status_at as status_before, b.status_at as status_after, a.verification_at as verification_before, b.verification_at as verification_after,
               a.payment_at as payment_before, b.payment_at as payment_after, b.created_at from b left join a on a.order_id = b.order_id
        where (a.order_id is null or a.status_at is distinct from b.status_at or a.verification_at is distinct from b.verification_at or a.payment_at is distinct from b.payment_at)
          and (f ->> 'order' is null or b.order_number ilike '%' || (f ->> 'order') || '%') and (f ->> 'customer' is null or b.customer_name ilike '%' || (f ->> 'customer') || '%') and (f ->> 'rep' is null or b.rep_id = (f ->> 'rep')::uuid)),
  pg as (select * from d order by d.created_at desc, d.order_number limit p_limit offset p_offset)
  select (select count(*) from d)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.created_at desc, pg.order_number), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'rows', r);
end $$;

-- The event feed: every status change, confirmation, reversal, cancellation and correction, with who and when. Filters: from/to (effective time), order, customer, rep, dept (department on the event), status/payment/verification (CURRENT state of the order), user (id or name), kind.
create or replace function public.history_events(p_actor uuid, p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb); v_role text; v_kind text[];
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  v_kind := case when f ->> 'kind' is null or f ->> 'kind' = '' then null else case f ->> 'kind' when 'status' then array['order_submitted','order_created','order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded','delivery_reversed','order_completed','order_reopened','order_cancelled','order_uncancelled']
    when 'verification' then array['delivery_verified','delivery_verification_reversed'] when 'payment' then array['payment_confirmed','payment_reversed'] when 'corrections' then array['correction_applied']
    when 'assignments' then array['rep_reassigned','department_reassigned'] when 'cancellations' then array['order_cancelled','order_uncancelled'] else array[f ->> 'kind'] end end;
  with e as materialized (
    select ev.id, ev.seq, ev.order_id, o.order_number, o.customer_name, ev.event_type, ev.effective_at, ev.recorded_at, ev.actor_id, p.full_name as actor_name, ev.actor_role, dp.code as dept_code, dp.name as dept_name, ev.reason, ev.corrects_event_id,
           case when v_role <> 'warehouse' then ev.previous_values end as previous_values, case when v_role <> 'warehouse' then ev.new_values end as new_values,
           o.order_status as current_status, o.payment_status as current_payment, o.delivery_confirmation_status as current_verification, sr.name as rep_name
    from public.order_stage_events ev join public.orders o on o.id = ev.order_id left join public.profiles p on p.id = ev.actor_id left join public.departments dp on dp.id = ev.department_id left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where app_private.order_visible_for(p_actor, o)
      and (f ->> 'from' is null or ev.effective_at >= (f ->> 'from')::timestamptz) and (f ->> 'to' is null or ev.effective_at < (f ->> 'to')::timestamptz)
      and (f ->> 'order' is null or o.order_number ilike '%' || (f ->> 'order') || '%') and (f ->> 'customer' is null or o.customer_name ilike '%' || (f ->> 'customer') || '%')
      and (f ->> 'rep' is null or o.sales_representative_id = (f ->> 'rep')::uuid) and (f ->> 'dept' is null or dp.code = f ->> 'dept') and (f ->> 'status' is null or o.order_status = f ->> 'status')
      and (f ->> 'payment' is null or o.payment_status = f ->> 'payment') and (f ->> 'verification' is null or o.delivery_confirmation_status = f ->> 'verification')
      and (f ->> 'user' is null or ev.actor_id::text = f ->> 'user' or p.full_name ilike '%' || (f ->> 'user') || '%') and (v_kind is null or ev.event_type = any (v_kind))),
  pg as (select * from e order by e.effective_at desc, e.seq desc limit p_limit offset p_offset)
  select (select count(*) from e)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.effective_at desc, pg.seq desc), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'rows', r);
end $$;

-- User activity (exports, imports, administration): administrator only. Others get visible = false and nothing else.
create or replace function public.history_activity(p_actor uuid, p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if app_private.role_of(p_actor) <> 'administrator' then return jsonb_build_object('visible', false, 'total', 0, 'rows', '[]'::jsonb); end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with a as materialized (select l.id, l.at, l.actor_id, p.full_name as actor_name, l.action, l.entity, l.entity_id, l.detail from public.activity_logs l left join public.profiles p on p.id = l.actor_id
    where (f ->> 'from' is null or l.at >= (f ->> 'from')::timestamptz) and (f ->> 'to' is null or l.at < (f ->> 'to')::timestamptz) and (f ->> 'user' is null or l.actor_id::text = f ->> 'user' or p.full_name ilike '%' || (f ->> 'user') || '%')
      and (f ->> 'action' is null or l.action = f ->> 'action')),
  pg as (select * from a order by a.at desc, a.id limit p_limit offset p_offset)
  select (select count(*) from a)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.at desc, pg.id), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('visible', true, 'total', v_total, 'rows', r);
end $$;

-- Contributing orders behind report sections: specs = [{section, metric, segment}]. One row per (section, order), authorised and money-gated exactly like the figures (kpi_members_for).
create or replace function public.kpi_export_orders(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text, p_specs jsonb, p_max int default 50000) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 60 then raise exception 'validation: specs must be a non-empty array (max 60)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x))),
       sp as (select * from jsonb_to_recordset(p_specs) as x(section text, metric text, segment text)),
       d as (select distinct on (sp.section, m.order_id) sp.section, m.order_id, m.order_number, m.value_seconds, m.at from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.section, m.order_id),
       pg as (select * from d order by d.section, d.at nulls last, d.order_number limit p_max)
  select (select count(*) from d)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.section, pg.at nulls last, pg.order_number), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'truncated', v_total > p_max, 'rows', r);
end $$;

revoke all on function app_private.hist_at(uuid,text,timestamptz,text,text[]), app_private.history_state(uuid,timestamptz,text) from public, anon, authenticated;
revoke all on function public.history_snapshot(uuid,timestamptz,text,jsonb,int,int), public.history_diff(uuid,timestamptz,timestamptz,text,jsonb,int,int), public.history_events(uuid,jsonb,int,int), public.history_activity(uuid,jsonb,int,int),
  public.kpi_export_orders(uuid,timestamptz,timestamptz,jsonb,text,jsonb,int) from public, anon, authenticated;
grant execute on function app_private.hist_at(uuid,text,timestamptz,text,text[]), app_private.history_state(uuid,timestamptz,text) to service_role;
grant execute on function public.history_snapshot(uuid,timestamptz,text,jsonb,int,int), public.history_diff(uuid,timestamptz,timestamptz,text,jsonb,int,int), public.history_events(uuid,jsonb,int,int), public.history_activity(uuid,jsonb,int,int),
  public.kpi_export_orders(uuid,timestamptz,timestamptz,jsonb,text,jsonb,int) to service_role;

-- ===== supabase/migrations/20261215000022_retention_guards.sql =====
-- Part 20 / migration 22: nothing that records what happened can be deleted or truncated, even by the service role.
-- Audit of every public table (tests/db/retention.test.ts keeps this honest):
--   already append-only (update/delete/truncate blocked): activity_logs, app_settings, command_log, delivery_confirmations, operational_notes, order_stage_events, order_status_history, payment_confirmations, payments
--   already guarded (delete blocked, limited updates): orders (delete), order_stage_snapshots, sla_settings; reference rows protected by foreign keys: profiles, sales_representatives, departments
--   GAPS closed here: orders could be TRUNCATEd; order_assignments (who owned an order, and when), import_batches and import_errors (batch history) could be deleted or truncated.
-- Updates stay allowed on these tables (assignments close with valid_to; batches record progress). Retention is therefore "keep forever": no purge job exists or is added (OD-82).
create or replace function public.tg_never_purge() returns trigger language plpgsql as $$
begin
  raise exception 'table %.% is never purged (% blocked); history is kept', tg_table_schema, tg_table_name, tg_op using errcode = 'restrict_violation';
end $$;

do $$ declare t text; begin
  foreach t in array array['order_assignments', 'import_batches', 'import_errors'] loop
    execute format('create trigger %I before delete on public.%I for each row execute function public.tg_never_purge()', t || '_no_delete', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.tg_never_purge()', t || '_no_truncate', t);
  end loop;
  execute 'create trigger orders_no_truncate before truncate on public.orders for each statement execute function public.tg_never_purge()';
end $$;
revoke all on function public.tg_never_purge() from public, anon, authenticated;

-- ===== supabase/migrations/20261215000023_kpi_facts_setbased.sql =====
-- Part 22 / migration 23: performance. kpi_facts looked up nine milestones per order with nine correlated sub-queries (about 0.2 ms per order, repeated by every metric family:
-- 15 s for one page-5 call at 5,000 orders). It now reads the event log once, set-based, with identical results.
-- Row scope: the actor's role is resolved ONCE per call; administrator and Sales Operations see every order (exactly what order_visible_for returns for them), other roles still call it per row.
-- Rule reproduced exactly (see kpi_event_at in migration 14): for an event type take the LATEST event (by seq) that
--   (a) happened before the cutoff (effective_at; recorded_at for verification and payment),
--   (b) has not been superseded by a correction, and
--   (c) is not followed by a reversal event recorded before the cutoff (the reversal types depend on the milestone).
-- Because any earlier event has a smaller seq, (c) is equivalent to "the latest valid event has seq greater than the newest such reversal".
create or replace function app_private.kpi_facts(p_actor uuid, p_cutoff timestamptz default 'infinity')
returns table (order_id uuid, order_number text, rep_id uuid, dept_id uuid, received_at timestamptz, created_at timestamptz, expected_at timestamptz,
  registered_at timestamptz, wh_received_at timestamptz, prep_start_at timestamptz, prep_done_at timestamptz, ready_at timestamptz, handover_at timestamptz,
  delivered_at timestamptz, verified_at timestamptz, paid_at timestamptz, cancelled_at timestamptz, completed_at timestamptz,
  warehouse_status text, delivery_status text, verification_status text, payment_status text, sla_class text, sla_breach boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.*,
    (case when s.delivered_at is not null and s.verified_at is not null and s.paid_at is not null then greatest(s.delivered_at, s.verified_at, s.paid_at) end),
    (case when s.ready_at is not null then 'Ready for Collection' when s.prep_start_at is not null then 'Preparing' when s.wh_received_at is not null then 'Pending Preparation' end),
    (case when s.delivered_at is not null then 'Delivered' else 'Not Delivered' end),
    (case when s.verified_at is not null then 'Confirmed' else 'Pending Confirmation' end),
    (case when s.paid_at is not null then 'Confirmed' else 'Pending' end),
    (select case when bool_or(i.is_open and i.sla_class = 'breached') then 'breached' when bool_or(i.is_open and i.sla_class = 'approaching') then 'approaching'
                 when bool_or(i.is_open and i.sla_class = 'within') then 'within' when bool_or(not i.is_open and i.sla_class = 'completed_outside') then 'completed_outside'
                 when bool_or(not i.is_open and i.sla_class = 'completed_within') then 'completed_within' else 'unavailable' end
       from app_private.sla_intervals i where i.order_id = s.order_id),
    exists (select 1 from public.order_stage_snapshots n where n.order_id = s.order_id and n.outcome in ('open','completed')
              and n.stage in ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment')
              and n.target_seconds is not null and n.entered_at < p_cutoff and (n.exited_at is null or n.exited_at >= p_cutoff)
              and app_private.sla_elapsed(n.calendar_id, n.calendar_mode, n.entered_at, least(p_cutoff, now())) > n.target_seconds)
  from (
    with vis as materialized (
      select o.id, o.order_number, o.sales_representative_id, o.responsible_department_id, o.order_received_at, o.created_at, o.expected_collection_at
      from public.orders o where o.archived_at is null and o.created_at < p_cutoff
        and ((select app_private.role_of(p_actor)) in ('administrator', 'sales_operations')
          or ((select app_private.role_of(p_actor)) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = p_actor))
          or ((select app_private.role_of(p_actor)) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible_for(p_actor, o)))),
    latest as (
      select distinct on (e.order_id, e.event_type) e.order_id, e.event_type, e.seq,
             case when e.event_type in ('delivery_verified', 'payment_confirmed') then e.recorded_at else e.effective_at end as at
      from public.order_stage_events e join vis v on v.id = e.order_id
      where e.event_type in ('order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded','delivery_verified','payment_confirmed','order_cancelled')
        and (case when e.event_type in ('delivery_verified', 'payment_confirmed') then e.recorded_at else e.effective_at end) < p_cutoff
        and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id)
      order by e.order_id, e.event_type, e.seq desc),
    rev as (
      select r.order_id, max(r.seq) filter (where r.event_type = 'delivery_reversed') as dr, max(r.seq) filter (where r.event_type = 'delivery_verification_reversed') as vr,
             max(r.seq) filter (where r.event_type = 'payment_reversed') as pr, max(r.seq) filter (where r.event_type = 'order_uncancelled') as uc
      from public.order_stage_events r join vis v on v.id = r.order_id
      where r.event_type in ('delivery_reversed','delivery_verification_reversed','payment_reversed','order_uncancelled') and r.recorded_at < p_cutoff group by r.order_id),
    piv as (
      select l.order_id,
        max(l.at) filter (where l.event_type = 'order_registered') as registered_at, max(l.at) filter (where l.event_type = 'warehouse_received') as wh_received_at,
        max(l.at) filter (where l.event_type = 'preparation_started') as prep_start_at, max(l.at) filter (where l.event_type = 'preparation_completed') as prep_done_at,
        max(l.at) filter (where l.event_type = 'ready_for_collection') as ready_at,
        max(l.at) filter (where l.event_type = 'customer_handover' and l.seq > coalesce(r.dr, 0)) as handover_at,
        max(l.at) filter (where l.event_type = 'delivery_recorded' and l.seq > coalesce(r.dr, 0)) as delivered_at,
        max(l.at) filter (where l.event_type = 'delivery_verified' and l.seq > greatest(coalesce(r.vr, 0), coalesce(r.dr, 0))) as verified_at,
        max(l.at) filter (where l.event_type = 'payment_confirmed' and l.seq > greatest(coalesce(r.pr, 0), coalesce(r.dr, 0))) as paid_at,
        max(l.at) filter (where l.event_type = 'order_cancelled' and l.seq > coalesce(r.uc, 0)) as cancelled_at
      from latest l left join rev r on r.order_id = l.order_id group by l.order_id)
    select v.id as order_id, v.order_number, v.sales_representative_id as rep_id, v.responsible_department_id as dept_id, v.order_received_at as received_at, v.created_at, v.expected_collection_at as expected_at,
      p.registered_at, p.wh_received_at, p.prep_start_at, p.prep_done_at, p.ready_at, p.handover_at, p.delivered_at, p.verified_at, p.paid_at, p.cancelled_at
    from vis v left join piv p on p.order_id = v.id
  ) s
$$;

-- ===== supabase/migrations/20261215000024_visibility_fast_path.sql =====
-- Part 22 / migration 24: performance of row scope and masking (follow-up to migration 23).
-- Before: every API view called app_private.order_visible(o) (auth.uid() + a profile lookup) and app_private.app_role() several times PER ROW, for every row of the table, before sorting and limiting
-- (25-row page of orders: 3.3 s at 20,000 orders). After: the caller's role is resolved ONCE per statement (an uncorrelated scalar sub-query = InitPlan); administrator and Sales Operations pass the row filter
-- without a per-row call (order_visible_for returns true for exactly those two roles); Sales is limited to the orders of its own representative(s), looked up once (the same test order_visible_for applies);
-- warehouse and finance still go through order_visible(o) unchanged. The original function stays in every filter for the remaining roles (warehouse, finance); an unknown or inactive caller has a NULL role, which fails every term exactly as before. Masks use the once-resolved role.
-- The view bodies below are the CURRENT definitions with only those two substitutions, so columns, filters and security_barrier are unchanged (CREATE OR REPLACE keeps the grants).
-- Also: index for the list pages' default sort (updated_at), and the same fast path in public.history_events and app_private.history_state.

create or replace view public.delivered_queue_api with (security_barrier = true) as
 SELECT o.id,
    o.order_number,
    o.customer_name,
    o.sales_representative_id,
    r.name AS sales_representative_name,
    o.order_received_at,
    m.delivered_at,
    o.order_status,
    o.delivery_confirmation_status,
    o.payment_status,
    o.row_version,
    o.updated_at,
    o.responsible_department_id,
    d.code AS responsible_department_code,
    o.delivery_confirmation_status = 'Pending Confirmation'::text AS section_pending,
    o.delivery_confirmation_status = 'Confirmed'::text AS section_confirmed,
    dc.at AS confirmed_at,
    dc.actor_id AS confirmed_by,
    rv.at AS last_reversal_at,
    rv.actor_id AS last_reversal_by,
    rv.reason AS last_reversal_reason,
    pc.at AS payment_confirmed_at,
    pc.actor_id AS payment_confirmed_by,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN pc.amount
            ELSE NULL::numeric
        END AS payment_amount,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN pc.currency
            ELSE NULL::bpchar
        END AS payment_currency,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN pc.method
            ELSE NULL::text
        END AS payment_method,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN pc.evidence_ref
            ELSE NULL::text
        END AS payment_evidence
   FROM orders o
     JOIN sales_representatives r ON r.id = o.sales_representative_id
     LEFT JOIN departments d ON d.id = o.responsible_department_id
     LEFT JOIN app_private.order_milestones m ON m.order_id = o.id
     LEFT JOIN LATERAL ( SELECT c.at,
            c.actor_id
           FROM delivery_confirmations c
          WHERE c.order_id = o.id AND c.action = 'confirmed'::text
          ORDER BY c.at DESC, c.id DESC
         LIMIT 1) dc ON o.delivery_confirmation_status = 'Confirmed'::text
     LEFT JOIN LATERAL ( SELECT c.at,
            c.actor_id,
            c.reason
           FROM delivery_confirmations c
          WHERE c.order_id = o.id AND c.action = 'reversed'::text
          ORDER BY c.at DESC, c.id DESC
         LIMIT 1) rv ON o.delivery_confirmation_status = 'Pending Confirmation'::text
     LEFT JOIN LATERAL ( SELECT c.at,
            c.actor_id,
            c.amount,
            c.currency,
            c.method,
            c.evidence_ref
           FROM payment_confirmations c
          WHERE c.order_id = o.id AND c.action = 'confirmed'::text
          ORDER BY c.at DESC, c.id DESC
         LIMIT 1) pc ON o.payment_status = 'Confirmed'::text
  WHERE o.delivery_status = 'Delivered'::text AND (o.order_status = ANY (ARRAY['Delivered'::text, 'Completed'::text])) AND o.archived_at IS NULL AND ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.delivery_confirmations_api with (security_barrier = true) as
 SELECT c.id,
    c.order_id,
    c.action,
    c.actor_id,
    c.at,
    c.reason,
    c.event_id
   FROM delivery_confirmations c
     JOIN orders o ON o.id = c.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.operational_notes_api with (security_barrier = true) as
 SELECT n.id,
    n.order_id,
    n.author_id,
    n.body,
    n.visibility,
    n.created_at
   FROM operational_notes n
     JOIN orders o ON o.id = n.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*))) AND (((select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'sales_operations'::text])) OR n.author_id = auth.uid() OR n.visibility =
        CASE (select app_private.app_role())
            WHEN 'sales'::text THEN 'sales'::text
            WHEN 'warehouse'::text THEN 'warehouse'::text
            WHEN 'finance'::text THEN 'finance'::text
            ELSE NULL::text
        END);

create or replace view public.order_events_api with (security_barrier = true) as
 SELECT e.id,
    e.seq,
    e.order_id,
    e.event_type,
    e.effective_at,
    e.recorded_at,
    e.actor_id,
    e.actor_role,
    e.department_id,
        CASE
            WHEN (select app_private.app_role()) <> 'warehouse'::text THEN e.previous_values
            ELSE NULL::jsonb
        END AS previous_values,
        CASE
            WHEN (select app_private.app_role()) <> 'warehouse'::text THEN e.new_values
            ELSE NULL::jsonb
        END AS new_values,
    e.reason,
    e.corrects_event_id
   FROM order_stage_events e
     JOIN orders o ON o.id = e.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.order_milestones_api with (security_barrier = true) as
 SELECT m.order_id,
    m.registered_at,
    m.warehouse_received_at,
    m.preparation_started_at,
    m.preparation_completed_at,
    m.ready_at,
    m.handover_at,
    m.delivered_at,
    m.verified_at,
    m.payment_confirmed_at,
    m.first_completed_at,
    m.latest_completed_at
   FROM app_private.order_milestones m
     JOIN orders o ON o.id = m.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.order_stage_snapshots_api with (security_barrier = true) as
 SELECT s.id,
    s.order_id,
    s.stage,
    s.entered_at,
    s.exited_at,
    s.outcome,
    s.department_id,
    s.target_seconds,
    s.warning_seconds,
    s.calendar_mode
   FROM order_stage_snapshots s
     JOIN orders o ON o.id = s.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.order_status_history_api with (security_barrier = true) as
 SELECT h.id,
    h.order_id,
    h.domain,
    h.from_value,
    h.to_value,
    h.event_id,
    h.effective_at,
    h.recorded_at,
    h.actor_id
   FROM order_status_history h
     JOIN orders o ON o.id = h.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.orders_api with (security_barrier = true) as
 SELECT o.id,
    o.order_number,
    o.customer_name,
        CASE
            WHEN app_private.can_see_phone((select app_private.app_role())) THEN o.customer_phone
            ELSE NULL::text
        END AS customer_phone,
    o.sales_representative_id,
    r.name AS sales_representative_name,
    o.submitted_at,
    o.registered_at,
    o.order_received_at,
    o.expected_collection_at,
    o.warehouse_status,
    o.delivery_status,
    o.delivery_confirmation_status,
    o.payment_status,
    o.order_status,
    o.responsible_department_id,
    d.code AS responsible_department_code,
    d.name AS responsible_department_name,
    o.delay_reason,
    o.order_description,
    o.order_type,
        CASE
            WHEN app_private.can_see_amount((select app_private.app_role())) THEN o.order_amount
            ELSE NULL::numeric
        END AS order_amount,
    o.currency,
        CASE
            WHEN app_private.can_see_internal((select app_private.app_role())) THEN o.notes
            ELSE NULL::text
        END AS notes,
        CASE
            WHEN app_private.can_see_internal((select app_private.app_role())) THEN o.additional_info
            ELSE NULL::jsonb
        END AS additional_info,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'sales_operations'::text]) THEN o.external_source
            ELSE NULL::text
        END AS external_source,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'sales_operations'::text]) THEN o.external_reference
            ELSE NULL::text
        END AS external_reference,
    o.source,
    o.created_by,
    o.created_at,
    o.updated_at,
    o.row_version,
    o.archived_at,
    o.import_batch_id,
    o.import_row_number
   FROM orders o
     JOIN sales_representatives r ON r.id = o.sales_representative_id
     LEFT JOIN departments d ON d.id = o.responsible_department_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.payment_confirmations_api with (security_barrier = true) as
 SELECT c.id,
    c.order_id,
    c.action,
    c.actor_id,
    c.at,
    c.reason,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN c.amount
            ELSE NULL::numeric
        END AS amount,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN c.currency
            ELSE NULL::bpchar
        END AS currency,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN c.method
            ELSE NULL::text
        END AS method,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN c.evidence_ref
            ELSE NULL::text
        END AS evidence_ref,
    c.event_id
   FROM payment_confirmations c
     JOIN orders o ON o.id = c.order_id
  WHERE ((select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text, 'sales_operations'::text])) AND ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.payments_api with (security_barrier = true) as
 SELECT p.id,
    p.order_id,
    p.kind,
    p.amount,
    p.currency,
    p.received_at,
    p.reference,
    p.reverses_payment_id,
    p.recorded_by,
    p.recorded_at,
    p.reason
   FROM payments p
     JOIN orders o ON o.id = p.order_id
  WHERE ((select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text])) AND ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.pending_queue_api with (security_barrier = true) as
 WITH cfg AS (
         SELECT app_private.setting_number('collection_approaching_hours'::text) AS approaching_h,
            app_private.setting_number('long_wait_hours'::text) AS long_h
        ), base AS (
         SELECT o.id,
            o.order_number,
            o.customer_name,
            o.sales_representative_id,
            r.name AS sales_representative_name,
            o.submitted_at,
            o.registered_at,
            o.order_received_at,
            o.expected_collection_at,
            o.order_status,
            o.warehouse_status,
            o.delivery_status,
            o.delivery_confirmation_status,
            o.payment_status,
            o.responsible_department_id,
            d.code AS responsible_department_code,
            d.name AS responsible_department_name,
            o.delay_reason,
            o.row_version,
            o.updated_at,
            m.preparation_completed_at,
            m.handover_at,
                CASE o.order_status
                    WHEN 'New'::text THEN COALESCE(o.registered_at, o.submitted_at)
                    WHEN 'Pending Preparation'::text THEN m.warehouse_received_at
                    WHEN 'Preparing'::text THEN m.preparation_started_at
                    WHEN 'Ready for Collection'::text THEN m.ready_at
                    WHEN 'Delivered'::text THEN m.delivered_at
                    ELSE NULL::timestamp with time zone
                END AS stage_since,
            o.expected_collection_at IS NOT NULL AND o.expected_collection_at < now() AND o.delivery_status = 'Not Delivered'::text AS collection_overdue,
            cfg.approaching_h IS NOT NULL AND o.expected_collection_at IS NOT NULL AND o.expected_collection_at >= now() AND o.expected_collection_at < (now() + make_interval(hours => cfg.approaching_h::integer)) AND o.delivery_status = 'Not Delivered'::text AS collection_approaching,
            cfg.long_h AS long_wait_hours,
            ( SELECT max(e.effective_at) AS max
                   FROM app_private.valid_events e
                  WHERE e.order_id = o.id AND e.event_type = 'delay_reason_set'::text) AS delay_reason_at,
            sla.stage AS sla_stage,
            COALESCE(sla.sla_class, 'unavailable'::text) AS sla_class,
            sla.deadline_at AS sla_deadline_at,
            sla.elapsed_seconds AS sla_elapsed_seconds,
            sla.target_seconds AS sla_target_seconds,
            sla.calendar_mode AS sla_calendar_mode
           FROM orders o
             CROSS JOIN cfg
             JOIN sales_representatives r ON r.id = o.sales_representative_id
             LEFT JOIN departments d ON d.id = o.responsible_department_id
             LEFT JOIN app_private.order_milestones m ON m.order_id = o.id
             LEFT JOIN LATERAL ( SELECT i.snapshot_id,
                    i.order_id,
                    i.stage,
                    i.entered_at,
                    i.exited_at,
                    i.outcome,
                    i.department_id,
                    i.sla_setting_id,
                    i.target_seconds,
                    i.warning_seconds,
                    i.calendar_id,
                    i.calendar_mode,
                    i.is_open,
                    i.responsible_department_id,
                    i.elapsed_seconds,
                    i.deadline_at,
                    i.sla_class
                   FROM app_private.sla_intervals i
                  WHERE i.order_id = o.id AND i.is_open
                  ORDER BY (
                        CASE i.sla_class
                            WHEN 'breached'::text THEN 4
                            WHEN 'approaching'::text THEN 3
                            WHEN 'within'::text THEN 2
                            ELSE 1
                        END) DESC, i.deadline_at
                 LIMIT 1) sla ON true
          WHERE (o.order_status <> ALL (ARRAY['Completed'::text, 'Cancelled'::text])) AND o.archived_at IS NULL AND ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)))
        )
 SELECT id,
    order_number,
    customer_name,
    sales_representative_id,
    sales_representative_name,
    submitted_at,
    registered_at,
    order_received_at,
    expected_collection_at,
    order_status,
    warehouse_status,
    delivery_status,
    delivery_confirmation_status,
    payment_status,
    responsible_department_id,
    responsible_department_code,
    responsible_department_name,
    delay_reason,
    row_version,
    updated_at,
    preparation_completed_at,
    handover_at,
    stage_since,
    collection_overdue,
    collection_approaching,
    delay_reason_at,
    registered_at IS NOT NULL AND order_status = 'New'::text AS newly_registered,
    order_status = 'New'::text AS q_new,
    order_status = 'Pending Preparation'::text AS q_pending_preparation,
    order_status = 'Preparing'::text AS q_preparing,
    order_status = 'Ready for Collection'::text AS q_ready,
    delay_reason IS NOT NULL OR collection_overdue OR sla_class = 'breached'::text AS q_delayed,
    delivery_status = 'Delivered'::text AND delivery_confirmation_status = 'Pending Confirmation'::text AS q_pending_delivery_confirmation,
    delivery_status = 'Delivered'::text AND payment_status = 'Pending'::text AS q_pending_payment,
    GREATEST(0::numeric, EXTRACT(epoch FROM now() - stage_since))::bigint AS waiting_seconds,
    long_wait_hours IS NOT NULL AND stage_since IS NOT NULL AND (now() - stage_since) > make_interval(hours => long_wait_hours::integer) AS long_wait,
        CASE
            WHEN delay_reason IS NOT NULL OR collection_overdue OR sla_class = 'breached'::text THEN GREATEST(0::numeric, EXTRACT(epoch FROM now() - LEAST(
            CASE
                WHEN collection_overdue THEN expected_collection_at
                ELSE NULL::timestamp with time zone
            END, delay_reason_at,
            CASE
                WHEN sla_class = 'breached'::text THEN sla_deadline_at
                ELSE NULL::timestamp with time zone
            END)))::bigint
            ELSE NULL::bigint
        END AS delay_seconds,
    sla_class,
    sla_stage,
    sla_deadline_at,
    sla_elapsed_seconds,
    sla_target_seconds,
    sla_calendar_mode,
    sla_class = 'breached'::text AS sla_breached
   FROM base b;

create or replace view public.sla_performance_api with (security_barrier = true) as
 SELECT i.stage,
    COALESCE(i.responsible_department_id, i.department_id) AS responsible_department_id,
    d.code AS responsible_department_code,
    d.name AS responsible_department_name,
    (i.entered_at AT TIME ZONE 'Africa/Cairo'::text)::date AS entered_day,
    count(*)::integer AS intervals,
    count(*) FILTER (WHERE i.sla_class = 'within'::text)::integer AS within_sla,
    count(*) FILTER (WHERE i.sla_class = 'approaching'::text)::integer AS approaching,
    count(*) FILTER (WHERE i.sla_class = 'breached'::text)::integer AS breached,
    count(*) FILTER (WHERE i.sla_class = 'completed_within'::text)::integer AS completed_within,
    count(*) FILTER (WHERE i.sla_class = 'completed_outside'::text)::integer AS completed_outside,
    count(*) FILTER (WHERE i.sla_class = 'unavailable'::text)::integer AS unavailable,
    COALESCE(sum(i.elapsed_seconds) FILTER (WHERE NOT i.is_open AND i.sla_class <> 'unavailable'::text), 0::numeric)::bigint AS closed_elapsed_seconds,
    count(*) FILTER (WHERE NOT i.is_open AND i.sla_class <> 'unavailable'::text)::integer AS closed_measured
   FROM app_private.sla_intervals i
     JOIN orders o ON o.id = i.order_id
     LEFT JOIN departments d ON d.id = COALESCE(i.responsible_department_id, i.department_id)
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)))
  GROUP BY i.stage, (COALESCE(i.responsible_department_id, i.department_id)), d.code, d.name, ((i.entered_at AT TIME ZONE 'Africa/Cairo'::text)::date);

create or replace view public.sla_stage_status_api with (security_barrier = true) as
 SELECT i.snapshot_id,
    i.order_id,
    o.order_number,
    i.stage,
    i.entered_at,
    i.exited_at,
    i.is_open,
    i.target_seconds,
    i.warning_seconds,
    i.calendar_mode,
        CASE
            WHEN i.calendar_mode = 'working'::text THEN 'working hours'::text
            ELSE 'elapsed calendar time'::text
        END AS time_basis,
    i.elapsed_seconds,
    i.deadline_at,
    i.sla_class,
    COALESCE(i.responsible_department_id, i.department_id) AS responsible_department_id,
    d.code AS responsible_department_code,
    d.name AS responsible_department_name
   FROM app_private.sla_intervals i
     JOIN orders o ON o.id = i.order_id
     LEFT JOIN departments d ON d.id = COALESCE(i.responsible_department_id, i.department_id)
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create index if not exists orders_updated_idx on public.orders (updated_at desc);

CREATE OR REPLACE FUNCTION public.history_events(p_actor uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb); v_role text; v_kind text[];
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  v_kind := case when f ->> 'kind' is null or f ->> 'kind' = '' then null else case f ->> 'kind' when 'status' then array['order_submitted','order_created','order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded','delivery_reversed','order_completed','order_reopened','order_cancelled','order_uncancelled']
    when 'verification' then array['delivery_verified','delivery_verification_reversed'] when 'payment' then array['payment_confirmed','payment_reversed'] when 'corrections' then array['correction_applied']
    when 'assignments' then array['rep_reassigned','department_reassigned'] when 'cancellations' then array['order_cancelled','order_uncancelled'] else array[f ->> 'kind'] end end;
  with e as materialized (
    select ev.id, ev.seq, ev.order_id, o.order_number, o.customer_name, ev.event_type, ev.effective_at, ev.recorded_at, ev.actor_id, p.full_name as actor_name, ev.actor_role, dp.code as dept_code, dp.name as dept_name, ev.reason, ev.corrects_event_id,
           case when v_role <> 'warehouse' then ev.previous_values end as previous_values, case when v_role <> 'warehouse' then ev.new_values end as new_values,
           o.order_status as current_status, o.payment_status as current_payment, o.delivery_confirmation_status as current_verification, sr.name as rep_name
    from public.order_stage_events ev join public.orders o on o.id = ev.order_id left join public.profiles p on p.id = ev.actor_id left join public.departments dp on dp.id = ev.department_id left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where ((select app_private.role_of(p_actor)) in ('administrator', 'sales_operations')
   or ((select app_private.role_of(p_actor)) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = p_actor))
   or ((select app_private.role_of(p_actor)) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible_for(p_actor, o)))
      and (f ->> 'from' is null or ev.effective_at >= (f ->> 'from')::timestamptz) and (f ->> 'to' is null or ev.effective_at < (f ->> 'to')::timestamptz)
      and (f ->> 'order' is null or o.order_number ilike '%' || (f ->> 'order') || '%') and (f ->> 'customer' is null or o.customer_name ilike '%' || (f ->> 'customer') || '%')
      and (f ->> 'rep' is null or o.sales_representative_id = (f ->> 'rep')::uuid) and (f ->> 'dept' is null or dp.code = f ->> 'dept') and (f ->> 'status' is null or o.order_status = f ->> 'status')
      and (f ->> 'payment' is null or o.payment_status = f ->> 'payment') and (f ->> 'verification' is null or o.delivery_confirmation_status = f ->> 'verification')
      and (f ->> 'user' is null or ev.actor_id::text = f ->> 'user' or p.full_name ilike '%' || (f ->> 'user') || '%') and (v_kind is null or ev.event_type = any (v_kind))),
  pg as (select * from e order by e.effective_at desc, e.seq desc limit p_limit offset p_offset)
  select (select count(*) from e)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.effective_at desc, pg.seq desc), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'rows', r);
end $function$;

CREATE OR REPLACE FUNCTION app_private.history_state(p_actor uuid, p_as_of timestamp with time zone, p_basis text)
 RETURNS TABLE(order_id uuid, order_number text, customer_name text, rep_id uuid, rep_name text, dept_code text, current_status text, registered_at timestamp with time zone, wh_received_at timestamp with time zone, prep_start_at timestamp with time zone, ready_at timestamp with time zone, delivered_at timestamp with time zone, verified_at timestamp with time zone, paid_at timestamp with time zone, cancelled_at timestamp with time zone, status_at text, verification_at text, payment_at text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_basis not in ('recorded', 'corrected') then raise exception 'validation: basis must be recorded or corrected' using errcode = 'SO004'; end if;
  return query
  select s.order_id, s.order_number, s.customer_name, s.rep_id, s.rep_name, s.dept_code, s.current_status, s.registered_at, s.wh_received_at, s.prep_start_at, s.ready_at, s.delivered_at, s.verified_at, s.paid_at, s.cancelled_at,
    case when s.cancelled_at is not null then 'Cancelled' when s.delivered_at is not null and s.verified_at is not null and s.paid_at is not null then 'Completed' when s.delivered_at is not null then 'Delivered'
         when s.ready_at is not null then 'Ready for Collection' when s.prep_start_at is not null then 'Preparing' when s.wh_received_at is not null then 'Pending Preparation' when s.registered_at is not null then 'Registered' else 'New' end,
    case when s.delivered_at is not null and s.verified_at is not null then 'Confirmed' else 'Pending Confirmation' end, case when s.delivered_at is not null and s.paid_at is not null then 'Confirmed' else 'Pending' end, s.created_at
  from (select o.id as order_id, o.order_number, o.customer_name, o.sales_representative_id as rep_id, sr.name as rep_name,
      (select dp.code from public.departments dp where dp.id = (select e.department_id from public.order_stage_events e where e.order_id = o.id and e.department_id is not null
          and case p_basis when 'recorded' then e.recorded_at < p_as_of and e.effective_at < p_as_of else e.effective_at < p_as_of end order by e.effective_at desc, e.seq desc limit 1)) as dept_code, o.order_status as current_status,
      app_private.hist_at(o.id, 'order_registered', p_as_of, p_basis, '{}') as registered_at, app_private.hist_at(o.id, 'warehouse_received', p_as_of, p_basis, '{}') as wh_received_at, app_private.hist_at(o.id, 'preparation_started', p_as_of, p_basis, '{}') as prep_start_at,
      app_private.hist_at(o.id, 'ready_for_collection', p_as_of, p_basis, '{}') as ready_at, app_private.hist_at(o.id, 'delivery_recorded', p_as_of, p_basis, array['delivery_reversed']) as delivered_at,
      app_private.hist_at(o.id, 'delivery_verified', p_as_of, p_basis, array['delivery_verification_reversed', 'delivery_reversed']) as verified_at, app_private.hist_at(o.id, 'payment_confirmed', p_as_of, p_basis, array['payment_reversed', 'delivery_reversed']) as paid_at,
      app_private.hist_at(o.id, 'order_cancelled', p_as_of, p_basis, array['order_uncancelled']) as cancelled_at, o.created_at
    from public.orders o left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where o.created_at < p_as_of and ((select app_private.role_of(p_actor)) in ('administrator', 'sales_operations')
   or ((select app_private.role_of(p_actor)) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = p_actor))
   or ((select app_private.role_of(p_actor)) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible_for(p_actor, o)))) s;
end $function$;

-- ===== supabase/migrations/20261215000025_segments_skip_groups.sql =====
-- Part 22 / migration 25: let a caller skip metric families it does not read.
-- The Bottlenecks families (bn, bo) are about two thirds of every kpi_segments call (3-4 s of 6 s at 20,000 orders) but only the Bottlenecks page, the dashboard and the report families read them.
-- kpi_segments gets an optional p_skip text[] (default NULL = compute everything, i.e. unchanged behaviour); the Warehouse, Delivery, Finance and Efficiency loaders pass ['bn','bo'].
-- Skipped families are simply absent from the result; no figure in any other family changes (tests/db/segments-skip.test.ts).

CREATE OR REPLACE FUNCTION app_private.kpi_members_for(p_actor uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_filters jsonb, p_mode text, p_metrics text[], p_skip text[])
 RETURNS TABLE(metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text := coalesce(app_private.role_of(p_actor), '');
  g text[] := case when p_metrics is null then array['base','ext','sales','wh','fin','ee','bn','bo'] else (select array_agg(distinct app_private.kpi_metric_group(x)) from unnest(p_metrics) x) end;
  v_amt boolean := app_private.can_see_amount(v_role); v_rec boolean := v_role in ('administrator', 'finance');
begin
  if 'all' = any (g) then g := array['base','ext','sales','wh','fin','ee','bn','bo']; end if;
  if p_skip is not null then g := array(select x from unnest(g) x where x <> all (p_skip)); end if;   -- families the caller does not read (default NULL = none skipped)
  if 'base' = any (g) then return query select u.* from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'ext' = any (g) then return query select u.* from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'sales' = any (g) then return query select u.* from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics)) and (u.metric <> 'order_value' or v_amt); end if;
  if 'wh' = any (g) then return query select u.* from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'fin' = any (g) then return query select u.* from app_private.kpi_members_fin(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics))
      and case when u.metric = 'fin_value' then v_amt when u.metric in ('fin_receipt', 'fin_balance', 'fin_ledger') then v_rec else true end; end if;
  if 'ee' = any (g) then return query select u.* from app_private.kpi_members_ee(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'bn' = any (g) then return query select u.* from app_private.kpi_members_bn(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'bo' = any (g) then return query select u.* from app_private.kpi_members_bo(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
end $function$;

drop function if exists public.kpi_segments(uuid, timestamptz, timestamptz, jsonb, text);
CREATE OR REPLACE FUNCTION public.kpi_segments(p_actor uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_filters jsonb DEFAULT '{}'::jsonb, p_mode text DEFAULT 'asof'::text, p_skip text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('metric', m.metric, 'segment', m.segment, 'n', m.n, 'measured', m.measured, 'avg_seconds', m.avg_s, 'sum_seconds', m.sum_s) order by m.metric, m.segment), '[]'::jsonb) into r
  from (select k.metric, k.segment, count(distinct k.order_id)::int as n, count(k.value_seconds)::int as measured, avg(k.value_seconds) as avg_s, sum(k.value_seconds) as sum_s
        from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, null, p_skip) k group by k.metric, k.segment) m;
  return jsonb_build_object('segments', r, 'sla_configured', exists (select 1 from public.sla_settings where active), 'mode', p_mode, 'from', p_from, 'to', p_to);
end $function$;

revoke all on function app_private.kpi_members_for(uuid,timestamptz,timestamptz,jsonb,text,text[],text[]) from public, anon, authenticated;
grant execute on function app_private.kpi_members_for(uuid,timestamptz,timestamptz,jsonb,text,text[],text[]) to service_role;
revoke all on function public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text,text[]) from public, anon, authenticated;
grant execute on function public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text,text[]) to service_role;
