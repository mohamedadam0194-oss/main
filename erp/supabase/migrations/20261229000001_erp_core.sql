-- RiwaQ Smart ERP. Amounts are whole piastres or cents (bigint), quantities are thousandths (bigint),
-- and exchange rates are exact decimals meaning 1 USD = X EGP.
-- The schema "erp" is not served by the Supabase Data API. Only the application server reaches it.
create schema erp;

create table erp.organizations (
  id text primary key,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- configuration and access
create table erp.settings (
  org_id text not null references erp.organizations, id text not null,
  rate_max_age_days int not null check (rate_max_age_days between 0 and 31),
  max_settlement_rate_deviation_bps int not null check (max_settlement_rate_deviation_bps >= 0),
  min_margin_bps int not null,
  valuation_method text not null check (valuation_method = 'weighted_average'),
  updated_by text, updated_at timestamptz,
  primary key (org_id, id)
);
create table erp.currencies (
  org_id text not null references erp.organizations, id text not null,
  code text not null, name text not null, name_ar text not null, symbol text not null, decimals int not null, base boolean not null,
  primary key (org_id, id)
);
create table erp.users (
  org_id text not null references erp.organizations, id text not null,
  name text not null, email text not null, roles jsonb not null check (jsonb_typeof(roles) = 'array'), active boolean not null,
  created_by text not null, created_by_name text, created_at timestamptz not null, updated_by text, updated_at timestamptz,
  primary key (org_id, id)
);
create table erp.sessions (
  org_id text not null references erp.organizations, id text not null, -- SHA-256 of the cookie value
  uid text not null, expires_at timestamptz not null,
  primary key (org_id, id)
);
create index on erp.sessions (org_id, uid);
create table erp.document_sequences (
  org_id text not null references erp.organizations, id text not null, next bigint not null check (next > 0),
  primary key (org_id, id)
);
create table erp.idempotency_keys (
  org_id text not null references erp.organizations, id text not null,
  fingerprint text not null, result jsonb not null, command text not null, at timestamptz not null,
  primary key (org_id, id)
);
create table erp.audit_logs (
  org_id text not null references erp.organizations, id text not null,
  command text not null, entity_id text, actor_id text not null, actor_name text not null, roles jsonb not null, at timestamptz not null,
  input text not null, result jsonb not null, correlation_id text not null,
  primary key (org_id, id)
);
create index on erp.audit_logs (org_id, at desc);

-- ---------------------------------------------------------------- accounts, periods, rates
create table erp.chart_of_accounts (
  org_id text not null references erp.organizations, id text not null,
  code text not null, name text not null, name_ar text not null,
  type text not null check (type in ('asset','liability','equity','revenue','cogs','expense','other_income','other_expense')),
  parent text, postable boolean not null, currency text check (currency in ('EGP','USD')),
  control text check (control in ('treasury','receivable','payable','inventory','grni')), active boolean not null,
  primary key (org_id, id), check (id = code)
);
create table erp.fiscal_periods (
  org_id text not null references erp.organizations, id text not null,
  period text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'), status text not null check (status in ('open','closed')),
  changed_by text, changed_at timestamptz,
  primary key (org_id, id), check (id = period)
);
create table erp.exchange_rates (
  org_id text not null references erp.organizations, id text not null,
  effective_date date not null, effective_time text not null,
  kind text not null check (kind in ('accounting','commercial')), scope text not null check (scope in ('general','bank','supplier','customer')), scope_name text,
  accounting_rate numeric not null check (accounting_rate > 0), buying_rate numeric check (buying_rate > 0), selling_rate numeric check (selling_rate > 0),
  bank_reference text, source text not null, notes text, base_currency text not null check (base_currency = 'EGP'), foreign_currency text not null check (foreign_currency = 'USD'),
  status text not null check (status in ('pending','approved','rejected')),
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  decided_by text, decided_by_name text, decided_at timestamptz, reason text,
  primary key (org_id, id)
);
create index on erp.exchange_rates (org_id, kind, status, effective_date desc);

-- ---------------------------------------------------------------- master data
create table erp.customers (
  org_id text not null references erp.organizations, id text not null,
  number text not null, name text not null, name_ar text, currency text not null check (currency in ('EGP','USD')), segment text, tax_number text, phone text, email text, address text,
  payment_terms_days int not null check (payment_terms_days >= 0), credit_limit_egp bigint, credit_limit_usd bigint, active boolean not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number)
);
create table erp.suppliers (like erp.customers including all);
alter table erp.suppliers add foreign key (org_id) references erp.organizations;
create table erp.products (
  org_id text not null references erp.organizations, id text not null,
  sku text not null, name_en text not null, name_ar text, brand text, category text, model text, barcode text,
  type text not null check (type in ('stock','installation','maintenance','engineering')), unit text not null,
  weight_grams bigint not null check (weight_grams >= 0), volume_cm3 bigint not null check (volume_cm3 >= 0), min_stock double precision not null check (min_stock >= 0),
  replacement_cost_usd_minor bigint check (replacement_cost_usd_minor >= 0), pricing jsonb, last_purchase jsonb, active boolean not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null, price_updated_at timestamptz, price_updated_by text,
  primary key (org_id, id), constraint products_sku_key unique (org_id, sku)
);
create table erp.warehouses (
  org_id text not null references erp.organizations, id text not null,
  name text not null, type text not null, active boolean not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id)
);
create table erp.tax_codes (
  org_id text not null references erp.organizations, id text not null,
  name text not null, rate_bps int not null check (rate_bps >= 0), active boolean not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id)
);
create table erp.treasury_accounts (
  org_id text not null references erp.organizations, id text not null,
  name text not null, kind text not null check (kind in ('cash','bank')), currency text not null check (currency in ('EGP','USD')), reference text, account_code text not null, active boolean not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), foreign key (org_id, account_code) references erp.chart_of_accounts
);

-- ---------------------------------------------------------------- general ledger
create table erp.journal_entries (
  org_id text not null references erp.organizations, id text not null,
  number text not null, posting_date date not null, memo text not null, source_type text not null, source_id text not null,
  reversal_of text, reversed_by text, total_minor bigint not null check (total_minor >= 0), line_count int not null check (line_count >= 2),
  posted_by text not null, posted_by_name text not null, posted_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number), unique (org_id, reversal_of),
  foreign key (org_id, reversal_of) references erp.journal_entries deferrable initially deferred,
  foreign key (org_id, reversed_by) references erp.journal_entries deferrable initially deferred
);
create index on erp.journal_entries (org_id, source_type, source_id);
create table erp.journal_lines (
  org_id text not null references erp.organizations, id text not null,
  entry_id text not null, entry_number text not null, line_index int not null, posting_date date not null,
  account_code text not null, account_type text not null, debit_minor bigint not null check (debit_minor >= 0), credit_minor bigint not null check (credit_minor >= 0),
  currency text not null check (currency in ('EGP','USD')), original_minor bigint not null, exchange_rate numeric not null check (exchange_rate > 0),
  treasury_account_id text, party_type text check (party_type in ('customer','supplier')), party_id text, product_id text, memo text not null, source_type text not null, source_id text not null,
  primary key (org_id, id), unique (org_id, entry_id, line_index),
  check (debit_minor = 0 or credit_minor = 0),
  check (currency = 'USD' or (exchange_rate = 1 and original_minor = debit_minor - credit_minor)),
  check ((party_type is null) = (party_id is null)),
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred,
  foreign key (org_id, account_code) references erp.chart_of_accounts,
  foreign key (org_id, treasury_account_id) references erp.treasury_accounts,
  foreign key (org_id, product_id) references erp.products
);
create index on erp.journal_lines (org_id, account_code, posting_date);
create index on erp.journal_lines (org_id, posting_date) where currency = 'USD';

-- Running totals, written in the same transaction as the lines and checked by Reports > Reconciliation check.
create table erp.account_balances (
  org_id text not null references erp.organizations, id text not null,
  date date not null, account_code text not null, account_type text not null, debit_minor bigint not null, credit_minor bigint not null, usd_minor bigint not null,
  primary key (org_id, id), unique (org_id, date, account_code), foreign key (org_id, account_code) references erp.chart_of_accounts
);
create table erp.treasury_balances (
  org_id text not null references erp.organizations, id text not null,
  currency text not null check (currency in ('EGP','USD')), original_minor bigint not null check (original_minor >= 0), base_minor bigint not null,
  primary key (org_id, id), foreign key (org_id, id) references erp.treasury_accounts deferrable initially deferred
);
create table erp.party_balances (
  org_id text not null references erp.organizations, id text not null,
  party_type text not null check (party_type in ('customer','supplier')), party_id text not null, currency text not null check (currency in ('EGP','USD')),
  original_minor bigint not null, base_minor bigint not null,
  primary key (org_id, id), unique (org_id, party_type, party_id, currency)
);
create table erp.fx_revaluations (
  org_id text not null references erp.organizations, id text not null,
  date date not null, status text not null check (status in ('pending','posted')),
  exchange_rate numeric not null check (exchange_rate > 0), exchange_rate_id text not null, exchange_rate_date date not null, exchange_rate_source text not null, adjustments jsonb not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null, entry_id text, reversal_entry_id text, posted_by text, posted_at timestamptz,
  primary key (org_id, id), unique (org_id, date),
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred,
  foreign key (org_id, reversal_entry_id) references erp.journal_entries deferrable initially deferred
);

-- ---------------------------------------------------------------- stock
create table erp.stock_balances (
  org_id text not null references erp.organizations, id text not null,
  product_id text not null, warehouse_id text not null, on_hand_milli bigint not null check (on_hand_milli >= 0), reserved_milli bigint not null check (reserved_milli between 0 and on_hand_milli),
  primary key (org_id, id), unique (org_id, warehouse_id, product_id),
  foreign key (org_id, product_id) references erp.products, foreign key (org_id, warehouse_id) references erp.warehouses
);
create table erp.stock_valuations (
  org_id text not null references erp.organizations, id text not null,
  product_id text not null, qty_milli bigint not null check (qty_milli >= 0), value_minor bigint not null check (value_minor >= 0),
  primary key (org_id, id), check (id = product_id), check (qty_milli > 0 or value_minor = 0), foreign key (org_id, product_id) references erp.products
);
create table erp.stock_movements (
  org_id text not null references erp.organizations, id text not null,
  type text not null, product_id text not null, warehouse_id text not null, date date not null, source_type text not null, source_id text not null, qty_milli bigint not null, value_minor bigint not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), foreign key (org_id, product_id) references erp.products, foreign key (org_id, warehouse_id) references erp.warehouses
);
create index on erp.stock_movements (org_id, product_id, date);
create table erp.stock_adjustments (
  org_id text not null references erp.organizations, id text not null,
  number text not null, product_id text not null, warehouse_id text not null, date date not null, direction text not null check (direction in ('increase','decrease')), qty bigint not null check (qty > 0), unit_cost bigint,
  reason text not null, value_minor bigint not null, entry_id text,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred
);

-- ---------------------------------------------------------------- purchasing
-- "lines" keeps what the document said when it was made, plus how much of each line is received, billed, delivered or invoiced.
create table erp.purchase_orders (
  org_id text not null references erp.organizations, id text not null,
  number text not null, supplier_id text not null, supplier_name text not null, currency text not null check (currency in ('EGP','USD')), date date not null, expected_date date, payment_terms text, project_reference text,
  lines jsonb not null, total_minor bigint not null check (total_minor >= 0), status text not null check (status in ('draft','approved','partially_received','received')),
  created_by text not null, created_by_name text not null, created_at timestamptz not null, approved_by text, approved_by_name text, approved_at timestamptz,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, supplier_id) references erp.suppliers
);
create index on erp.purchase_orders (org_id, status);
create table erp.goods_receipts (
  org_id text not null references erp.organizations, id text not null,
  number text not null, purchase_order_id text not null, purchase_order_number text not null, supplier_name text not null, warehouse_id text not null, date date not null, currency text not null check (currency in ('EGP','USD')),
  exchange_rate numeric not null check (exchange_rate > 0), exchange_rate_id text not null, exchange_rate_date date not null, exchange_rate_source text not null,
  lines jsonb not null, total_base_minor bigint not null check (total_base_minor >= 0), entry_id text,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, purchase_order_id) references erp.purchase_orders, foreign key (org_id, warehouse_id) references erp.warehouses,
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred
);
create index on erp.goods_receipts (org_id, purchase_order_id);
create table erp.landed_costs (
  org_id text not null references erp.organizations, id text not null,
  number text not null, receipt_id text not null, receipt_number text not null, date date not null, method text not null, components jsonb not null, allocations jsonb not null, total_base_minor bigint not null check (total_base_minor > 0), entry_id text not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, receipt_id) references erp.goods_receipts, foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred
);
create table erp.vendor_bills (
  org_id text not null references erp.organizations, id text not null,
  number text not null, kind text not null check (kind in ('goods','landed_cost')), supplier_invoice_no text not null, date date not null, due_date date not null,
  party_type text not null check (party_type = 'supplier'), party_id text not null, party_name text not null, currency text not null check (currency in ('EGP','USD')),
  exchange_rate numeric not null check (exchange_rate > 0), exchange_rate_id text not null, exchange_rate_date date not null, exchange_rate_source text not null,
  net_minor bigint not null, tax_minor bigint not null, total_minor bigint not null check (total_minor = net_minor + tax_minor), total_base_minor bigint not null,
  outstanding_minor bigint not null check (outstanding_minor between 0 and total_minor), outstanding_base_minor bigint not null check (outstanding_base_minor between 0 and total_base_minor),
  document_status text not null check (document_status in ('posted','reversed')), payment_status text not null check (payment_status in ('unpaid','partially_paid','paid')),
  lines jsonb not null, tax_code_id text, purchase_order_id text, purchase_order_number text, rate_difference_minor bigint, landed_cost_id text, entry_id text not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number),
  foreign key (org_id, party_id) references erp.suppliers, foreign key (org_id, purchase_order_id) references erp.purchase_orders, foreign key (org_id, landed_cost_id) references erp.landed_costs deferrable initially deferred,
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred
);
-- The same supplier invoice can be entered only once, whatever its capitals or spaces.
create unique index vendor_bills_supplier_invoice_key on erp.vendor_bills (org_id, party_id, upper(btrim(supplier_invoice_no)));
create index on erp.vendor_bills (org_id, purchase_order_id);
create index on erp.vendor_bills (org_id, due_date) where outstanding_minor > 0;

-- ---------------------------------------------------------------- sales
create table erp.quotations (
  org_id text not null references erp.organizations, id text not null,
  number text not null, version int not null check (version > 0), status text not null check (status in ('open','accepted')), customer_id text not null, customer_name text not null, currency text not null check (currency in ('EGP','USD')),
  date date not null, valid_until date not null, show_secondary boolean not null, payment_terms text, delivery_terms text, warranty text, notes text, lines jsonb not null, total_minor bigint not null check (total_minor >= 0), rate jsonb,
  created_by text not null, created_by_name text not null, created_at timestamptz not null, revised_by text, revised_at timestamptz, sales_order_id text, accepted_at timestamptz,
  primary key (org_id, id), foreign key (org_id, customer_id) references erp.customers
);
create unique index quotations_number_key on erp.quotations (org_id, number);
create table erp.quotation_versions (like erp.quotations including defaults including constraints);
alter table erp.quotation_versions add column quotation_id text not null, add primary key (org_id, id), add foreign key (org_id, quotation_id) references erp.quotations, add unique (org_id, quotation_id, version);
create table erp.sales_orders (
  org_id text not null references erp.organizations, id text not null,
  number text not null, customer_id text not null, customer_name text not null, currency text not null check (currency in ('EGP','USD')), date date not null, quotation_id text, lines jsonb not null, total_minor bigint not null check (total_minor >= 0),
  status text not null check (status in ('draft','confirmed')), delivery_status text not null check (delivery_status in ('pending','partial','delivered')), warehouse_id text,
  created_by text not null, created_by_name text not null, created_at timestamptz not null, confirmed_by text, confirmed_at timestamptz,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, customer_id) references erp.customers, foreign key (org_id, quotation_id) references erp.quotations, foreign key (org_id, warehouse_id) references erp.warehouses
);
create index on erp.sales_orders (org_id, status);
create table erp.delivery_orders (
  org_id text not null references erp.organizations, id text not null,
  number text not null, sales_order_id text not null, sales_order_number text not null, customer_name text not null, warehouse_id text not null, date date not null, lines jsonb not null, cost_minor bigint not null check (cost_minor >= 0), entry_id text,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, sales_order_id) references erp.sales_orders, foreign key (org_id, warehouse_id) references erp.warehouses,
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred
);
create index on erp.delivery_orders (org_id, sales_order_id);
create table erp.invoices (
  org_id text not null references erp.organizations, id text not null,
  number text not null, sales_order_id text not null, sales_order_number text not null, date date not null, due_date date not null,
  party_type text not null check (party_type = 'customer'), party_id text not null, party_name text not null, currency text not null check (currency in ('EGP','USD')),
  exchange_rate numeric not null check (exchange_rate > 0), exchange_rate_id text not null, exchange_rate_date date not null, exchange_rate_source text not null,
  net_minor bigint not null, tax_minor bigint not null, tax_rate_bps int not null, tax_code_id text, total_minor bigint not null check (total_minor = net_minor + tax_minor and total_minor > 0), total_base_minor bigint not null,
  outstanding_minor bigint not null check (outstanding_minor between 0 and total_minor), outstanding_base_minor bigint not null check (outstanding_base_minor between 0 and total_base_minor),
  document_status text not null check (document_status in ('posted','reversed')), payment_status text not null check (payment_status in ('unpaid','partially_paid','paid')),
  lines jsonb not null, entry_id text not null, created_by text not null, created_by_name text not null, created_at timestamptz not null,
  reversal_entry_id text, reversed_by text, reversed_at timestamptz, reversal_reason text,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, sales_order_id) references erp.sales_orders, foreign key (org_id, party_id) references erp.customers,
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred, foreign key (org_id, reversal_entry_id) references erp.journal_entries deferrable initially deferred
);
create index on erp.invoices (org_id, sales_order_id);
create index on erp.invoices (org_id, due_date) where outstanding_minor > 0;

-- ---------------------------------------------------------------- money in and out
create table erp.payments (
  org_id text not null references erp.organizations, id text not null,
  number text not null, direction text not null check (direction in ('in','out')), status text not null check (status in ('pending_approval','posted','rejected','reversed')),
  treasury_account_id text not null, account_name text not null, date date not null, amount bigint not null check (amount > 0), fee bigint check (fee > 0), reference text, allocations jsonb not null,
  currency text not null check (currency in ('EGP','USD')), document_currency text not null check (document_currency in ('EGP','USD')), party_id text not null, party_name text not null,
  exchange_rate numeric check (exchange_rate > 0), exchange_rate_id text, exchange_rate_date date, exchange_rate_source text, settlement_rate numeric not null check (settlement_rate > 0),
  base_minor bigint, fx_gain_minor bigint, expected_fx_gain_minor bigint, entry_id text, posted_by text, posted_at timestamptz,
  created_by text not null, created_by_name text not null, created_at timestamptz not null, approved_by text, approved_by_name text, approved_at timestamptz,
  rejected_by text, rejected_at timestamptz, rejection_reason text, reversal_entry_id text, reversed_by text, reversed_at timestamptz, reversal_reason text,
  primary key (org_id, id), unique (org_id, number), check ((status in ('posted','reversed')) = (entry_id is not null)),
  foreign key (org_id, treasury_account_id) references erp.treasury_accounts,
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred, foreign key (org_id, reversal_entry_id) references erp.journal_entries deferrable initially deferred
);
create index on erp.payments (org_id, status);
create table erp.payment_allocations (
  org_id text not null references erp.organizations, id text not null,
  payment_id text not null, collection text not null check (collection in ('invoices','vendorBills')), document_id text not null, document_number text not null, currency text not null check (currency in ('EGP','USD')),
  amount_minor bigint not null check (amount_minor > 0), carrying_minor bigint not null, settlement_base_minor bigint not null, fx_gain_minor bigint not null, date date not null,
  document_rate numeric not null, settlement_rate numeric not null, reversed boolean not null default false,
  primary key (org_id, id), foreign key (org_id, payment_id) references erp.payments deferrable initially deferred
);
create index on erp.payment_allocations (org_id, document_id);
create index on erp.payment_allocations (org_id, date);
create table erp.currency_conversions (
  org_id text not null references erp.organizations, id text not null,
  number text not null, from_account_id text not null, to_account_id text not null, from_name text not null, to_name text not null, from_currency text not null, to_currency text not null, date date not null,
  from_amount bigint not null check (from_amount > 0), to_amount bigint not null check (to_amount > 0), fee bigint check (fee > 0), reference text, actual_rate numeric not null check (actual_rate > 0),
  exchange_rate numeric not null check (exchange_rate > 0), exchange_rate_id text not null, exchange_rate_date date not null, exchange_rate_source text not null, fx_gain_minor bigint not null, entry_id text not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, from_account_id) references erp.treasury_accounts, foreign key (org_id, to_account_id) references erp.treasury_accounts,
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred
);
create table erp.expenses (
  org_id text not null references erp.organizations, id text not null,
  number text not null, treasury_account_id text not null, treasury_name text not null, date date not null, expense_account text not null, account_name text not null, amount bigint not null check (amount > 0), payee text, memo text not null,
  currency text not null check (currency in ('EGP','USD')), exchange_rate numeric not null check (exchange_rate > 0), exchange_rate_id text not null, exchange_rate_date date not null, exchange_rate_source text not null, base_minor bigint not null, entry_id text not null,
  created_by text not null, created_by_name text not null, created_at timestamptz not null,
  primary key (org_id, id), unique (org_id, number), foreign key (org_id, treasury_account_id) references erp.treasury_accounts, foreign key (org_id, expense_account) references erp.chart_of_accounts,
  foreign key (org_id, entry_id) references erp.journal_entries deferrable initially deferred
);

-- ---------------------------------------------------------------- rules the database enforces whatever the application does
create function erp.refuse_change() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception '% records are permanent. Post a correction instead.', tg_table_name using errcode = 'restrict_violation';
end $$;

-- Only the named columns may change; everything else about a posted record is fixed.
create function erp.refuse_change_except() returns trigger language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - tg_argv) is distinct from (to_jsonb(old) - tg_argv) then
    raise exception '% records are permanent. Post a correction instead.', tg_table_name using errcode = 'restrict_violation';
  end if;
  return new;
end $$;

create function erp.check_posting_period() returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from erp.fiscal_periods p where p.org_id = new.org_id and p.id = to_char(new.posting_date, 'YYYY-MM') and p.status = 'open') then
    raise exception 'The fiscal period of % is not open', new.posting_date using errcode = 'restrict_violation';
  end if;
  return new;
end $$;

-- Checked when the transaction commits, once all lines are in.
create function erp.check_entry() returns trigger language plpgsql set search_path = '' as $$
declare
  org text := new.org_id;
  entry text := case tg_table_name when 'journal_entries' then new.id else to_jsonb(new) ->> 'entry_id' end;
begin
  if not exists (
    select 1 from erp.journal_entries e
    join lateral (select count(*) n, sum(l.debit_minor) d, sum(l.credit_minor) c, bool_and(l.posting_date = e.posting_date) same_date from erp.journal_lines l where l.org_id = e.org_id and l.entry_id = e.id) l on true
    where e.org_id = org and e.id = entry and l.n = e.line_count and l.d = e.total_minor and l.c = e.total_minor and l.same_date
  ) then
    raise exception 'Journal entry % does not balance', entry using errcode = 'check_violation';
  end if;
  return null;
end $$;

create trigger period_open before insert on erp.journal_entries for each row execute function erp.check_posting_period();
create constraint trigger entry_balances after insert on erp.journal_entries deferrable initially deferred for each row execute function erp.check_entry();
create constraint trigger entry_balances after insert on erp.journal_lines deferrable initially deferred for each row execute function erp.check_entry();
create trigger only_reversal_link before update on erp.journal_entries for each row execute function erp.refuse_change_except('reversed_by');
create trigger reversal_link_once before update on erp.journal_entries for each row when (old.reversed_by is not null) execute function erp.refuse_change();
create trigger decided_once before update on erp.exchange_rates for each row when (old.status <> 'pending') execute function erp.refuse_change();
create trigger only_decision before update on erp.exchange_rates for each row execute function erp.refuse_change_except('status', 'decided_by', 'decided_by_name', 'decided_at', 'reason');
create trigger only_reversed before update on erp.payment_allocations for each row execute function erp.refuse_change_except('reversed');
create trigger only_settlement before update on erp.invoices for each row execute function erp.refuse_change_except('outstanding_minor', 'outstanding_base_minor', 'payment_status', 'document_status', 'reversal_entry_id', 'reversed_by', 'reversed_at', 'reversal_reason');
create trigger only_settlement before update on erp.vendor_bills for each row execute function erp.refuse_change_except('outstanding_minor', 'outstanding_base_minor', 'payment_status', 'document_status');

do $$
declare t text;
begin
  foreach t in array array['journal_lines','audit_logs','stock_movements','stock_adjustments','goods_receipts','landed_costs','delivery_orders','quotation_versions','currency_conversions','expenses','idempotency_keys'] loop
    execute format('create trigger permanent before update on erp.%I for each row execute function erp.refuse_change()', t);
  end loop;
  -- Nothing in the ERP is ever deleted, except expired sign-in sessions.
  for t in select tablename from pg_catalog.pg_tables where schemaname = 'erp' loop
    if t <> 'sessions' then
      execute format('create trigger no_delete before delete on erp.%I for each row execute function erp.refuse_change()', t);
      execute format('create trigger no_truncate before truncate on erp.%I for each statement execute function erp.refuse_change()', t);
    end if;
    execute format('alter table erp.%I enable row level security', t);
  end loop;
end $$;

-- No policies on purpose: browsers and Supabase API keys get nothing, even if this schema is ever exposed by mistake.
revoke all on schema erp from public, anon, authenticated, service_role;
revoke all on all tables in schema erp from public, anon, authenticated, service_role;
revoke all on all functions in schema erp from public, anon, authenticated, service_role;
