# RiwaQ Smart ERP — EGP and USD | CONTEXT.md v4.0

## Mission

Build a production-ready, bilingual enterprise ERP for RiwaQ Smart, an Egyptian smart home, low-current systems integration, distribution and e-commerce business. Website: https://riwaq-smart.com. Brand slogan: From Imagination to Control. Concept: 08 Systems. 01 Interface.

## Mandatory architecture

- Next.js App Router, React, TypeScript, Tailwind CSS, shadcn/ui.
- Vercel runs the application; GitHub manages source and CI/CD.
- Supabase Postgres is the primary database; Supabase Auth manages identity; Supabase Storage holds documents (owner decision, 29 December 2026; it replaces Firebase). Where a later section names Firestore, Firebase or emulators, read the Supabase equivalent.
- Trusted Node.js server routes handle critical operations. Scheduled and background jobs run on the server where justified.
- Separate local stack, staging Supabase project and production Supabase project. Never use production data for development by default.
- Proposed domains: erp.riwaq-smart.com and staging-erp.riwaq-smart.com; require approval before DNS changes.

## Business scope

Residential and commercial wired/wireless automation, lighting, HVAC, curtains, smart locks, CCTV, access control, intercom, intrusion/fire detection, networking, gate automation, audio, BMS and GRMS. Channels: projects, wholesale, retail, e-commerce, installation, maintenance and engineering. Configurable brands including Philips and Nice; do not invent vendor agreements or technical specifications.

## Modules and priorities

P0: dual-currency posting, rate approval, FX settlement and revaluation, authentication, permissions, chart of accounts, journals, purchasing, supplier bills, inventory, sales, customer invoices, payments, reconciliation, financial statements. P1: CRM, quotations, projects, engineering BOQ, installation, warranty, maintenance, e-commerce integration. P2: POS, HR/payroll, fixed assets, expenses, budgets, forecasting, advanced BI. P3: optional read-only AI assistant with source records and permission enforcement.

## Core workflows

- Procure-to-pay: purchase request → approval → RFQ → supplier comparison → PO → receipt/inspection → three-way matching → vendor bill → payment → reconciliation.
- Order-to-cash: lead → quotation → sales order → reservation → delivery/installation → invoice → payment → reconciliation. Support partial fulfillment and payments, returns and credit notes.
- Projects: survey → technical design → BOQ → contract → procurement → allocation → installation → commissioning → handover → warranty → maintenance. BOQ hierarchy: project/building/floor/room/system/product. Track milestones, variations, actual and committed costs, labor, WIP and profitability.
- E-commerce: authenticated webhooks, idempotent order/payment ingestion, inventory synchronization, shipping, refunds, promotions and installation options. Inspect existing website and CRM before integrating; define ownership of each field.

## EGP and USD operating contract

Support both currencies from the first release. Use EGP as the proposed functional and ledger currency pending Finance approval. USD is a transaction, settlement and management reporting currency. Keep the currency of each contract explicit. Switching display currency must never alter a document, balance, journal, price list or payment.

| Decision | Required behavior |
|---|---|
| Rate convention | Store EGP per 1 USD as a positive decimal string. Multiply USD by the rate for EGP. Divide EGP by the rate for USD. EGP to EGP uses 1. |
| Money | Both currencies have 100 minor units per major unit. Validate safe integers before writing. Use Decimal.js from decimal strings for quantities, rates, calculations and allocations. |
| Rate precision | Start with up to eight decimal places for rates. Confirm rounding mode, allocation of residual cents and tax rounding with Finance. |
| Business date | Determine posting and rate dates in Africa/Cairo. Store event timestamps in UTC. Keep document date, posting date, settlement date and effective rate date distinct. |
| Rate ownership | Finance approves accounting rates. Separate bank buy/sell, pricing, comparison, budget, closing and actual execution rates. Never substitute one silently. |
| Missing rates | Allow an incomplete draft. Block affected posting if the required rate is missing, invalid, unapproved or outside its approved validity. Never fall back to 1 for USD. |

### Rate history and posting

Start with manual rates. An authorized provider may later submit candidates for approval. Record the source, purpose, currency pair, effective interval, creator, approver, approval time and version. Preserve earlier versions. A correction creates a new version and any necessary authorized journal adjustment.

For each posted document store organization, source ID, transaction currency, original amount in minor units, EGP equivalent in minor units, applied rate snapshot, rate ID, source, date, posting period, actor and idempotency key. Each journal line holds the account, debit or credit in EGP, applicable original currency and amount, partner and relevant dimensions. Always balance the journal in EGP. Preserve the original data on returns and reversals.

1. Verify identity, permissions, source version, approval, open period and rate inside the posting operation. Recompute totals server-side.
2. Bind the idempotency key to the organization, operation and request payload. A matching retry returns the original reference. Reject conflicting reuse. Protect the source from a second posting under a new key.
3. Commit the journal, source status, required balances, audit record and outbox event together. Run external effects only after commit. Repeated event delivery must be safe.
4. Reconcile open items by original currency and EGP carrying amount. Keep payment, fulfillment, installation, document and ETA submission statuses independent.

### Treasury, allocations and revaluation

- Give each bank account and cashbox one currency. A conversion records source and destination accounts, actual amounts, executed rate, carrying values, charges and evidence. Track bank fees separately.
- For every payment allocation preserve payment currency and amount, invoice currency and settled amount, EGP carrying value released, settlement equivalent, rate references and realized difference. Prevent excess allocations in either currency. Keep explicit advances or unapplied credits separate.
- For partial settlements release only the allocated carrying amount. Clear any approved rounding residual on final settlement. Account for previous revaluations and the carrying value of a USD bank balance when applicable.
- At close, preview eligible open monetary items by currency and account. Compare closing EGP value with current carrying value. Require approval before posting. Link reversals and subsequent settlements to the revaluation run to prevent duplicate gains or losses.
- Maintain separate accounts for realized gains, realized losses, unrealized gains, unrealized losses and bank charges. Confirm treatment of advances, WIP and other special cases with Finance.

### Commercial workflows

| Area | Expected behavior |
|---|---|
| Purchasing | Compare supplier quotes at a common dated rate. Retain the original offer, PO, receipt and bill amounts. Match quantities, price, tax and FX differences separately. |
| Imports | Allocate eligible freight, customs, insurance, clearance and handling in their own currencies using applicable rates. Support quantity, value, weight, volume or approved manual allocation. Reconcile allocations to the exact total. |
| Inventory | Track serials, locations, reservations and cost layers. Keep EGP book cost separate from USD purchase history and estimated replacement cost. Rate changes alone must never rewrite historical inventory cost. |
| Pricing | Support fixed EGP, fixed USD, USD-linked EGP, cost-plus and margin targets. Preview a new price list before approval. Gross margin divides gross profit by net revenue. Markup divides it by cost. Handle zero denominators. |
| Quotations and invoices | Use one contractual currency per document. Label any alternate total as indicative with rate and validity. Preserve accepted versions and finalized bilingual PDFs. |
| Projects | Keep contract currency, BOQ costs, commitments, actual costs, invoices, collections and recognized revenue separate. Include commitments once in remaining estimated costs. Forecast profit from revised contract value less actual and remaining costs on a consistent basis. |
| Shop and POS | Confirm payment provider currency support. Reconcile order, capture, settlement, fees and refunds separately. Track promotional installation costs even when the customer price is zero. |
| Budgets and expenses | Preserve original amounts, budget rates and actual rates. Report FX variance separately from operating variance. Retain acquisition costs and depreciation schedules for fixed assets. |

### Management reports

Offer EGP, USD and side-by-side views. Label currency, as-of date, rate basis and source. Preserve original-currency columns in exports. Keep official EGP statements separate from translated management views. Require a documented policy for translating balances and period activity. Never relabel amounts or apply today's rate to all historical transactions.

Show USD cash, receivables, payables and other eligible monetary balances. Report open purchase commitments and future collections separately. Simulate changes of ±5%, ±10% and +20% in EGP per USD against the approved baseline. Show exposure, replacement costs, margin, liquidity and project effects without writing to accounting records.

### Currency data and configuration

Extend the organization root with `currencies`, `exchangeRateSources`, `currencyConversions`, `fxSettlements`, `fxRevaluations`, `fxRevaluationLines`, `shipments`, `landedCosts`, `landedCostAllocations`, `budgetExchangeRates` and `forecasts`. Define indexes, access rules, effective-date uniqueness, query patterns and transaction boundaries. Grant separate permissions to propose rates, approve rates, override commercial prices, convert treasury funds and post revaluations.

Proposed application defaults for `.env.example` follow. Implement validation before using them. Store approved live rates in Firestore.

```dotenv
DEFAULT_CURRENCY=EGP
BASE_CURRENCY=EGP
SECONDARY_CURRENCY=USD
SUPPORTED_CURRENCIES=EGP,USD
NEXT_PUBLIC_BASE_CURRENCY=EGP
NEXT_PUBLIC_SECONDARY_CURRENCY=USD
NEXT_PUBLIC_SUPPORTED_CURRENCIES=EGP,USD
NEXT_PUBLIC_DEFAULT_CURRENCY=EGP
CURRENCY_DECIMAL_PLACES=2
EXCHANGE_RATE_PRECISION=8
EXCHANGE_RATE_SOURCE=manual
EXCHANGE_RATE_AUTO_SYNC=false
ENABLE_MULTI_CURRENCY=true
ENABLE_DUAL_CURRENCY_VIEW=true
ENABLE_CURRENCY_CONVERSION=true
ENABLE_EXCHANGE_RATE_HISTORY=true
ENABLE_EXCHANGE_RATE_APPROVAL=true
ENABLE_FX_REVALUATION=true
ENABLE_FX_GAIN_LOSS=true
ENABLE_CURRENCY_EXPOSURE=true
DEFAULT_TIMEZONE=Africa/Cairo
TZ=Africa/Cairo
DEFAULT_LOCALE=en
NEXT_PUBLIC_SUPPORTED_LOCALES=en,ar
```

Keep any future exchange rate provider key server-only. Client display flags never grant financial authority.

## Reconciliation fixtures

Use synthetic records in an isolated emulator or staging project. All rates below are examples. Exclude tax and unrelated expenses. Assume sufficient EGP bank funds. These are expected results for future automated tests.

### Import 100 smart locks and sell 40

Buy 100 units at USD 100 each. Receive and bill at 50 EGP per USD. Capitalize EGP 50,000 of eligible landed costs before sale. Deliver and invoice 40 units at EGP 8,000 each. Collect EGP 200,000. Settle the full USD payable from the EGP bank at 52 with no prior revaluation.

| Assertion | Expected |
|---|---:|
| Initial supplier liability | EGP 500,000 |
| Total inventory before sale | EGP 550,000 |
| Unit book cost | EGP 5,500 |
| Revenue | EGP 320,000 |
| Cost of goods sold | EGP 220,000 |
| Gross profit | EGP 100,000 |
| Gross margin | 31.25% |
| Closing stock | 60 units |
| Closing inventory | EGP 330,000 |
| Open receivable | EGP 120,000 |
| Supplier settlement | EGP 520,000 |
| Remaining supplier balance | USD 0 |
| Realized FX loss | EGP 20,000 |
| Profit after FX before other expenses | EGP 80,000 |

### Partial receipt and rate change

Invoice USD 5,000 at 50. Collect USD 2,000 equivalent into the EGP bank at 52. Expect EGP 104,000 received, EGP 4,000 realized gain and USD 3,000 still open at EGP 150,000 before revaluation. Revalue that remainder at 51. Expect EGP 153,000 carrying value and EGP 3,000 unrealized gain. Replaying either operation must produce no second posting. Changing the display currency must leave the ledger unchanged.

## Accounting invariants

- Accrual and perpetual inventory are proposed defaults; accountant must approve policies, chart of accounts, fiscal periods, EGP base currency, FX, taxes, revenue recognition and FIFO/weighted average valuation.
- Double-entry ledger is authoritative. Every posted entry balances in base currency; immutable posted records; corrections via reversals or adjustments. Closed periods protected. Pro forma invoices and purchase orders do not recognize revenue or expense merely by creation.
- Store money in integer minor units with safe range checks; use exact decimal arithmetic for FX, quantities and tax; explicit rounding rules. Never use uncontrolled floating point for money.
- Server-side Firestore transactions validate authorization, source state, sequence, journal lines, idempotency key and authoritative posting state. Respect current Firestore limits; for oversized operations design and test staged atomic publication, excluding incomplete records from all authoritative readers. Never assume multiple batches are atomic.
- Prevent duplicate postings, concurrent overselling, duplicate payment allocations and numbering conflicts. Use immutable stock movement ledger and valuation layers. Derived balances must reconcile to authoritative ledgers.
- Illustrative postings (accountant approval required): invoice Dr AR / Cr revenue and tax; receipt Dr cash / Cr AR; goods receipt Dr inventory / Cr GRNI; matched bill Dr GRNI and recoverable tax / Cr AP; supplier payment Dr AP / Cr cash; delivery Dr COGS / Cr inventory. Project issues follow approved WIP policy.
- Support customer/supplier advances, partial allocations, cashboxes, banks, InstaPay, cards, cheques, reconciliation, credit notes and refunds. Separate document, payment, delivery and electronic submission statuses.
- Egypt ETA e-invoice/e-receipt integration: verify official current requirements, credentials, signatures, product codes, taxes and applicable obligations; test before claiming compliance.

## Firestore model

Proposed organization-scoped root: `organizations/{organizationId}`. Collections: settings, users, roles, departments, costCenters, customers, suppliers, contacts, leads, opportunities, products, brands, categories, priceLists, productBundles, warehouses, stockLocations, stockMovements, stockBalances, stockReservations, valuationLayers, serialNumbers, purchaseRequests, supplierQuotations, purchaseOrders, goodsReceipts, vendorBills, purchaseReturns, quotations, salesOrders, deliveryOrders, invoices, creditNotes, salesReturns, payments, paymentAllocations, bankAccounts, cashboxes, bankTransactions, bankReconciliations, chartOfAccounts, accountingJournals, journalEntries, journalLines, accountBalances, fiscalYears, fiscalPeriods, taxCodes, exchangeRates, projects, projectTasks, projectBudgets, projectCosts, projectMilestones, variationOrders, boqs, boqLines, buildings, floors, rooms, workOrders, installedAssets, maintenanceContracts, serviceTickets, warrantyClaims, employees, timesheets, expenses, payrollRuns, fixedAssets, depreciationSchedules, budgets, approvalRequests, notifications, documents, documentSequences, idempotencyKeys, integrationEvents, outboxEvents, auditLogs, reportSnapshots, analyticsAggregates.

Finalize schema against query patterns, transaction limits, security and cost. Avoid unbounded arrays; use pagination and composite indexes; preserve historical document snapshots; enforce references and uniqueness server-side. Use controlled denormalization and reconcilable aggregates. Optional BigQuery for analytics only, subject to approval.

## Security and permissions

Deny by default in Firestore and Storage rules. Firebase Admin bypasses rules, so enforce authorization in every server operation. Organization isolation, scoped roles, least privilege, segregation of duties, no unauthorized self-approval. Roles: admin, managing director, finance/accountant, sales, procurement, warehouse, project manager, engineer, technician, HR, auditor and e-commerce. Restrict costs, margins, salaries, bank details and financial reports. No direct client writes to financial or stock ledgers, approvals or audit logs. Append-only audit events with actor, time, source, reason, before/after and correlation ID. Never log secrets or sensitive records. Validate webhooks, uploads, inputs and sessions.

## Reporting and UX

Ledger-based P&L, balance sheet, cash flow, trial balance, GL, AR/AP aging, tax, inventory valuation, project profitability, budget vs actual and bank reconciliation. Drill-down by brand, product, customer, channel, salesperson, project, cost center and date. Distinguish actuals, commitments and forecasts. Export Excel/CSV/PDF. Premium enterprise UI, Arabic/English RTL/LTR, accessible responsive tables, filters, global search, approval center and branded A4 documents. Use approved RiwaQ branding assets, not invented colors or logo variants.

## Deployment and configuration

Public Firebase variables: NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, NEXT_PUBLIC_FIREBASE_PROJECT_ID, NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET, NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID, NEXT_PUBLIC_FIREBASE_APP_ID. Server-only credentials: prefer supported short-lived identity; if required FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY. Other placeholders: APP_ENV, APP_URL, SESSION_SECRET, ETA_CLIENT_ID, ETA_CLIENT_SECRET, ECOMMERCE_WEBHOOK_SECRET, CRON_SECRET. Never commit real credentials. Use Node runtime for Admin SDK; persistent files in Cloud Storage, not local serverless disk.

Repository should include app/, modules/, services/, components/, lib/firebase/, schemas/, tests/, functions/, scripts/, docs/, firestore.rules, firestore.indexes.json, storage.rules, firebase.json, .firebaserc, .env.example, apphosting.yaml and README.md. Protect main; validate pull requests with lint, typecheck, tests and build. Deploy Firebase rules/indexes/functions separately from the application. Verify staging before approved production promotion. Monitor errors, cloud usage and budgets. Configure backups, restore tests and separate data recovery from application rollback.

## Acceptance gates

Test full purchasing and sales lifecycles, partial receipts/payments, returns, project costing, tax rounding, FX, duplicate retries, concurrent reservations, unauthorized access, closed periods, webhook recovery, RTL, backups and staging deployment. Require balanced journals, reconciled trial balance, AR/AP subledgers, inventory valuation and project costs; no unauthorized negative stock or posted edits. Do not claim a feature works without actual tests.

## Session operating instructions

At session start read this file, repository documentation and actual code; inspect current Git status and environment without revealing secrets. Review existing CRM/ERP before changes. Maintain docs/IMPLEMENTATION_STATUS.md with completed work, tests, blockers, decisions and next steps; update it after each phase. Do not overwrite existing data or deploy to production without approval. No mock data in production, disconnected modules or fake functionality. Record assumptions and obtain approval for material business decisions. If access is missing, report it explicitly.

## Delivery sequence

1. Check repository instructions, existing CRM, data ownership, staging access and approved brand assets. Preserve unrelated work.
2. Build identity, permissions, rate approval, currency arithmetic and balanced journals. Use emulator tests before connecting cloud resources.
3. Implement the smart lock fixture through actual purchase, receipt, invoice, delivery, collection and settlement screens. Reconcile statements and test concurrent attempts.
4. Add project BOQs, installation, warranty, shop integration and remaining business modules. Validate bilingual documents and role-specific visibility.
5. Verify staging, migration totals and isolated restore. Obtain production approval before promotion or DNS changes.

Track EGP, USD, FX, permissions, source references, tests and blockers per feature. Keep accounting policies in `docs/ACCOUNTING_RULES.md`, collection contracts in `docs/DATABASE_SCHEMA.md` and decisions in `docs/DECISIONS.md`. Record actual test results separately from expected figures.

## Current status and open decisions

Requirements above are the owner's version 4.0. The only change is the platform: the owner replaced Firebase with Supabase. This section records the state on 29 December 2026.

- **Built and tested on a local Supabase stack:** rate approval, EGP/USD conversion, double-entry ledger, purchasing with landed cost, stock at weighted average cost, quotations, orders, deliveries, invoices, payments in either currency, revaluation, statements, USD exposure and rate simulator, roles, audit log, English and Arabic screens. Both reconciliation fixtures pass.
- **Not built:** see `docs/IMPLEMENTATION_STATUS.md`, which lists every module.
- **Verified access:** the GitHub repository. It is public and holds an earlier Supabase prototype, left untouched. The earlier prototype has its own Supabase project, which the ERP does not use. The ERP has its own staging projects on Supabase and Vercel, both named `riwaq-erp-staging`. Staging is online and both worked examples pass there; production does not exist.
- **Not verified:** tax registration, the data model of Expert Smart (the CRM/ERP in use), approved brand guidelines. Colours and logo were taken from riwaq-smart.com.

Still open before go-live: data ownership between this ERP and Expert Smart, accounting policies, opening balances, approval thresholds, warehouses, fiscal year, tax obligations, migration scope, domains, cloud region, backup retention and recovery targets.
