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
