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
