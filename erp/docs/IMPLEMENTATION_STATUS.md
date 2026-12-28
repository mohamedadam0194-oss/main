# Implementation status

Last updated: 29 December 2026. Environment: Firebase emulators only. **Nothing is deployed to staging or production.**

Legend: ✅ works and tested · 🟡 partly built · ⬜ not built · n/a does not apply. "Tested" names the kind of test: U unit, I integration on the Firestore emulator, B through the screens in a browser.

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
| Accounting | VAT | 🟡 | 🟡 | ✅ | ✅ | ✅ | ✅ | ✅ | ⬜ | Tax codes and postings only. No return, no ETA e-invoice | Accountant confirms rates and obligations |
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
| Platform | Staging and production | 🟡 | 🟡 | ⬜ | n/a | n/a | n/a | n/a | ⬜ | Configured for Firebase App Hosting, not yet deployed. Firebase lists Next.js 16 as "preview", not fully supported | Worked examples pass on staging |

## Session of 29 December 2026

**Done.** Everything marked ✅ or 🟡 above, from an empty `erp/` folder. No existing file in the repository was changed. No existing database was touched; `DATABASE_SCHEMA.md` describes the new one.

**Test results**

| Check | Result |
|---|---|
| Types | clean |
| Unit | 76 of 76 passed |
| Integration, Firestore emulator | 50 of 50 passed |
| Browser | 3 of 3 passed |
| Known vulnerabilities in shipped packages | 0 |
| Deliberate faults (9: duplicates, closed period, stock, transfer, carrying value, self-approval, overdraft, permission, unapproved rate) | 8 caught. The ninth, removing the rate filter from the query, changes nothing because a second check, with its own unit test, rejects the rate |

**Limits of this evidence.** Synthetic data, one company, emulators. Not tested: a real Firestore project and its indexes, Storage rules, load, backup and restore, screen readers, VAT postings, and landed cost by value, weight, volume or manual shares end to end.

**Hosting moved to Firebase** (owner decision). The app was packaged with Firebase's own Next.js build tool (adapter 14.0.22, Next.js 16.5.3), and that package passed all 3 browser tests behind a proxy that changes the host name. Forwarding from `riwaq-s-erp` was checked in the hosting emulator. Neither has run on Firebase itself.

**Blocked.** Staging needs the console steps in `DEPLOYMENT.md`.

**Next, in order**

1. Staging, then both worked examples on it.
2. Accountant review of `ACCOUNTING_RULES.md`; owner decisions in `DECISIONS.md`.
3. Cancel orders and release reservations; advances; sales and purchase returns with credit notes.
4. Second-person approval for expenses, currency exchange and landed cost; approval limits.
5. Purchase requests and supplier comparison; price lists; bank reconciliation.
6. Projects and BOQ, installation, warranty; then the shop.
