# 04 — Roadmap, Acceptance Matrix, Glossary

## 1. Nine-stage roadmap
| Stage | Parts | Outcome | Gate to leave stage |
|---|---|---|---|
| 1 Analysis | P01 | Rules, architecture, ledger (this) | Docs reviewed; owner decisions listed |
| 2 Data, state, security | P02 schema/migrations · P03 transition service · P04 auth/RLS | Applied migrations, atomic transitions, role security | Fresh+upgrade migration tests, concurrency/failure tests, RLS positive/negative tests all as real roles (needs preprod Supabase) |
| 3 Shell | P05 | Six pages, nav, design system, shared filters/detail | Routes, a11y, mobile checks |
| 4 Operations | P06 registration · P07 warehouse/pending · P08 delivered/Finance · P09 SLA · P10 import/export | Working daily workflow | Both confirmation orders + reversals verified |
| 5 Realtime | P11 | Multi-user sync | Multi-client reconnect test |
| 6 Analytics | P12 KPI engine · P13 dashboard · P14 adv overview/Sales · P15 warehouse/delivery · P16 Finance · P17 efficiency · P18 bottlenecks | Reconciled BI | Fixture-based independent calc matches |
| 7 History | P19 | Page 6 + 7 export families | Export reopen/reconcile |
| 8 Hardening | P20 backups · P21 acceptance suite · P22 performance/release readiness | Evidence | Suite results F/E, restore rehearsal, benchmarks |
| 9 Release | P23 production deploy · P24 final audit | Verified prod URL, handover | Live production verification |
Dependencies as in 02-architecture.md §3. Continuous-mode rule: advance only when the previous part’s tests pass; external-blocked parts are marked BLOCKED and independent code continues.

## 2. Acceptance matrix (statuses all PLANNED until evidence exists)
### Functional F01–F20
| ID | Test | Owning part(s) | Env needed |
|---|---|---|---|
| F01 | create and persist | P06 (P02) | preprod |
| F02 | unique IDs | P02, P06 | preprod/local PG |
| F03 | edit and search | P06 | preprod |
| F04 | warehouse transitions | P03, P07 | preprod |
| F05 | delivered appears unverified | P08 | preprod |
| F06 | check moves to confirmed | P08 | preprod |
| F07 | uncheck preserves history | P08 | preprod |
| F08 | payment independent | P03, P08 | preprod |
| F09 | completion needs delivered + both checks | P03, P08 | preprod |
| F10 | six pages agree | P05, P13 | preprod |
| F11 | correct analytics | P12–P18 | preprod fixtures |
| F12 | bottlenecks link to delayed orders | P18 | preprod |
| F13 | relevant timestamps | P03, P07, P19 | preprod |
| F14 | live multi-user updates | P11 | preprod |
| F15 | persistence after logout/browser closure | P04, P23 | preprod, prod |
| F16 | searchable history | P19 | preprod |
| F17 | working XLSX and CSV exports | P10, P19 | preprod |
| F18 | enforced permissions | P04, P21 | preprod |
| F19 | verified Vercel production URL | P23 | prod (pending until P23) |
| F20 | every critical button/filter/form/chart works | P21 | preprod |
### Edge E01–E13
| ID | Case | Part(s) |
|---|---|---|
| E01 | payment before verification after delivery | P03, P08 |
| E02 | verification before payment | P03, P08 |
| E03 | reverse verification after completion | P08 |
| E04 | reverse payment after completion | P08 |
| E05 | cancel during preparation | P03, P07 |
| E06 | warehouse overdue | P07, P09 |
| E07 | concurrent edits | P03 |
| E08 | duplicate Excel imports | P10 |
| E09 | unauthorized delivery check | P04, P08 |
| E10 | unauthorized payment confirmation | P04, P08 |
| E11 | invalid transition | P03 |
| E12 | disconnect and reconnect | P11 |
| E13 | forced mid-transaction failure | P03 |
Each E-case must assert DB integrity **and** immutable history.
### Deliverables D01–D22
| ID | Deliverable | Part(s) |
|---|---|---|
| D01 | Full Next.js source | P02–P19 |
| D02 | Six working pages | P05–P19 |
| D03 | Supabase schema + migrations | P02 |
| D04 | Auth and role permissions | P04 |
| D05 | Realtime | P11 |
| D06 | Reversible delivery checklist | P08 |
| D07 | Sales analytics | P14 |
| D08 | Warehouse analytics | P15 |
| D09 | Delivery analytics | P15 |
| D10 | Finance analytics | P16 |
| D11 | End-to-end operational analytics | P17 |
| D12 | Bottleneck detection | P18 |
| D13 | Reports and history | P19 |
| D14 | Excel import/export | P10, P19 |
| D15 | CSV import/export | P10, P19 |
| D16 | SLA settings and monitoring | P09 |
| D17 | KPI documentation | P01, P12 |
| D18 | Automated tests | P21 |
| D19 | Secure Vercel production deployment | P23 |
| D20 | Permanent verified production URL | P23 |
| D21 | Setup and maintenance docs | P22 |
| D22 | Backup and recovery docs | P20 |

## 3. Glossary
- **Submission** Sales handing an order to Sales Operations. **Registration** Sales Ops accepting it into the system of record. **Receipt (order)** business date customer order was received. **Warehouse receipt** warehouse acknowledges work.
- **Preparation** picking/packing between start and complete. **Ready for Collection** goods staged. **Handover** physical release. **Delivery** actual delivery recorded (effective time).
- **Internal verification / delivery confirmation** Sales Ops check that delivery truly happened. **Payment confirmation** Finance confirms collection.
- **Completed** delivered ∧ verified ∧ paid. **Reopened** completed order returned to Delivered by a reversal. **Cancelled** terminal-by-default exit pre-delivery.
- **Event** immutable fact with effective & recorded time. **Effective vs recorded timestamp** business time vs server write time. **Current valid event** latest non-reversed event of its kind.
- **Expected collection deadline** customer-facing target. **SLA** internal stage target (versioned). **Approaching / Breached** warning threshold reached / target exceeded. **Delayed** past SLA or expected deadline with stage unsatisfied.
- **Cohort** the fixed eligible set used on both sides of a rate. **Throughput** events in period regardless of cohort. **As-of** state at a cutoff. **N/A** unreliable/undefined; **zero** a valid count of none; **empty** no rows.
- **Idempotency key** client token making retries safe. **Row version** optimistic-lock counter. **RLS** Postgres row-level security.
- **Preprod** nonproduction Supabase/Vercel; **production** release environment kept separate.

## 4. Acceptance evidence so far (updated Part 03; local PostgreSQL 16, database layer only — UI/Supabase/E2E not yet exercised)
| ID | State | Evidence |
|---|---|---|
| F02 | partial | order_number uniqueness (tests/db/schema.test.ts); UI part pending (P06) |
| F04 | DB layer verified | transitions.test.ts "valid edges", "invalid transitions" |
| F08, F09 | DB layer verified | "both confirmation orders", completion only with delivered + both confirmations |
| E01, E02 | DB layer verified (payment-before-delivery rejected; both orders complete once) | transitions.test.ts |
| E03, E04 | DB layer verified (history preserved, opposite field unchanged, re-completion) | transitions.test.ts |
| E05 | DB layer verified | cancellation during preparation |
| E07 | DB layer verified (lost update, concurrent writers) | concurrency tests |
| E09, E10 | function-level role denial verified; RLS/API-level denial pending P04 | role parity test |
| E11 | verified | invalid transitions |
| E13 | verified | injected failure rolls back state, events, history, snapshots, command log |
All other F/E/D items remain PLANNED. F19 pending until P23.
