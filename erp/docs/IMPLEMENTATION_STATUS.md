# Implementation status

Last updated: 29 December 2026. Environment: local Supabase stack, plus staging on Vercel and Supabase. **Production does not exist.**

Legend: ✅ works and tested · 🟡 partly built · ⬜ not built · n/a does not apply. "Tested" names the kind of test: U unit, I integration on the local database, B through the screens in a browser.

## Tracker

| Module | Feature | Frontend | Backend | Database | EGP | USD | Conversion | Accounting | Testing | Known issues | Accepted when |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Access | Sign-in, roles, permissions | ✅ | ✅ | ✅ | n/a | n/a | n/a | n/a | I, B | No second factor, no limits by amount | Role matrix approved by management |
| Currency | Rates: entry, approval, history, stale and missing blocks | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | U, I, B | Manual entry only | Finance runs a week of daily rates |
| Currency | Bank, supplier and customer rates | ✅ | 🟡 | ✅ | ✅ | ✅ | ⬜ | n/a | ⬜ | Stored, not used in pricing | Pricing can choose them |
| Currency | EGP, USD and dual view | 🟡 | ✅ | n/a | ✅ | ✅ | ✅ | ✅ | I, B | Some lists show original currency only | Every report offers the three views |
| Currency | Revaluation | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | U, I | Not covered in a browser test | Accountant approves method |
| Currency | USD exposure and simulator | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | U, I | No history over time | Finance agrees with a manual check |
| Accounting | Journals, chart of accounts, periods, reversals | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | U, I, B | No year-end close, no recurring entries | Accountant approves chart and rules |
| Accounting | Trial balance, P&L, balance sheet, cash flow, ledger, aging | ✅ | ✅ | ✅ | ✅ | 🟡 | ✅ | ✅ | I, B | The account ledger shows at most 2,000 lines per period. USD view is for management only | Agrees with accountant's figures |
| Accounting | Reconciliation check | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | I, B | Reads all records, slow with large history | No differences after a month of real use |
| Accounting | VAT | 🟡 | 🟡 | ✅ | ✅ | ✅ | ✅ | ✅ | ⬜ | Tax codes and postings only. No VAT return | Accountant confirms rates and obligations |
| Accounting | Egyptian e-invoicing (ETA): prepare, sign, send, check, cancel | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | U, I, B | **Never run against the real ETA system**: no credentials or seal yet. Signing is by file. No credit or debit notes, no withholding tax, no e-receipts. See `E_INVOICING.md` | ETA test system accepts signed invoices in both currencies |
| Treasury | Bank and cash accounts, transfers, currency exchange, expenses | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | I | No second approval on these | Approval policy decided |
| Treasury | Bank reconciliation, cheques, InstaPay | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | | Statement import matches the ledger |
| Payments | Receipts and payments, partial, cross-currency, reversal | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | U, I, B | No advances or unapplied credits | Both worked examples pass (they do) |
| Purchasing | Orders, approval, receipts, three-way match, bills | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | I, B | Stock items only; exact price match; an order cannot be cancelled | Purchasing completes one real import |
| Purchasing | Landed cost, five allocation methods | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | U, I, B | Goods in transit not tracked | Allocation agrees with import file |
| Purchasing | Requests, RFQ, supplier comparison, returns | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | | Full purchase cycle with a return |
| Inventory | Products, warehouses, stock, reservations, transfers, adjustments | ✅ | ✅ | ✅ | ✅ | n/a | n/a | ✅ | I, B | No serials, no count sheets, reservations do not expire | Count agrees with the books |
| Inventory | FIFO | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | | If the accountant chooses it |
| Sales | Quotations with versions, orders, deliveries, margin and credit checks | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | I, B | An order cannot be cancelled | Sales completes one real order |
| Sales | Invoices, reversal, bilingual print | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | I, B | PDF through browser print | Layout approved by the owner |
| Sales | Returns, credit and debit notes | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | | Stock, cost and receivable all reverse |
| Pricing | Fixed EGP, fixed USD, USD-linked, cost-plus, target margin | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | U | No price lists or price approval | Price list preview and approval |
| Reporting | Dashboard, Excel and CSV exports | ✅ | ✅ | n/a | ✅ | ✅ | ✅ | ✅ | U, B | No filters by brand, project or salesperson | Management agrees the figures |
| Audit | Record of every change | ✅ | ✅ | ✅ | n/a | n/a | n/a | n/a | I | Shows the latest 500 | Auditor can trace a posting |
| Projects | BOQ, budgets, costs, milestones, installation | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | Orders carry a project reference only | Project profit reconciles to the ledger |
| Service | Warranty, maintenance contracts, tickets | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | | |
| CRM | Leads and opportunities | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | Lives in Expert Smart; ownership undecided | |
| Shop | Website integration, POS | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | | |
| Company | HR, payroll, fixed assets, budgets, forecasts | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | | |
| Platform | Files, notifications, scheduled jobs, search, saved views | ⬜ | ⬜ | ⬜ | n/a | n/a | n/a | n/a | ⬜ | Lists filter the latest 300 records | |
| Platform | Staging and production | 🟡 | 🟡 | ⬜ | n/a | n/a | n/a | n/a | ⬜ | Both worked examples pass on staging | Worked examples pass on staging |

## E-invoicing, 29 December 2026

Built from the ETA's published specification. The text to sign matches the ETA's own published example letter for letter. Sending, lost answers, refusals and cancellation are tested against a stand-in for the ETA, not the ETA itself; signing is tested with throwaway keys. All tests pass: 98 unit, 102 integration, 5 browser. Migration `20261229000002_e_invoicing.sql` is on the staging database, which matches the local one exactly, and the merged code runs on staging. No e-invoice has been prepared there yet, and no ETA credentials are set.

Fixed on the way: the product list and the rate simulator failed as soon as one product had no USD replacement cost.

## Session of 29 December 2026

**Done.** Everything marked ✅ or 🟡 above, from an empty `erp/` folder. No existing file in the repository was changed. No existing database was touched; `DATABASE_SCHEMA.md` describes the new one.

**Test results**

| Check | Result |
|---|---|
| Types | clean |
| Unit | 74 of 74 passed |
| Integration, local Supabase Postgres 17 | 80 of 80 passed |
| Browser, production build with local Supabase Auth | 4 of 4 passed |
| Known vulnerabilities in shipped packages | 0 |
| Deliberate faults, first version (9) | 8 caught. The ninth, removing the rate filter from the query, changes nothing because a second check, with its own unit test, rejects the rate |
| Deliberate faults, database layer (3: no company lock, writing without reading first, keeping left-out values) | 1 caught at once; the other 2 had no test, got one, and are now caught |

**Limits of this evidence.** Synthetic data, one company, one computer. Not tested: load, backup and restore, screen readers, VAT postings, and landed cost by value, weight, volume or manual shares end to end.

**Platform moved to Supabase and Vercel** (owner decision, the same day). The database was rebuilt as 40 Postgres tables with the accounting rules enforced inside it. Sign-in moved to Supabase Auth, with a page to choose a password from a one-time link and a button for a new link. Accounting rules, screens and both worked examples are unchanged. All Firebase code and settings were removed. Nothing had been deployed or entered on Firebase, so no data was moved.

**Staging, 29 December.** The Supabase project `riwaq-erp-staging` (Frankfurt) has the core migration; its tables, constraints, indexes, triggers and functions match the local database exactly. Checked there, then rolled back: a balanced entry is accepted, and an unbalanced entry, a closed month, an edit and a deletion are refused. The Data API gives nothing from the ERP. The application is deployed to the Vercel project `riwaq-erp-staging`, in Frankfurt. It serves the sign-in page, refuses a false session after looking it up in the staging database (through the connection pooler, with the certificate checked), refuses a false sign-in token, and is closed to anyone without Vercel access.

**Worked examples on staging, 29 December.** Run on a separate deployment of the same code against the staging database, for a test company `staging-check-20261229`, with one account per role. The first example ran through the screens (browser test) and the second through the web API. Both gave the expected figures; the reconciliation report shows no differences; all 15 entries balance; a repeated receipt posted once. New users, one-time password links, role limits and refusals from other sites were checked in the same run. The test sign-in accounts were deleted afterwards. The test company's records stay, because the database deletes nothing; the real company does not see them.

**Waiting for the owner.** First sign-in on staging, which creates the company settings, the chart of accounts and the open months.

**Next, in order**

1. First sign-in on staging, then ETA test credentials and the signing service.
2. Accountant review of `ACCOUNTING_RULES.md`; owner decisions in `DECISIONS.md`.
3. Cancel orders and release reservations; advances; sales and purchase returns with credit notes.
4. Second-person approval for expenses, currency exchange and landed cost; approval limits.
5. Purchase requests and supplier comparison; price lists; bank reconciliation.
6. Projects and BOQ, installation, warranty; then the shop.
