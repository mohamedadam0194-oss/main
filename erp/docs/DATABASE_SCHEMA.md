# Database schema (Supabase Postgres)

All tables are in the schema `erp`, created by `supabase/migrations/`. The migration is the exact definition; this page explains it. Every table has `org_id` and `id`, which together are its primary key. The code uses camelCase names (`totalMinor`), the database snake_case (`total_minor`); `src/server/db.ts` converts.

Tables proposed in `CONTEXT.md` but absent here do not exist yet.

## Conventions

| Suffix or column | Type and meaning |
|---|---|
| `…_minor` | bigint, piastres or cents. `…_base_minor` is always EGP |
| `…_milli` | bigint, thousandths of a unit |
| `…_bps` | integer, hundredths of a percent |
| `amount`, `from_amount`, `to_amount`, `fee` | bigint minor units of the document's currency |
| `exchange_rate`, `accounting_rate` | numeric, EGP for 1 USD, handled as decimal text in the code |
| `date`, `posting_date`, `effective_date` | date, Africa/Cairo |
| `created_at`, `posted_at`, `at` | timestamptz |
| `currency` | `EGP` or `USD`, checked |
| *created stamp* | `created_by`, `created_by_name`, `created_at` |
| *used rate* | `exchange_rate`, `exchange_rate_id`, `exchange_rate_date`, `exchange_rate_source`, copied at posting |

## Tables

**Kind**: *ledger* is never changed after it is written · *document* changes only through its workflow · *derived* can be rebuilt from ledger records · *setup* is configuration.

| Table (id) | Kind | Main content | Refers to |
|---|---|---|---|
| `organizations` | setup | one row per company; locked while a change is saved | |
| `settings` (`accounting`), `currencies`, `tax_codes`, `warehouses` | setup | limits, currencies, tax rates, stores | |
| `chart_of_accounts` (code), `fiscal_periods` (`YYYY-MM`) | setup | accounts, open and closed months | |
| `users` (Supabase Auth user id) | setup | name, email, roles, active | Supabase Auth |
| `sessions` (hash of the cookie) | technical | user, expiry after 8 hours | |
| `customers`, `suppliers`, `products` | document | master data, credit limits, price rule, last purchase | |
| `exchange_rates` | document, fixed once decided | rate, kind, source, status `pending`/`approved`/`rejected` | |
| `journal_entries` | ledger (only `reversed_by` is added) | number, date, source, total | itself, for reversals |
| `journal_lines` (`{entry}_{nnn}`) | ledger | account, debit or credit, original amount and currency, rate, bank account, party, product | entries, accounts, bank accounts, products |
| `account_balances` (`{date}_{account}`) | derived | debit, credit and USD movement of one day | accounts |
| `treasury_accounts`, `treasury_balances` | setup, derived | banks and cash, balance in own currency and EGP | accounts |
| `party_balances` (`{type}_{id}_{currency}`) | derived | what a customer owes or a supplier is owed | |
| `purchase_orders`, `goods_receipts`, `vendor_bills`, `landed_costs` | document, ledger, document, ledger | purchasing, with quantity still to receive and bill on each order line | each other, entries |
| `stock_movements` | ledger | signed quantity and EGP value | products, warehouses |
| `stock_balances`, `stock_valuations` | derived | on hand and reserved; quantity and value | products, warehouses |
| `stock_adjustments` | ledger | reason, quantity, value | entries |
| `quotations`, `quotation_versions` | document, ledger | current offer and every earlier version | customers |
| `sales_orders`, `delivery_orders`, `invoices` | document, ledger, document | sales, with quantity reserved, delivered and invoiced on each order line | each other, entries |
| `payments`, `payment_allocations` | document, ledger (only `reversed` is added) | money in and out, exchange gain or loss per document | bank accounts, entries |
| `e_invoice_settings` (`issuer`) | setup | the company's tax registration, no credentials | |
| `e_invoices` | document, fixed once sent | each attempt to report an invoice: exact text, signature, ETA numbers, status | invoices |
| `currency_conversions`, `expenses` | ledger | exchanges, transfers, direct expenses | bank accounts, entries |
| `fx_revaluations` (date) | document | adjustments, entry and next-day reversal | entries |
| `document_sequences`, `idempotency_keys` | technical | next number; answers already given to a request | |
| `audit_logs` | ledger | who did what, when, with which input | |

Document lines, landed cost shares and price rules are JSON columns. They record what the document said, and are always read and written together with it.

## Saving a change

One command is one database transaction. It first locks the company's row, so changes to one company are saved one after another and balances, stock and document numbers cannot race. The document, journal, balances, stock, number, retry key and audit record are saved together or not at all. A command that waits more than 15 seconds for the lock is refused and can be sent again safely.

Journals and documents are limited to 200 lines, one payment to 100 documents. This suits a company posting a few entries per second. Migration of old data needs its own staged process.

## Rules the database enforces itself

These hold even if the application has a bug. `tests/integration/database-rules.test.ts` goes around the application to prove them.

- A journal entry must balance, have all its lines and fall in an open month, or nothing is saved.
- Ledger lines, stock movements, posted documents, audit records and approved rates cannot be changed. Only the columns that track settlement or reversal can.
- Nothing can be deleted, except sign-in sessions.
- Stock, reserved stock and bank balances cannot go below zero. A document cannot owe more than its total.
- An SKU, a document number and a supplier's invoice number cannot be used twice.
- Records can only refer to records that exist.

## Security

Only the server connects to the database. The schema `erp` is not published through Supabase's web API, its public roles have no rights on it, and row level security is on for every table with no policy, so nothing opens by accident. Each command declares its permission and each page checks one.

## Validation

Every input has a Zod schema next to its command in `src/server/commands/`. Totals, rates, statuses and permissions are recomputed on the server; the browser never sends them. Business rules raise a `DomainError` with a code that has English and Arabic texts.

## Changing the schema

Add a new file with `npx supabase migration new <name>`. Never edit a migration that has run on staging or production.

## Retention

Nothing expires. Retention periods need the accountant's and legal adviser's decision.
