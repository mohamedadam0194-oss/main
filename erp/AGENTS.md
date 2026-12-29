# Rules for changing this code

Read `CONTEXT.md`, `docs/IMPLEMENTATION_STATUS.md` and `docs/ACCOUNTING_RULES.md` first. Update the status file in the same change as the code.

## Where things are

- `src/domain/` pure rules: money, rates, journals, costing, chart of accounts, permissions. No I/O.
- `src/server/commands/` every write. `src/server/ledger.ts` is the only writer of the ledger. `src/server/reports.ts` every read model.
- `src/app/` pages and routes. `src/components/` interface. `src/lib/ar.ts` Arabic texts.

## Must hold

1. Every write is a command run by `runCommand`. It checks permission, validates, handles retries and writes the audit record in one database transaction. Never write business data from a page or route. Always `await c.set(...)`.
2. Money is an integer number of minor units (piastres, cents). Quantities are integer thousandths. Rates are decimal strings meaning `1 USD = X EGP`. Use the helpers in `src/domain/money.ts`; never multiply money with `*` or `/`.
3. Every journal entry balances in EGP. Ledger lines, stock movements, posted documents and approved rates are never edited. Correct them with a reversal.
4. A missing, pending or old rate stops the posting. There is no default rate.
5. Exchange rates never change the book cost of stock.
6. The balances (`accountBalances`, `treasuryBalances`, `partyBalances`, `stockBalances`, `stockValuations`) are derived. Anything new must be covered by `reconcile()`.
7. The person who creates something needing approval cannot approve it.
8. Browsers have no access to the database. A new table needs row level security, no policies, and the `no_delete` and `no_truncate` triggers; a test fails otherwise. Never edit a migration that has run on staging or production.
9. Every visible text goes through `t("English text")` with an Arabic entry in `src/lib/ar.ts`; a test fails otherwise. Hide costs from people without `costs.view`.
10. No production data in tests, no invented tax rates, no deployment to production without the owner's approval.

## Before you finish

Write the failing test first for a rule or a bug. Run typecheck, unit and integration tests, and the browser tests when a screen changed.
