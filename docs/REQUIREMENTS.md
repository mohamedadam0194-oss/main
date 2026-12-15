# Requirement Ledger & Acceptance Matrix
Generated structure; edit rows as work proceeds. **Status vocabulary:** planned · blocked · coded/unverified · failed · verified. Extra qualifier used from Part 02: "coded + tested locally (NOT on Supabase)" = passing evidence exists only on a throwaway local PostgreSQL 16, not on the target platform; it is not "verified" until re-run on Supabase preprod.
Original section topics are inferred from the pack index (MASTER PROMPT 2.0 not supplied): §1 scope/roles, §2 pages & dashboard, §3 orders/registration, §4 delivery verification, §5 warehouse/SLA, §6 analytics, §7 import/export, §8 data/state, §9 database/security, §10 realtime/infra, §11 permissions/QA, §12 retention/security, §13 UX/pages, §14 backup/recovery, §15 testing/deliverables, §16 KPIs, §17 deployment/exports, §18 handover. **Unconfirmed.**
Env for all rows: none yet (no environment exists). Observed result column is empty until a test runs.

## A. Requirements
| ID | Orig § (inferred) | Part | Acceptance condition | Planned paths / migrations | Test command / method | Env | Observed | Status | Next action |
|---|---|---|---|---|---|---|---|---|---|
| R-P01-01 | 1-18 | 01 | Business rules documented | docs/ARCHITECTURE.md §2-4 | consistency script | n/a | see PROGRESS.md evidence | verified (document only) | owner review |
| R-P01-02 | 1-18 | 01 | Architecture, dependencies, boundaries documented | docs/ARCHITECTURE.md §6 | consistency script | n/a | see PROGRESS.md evidence | verified (document only) | owner review |
| R-P01-03 | 1-18 | 01 | Nine-stage roadmap | docs/ARCHITECTURE.md §12 | consistency script | n/a | see PROGRESS.md evidence | verified (document only) | owner review |
| R-P01-04 | 1-18 | 01 | Acceptance matrix (this file) incl. F/E/D | docs/REQUIREMENTS.md | consistency script | n/a | see PROGRESS.md evidence | verified (document only) | owner review |
| R-P01-05 | 1-18 | 01 | Glossary | docs/ARCHITECTURE.md §1 | consistency script | n/a | see PROGRESS.md evidence | verified (document only) | owner review |
| R-P01-06 | 1-18 | 01 | Role/action matrix, event dictionary, KPI dictionary, retention, backup, environments, release plan | docs/ARCHITECTURE.md §5,8,9,11 | consistency script | n/a | see PROGRESS.md evidence | verified (document only) | owner review |
| R-P01-07 | 1-18 | 01 | Walkthroughs: both confirmation orders, reversals, cancel in prep, cross-period | docs/ARCHITECTURE.md §13 | paper walkthrough (not executed) | n/a | see PROGRESS.md evidence | verified (paper walkthrough, not executed) | owner review |
| R-WF-01 | 4,5,8 | 06 | Sales submission creates order with creator + time | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 06 |
| R-WF-02 | 4,5,8 | 03 | Sales Ops registration without duplicate row | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-WF-03 | 4,5,8 | 03 | Warehouse receipt event | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-WF-04 | 4,5,8 | 03 | Preparation start event | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-WF-05 | 4,5,8 | 03 | Preparation complete event | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-WF-06 | 4,5,8 | 03 | Ready for collection | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-WF-07 | 4,5,8 | 03 | Customer handover event, separate from delivery where they differ | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-WF-08 | 4,5,8 | 03 | Recorded delivery sets Delivered, confirmation Pending, payment untouched | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-WF-09 | 4,5,8 | 03 | Internal verification (check) and Finance confirmation in either order | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-WF-10 | 4,5,8 | 03 | Completion only when delivered+verified+paid; recomputed on reversal | supabase/migrations + lib/domain/transitions.ts | unit + DB transition tests | — | — | planned | Part 03 |
| R-ST-01 | 4,5,8,9 | 03 | Five independent status domains with exact values | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-ST-02 | 4,5,8,9 | 03 | order_status path New→Pending Prep→Preparing→Ready→Delivered, no skips | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-ST-03 | 4,5,8,9 | 03 | warehouse_status canonical rules incl. after delivery | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-ST-04 | 4,5,8,9 | 03 | No contradictory combinations / invalid direct writes (DB checks) | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-ST-05 | 4,5,8,9 | 03 | Idempotent retries, row lock/version, single transaction incl. events+audit+snapshot | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-ST-06 | 4,5,8,9 | 03 | Reversal of delivery checklist and payment with reason, history preserved | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-ST-07 | 4,5,8,9 | 03 | Cancellation rights and rules; cancellation during preparation | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-ST-08 | 4,5,8,9 | 03 | Authorized exceptional corrections store actor, reason, timestamp, previous values | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-ST-09 | 4,5,8,9 | 03 | Invalid transitions rejected with clear message | supabase/migrations; lib/domain | DB + unit tests | — | — | planned | Part 03 |
| R-DB-01 | 3,7,8,9,12 | 02 | All 13 named tables + assignments, payments, config history, stage snapshots, import refs | supabase/migrations | migration + constraint tests | local ephemeral PG16 + shim | 13 named tables + order_assignments, payments, sla_settings_history, order_stage_snapshots, calendars: tests S01,S02 | coded + tested locally (NOT on Supabase) | apply to Supabase preprod when AC-02 granted |
| R-DB-02 | 3,7,8,9,12 | 02 | orders columns per pack incl. generated unique order_number, text phone, optional precise amount, currency | supabase/migrations | migration + constraint tests | local ephemeral PG16 + shim | tests N01-N05,R04-R08 | coded + tested locally (NOT on Supabase) | apply to Supabase preprod when AC-02 granted |
| R-DB-03 | 3,7,8,9,12 | 02 | Event table with effective vs recorded timestamps, actor, reasons, previous/new values | supabase/migrations | migration + constraint tests | local ephemeral PG16 + shim | tests V01-V11 | coded + tested locally (NOT on Supabase) | apply to Supabase preprod when AC-02 granted |
| R-DB-04 | 3,7,8,9,12 | 02 | Indexes on search, reference, date, status, department, representative | supabase/migrations | migration + constraint tests | local ephemeral PG16 + shim | migration 0005; U04 (existence only; plans not benchmarked — Part 22) | coded, partially verified | apply to Supabase preprod when AC-02 granted |
| R-DB-05 | 3,7,8,9,12 | 02 | Views/queries without duplicating computed facts | supabase/migrations/…0005 | tests W01,W01b,W02-W04,U05 | local ephemeral PG16 + shim | orders_queue_v pass | coded + tested locally (NOT on Supabase) | apply to Supabase preprod when AC-02 granted |
| R-DB-06 | 3,7,8,9,12 | 02 | Generated TypeScript DB types | supabase/migrations | migration + constraint tests | local ephemeral PG16 + shim | src/types/database.ts generated; tsc --strict exit 0 | coded + tested locally (NOT on Supabase) | apply to Supabase preprod when AC-02 granted |
| R-DB-07 | 3,7,8,9,12 | 02 | Migrations versioned; fresh + upgrade tested; written vs applied status | supabase/migrations | migration + constraint tests | local ephemeral PG16 + shim | fresh + upgrade runs; applied locally only | coded + tested locally (NOT on Supabase) | apply to Supabase preprod when AC-02 granted |
| R-DB-08 | 3,7,8,9,12 | 02 | RLS enabled on every table from creation | supabase/migrations | migration + constraint tests | local ephemeral PG16 + shim | tests S03-S07 | coded + tested locally (NOT on Supabase) | apply to Supabase preprod when AC-02 granted |
| R-DB-09 | 3,7,8,9,12 | 02 | Retention-safe referential rules (no cascade deletes of history) | supabase/migrations | migration + constraint tests | local ephemeral PG16 + shim | tests R09,R10,I02 | coded + tested locally (NOT on Supabase) | apply to Supabase preprod when AC-02 granted |
| R-SEC-01 | 9,11,12 | 04 | Supabase Auth, protected routes and sessions | supabase/migrations; src/lib/auth | RLS tests per role | — | — | planned | Part 04 |
| R-SEC-02 | 9,11,12 | 04 | Role provisioning for 5 roles; no role escalation | supabase/migrations; src/lib/auth | RLS tests per role | — | — | planned | Part 04 |
| R-SEC-03 | 9,11,12 | 04 | Least-privilege grants per role/resource/field/row | supabase/migrations; src/lib/auth | RLS tests per role | — | — | planned | Part 04 |
| R-SEC-04 | 9,11,12 | 04 | RLS on tables, views, functions, aggregates, exports, Realtime | supabase/migrations; src/lib/auth | RLS tests per role | — | — | planned | Part 04 |
| R-SEC-05 | 9,11,12 | 04 | Column-level protection of customer & financial fields | supabase/migrations; src/lib/auth | RLS tests per role | — | — | planned | Part 04 |
| R-SEC-06 | 9,11,12 | 04 | Zod validation at server boundary; privileged key never in client | supabase/migrations; src/lib/auth | RLS tests per role | — | — | planned | Part 04 |
| R-SEC-07 | 9,11,12 | 04 | Destructive actions restricted + audited | supabase/migrations; src/lib/auth | RLS tests per role | — | — | planned | Part 04 |
| R-SEC-08 | 9,11,12 | 04 | Negative tests: cross-owner read, unassigned update, forged role, unauthorized confirm/reverse/export, unauthenticated | supabase/migrations; src/lib/auth | RLS tests per role | — | — | planned | Part 04 |
| R-UX-01 | 2-7,11,13 | 05 | Shell: permanent desktop sidebar + accessible mobile nav | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-02 | 2-7,11,13 | 05 | Exactly six primary pages in specified order | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-03 | 2-7,11,13 | 05 | Nested detail route + admin settings routes | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-04 | 2-7,11,13 | 05 | Color semantics (green/yellow/red/blue/gray) with text labels | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-05 | 2-7,11,13 | 05 | Accessibility: keyboard, focus, dialogs; loading/empty/error/retry states | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-06 | 2-7,11,13 | 05 | Shared server-side search/sort/pagination/column visibility/filters | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-07 | 2-7,11,13 | 05 | Shared date presets (8) incl. custom range | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-08 | 2-7,11,13 | 05 | Filters preserved through drill-down and back | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-09 | 2-7,11,13 | 05 | Shared order detail (statuses, dept, users, timeline, notes, confirmations, delays, actions) | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-10 | 2-7,11,13 | 05 | Confirm critical actions; standard date/number formats | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-UX-11 | 2-7,11,13 | 05 | No dead buttons / fictional data; unfinished modules marked pending | src/app, src/components | e2e + manual a11y | — | — | planned | Part 05 |
| R-ORD-01 | 3,8,13 | 06 | Order form: all fields incl. optional amount; protected statuses controlled | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-ORD-02 | 3,8,13 | 06 | Client + server validation; persisted via Supabase with creator/time | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-ORD-03 | 3,8,13 | 06 | Table columns per pack incl. SLA status and last update | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-ORD-04 | 3,8,13 | 06 | Create, edit, detail, timeline, history, notes | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-ORD-05 | 3,8,13 | 06 | Search by ID/customer; filter rep/date/status/department | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-ORD-06 | 3,8,13 | 06 | Database uniqueness; concurrent submission safety | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-ORD-07 | 3,8,13 | 06 | Suspected vs confirmed duplicate distinction | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-ORD-08 | 3,8,13 | 06 | Scoped results per role | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-ORD-09 | 3,8,13 | 06 | Import/export links wired after Part 10 | src/app/(app)/orders | e2e + DB | — | — | planned | Part 06 |
| R-P4-01 | 5,8,13,16 | 07 | Queues: New, Pending Warehouse Prep, Preparing, Ready, Delayed, Pending Delivery Confirmation, Pending Payment | src/app/(app)/pending | e2e | — | — | planned | Part 07 |
| R-P4-02 | 5,8,13,16 | 07 | Same records, filtered views; distinct overall count (overlaps allowed) | src/app/(app)/pending | e2e | — | — | planned | Part 07 |
| R-P4-03 | 5,8,13,16 | 07 | Columns incl. waiting duration, delay duration, SLA status, delay reason | src/app/(app)/pending | e2e | — | — | planned | Part 07 |
| R-P4-04 | 5,8,13,16 | 07 | Warehouse actions: receipt, start, complete, ready, handover, delivery | src/app/(app)/pending | e2e | — | — | planned | Part 07 |
| R-P4-05 | 5,8,13,16 | 07 | Reassignment, notes, delay reasons, warnings, long-wait flag, sorting | src/app/(app)/pending | e2e | — | — | planned | Part 07 |
| R-P4-06 | 5,8,13,16 | 07 | Movement between queues after changes; cancellation during prep | src/app/(app)/pending | e2e | — | — | planned | Part 07 |
| R-P3-01 | 4,5,8,11 | 08 | Section 1 Delivered–Pending Confirmation with columns + checkbox | src/app/(app)/delivered | e2e + DB | — | — | planned | Part 08 |
| R-P3-02 | 4,5,8,11 | 08 | Section 2 Delivered–Confirmed with columns + reversal control | src/app/(app)/delivered | e2e + DB | — | — | planned | Part 08 |
| R-P3-03 | 4,5,8,11 | 08 | Check records server timestamp/user, history, moves, refreshes | src/app/(app)/delivered | e2e + DB | — | — | planned | Part 08 |
| R-P3-04 | 4,5,8,11 | 08 | Uncheck needs authorization + reason; history preserved | src/app/(app)/delivered | e2e + DB | — | — | planned | Part 08 |
| R-P3-05 | 4,5,8,11 | 08 | Separate Finance payment-confirmation action with evidence/amounts | src/app/(app)/delivered | e2e + DB | — | — | planned | Part 08 |
| R-P3-06 | 4,5,8,11 | 08 | Payment reversal with reason + audit; completion recalculated atomically | src/app/(app)/delivered | e2e + DB | — | — | planned | Part 08 |
| R-P3-07 | 4,5,8,11 | 08 | All orders searchable | src/app/(app)/delivered | e2e + DB | — | — | planned | Part 08 |
| R-SLA-01 | 5,9,16 | 09 | SLA admin settings per department/stage/order type with all stored fields | src/lib/sla; admin/sla | boundary tests | — | — | planned | Part 09 |
| R-SLA-02 | 5,9,16 | 09 | Rule precedence, stage entry/end, missing-target handling documented | src/lib/sla; admin/sla | boundary tests | — | — | planned | Part 09 |
| R-SLA-03 | 5,9,16 | 09 | Effective version/calendar preserved at stage entry | src/lib/sla; admin/sla | boundary tests | — | — | planned | Part 09 |
| R-SLA-04 | 5,9,16 | 09 | Working hours/holidays if supplied else labelled calendar time | src/lib/sla; admin/sla | boundary tests | — | — | planned | Part 09 |
| R-SLA-05 | 5,9,16 | 09 | Five SLA statuses; Unavailable when unconfigured | src/lib/sla; admin/sla | boundary tests | — | — | planned | Part 09 |
| R-SLA-06 | 5,9,16 | 09 | Dept & stage performance; refresh without DB write | src/lib/sla; admin/sla | boundary tests | — | — | planned | Part 09 |
| R-SLA-07 | 5,9,16 | 09 | Existing orders keep original targets | src/lib/sla; admin/sla | boundary tests | — | — | planned | Part 09 |
| R-IMP-01 | 3,7,17,18 | 10 | Template download | src/lib/io | unit + integration + reopen exports | — | — | planned | Part 10 |
| R-IMP-02 | 3,7,17,18 | 10 | XLSX + CSV import: header/format check, mapping, typed preview | src/lib/io | unit + integration + reopen exports | — | — | planned | Part 10 |
| R-IMP-03 | 3,7,17,18 | 10 | Row validation incl. duplicates in file and DB; correction + revalidate | src/lib/io | unit + integration + reopen exports | — | — | planned | Part 10 |
| R-IMP-04 | 3,7,17,18 | 10 | Server revalidation, permissions, provenance | src/lib/io | unit + integration + reopen exports | — | — | planned | Part 10 |
| R-IMP-05 | 3,7,17,18 | 10 | Transactional batch with explicit outcome; counts; row errors; downloadable report | src/lib/io | unit + integration + reopen exports | — | — | planned | Part 10 |
| R-IMP-06 | 3,7,17,18 | 10 | Retry-safe; batch history | src/lib/io | unit + integration + reopen exports | — | — | planned | Part 10 |
| R-IMP-07 | 3,7,17,18 | 10 | Export all filtered authorized rows across pagination | src/lib/io | unit + integration + reopen exports | — | — | planned | Part 10 |
| R-IMP-08 | 3,7,17,18 | 10 | Preserve IDs/phones/date semantics; formula-injection safe | src/lib/io | unit + integration + reopen exports | — | — | planned | Part 10 |
| R-RT-01 | 10,11,15 | 11 | Realtime publications + scoped subscriptions | src/lib/realtime | multi-user test | — | — | planned | Part 11 |
| R-RT-02 | 10,11,15 | 11 | Sync of orders/queues/details/history/cards/charts | src/lib/realtime | multi-user test | — | — | planned | Part 11 |
| R-RT-03 | 10,11,15 | 11 | Cleanup on nav/logout; reconnect + resync; dedupe; out-of-order guard | src/lib/realtime | multi-user test | — | — | planned | Part 11 |
| R-RT-04 | 10,11,15 | 11 | No unauthorized payloads; no full reloads | src/lib/realtime | multi-user test | — | — | planned | Part 11 |
| R-RT-05 | 10,11,15 | 11 | Dashboards/reports wired and retested after construction | src/lib/realtime | multi-user test | — | — | planned | Part 11 |
| R-KPI-01 | 2,6,16 | 12 | Received | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-02 | 2,6,16 | 12 | Delivered | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-03 | 2,6,16 | 12 | Pending (+as-of) | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-04 | 2,6,16 | 12 | Delivery completion rate | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-05 | 2,6,16 | 12 | Delivery confirmation rate | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-06 | 2,6,16 | 12 | Payment confirmation rate | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-07 | 2,6,16 | 12 | Completed | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-08 | 2,6,16 | 12 | On-time delivery | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-09 | 2,6,16 | 12 | Avg preparation / avg delivery | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-10 | 2,6,16 | 12 | Avg verification & payment confirmation | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-11 | 2,6,16 | 12 | Cohort/denominator rules, N/A handling | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-12 | 2,6,16 | 12 | Avg cycle | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-13 | 2,6,16 | 12 | Avg processing/waiting | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-14 | 2,6,16 | 12 | Delayed vs completed-late | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-15 | 2,6,16 | 12 | Timezone-aware half-open ranges | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-16 | 2,6,16 | 12 | Previous-period + two-period comparison, direction | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-17 | 2,6,16 | 12 | All filters on all analytics; drill-down order IDs per segment | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-KPI-18 | 2,6,16 | 12 | Published KPI dictionary | src/lib/metrics; docs/KPI.md | fixture-based independent calc | — | — | planned | Part 12 |
| R-DASH-01 | 2,13,16 | 13 | 12 live cards | src/app/(app)/overview | card vs list vs DB | — | — | planned | Part 13 |
| R-DASH-02 | 2,13,16 | 13 | Delivery charts | src/app/(app)/overview | card vs list vs DB | — | — | planned | Part 13 |
| R-DASH-03 | 2,13,16 | 13 | Sales charts | src/app/(app)/overview | card vs list vs DB | — | — | planned | Part 13 |
| R-DASH-04 | 2,13,16 | 13 | Finance charts (money only with records) | src/app/(app)/overview | card vs list vs DB | — | — | planned | Part 13 |
| R-DASH-05 | 2,13,16 | 13 | Operational overview + overlap documentation | src/app/(app)/overview | card vs list vs DB | — | — | planned | Part 13 |
| R-DASH-06 | 2,13,16 | 13 | All 8 presets applied everywhere | src/app/(app)/overview | card vs list vs DB | — | — | planned | Part 13 |
| R-DASH-07 | 2,13,16 | 13 | Drill-down + permission-safe live update | src/app/(app)/overview | card vs list vs DB | — | — | planned | Part 13 |
| R-AN-S01 | 6,16 | 14 | Advanced overview 12 metrics w/ previous-period diffs | analytics/sales | fixtures | — | — | planned | Part 14 |
| R-AN-S02 | 6,16 | 14 | Per-representative table | analytics/sales | fixtures | — | — | planned | Part 14 |
| R-AN-S03 | 6,16 | 14 | Rep charts, ranking, side-by-side, multi-select | analytics/sales | fixtures | — | — | planned | Part 14 |
| R-AN-S04 | 6,16 | 14 | Order value only with coverage; never = revenue | analytics/sales | fixtures | — | — | planned | Part 14 |
| R-AN-W01 | 6,16 | 15 | Warehouse metrics + charts | analytics/warehouse,delivery | fixtures | — | — | planned | Part 15 |
| R-AN-W02 | 6,16 | 15 | Delivery metrics + charts; historic-late vs current-overdue | analytics/warehouse,delivery | fixtures | — | — | planned | Part 15 |
| R-FIN-01 | 6,16 | 16 | Finance counts/rates/ages | analytics/finance | fixtures | — | — | planned | Part 16 |
| R-FIN-02 | 6,16 | 16 | Finance money totals with coverage; reversals; authorization | analytics/finance | fixtures | — | — | planned | Part 16 |
| R-EFF-01 | 6,16 | 17 | Five-stage efficiency analysis, matched cohorts, sample sizes | analytics/efficiency | 10:00/12:00/13:00 fixture | — | — | planned | Part 17 |
| R-EFF-02 | 6,16 | 17 | Overlap-safe attribution of verification vs finance | analytics/efficiency | fixture + reverse order | — | — | planned | Part 17 |
| R-BOT-01 | 6,16 | 18 | Bottleneck identifications (9 listed) | analytics/bottlenecks | fixtures | — | — | planned | Part 18 |
| R-BOT-02 | 6,16 | 18 | Defined repeat/aging/outlier/min-evidence | analytics/bottlenecks | fixtures | — | — | planned | Part 18 |
| R-BOT-03 | 6,16 | 18 | Drill-down exact IDs, dept at event time, empty states | analytics/bottlenecks | fixtures | — | — | planned | Part 18 |
| R-REP-01 | 3,6,7,12,16 | 19 | Full history timeline, prior-state reconstruction | reports | reopen exports | — | — | planned | Part 19 |
| R-REP-02 | 3,6,7,12,16 | 19 | History filters (9) | reports | reopen exports | — | — | planned | Part 19 |
| R-REP-03 | 3,6,7,12,16 | 19 | 7 report families × XLSX + CSV exports | reports | reopen exports | — | — | planned | Part 19 |
| R-REP-04 | 3,6,7,12,16 | 19 | Import history recheck | reports | reopen exports | — | — | planned | Part 19 |
| R-RET-01 | 9,11,12,14 | 20 | No auto-delete; archive/soft-delete | docs/BACKUP.md | restore rehearsal | — | — | planned | Part 20 |
| R-RET-02 | 9,11,12,14 | 20 | Backup methods/plan documented as confirmed vs proposed | docs/BACKUP.md | restore rehearsal | — | — | planned | Part 20 |
| R-RET-03 | 9,11,12,14 | 20 | Isolated restore rehearsal with evidence | docs/BACKUP.md | restore rehearsal | — | — | planned | Part 20 |
| R-RET-04 | 9,11,12,14 | 20 | Rollback plan app + DB | docs/BACKUP.md | restore rehearsal | — | — | planned | Part 20 |
| R-QA-01 | 11,15,16,17 | 21 | Unit/integration/API/DB/RLS/e2e/analytics suites; typecheck, lint, build | tests/ | CI run | — | — | planned | Part 21 |
| R-PERF-01 | 1,9,10,17 | 22 | Benchmarks, query plans, targets, optimization before/after | docs/PERF.md | benchmark | — | — | planned | Part 22 |
| R-PERF-02 | 1,9,10,17 | 22 | Security/secrets/bundle/log review; setup & maintenance docs | docs/SETUP.md | review | — | — | planned | Part 22 |
| R-REL-01 | 10,11,12,14,15,17 | 23 | Production deploy, live URL, auth session, roles, live updates, persistence, logs, mobile | Vercel | smoke tests | — | — | planned | Part 23 |
| R-FIN-AUD | 15,17,18 | 24 | Final audit of F/E/D, quality report, handover | docs/FINAL.md | reconciliation | — | — | planned | Part 24 |

## B. Functional tests
| ID | Item | Part(s) | Test / evidence required | Env | Observed | Status | Next |
|---|---|---|---|---|---|---|---|
| F01 | create and persist | 06 | automated + manual run, recorded pass/fail | — | — | planned | Part 06 |
| F02 | unique IDs | 06 | automated + manual run, recorded pass/fail | — | — | planned | Part 06 |
| F03 | edit and search | 06 | automated + manual run, recorded pass/fail | — | — | planned | Part 06 |
| F04 | warehouse transitions | 07 | automated + manual run, recorded pass/fail | — | — | planned | Part 07 |
| F05 | delivered appears unverified | 08 | automated + manual run, recorded pass/fail | — | — | planned | Part 08 |
| F06 | check moves to confirmed | 08 | automated + manual run, recorded pass/fail | — | — | planned | Part 08 |
| F07 | uncheck preserves history | 08 | automated + manual run, recorded pass/fail | — | — | planned | Part 08 |
| F08 | payment independent | 08 | automated + manual run, recorded pass/fail | — | — | planned | Part 08 |
| F09 | completion requires delivered + both checks | 03/08 | automated + manual run, recorded pass/fail | — | — | planned | Part 03/08 |
| F10 | six pages agree | 05 | automated + manual run, recorded pass/fail | — | — | planned | Part 05 |
| F11 | correct analytics | 12-18 | automated + manual run, recorded pass/fail | — | — | planned | Part 12-18 |
| F12 | bottlenecks link to actual delayed orders | 18 | automated + manual run, recorded pass/fail | — | — | planned | Part 18 |
| F13 | relevant timestamps | 19 | automated + manual run, recorded pass/fail | — | — | planned | Part 19 |
| F14 | live multi-user updates | 11 | automated + manual run, recorded pass/fail | — | — | planned | Part 11 |
| F15 | logout and browser closure persistence | 04/23 | automated + manual run, recorded pass/fail | — | — | planned | Part 04/23 |
| F16 | searchable history | 19 | automated + manual run, recorded pass/fail | — | — | planned | Part 19 |
| F17 | working XLSX and CSV exports | 10/19 | automated + manual run, recorded pass/fail | — | — | planned | Part 10/19 |
| F18 | enforced permissions | 04 | automated + manual run, recorded pass/fail | — | — | planned | Part 04 |
| F19 | verified Vercel production URL (pending until Part 23) | 23 | automated + manual run, recorded pass/fail | — | — | blocked until Part 23 (needs prod access AC-04) | Part 23 |
| F20 | every critical button, filter, form and chart functional | 21 | automated + manual run, recorded pass/fail | — | — | planned | Part 21 |

## C. Edge cases (assert DB integrity AND immutable history)
| ID | Item | Part(s) | Test / evidence required | Env | Observed | Status | Next |
|---|---|---|---|---|---|---|---|
| E01 | payment before verification after delivery | 08 | automated; row/event counts asserted | — | — | planned | Part 08 |
| E02 | verification before payment | 08 | automated; row/event counts asserted | — | — | planned | Part 08 |
| E03 | reverse verification after completion | 08 | automated; row/event counts asserted | — | — | planned | Part 08 |
| E04 | reverse payment after completion | 08 | automated; row/event counts asserted | — | — | planned | Part 08 |
| E05 | cancel during preparation | 07 | automated; row/event counts asserted | — | — | planned | Part 07 |
| E06 | warehouse overdue | 09 | automated; row/event counts asserted | — | — | planned | Part 09 |
| E07 | concurrent edits | 03 | automated; row/event counts asserted | — | — | planned | Part 03 |
| E08 | duplicate Excel imports | 10 | automated; row/event counts asserted | — | — | planned | Part 10 |
| E09 | unauthorized delivery check | 08 | automated; row/event counts asserted | — | — | planned | Part 08 |
| E10 | unauthorized payment confirmation | 08 | automated; row/event counts asserted | — | — | planned | Part 08 |
| E11 | invalid transition | 03 | automated; row/event counts asserted | — | — | planned | Part 03 |
| E12 | disconnect and reconnect | 11 | automated; row/event counts asserted | — | — | planned | Part 11 |
| E13 | forced failure halfway through a transaction | 03 | automated; row/event counts asserted | — | — | planned | Part 03 |

## D. Deliverables
| ID | Item | Part(s) | Test / evidence required | Env | Observed | Status | Next |
|---|---|---|---|---|---|---|---|
| D01 | full Next.js source | 24 | artifact exists + individually verified in Part 24 | — | — | planned | Part 24 |
| D02 | six working pages | 05-19 | artifact exists + individually verified in Part 24 | — | — | planned | Part 05-19 |
| D03 | Supabase schema and migrations | 02 | artifact exists + individually verified in Part 24 | — | — | planned | Part 02 |
| D04 | authentication and role permissions | 04 | artifact exists + individually verified in Part 24 | — | — | planned | Part 04 |
| D05 | Realtime | 11 | artifact exists + individually verified in Part 24 | — | — | planned | Part 11 |
| D06 | reversible delivery checklist | 08 | artifact exists + individually verified in Part 24 | — | — | planned | Part 08 |
| D07 | Sales analytics | 14 | artifact exists + individually verified in Part 24 | — | — | planned | Part 14 |
| D08 | warehouse analytics | 15 | artifact exists + individually verified in Part 24 | — | — | planned | Part 15 |
| D09 | delivery analytics | 15 | artifact exists + individually verified in Part 24 | — | — | planned | Part 15 |
| D10 | Finance analytics | 16 | artifact exists + individually verified in Part 24 | — | — | planned | Part 16 |
| D11 | end-to-end operational analytics | 17 | artifact exists + individually verified in Part 24 | — | — | planned | Part 17 |
| D12 | bottleneck detection | 18 | artifact exists + individually verified in Part 24 | — | — | planned | Part 18 |
| D13 | reports and history | 19 | artifact exists + individually verified in Part 24 | — | — | planned | Part 19 |
| D14 | Excel import/export | 10 | artifact exists + individually verified in Part 24 | — | — | planned | Part 10 |
| D15 | CSV import/export | 10 | artifact exists + individually verified in Part 24 | — | — | planned | Part 10 |
| D16 | SLA settings and monitoring | 09 | artifact exists + individually verified in Part 24 | — | — | planned | Part 09 |
| D17 | KPI documentation | 12 | artifact exists + individually verified in Part 24 | — | — | planned | Part 12 |
| D18 | automated tests | 21 | artifact exists + individually verified in Part 24 | — | — | planned | Part 21 |
| D19 | secure Vercel production deployment | 23 | artifact exists + individually verified in Part 24 | — | — | blocked until Part 23 (needs prod access AC-04) | Part 23 |
| D20 | permanent verified production URL | 23 | artifact exists + individually verified in Part 24 | — | — | blocked until Part 23 (needs prod access AC-04) | Part 23 |
| D21 | setup and maintenance documentation | 22 | artifact exists + individually verified in Part 24 | — | — | planned | Part 22 |
| D22 | backup and recovery documentation | 20 | artifact exists + individually verified in Part 24 | — | — | planned | Part 20 |
