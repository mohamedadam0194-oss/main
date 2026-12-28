# Decisions

| # | Decision | Reason | Approved by |
|---|---|---|---|
| 1 | The ERP lives in `erp/`; the earlier prototype at the root is untouched | Preserve existing work | Proposed |
| 2 | All reads and writes go through the server; Firestore and Storage rules deny every client | One place for permissions and accounting rules | Proposed |
| 3 | One Firestore transaction per command | Ledger, stock, document and audit record succeed or fail together | Proposed |
| 4 | Balances are updated with each posting and can be rebuilt | Fast reports that can be proven against the ledger | Proposed |
| 5 | Weighted average stock cost | Simplest perpetual method; FIFO needs cost layers | Accountant pending |
| 6 | Revaluation reverses the next day | Prevents recognising a difference twice | Accountant pending |
| 7 | Quantities in thousandths, money in minor units, rates as text | No floating point in financial figures | Proposed |
| 8 | The `ENABLE_*` and currency variables proposed in `CONTEXT.md` are not added | Nothing would read them. Currencies are fixed in code and the limits are settings in the database | Proposed |
| 9 | `firebase-tools` stays on version 15 | Version 16 needs Java 25 | Proposed |
| 10 | Documents are printed or saved as PDF by the browser | No server PDF engine to run yet | Proposed |

## Open, for the owner

1. Which system owns products, customers, quotations and purchase orders: this ERP or Expert Smart? What is migrated, and from which date?
2. Accounting policies (see `ACCOUNTING_RULES.md`), opening balances, fiscal year, tax registration.
3. The role and approval matrix in `src/domain/permissions.ts`, and approval limits by amount (none exist).
4. Firebase region, backup retention, recovery targets, domain names.
5. Whether this repository should be private.
