-- 0003 delivery_confirmations, payment_confirmations, payments, order_assignments, operational_notes, activity_logs
-- A confirmation row is one confirm->(optional reverse) cycle. Re-confirming after a reversal creates a NEW row.
create table public.delivery_confirmations (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.orders(id) on delete restrict,
  confirmed_at        timestamptz not null default now(),   -- server timestamp of the check
  confirmed_by        uuid not null references public.profiles(id) on delete restrict,
  confirm_event_id    bigint references public.order_stage_events(id) on delete restrict,
  reversed_at         timestamptz,
  reversed_by         uuid references public.profiles(id) on delete restrict,
  reversal_reason     text,
  reverse_event_id    bigint references public.order_stage_events(id) on delete restrict,
  constraint dc_reversal_all_or_none check (
    (reversed_at is null) = (reversed_by is null) and (reversed_at is null) = (reversal_reason is null)),
  constraint dc_reversal_reason_nonblank check (reversal_reason is null or length(btrim(reversal_reason)) > 0),
  constraint dc_reverse_after_confirm check (reversed_at is null or reversed_at >= confirmed_at)
);
create unique index delivery_confirmations_one_active_uq on public.delivery_confirmations(order_id) where reversed_at is null;
create index delivery_confirmations_order_idx on public.delivery_confirmations(order_id, confirmed_at);

create table public.payment_confirmations (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.orders(id) on delete restrict,
  confirmed_at        timestamptz not null default now(),
  confirmed_by        uuid not null references public.profiles(id) on delete restrict,
  confirm_event_id    bigint references public.order_stage_events(id) on delete restrict,
  evidence_reference  text,                               -- receipt/transfer reference when available
  evidence_notes      text,
  reversed_at         timestamptz,
  reversed_by         uuid references public.profiles(id) on delete restrict,
  reversal_reason     text,
  reverse_event_id    bigint references public.order_stage_events(id) on delete restrict,
  constraint pc_reversal_all_or_none check (
    (reversed_at is null) = (reversed_by is null) and (reversed_at is null) = (reversal_reason is null)),
  constraint pc_reversal_reason_nonblank check (reversal_reason is null or length(btrim(reversal_reason)) > 0),
  constraint pc_reverse_after_confirm check (reversed_at is null or reversed_at >= confirmed_at)
);
create unique index payment_confirmations_one_active_uq on public.payment_confirmations(order_id) where reversed_at is null;
create index payment_confirmations_order_idx on public.payment_confirmations(order_id, confirmed_at);

-- Actual collected amounts (only real records; NULL confirmation amount is represented by no row, never by 0).
create table public.payments (
  id                        uuid primary key default gen_random_uuid(),
  payment_confirmation_id   uuid not null references public.payment_confirmations(id) on delete restrict,
  order_id                  uuid not null references public.orders(id) on delete restrict,
  amount                    numeric(14,2) not null check (amount >= 0),
  currency                  char(3) not null check (currency ~ '^[A-Z]{3}$'),
  received_at               timestamptz,                  -- actual payment date if known
  method                    text,
  reference                 text,
  created_by                uuid not null references public.profiles(id) on delete restrict,
  created_at                timestamptz not null default now()
);
create index payments_order_idx on public.payments(order_id);
create index payments_confirmation_idx on public.payments(payment_confirmation_id);
create trigger payments_append_only before update or delete on public.payments for each row execute function public.tg_append_only();

-- Guard: only reversal columns of a confirmation may change, and only once.
create function public.tg_confirmation_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '% rows cannot be deleted', tg_table_name using errcode='restrict_violation'; end if;
  if old.reversed_at is not null then raise exception '% already reversed', tg_table_name using errcode='restrict_violation'; end if;
  if new.id <> old.id or new.order_id <> old.order_id or new.confirmed_at <> old.confirmed_at
     or new.confirmed_by <> old.confirmed_by or new.confirm_event_id is distinct from old.confirm_event_id then
    raise exception 'only reversal columns of % may be updated', tg_table_name using errcode='restrict_violation';
  end if;
  return new;
end $$;
create trigger dc_guard before update or delete on public.delivery_confirmations for each row execute function public.tg_confirmation_guard();
create trigger pc_guard before update or delete on public.payment_confirmations for each row execute function public.tg_confirmation_guard();

create table public.order_assignments (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.orders(id) on delete restrict,
  department_id     uuid not null references public.departments(id) on delete restrict,
  assigned_user_id  uuid references public.profiles(id) on delete restrict,   -- NULL = whole department
  assigned_by       uuid references public.profiles(id) on delete restrict,
  assigned_at       timestamptz not null default now(),
  ended_at          timestamptz,
  reason            text,
  check (ended_at is null or ended_at >= assigned_at)
);
create unique index order_assignments_one_current_uq on public.order_assignments(order_id) where ended_at is null;
create index order_assignments_user_idx on public.order_assignments(assigned_user_id) where ended_at is null;
create index order_assignments_dept_idx on public.order_assignments(department_id) where ended_at is null;

create table public.operational_notes (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders(id) on delete restrict,
  author_id      uuid not null references public.profiles(id) on delete restrict,
  department_id  uuid references public.departments(id) on delete restrict,
  body           text not null check (length(btrim(body)) > 0),
  is_internal    boolean not null default true,
  created_at     timestamptz not null default now()
);
create index operational_notes_order_idx on public.operational_notes(order_id, created_at);
create trigger notes_append_only before update or delete on public.operational_notes for each row execute function public.tg_append_only();

create table public.activity_logs (
  id           bigint generated always as identity primary key,
  actor_id     uuid references public.profiles(id) on delete restrict,
  action       text not null,
  entity_type  text not null,
  entity_id    text,
  order_id     uuid references public.orders(id) on delete restrict,
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index activity_logs_actor_idx on public.activity_logs(actor_id, created_at desc);
create index activity_logs_order_idx on public.activity_logs(order_id, created_at);
create index activity_logs_entity_idx on public.activity_logs(entity_type, entity_id);
create trigger activity_append_only before update or delete on public.activity_logs for each row execute function public.tg_append_only();

do $$ declare t text; begin
  foreach t in array array['delivery_confirmations','payment_confirmations','payments','order_assignments','operational_notes','activity_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop; end $$;
