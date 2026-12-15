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
