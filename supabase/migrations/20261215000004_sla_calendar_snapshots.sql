-- 0004 SLA configuration (versioned), calendars, configuration history, stage snapshots
create type public.sla_stage as enum ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment');
create type public.sla_unit as enum ('minutes','hours','days');

create table public.business_calendars (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  timezone      text not null,                      -- IANA name; value pending owner decision OD-01
  week_start    smallint not null default 1 check (week_start between 0 and 6),   -- 0=Sun..6=Sat (OD-02)
  working_days  smallint[] not null default '{1,2,3,4,5}',
  work_start    time,
  work_end      time,
  is_24x7       boolean not null default true,      -- true => elapsed calendar time
  is_default    boolean not null default false,
  created_at    timestamptz not null default now(),
  check (is_24x7 or (work_start is not null and work_end is not null and work_end > work_start))
);
create unique index business_calendars_one_default_uq on public.business_calendars(is_default) where is_default;
create table public.calendar_holidays (
  calendar_id   uuid not null references public.business_calendars(id) on delete restrict,
  holiday_date  date not null,
  name          text,
  primary key (calendar_id, holiday_date)
);

-- Each row is an immutable VERSION of a target. Changing a target = new row; old row gets effective_to.
create table public.sla_settings (
  id                         uuid primary key default gen_random_uuid(),
  department_id              uuid not null references public.departments(id) on delete restrict,
  stage                      public.sla_stage not null,
  order_type                 text not null default 'standard',
  target_duration            integer not null check (target_duration > 0),
  unit                       public.sla_unit not null,
  warning_threshold_pct      smallint not null default 80 check (warning_threshold_pct between 1 and 99),
  responsible_department_id  uuid not null references public.departments(id) on delete restrict,
  calendar_id                uuid references public.business_calendars(id) on delete restrict,
  is_active                  boolean not null default true,
  effective_from             timestamptz not null,
  effective_to               timestamptz,
  created_by                 uuid references public.profiles(id) on delete restrict,
  created_at                 timestamptz not null default now(),
  check (effective_to is null or effective_to > effective_from),
  -- no two ACTIVE versions of the same rule may overlap in time
  constraint sla_no_overlap exclude using gist (
    department_id with =, stage with =, order_type with =,
    tstzrange(effective_from, coalesce(effective_to, 'infinity')) with &&) where (is_active)
);
create index sla_settings_lookup_idx on public.sla_settings(stage, department_id, order_type, effective_from desc);
create function public.tg_sla_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'sla_settings versions cannot be deleted' using errcode='restrict_violation'; end if;
  if new.id<>old.id or new.department_id<>old.department_id or new.stage<>old.stage or new.order_type<>old.order_type
     or new.target_duration<>old.target_duration or new.unit<>old.unit or new.warning_threshold_pct<>old.warning_threshold_pct
     or new.responsible_department_id<>old.responsible_department_id or new.calendar_id is distinct from old.calendar_id
     or new.effective_from<>old.effective_from then
    raise exception 'sla_settings target fields are immutable; create a new version' using errcode='restrict_violation';
  end if;
  return new;
end $$;
create trigger sla_guard before update or delete on public.sla_settings for each row execute function public.tg_sla_guard();

create table public.sla_settings_history (
  id               bigint generated always as identity primary key,
  sla_setting_id   uuid references public.sla_settings(id) on delete restrict,
  action           text not null check (action in ('created','deactivated','expired')),
  changed_by       uuid references public.profiles(id) on delete restrict,
  changed_at       timestamptz not null default now(),
  old_values       jsonb,
  new_values       jsonb,
  reason           text
);
create trigger sla_history_append_only before update or delete on public.sla_settings_history for each row execute function public.tg_append_only();

-- Per-stage entry snapshot: freezes department, SLA version, calendar and deadline at stage entry.
create table public.order_stage_snapshots (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.orders(id) on delete restrict,
  stage               public.sla_stage not null,
  entered_at          timestamptz not null,
  entry_event_id      bigint references public.order_stage_events(id) on delete restrict,
  department_id       uuid references public.departments(id) on delete restrict,
  sla_setting_id      uuid references public.sla_settings(id) on delete restrict,   -- NULL => no target (shown "Unavailable")
  target_seconds      bigint check (target_seconds is null or target_seconds > 0),  -- copied for permanence (calendar time)
  warning_threshold_pct smallint,
  calendar_id         uuid references public.business_calendars(id) on delete restrict,
  calendar_snapshot   jsonb,
  deadline_at         timestamptz,
  exited_at           timestamptz,
  exit_event_id       bigint references public.order_stage_events(id) on delete restrict,
  outcome             text check (outcome in ('completed','cancelled')),
  created_at          timestamptz not null default now(),
  check ((exited_at is null) = (outcome is null)),
  check (exited_at is null or exited_at >= entered_at),
  check ((sla_setting_id is null) = (target_seconds is null))
);
create unique index stage_snapshots_one_open_uq on public.order_stage_snapshots(order_id, stage) where exited_at is null;
create index stage_snapshots_order_idx on public.order_stage_snapshots(order_id, stage, entered_at);
create index stage_snapshots_open_deadline_idx on public.order_stage_snapshots(deadline_at) where exited_at is null;
create index stage_snapshots_dept_idx on public.order_stage_snapshots(department_id, stage);
-- identity + entry data immutable; only exit columns may be written, once
create function public.tg_snapshot_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'snapshots cannot be deleted' using errcode='restrict_violation'; end if;
  if old.exited_at is not null then raise exception 'snapshot already closed' using errcode='restrict_violation'; end if;
  if new.id<>old.id or new.order_id<>old.order_id or new.stage<>old.stage or new.entered_at<>old.entered_at
     or new.sla_setting_id is distinct from old.sla_setting_id or new.target_seconds is distinct from old.target_seconds
     or new.deadline_at is distinct from old.deadline_at or new.department_id is distinct from old.department_id then
    raise exception 'snapshot entry data is immutable' using errcode='restrict_violation';
  end if;
  return new;
end $$;
create trigger snapshot_guard before update or delete on public.order_stage_snapshots for each row execute function public.tg_snapshot_guard();

do $$ declare t text; begin
  foreach t in array array['business_calendars','calendar_holidays','sla_settings','sla_settings_history','order_stage_snapshots'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop; end $$;
