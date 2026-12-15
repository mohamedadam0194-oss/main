-- 0002 imports (referenced by orders), orders, order_stage_events, order_status_history
create table public.import_batches (
  id               uuid primary key default gen_random_uuid(),
  file_name        text not null,
  file_hash        text not null,                      -- sha256 hex of uploaded bytes (retry/duplicate protection)
  file_format      text not null check (file_format in ('xlsx','csv')),
  import_mode      text not null default 'all_or_nothing' check (import_mode in ('all_or_nothing','valid_rows_only')),
  status           text not null default 'validating' check (status in ('validating','committed','failed','rolled_back')),
  operator_id      uuid not null references public.profiles(id) on delete restrict,
  submitted_count  integer not null default 0 check (submitted_count >= 0),
  success_count    integer not null default 0 check (success_count >= 0),
  failed_count     integer not null default 0 check (failed_count >= 0),
  skipped_count    integer not null default 0 check (skipped_count >= 0),
  created_at       timestamptz not null default now(),
  committed_at     timestamptz,
  check (success_count + failed_count + skipped_count <= submitted_count),
  check ((status = 'committed') = (committed_at is not null))
);
-- the same file bytes can be committed only once
create unique index import_batches_committed_hash_uq on public.import_batches(file_hash) where status = 'committed';
create index import_batches_operator_idx on public.import_batches(operator_id, created_at desc);

create table public.import_errors (
  id          bigint generated always as identity primary key,
  batch_id    uuid not null references public.import_batches(id) on delete restrict,
  row_number  integer not null check (row_number > 0),
  column_name text,
  error_code  text not null,
  message     text not null,
  raw_row     jsonb,
  created_at  timestamptz not null default now()
);
create index import_errors_batch_idx on public.import_errors(batch_id, row_number);

create sequence public.order_number_seq start 1;

create table public.orders (
  id                            uuid primary key default gen_random_uuid(),
  order_number                  text not null unique
                                  default ('ORD-' || lpad(nextval('public.order_number_seq')::text, 8, '0')),
  external_source               text,                      -- e.g. 'excel_import', 'legacy_sheet'
  external_reference            text,                      -- never a substitute for id/order_number
  customer_name                 text not null check (length(btrim(customer_name)) > 0),
  customer_phone                text not null check (length(btrim(customer_phone)) > 0),   -- TEXT: preserves +, leading zeros
  sales_representative_id       uuid not null references public.sales_representatives(id) on delete restrict,
  order_received_at             timestamptz not null,
  expected_collection_at        timestamptz,
  warehouse_status              public.warehouse_status not null default 'Pending Preparation',
  delivery_status               public.delivery_status not null default 'Not Delivered',
  delivery_confirmation_status  public.delivery_confirmation_status not null default 'Pending Confirmation',
  payment_status                public.payment_status not null default 'Pending',
  order_status                  public.order_status not null default 'New',
  responsible_department_id     uuid references public.departments(id) on delete restrict,
  delay_reason                  text,
  order_description             text,
  order_amount                  numeric(14,2) check (order_amount is null or order_amount >= 0),  -- NULL = unknown, 0 = genuine zero
  currency                      char(3) check (currency is null or currency ~ '^[A-Z]{3}$'),
  notes                         text,
  additional_information        jsonb not null default '{}'::jsonb,
  submitted_at                  timestamptz not null default now(),
  registered_at                 timestamptz,
  registered_by                 uuid references public.profiles(id) on delete restrict,
  completed_at                  timestamptz,               -- current completion only (NULL after reopen); every completion stays in events
  cancelled_at                  timestamptz,
  cancellation_reason           text,
  archived_at                   timestamptz,               -- soft archive; rows are never auto-deleted
  import_batch_id               uuid references public.import_batches(id) on delete restrict,
  version                       integer not null default 1,
  created_by                    uuid not null references public.profiles(id) on delete restrict,
  created_at                    timestamptz not null default now(),
  updated_at                    timestamptz not null default now(),

  constraint orders_amount_needs_currency check (order_amount is null or currency is not null),
  constraint orders_external_pair check ((external_source is null) = (external_reference is null)),
  -- I2: Delivered/Completed <=> delivery_status Delivered (so a Cancelled order can never be Delivered)
  constraint orders_delivery_matches_status check (
    (order_status in ('Delivered','Completed')) = (delivery_status = 'Delivered')),
  -- I3: Completed <=> delivered AND verified AND paid
  constraint orders_completed_rule check (
    (order_status = 'Completed') = (delivery_status = 'Delivered'
       and delivery_confirmation_status = 'Confirmed' and payment_status = 'Confirmed')),
  -- verification is meaningless before delivery
  constraint orders_confirm_needs_delivery check (
    delivery_confirmation_status = 'Pending Confirmation' or delivery_status = 'Delivered'),
  constraint orders_cancel_fields check ((order_status = 'Cancelled') = (cancelled_at is not null)),
  constraint orders_completed_at check ((order_status = 'Completed') = (completed_at is not null)),
  constraint orders_registered_pair check ((registered_at is null) = (registered_by is null)),
  constraint orders_collection_after_receipt check (expected_collection_at is null or expected_collection_at >= order_received_at)
);
create unique index orders_external_uq on public.orders(external_source, external_reference) where external_source is not null;

create function public.tg_orders_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'orders cannot be deleted (archive instead)' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.order_number <> old.order_number or new.created_at <> old.created_at
       or new.created_by <> old.created_by or new.submitted_at <> old.submitted_at then
      raise exception 'immutable order identity/creation columns cannot change' using errcode = 'restrict_violation';
    end if;
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end $$;
create trigger orders_guard before update or delete on public.orders for each row execute function public.tg_orders_guard();

-- Events: append-only, server-authoritative recorded_at, effective_at preserved as supplied.
create table public.order_stage_events (
  id                 bigint generated always as identity primary key,
  order_id           uuid not null references public.orders(id) on delete restrict,
  event_type         public.order_event_type not null,
  previous_values    jsonb,
  new_values         jsonb,
  effective_at       timestamptz not null,
  recorded_at        timestamptz not null default now(),
  actor_id           uuid references public.profiles(id) on delete restrict,   -- NULL only for system events
  is_system          boolean not null default false,
  reason             text,
  notes              text,
  department_id      uuid references public.departments(id) on delete restrict, -- department AT event time
  idempotency_key    text,
  import_batch_id    uuid references public.import_batches(id) on delete restrict,
  constraint events_actor_or_system check ((actor_id is not null) <> is_system),
  constraint events_reason_required check (
    event_type not in ('delivery_verification_reversed','payment_reversed','order_cancelled','correction_applied')
    or length(btrim(coalesce(reason,''))) > 0)
);
create unique index order_events_idem_uq on public.order_stage_events(order_id, idempotency_key) where idempotency_key is not null;
create function public.tg_events_stamp() returns trigger language plpgsql as $$
begin new.recorded_at := now(); return new; end $$;
create trigger events_stamp before insert on public.order_stage_events for each row execute function public.tg_events_stamp();
create trigger events_append_only before update or delete on public.order_stage_events for each row execute function public.tg_append_only();

create table public.order_status_history (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.orders(id) on delete restrict,
  event_id    bigint references public.order_stage_events(id) on delete restrict,
  domain      text not null check (domain in ('order_status','warehouse_status','delivery_status','delivery_confirmation_status','payment_status')),
  old_value   text,
  new_value   text not null,
  changed_at  timestamptz not null default now(),
  changed_by  uuid references public.profiles(id) on delete restrict,
  check (old_value is distinct from new_value)
);
create trigger status_history_append_only before update or delete on public.order_status_history for each row execute function public.tg_append_only();

do $$ declare t text; begin
  foreach t in array array['import_batches','import_errors','orders','order_stage_events','order_status_history'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop; end $$;
revoke all on sequence public.order_number_seq from anon, authenticated;
