# Decisions

| # | Decision | Reason | Approved by |
|---|---|---|---|
| 1 | The ERP lives in `erp/`; the earlier prototype at the root is untouched | Preserve existing work | Proposed |
| 2 | All reads and writes go through the server; browsers cannot reach the database | One place for permissions and accounting rules | Proposed |
| 3 | One database transaction per command, and one command at a time per company | Ledger, stock, document and audit record succeed or fail together | Proposed |
| 4 | Balances are updated with each posting and can be rebuilt | Fast reports that can be proven against the ledger | Proposed |
| 5 | Weighted average stock cost | Simplest perpetual method; FIFO needs cost layers | Accountant pending |
| 6 | Revaluation reverses the next day | Prevents recognising a difference twice | Accountant pending |
| 7 | Quantities in thousandths, money in minor units, rates as text | No floating point in financial figures | Proposed |
| 8 | The `ENABLE_*` and currency variables proposed in `CONTEXT.md` are not added | Nothing would read them. Currencies are fixed in code and the limits are settings in the database | Proposed |
| 10 | Documents are printed or saved as PDF by the browser | No server PDF engine to run yet | Proposed |
| 11 | Supabase holds the database and the sign-in accounts, instead of Firebase | Owner's choice after Google blocked the Firebase server key. It replaces the "no Supabase" rule of version 4.0 | Mohamed, 29 December 2026 |
| 12 | The app runs on Vercel | Supabase does not host this kind of app | Mohamed, 29 December 2026 |
| 13 | Accounting rules are also enforced inside the database | A mistake in the code cannot unbalance the ledger or change a posted record | Proposed |
| 14 | The ERP keeps its own 8-hour sessions | Access ends at once when a session is closed or a password changes | Proposed |
| 15 | App and database in Frankfurt | Close to Egypt, and close to each other, which matters more for speed | Proposed |
| 16 | The ERP never holds the company seal. It gives out the text to sign and checks the signature that comes back | Seals usually sit on a USB token or in a provider's vault, which a cloud server cannot reach | Proposed |
| 17 | "Sending" is saved before the Tax Authority is called, and an unclear answer is looked up, never sent again | A repeated call could register an invoice twice | Proposed |

## Open, for the owner

1. Which system owns products, customers, quotations and purchase orders: this ERP or Expert Smart? What is migrated, and from which date?
2. Accounting policies (see `ACCOUNTING_RULES.md`), opening balances, fiscal year, tax registration.
3. The role and approval matrix in `src/domain/permissions.ts`, and approval limits by amount (none exist).
4. Backup retention, recovery targets, domain names.
5. Whether this repository should be private.
6. E-invoicing: tax registration, ERP client ID and secret from the ETA portal, item codes, and which kind of company seal will be used (see `E_INVOICING.md`).
