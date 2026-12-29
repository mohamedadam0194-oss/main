-- Egyptian Tax Authority (ETA) e-invoicing. Credentials and seals are never stored here.

alter table erp.customers
  add column eta_type text check (eta_type in ('B','P','F')), -- company in Egypt, person, foreign company
  add column eta_address jsonb;
alter table erp.products
  add column eta_item_type text check (eta_item_type in ('EGS','GS1')), add column eta_item_code text, add column eta_unit text;
alter table erp.tax_codes
  add column eta_subtype text check (eta_subtype ~ '^V0(0[1-9]|10)$');

create table erp.e_invoice_settings (
  org_id text not null references erp.organizations, id text not null check (id = 'issuer'),
  registration_number text not null check (registration_number ~ '^\d{9}$'), name text not null, branch_id text not null, activity_code text not null check (activity_code ~ '^\d{4}$'), address jsonb not null,
  document_version text not null check (document_version in ('1.0','0.9')), person_id_threshold_minor bigint not null check (person_id_threshold_minor >= 0),
  updated_by text not null, updated_at timestamptz not null,
  primary key (org_id, id)
);

-- One row for each attempt to report an invoice. "document" is text, because the signature covers its exact letters and order.
create table erp.e_invoices (
  org_id text not null references erp.organizations, id text not null,
  invoice_id text not null, invoice_number text not null, document text not null, document_version text not null, total_amount numeric not null,
  status text not null check (status in ('prepared','signed','sending','submitted','valid','invalid','refused','rejected','cancelled','discarded')),
  signature text, signed_by text, signed_at timestamptz,
  environment text check (environment in ('preprod','production')), sent_by text, sent_at timestamptz,
  submission_uuid text, uuid text, long_id text, problem text, cancel_reason text, cancel_requested_at timestamptz, checked_at timestamptz,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), foreign key (org_id, invoice_id) references erp.invoices,
  check (status not in ('submitted','valid','invalid','rejected','cancelled') or uuid is not null)
);
create index on erp.e_invoices (org_id, invoice_id);
create unique index e_invoices_one_active on erp.e_invoices (org_id, invoice_id) where status in ('prepared','signed','sending','submitted','valid');

create trigger only_progress before update on erp.e_invoices for each row
  execute function erp.refuse_change_except('status', 'signature', 'signed_by', 'signed_at', 'environment', 'sent_by', 'sent_at', 'submission_uuid', 'uuid', 'long_id', 'problem', 'cancel_reason', 'cancel_requested_at', 'checked_at');
-- What the tax authority received stays exactly as it was sent.
create trigger sent_is_fixed before update on erp.e_invoices for each row when (old.uuid is not null)
  execute function erp.refuse_change_except('status', 'problem', 'cancel_reason', 'cancel_requested_at', 'checked_at');
create trigger finished_once before update on erp.e_invoices for each row when (old.status in ('invalid','refused','rejected','cancelled','discarded')) execute function erp.refuse_change();

do $$
declare t text;
begin
  foreach t in array array['e_invoice_settings','e_invoices'] loop
    execute format('create trigger no_delete before delete on erp.%I for each row execute function erp.refuse_change()', t);
    execute format('create trigger no_truncate before truncate on erp.%I for each statement execute function erp.refuse_change()', t);
    execute format('alter table erp.%I enable row level security', t);
    execute format('revoke all on erp.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
