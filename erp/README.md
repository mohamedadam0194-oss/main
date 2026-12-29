# RiwaQ Smart ERP

Bilingual (Arabic and English) ERP with full EGP and USD support. EGP is the ledger currency; USD is a transaction and management reporting currency.

**Not in production.** It has run only on a local Supabase stack, with synthetic data. See [implementation status](docs/IMPLEMENTATION_STATUS.md) for what works and what is not built.

## Run it locally

Needs Node.js 22 or newer and Docker.

```bash
npm install
npm run db:start               # local Supabase; prints the addresses and keys
cp .env.example .env.local     # fill in the four values it printed
npm run dev                    # http://localhost:3000
```

First administrator: open the local Supabase dashboard (http://127.0.0.1:55323), add a user under Authentication, copy its user id into `ERP_FIRST_ADMIN_UID` and restart `npm run dev`. The first sign-in creates the settings, chart of accounts and twelve open periods. `npm run db:reset` empties the local database.

A new company starts without an exchange rate. Until Finance enters one and a second person approves it, USD documents are blocked.

## Checks

| Command | What it covers |
|---|---|
| `npm run typecheck` | Types |
| `npm test` | Money, rates, journals, costing, translations, exports |
| `npm run test:integration` | Real commands on the local database, including both worked examples in `CONTEXT.md`, and the rules the database enforces. Needs `npm run db:start` |
| `npm run test:e2e` | Sign-in, passwords and the import-and-sell example through the screens in a browser, role limits, Arabic, phone width. Needs `npm run db:start` |

If Playwright has no browser, run `npx playwright install chromium`, or set `CHROMIUM_PATH` to an installed one.

## Documents

[CONTEXT.md](CONTEXT.md) requirements · [AGENTS.md](AGENTS.md) rules for changing the code · [accounting rules](docs/ACCOUNTING_RULES.md) · [database schema](docs/DATABASE_SCHEMA.md) · [status and tracker](docs/IMPLEMENTATION_STATUS.md) · [decisions](docs/DECISIONS.md) · [deployment](docs/DEPLOYMENT.md)

It is set up for Vercel and Supabase. The staging database exists; the application is not deployed yet.

The repository root holds an earlier, separate Sales Ops prototype with its own Supabase project. This application does not use either.
