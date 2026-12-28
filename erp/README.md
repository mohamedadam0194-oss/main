# RiwaQ Smart ERP

Bilingual (Arabic and English) ERP with full EGP and USD support. EGP is the ledger currency; USD is a transaction and management reporting currency.

**Not in production.** It has run only on the Firebase emulators, with synthetic data. See [implementation status](docs/IMPLEMENTATION_STATUS.md) for what works and what is not built.

## Run it locally

Needs Node.js 22 or newer and Java 21 (for the Firebase emulators).

```bash
npm install
cp .env.example .env.local     # then set the values below
npm run emulators              # terminal 1
npm run bootstrap -- --email you@example.com --name "Your name" --year 2026   # terminal 2, once
npm run dev                    # terminal 2, http://localhost:3000
```

Values for local work in `.env.local`:

```dotenv
NEXT_PUBLIC_FIREBASE_API_KEY=demo
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-riwaq-erp
FIREBASE_PROJECT_ID=demo-riwaq-erp
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
NEXT_PUBLIC_AUTH_EMULATOR_URL=http://127.0.0.1:9099
```

`bootstrap` reads the two emulator hosts from the shell, so export them first. It creates the chart of accounts, twelve open periods, settings and one administrator, prints a link to set the password, and never overwrites existing settings. The emulator forgets its data when it stops.

A new company starts without an exchange rate. Until Finance enters one and a second person approves it, USD documents are blocked.

## Checks

| Command | What it covers |
|---|---|
| `npm run typecheck` | Types |
| `npm test` | Money, rates, journals, costing, translations, exports |
| `npm run test:integration` | Real commands on the Firestore emulator, including both worked examples in `CONTEXT.md` |
| `npm run test:e2e` | The import-and-sell example through the screens in a browser, role limits, Arabic, phone width |

If Playwright has no browser, run `npx playwright install chromium`, or set `CHROMIUM_PATH` to an installed one.

## Documents

[CONTEXT.md](CONTEXT.md) requirements · [AGENTS.md](AGENTS.md) rules for changing the code · [accounting rules](docs/ACCOUNTING_RULES.md) · [database schema](docs/DATABASE_SCHEMA.md) · [status and tracker](docs/IMPLEMENTATION_STATUS.md) · [decisions](docs/DECISIONS.md) · [deployment](docs/DEPLOYMENT.md)

It is set up for Firebase App Hosting; nothing is deployed yet.

The repository root holds an earlier, separate Sales Ops prototype on Supabase. This application does not use it.
