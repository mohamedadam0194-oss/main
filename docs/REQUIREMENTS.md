# REQUIREMENTS LEDGER

Status legend: PLANNED · BLOCKED · CODED/UNVERIFIED · FAILED · VERIFIED (only with passing evidence). Part 01 items are *documentation* deliverables; nothing in the application exists yet.
Source: Part 00 + Parts 01–24 supplied 2026-12-11. Original sections 1–18 are referenced by Parts but their own text was **not supplied** (AMB-08); sections are mapped via the Part headers. If MASTER PROMPT 2.0 exists it has not been provided.
Companion records: docs/DECISIONS.md, docs/PROGRESS.md, docs/analysis/01–04. Acceptance IDs F01–F20, E01–E13, D01–D22 are tracked in docs/analysis/04-roadmap-acceptance-glossary.md §2 (all PLANNED; F19 pending until P23).

## Global (Part 00)
| ID | Requirement | Status | Note |
|---|---|---|---|
| G-01 | Order-to-cash flow modelled | CODED/UNVERIFIED | docs/analysis/01 §4 |
| G-02 | Stack: Next.js/TS strict/Tailwind/component lib | PLANNED | scaffold in P02 |
| G-03 | Supabase Postgres/Auth/Realtime, migrations | BLOCKED | EA-01 |
| G-04 | Vercel; preprod dev, prod separate | BLOCKED | EA-03 |
| G-05 | Recharts, Zod, XLSX, CSV libs | PLANNED | ST-01 |
| G-06 | Layered architecture, server-side authz/validation | CODED/UNVERIFIED | design in 02 §1 |
| G-07 | No mock KPIs/simulated data/dead buttons/etc. | PLANNED | every part |
| G-08 | Durable records maintained | CODED/UNVERIFIED | this folder |
| G-09 | Traceability of every requirement | CODED/UNVERIFIED | tables below |
| G-10 | Final index check vs sections 1–18 and nine stages | BLOCKED | section text missing |

## Baseline preserved (existing index.html, E-01..E-09)
Orders w/ customer, phone, product, rep, amount, paid, due date, log; stages new→wh→collect→follow→done/issue/archived; dashboard/queues; search/filters; CSV; localStorage+Drive backup; demo data. Untouched. Disposition: OD-15.

## Per-part ledger (ID format Rpp-nn)

### P01 Analysis (Stage 1)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R01-01 | Business rules, step map, state domains | docs/analysis/01-business-rules.md | doc review + id cross-check | CODED/UNVERIFIED | — |
| R01-02 | Architecture, dependencies, data model, role matrix, event dict, retention, backup, envs, release | docs/analysis/02-architecture.md | doc review | CODED/UNVERIFIED | — |
| R01-03 | KPI dictionary (16 KPIs) | docs/analysis/03-kpi-dictionary.md | doc review; computed in P12 | CODED/UNVERIFIED | — |
| R01-04 | Nine-stage roadmap, acceptance matrix F/E/D, glossary | docs/analysis/04-roadmap-acceptance-glossary.md | automated ID coverage check | CODED/UNVERIFIED | — |
| R01-05 | Walkthroughs: both confirmation orders, reversals after completion, cancel in preparation, cross-period | 01-business-rules.md §7 | paper walk-through; executed as tests in P03/P08/P21 | CODED/UNVERIFIED | — |
| R01-06 | Owner decisions/safe choices/external access/optional separated | docs/DECISIONS.md | review | CODED/UNVERIFIED | — |

### P02 Schema/migrations (Stage 2; sec 3,7,8,9,12)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R02-01 | Tables: orders, sales_representatives, profiles, delivery_confirmations, payment_confirmations, order_status_history, order_stage_events, operational_notes, activity_logs, departments, sla_settings, import_batches, import_errors | supabase/migrations/* | fresh+upgrade migration run | VERIFIED (local PG16; not on Supabase) | applying to Supabase preprod BLOCKED (EA-01) |
| R02-02 | Extra tables: assignments, payments, config history, stage snapshots, import refs | supabase/migrations/* | same | VERIFIED (local PG16; not on Supabase) | applying to Supabase preprod BLOCKED (EA-01) |
| R02-03 | orders columns incl. generated unique order_number, phone as text, optional amount, currency | migration | uniqueness test | VERIFIED (local PG16; not on Supabase) | applying to Supabase preprod BLOCKED (EA-01) |
| R02-04 | External reference separate from generated ID | migration | uniqueness test | VERIFIED (local PG16; not on Supabase) | applying to Supabase preprod BLOCKED (EA-01) |
| R02-05 | Events for all lifecycle/reversal/cancel/reassign/correction types with effective+recorded time | migration + event dictionary | timestamp preservation test | VERIFIED (local PG16; not on Supabase) | applying to Supabase preprod BLOCKED (EA-01) |
| R02-06 | Indexes (search, refs, dates, statuses, departments, rep IDs); views without duplicated facts | migration | query plans | CODED/UNVERIFIED (indexes exist; query plans/perf in P22) | applying to Supabase preprod BLOCKED (EA-01) |
| R02-07 | Secure new tables from creation (RLS enabled) | migration | RLS-on check | VERIFIED (local: RLS enabled+forced, no grants; role behaviour in P04) | applying to Supabase preprod BLOCKED (EA-01) |
| R02-08 | Generated TS DB types; ER diagram; migration list; applied vs written status | src/types/database.ts, docs/db/ | tsc | VERIFIED (types generated from local PG, tsc passes; ER+status docs written) | applying to Supabase preprod BLOCKED (EA-01) |

### P03 State machine (Stage 2; sec 4,5,8,9)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R03-01 | Five independent status domains with allowed-combination CHECKs | migration+src/domain/state | unit+DB test | VERIFIED (local PG16) | not exercised via Supabase RPC (EA-01) |
| R03-02 | Single transition service (transactional RPC); invalid direct writes blocked | SQL fn + server action | invalid-skip tests | VERIFIED (local PG16) | not exercised via Supabase RPC (EA-01) |
| R03-03 | Completion derived; recalculated on confirm/reverse; delivery≠payment | SQL fn | F08,F09,E01,E02 | VERIFIED (local PG16) | not exercised via Supabase RPC (EA-01) |
| R03-04 | Reopen preserves completion events | SQL fn | E03,E04 | VERIFIED (local PG16) | not exercised via Supabase RPC (EA-01) |
| R03-05 | Cancellation rules and exceptional corrections | SQL fn | E05 | VERIFIED (local PG16) | not exercised via Supabase RPC (EA-01) |
| R03-06 | Row lock/version/idempotency; state+event+audit+snapshot in one tx | SQL fn | E07,E13, repeat requests | VERIFIED (local PG16) | not exercised via Supabase RPC (EA-01) |
| R03-07 | Clear rejection errors | server boundary | E11 | VERIFIED (local PG16 + unit) | not exercised via Supabase RPC (EA-01) |

### P04 Auth/permissions (Stage 2; sec 9,11,12)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R04-01 | Supabase Auth, protected sessions/routes, role provisioning | src/proxy.ts, src/lib/supabase/*, src/server/session.ts, src/app/login, src/app/(app)/admin/users | route-guard unit tests; build; **no real Auth login executed** | CODED-UNVERIFIED (auth flow) / VERIFIED (route-guard + schema unit tests, build) | needs preprod Supabase (EA-01) to exercise login, cookies, JWT refresh |
| R04-02 | Least-privilege grants + RLS on every table/view/function/aggregate/export/Realtime | migration …07 | tests/db/permissions.test.ts (65) + schema.test.ts | VERIFIED (local PG16, SET ROLE + stub auth.uid) | Supabase PostgREST/Realtime/JWT path not exercised |
| R04-03 | Per role/resource/field/row permission matrix (see 02 §5) | migration …07 (*_api views) | per-role row scope, field masks, forged claims, cross-owner reads | VERIFIED (local PG16) | defaults OD-11 unconfirmed by owner |
| R04-04 | Zod input validation; no role escalation; no privileged key in client | admin-users schema, profiles_guard, scripts/check-bundle.ts | escalation tests, schema tests, bundle scan (+ negative control) | VERIFIED (local) | bundle scanned with no secrets configured; re-run once EA-01 env exists |
| R04-05 | Destructive actions explicit + audited | append-only triggers, authorize_export audit, admin_upsert_profile | delete tests, export denial audit rows | VERIFIED (local PG16) | no user-facing destructive UI yet |

### P05 Shell (Stage 3; sec 2,3,4,5,6,7,11,13)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R05-01 | Exactly six pages in order + sidebar + mobile nav | src/lib/nav.ts, src/components/shell, src/app/(app)/* | unit (order, aria-current), render tests, browser: all 6 routes redirect when signed out (desktop+mobile) | PARTIAL: nav order/markup VERIFIED by tests; signed-in desktop/mobile rendering NOT exercised (no test user, EA-01) | pages 1,5,6 are honest pending-module placeholders |
| R05-02 | Nested detail and admin settings routes; user management; configuration | /orders/[id], /admin/users, /admin/settings | routes build + redirect tests | CODED-UNVERIFIED (signed in) | settings are read-only until P09; user management from P04 |
| R05-03 | Design system, status colours + text labels, a11y, loading/empty/error/retry | src/components/ui, shell | render tests, axe on /login (0 violations), keyboard order + focus outline on /login | PARTIAL: components VERIFIED by render tests; signed-in a11y not audited | confirm dialog = native <dialog>, untested in browser |
| R05-04 | Server-side search/sort/pagination/column visibility/filters/export/detail nav | src/lib/list-query.ts, src/server/orders-list.ts, components/table | unit (parsing, allow-lists, injection strip), render (links keep filters) | PARTIAL: parsing + links VERIFIED; queries against real Supabase NOT run (schema not applied, EA-01); **export PENDING (P10/P19), no button shown** | |
| R05-05 | Eight date presets; filters preserved across drill-down/back | src/lib/date-presets.ts | 20+ unit tests incl. DST, midnight, year boundary | VERIFIED (unit); preservation through drill-down VERIFIED at link level only | week starts Sunday, Cairo tz (ST-01 defaults) |
| R05-06 | Shared order detail (statuses, dept, users, timeline, notes, confirmations, delays, actions) | src/app/(app)/orders/[id], domain/available-commands.ts | unit: role AND state action rules | CODED-UNVERIFIED (page + actions never run against a database; action availability VERIFIED by unit tests) | |

### P06 Registration/management (Stage 4; sec 3,8,13)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R06-01 | Order form (all fields incl. optional amount; protected statuses as controlled values) | src/components/orders/order-form.tsx, orders/new | render tests (required fields, protected statuses read-only, no status inputs), DB tests (no status params) | CODED-UNVERIFIED in a browser/against Supabase; DB function VERIFIED (local PG16) | warehouse/delivery/confirmation/payment/department shown read-only |
| R06-02 | Table columns: id, customer, rep, dates, 4 statuses, dept, SLA, last update | src/server/orders-list.ts | render + parsing tests | CODED-UNVERIFIED against real data; SLA column shows "Not configured" until P09 (no invented SLA) | rep/department/status/date filters added |
| R06-03 | Create/edit/detail/timeline/history/notes/search/filters | create_order/update_order, orders/new, orders/[id]/edit | 52+ DB tests: create, edit, version conflicts, history order, search + reopen from a NEW connection, scoped reads | VERIFIED at database level (local PG16); UI NOT exercised signed-in | import/export links PENDING (P10) |
| R06-04 | Duplicate rules incl. concurrent submissions; suspected vs confirmed | migration …08 (fingerprint, advisory locks, unique index) | tests: confirmed (ext ref, also via unique index), suspected normalisation, override+reason, cross-owner masking, 3 race scenarios x5 rounds | VERIFIED (local PG16) | rules are OD-19 defaults, owner-unconfirmed |
| R06-05 | Client + server validation; creator/time recorded | src/lib/order-input.ts (shared Zod), _so_validate_order | 12 invalid-input DB cases, 30+ schema unit cases, creator/time asserted | VERIFIED (schema + DB); client-side blocking in a browser NOT exercised | dates entered in Cairo time |

### P07 Warehouse/pending (Stage 4; sec 5,8,13,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R07-01 | Page 4 with 7 queues over same records; overlaps distinct count | migration …09 (pending_queue_api, pending_queue_counts_api), src/components/orders/pending-page.tsx | 24 DB tests: one order followed through every queue, both pending checks in either order, cancellation during preparation, reversed delivery, unique total vs overlapping queues, no duplicate rows | VERIFIED at database level (local PG16); page rendering signed-in NOT exercised | |
| R07-02 | Columns incl. waiting, delay duration, SLA, delay reason | pending-page + view columns | DB tests (waiting/long-wait/delay seconds, stage clock restart), unit tests (duration format, filters) | PARTIAL: waiting and delay VERIFIED at DB level; **SLA status column shows "Not configured" — real SLA values arrive in P09** | elapsed clock time only until P09 |
| R07-03 | Actions: receipt, start, complete, ready, handover, delivery; separate timestamps/users | availableActions, runCommand, ActionButton | DB: UI offer == DB acceptance for 5 roles x 12 commands x 9 stages; stage times and actors logged separately; actual-time entry; render tests for the dialog | DB behaviour VERIFIED; buttons/dialogs NOT exercised in a browser or against Supabase | |
| R07-04 | Reassignment, notes, delay reasons, overdue/approaching, long-wait, filters, sort | detail page actions, pending filters | DB tests (delay reason -> Delayed, overdue/approaching split, long wait, waiting sort), parsing tests | PARTIAL: overdue/approaching are based on the *expected collection date*, long wait on >48 h in stage (OD-21) until SLA exists in P09; reassign + delay + notes actions on detail page UNVERIFIED in browser | |

### P08 Delivered checklist/Finance (Stage 4; sec 4,5,8,11)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R08-01 | Delivered–Pending Confirmation section with unchecked checkbox | migration …10 (delivered_queue_api), src/components/orders/delivered-page.tsx | DB: newly delivered order lands in section 1 with actual delivery time; paid-but-unverified stays there; render test: unchecked labelled checkbox | VERIFIED at DB level; page NOT exercised signed-in | |
| R08-02 | Delivered–Confirmed section with confirmed by/date and reversal control | same | DB: confirmed_by/at from the verifier and server clock, completed orders stay in section 2, reversal control only for admin/sales_ops | VERIFIED at DB level; UI unverified | |
| R08-03 | Check records server time+user; uncheck needs authorisation+reason; history kept | transition_order (verify/reverse) + view | DB: client timestamp refused (SO004); warehouse/finance/sales denied (SO003); reason required; reversal actor/time/reason shown; past events and both confirmation rows preserved; re-verification works | VERIFIED (local PG16) | |
| R08-04 | Finance payment confirmation with evidence/amounts; permitted reversal | confirm_payment/reverse_payment payload, ActionButton payment fields, runCommand | DB: amount/method/evidence stored as given, NULL (never 0) when not given, negative/absurd/bad-currency refused with nothing written, visible only to finance/admin, only finance/admin may confirm/reverse, reason required to reverse | VERIFIED at DB level; dialog NOT exercised in a browser | payments table (actual receipts) is not written yet: confirmation rows carry the evidence; receipts belong to P16 |
| R08-05 | Repeated click safety; unauthorised denial | idempotency keys, row locks | DB: same key replays, second click with new key refused, 5 rounds of two simultaneous confirmers -> exactly one wins; anon denied on both views | VERIFIED (local PG16) | |

### P09 SLA (Stage 4; sec 5,9,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R09-01 | Admin SLA settings (6 stage targets by dept/stage/order type; unit, effective, active, owner, warning) | migration …11 (admin_save_sla_rule, admin_set_sla_active, admin_save_calendar, admin_set_setting), src/app/(app)/admin/settings | 25 DB tests (authorisation, 11 invalid-rule cases, versioning/immutability, audit, calendars) + schema/parser unit tests | VERIFIED at DB level; settings page and forms NOT exercised signed-in | no business target is hardcoded; none is seeded |
| R09-02 | Versioned targets/calendars preserved at stage entry | _so_stage_open, snapshot guard, calendar lock | mid-stage change keeps the open stage, later stages/orders use the new version, back-dated entry uses the version in force then, closed stages keep theirs | VERIFIED (local PG16) | |
| R09-03 | 5 SLA classes; unavailable when unconfigured; dept/stage performance; time-driven refresh | sla_intervals/sla_stage_status_api/sla_performance_api, pending + analytics + detail, AutoRefresh | exact boundaries (db + TS twin on a grid), working-hours arithmetic (overnight, weekend, holiday, split shift, inverse deadline), missing/inactive/future rules, broken calendar, order becoming overdue with no write | VERIFIED at DB level; auto-refresh component render-tested only, NOT observed in a browser | Part 12 KPIs will reuse these views |

### P10 Excel/CSV (Stage 4; sec 3,7,17,18)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R10-01 | Template, header/format checks, mapping, typed preview, per-row errors, revalidate | src/lib/import/*, src/app/api/import/{template,preview,validate}, src/components/orders/import-wizard.tsx | 63 library tests (csv+xlsx parsing incl. BOM, delimiters, quotes, encodings, limits, damaged files, formulas, numeric phones, dates, amounts, mapping) + pipeline tests with real xlsx/csv buffers | VERIFIED (library + database level, both formats); wizard UI render-tested only, NOT exercised signed-in | |
| R10-02 | Server revalidation, transactional/explicit outcome, counts, error report, batch history | migration …12 (import_orders_batch, import_history_api), commit route, history/batch pages | 27 DB tests + 6 pipeline tests: valid, mixed (both modes), duplicate (file/db/override), retry/replay, same-file block, races, failed transaction leaves nothing, DB revalidation of tampered rows, permissions | VERIFIED (local PG16); pages/downloads NOT exercised signed-in | all-or-nothing is the default |
| R10-03 | Export all filtered authorised rows; preserve IDs/phones/dates; formula-safe | src/lib/export, src/server/export-service.ts, src/app/api/export/{orders,pending,delivered} | reopen + reconcile for 4 roles across pages (ids, counts, masks, phones, wall-clock dates, amounts), formula neutralisation, export→import round trip, concatenated-section paging, gate + audit | VERIFIED at library/DB level; routes build and answer 401 JSON signed out (browser smoke); real downloads NOT exercised signed-in | exports for history/finance resources belong to P19 |

### P11 Realtime (Stage 5; sec 10,11,15)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R11-01 | Real publications, scoped subscriptions, permission-aware refetch or safe invalidation | migration …13 (sync_events + RLS + triggers), SyncProvider, src/lib/realtime/core.ts | 12 DB tests: who hears what through the whole workflow incl. leaving a scope, notes/assignments/config/imports/role changes, no business data, no forged writes, only sync_events published | VERIFIED at DB level (local PG16 with a stub publication); **real Realtime delivery NOT exercised** | tables are deliberately not published (OD-26) |
| R11-02 | Cleanup, reconnect, resync after missed events, error handling, de-dup, ordering | src/lib/realtime/core.ts | 13 fake-timer tests (burst debounce, duplicates, out-of-order, rate limit, session signal, bounded memory, drop→offline→replay, failure = refresh, hidden tab, online/offline, stop cleanup) + indicator render test | VERIFIED (unit); browser lifecycle NOT observed | |
| R11-03 | Re-wire/retest dashboards and reports after P13–P19 | all later pages are server components, so SyncProvider refreshes them with no per-page code | retest each when built | CODED-UNVERIFIED (all pages sit under the app shell that hosts SyncProvider, so server pages refresh on a signal; never observed in a browser)| retest in P13–P19 |
| R11-04 | Multi-user, multi-role test; disconnect, change, reconnect, compare IDs/counts/financial visibility; record latency | tests/db/realtime.test.ts | 3 emulated clients (Sales Ops, Finance, Sales): offline client catches up to exactly the authorised ids; Finance sees payment amount, Sales Ops does not; Finance never sees phones; poll visibility < 500 ms DB-side | PARTIAL: emulation over the real policies; **actual Realtime latency not measured, no real second browser** | |

### P12 KPI engine (Stage 6; sec 2,6,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R12-01 | Metric layer + published dictionary (KPI-01..16) | src/lib/kpi/dictionary.ts, migration 14 (`kpi_members/kpi_segments/kpi_drilldown`), src/server/kpi.ts | 10 hand-calculated scenarios + independent oracle on 150 random orders × 4 ranges × 2 modes × 6 filter sets | VERIFIED (local PostgreSQL; not yet applied to Supabase) |  |
| R12-02 | Timezone half-open ranges, comparisons, N/A semantics, filters, drill-down IDs | src/lib/kpi/{periods,compare,engine,filters}.ts, `kpi_drilldown` | 28 unit tests + DB tests (S2, S8, drill-down totals = counts, scope, refusals) | VERIFIED locally; filter/period UI and chart wiring belong to Parts 13–19 |  |

### P13 Overview Dashboard (Stage 6; sec 2,13,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R13-01 | 12 live cards | src/components/dashboard/*, src/lib/dashboard/*, migration 15 | each card = drill-down total = independent oracle, for all 8 date options + zero data (tests/db/dashboard.test.ts) | VERIFIED locally (PostgreSQL 16); not run against Supabase | signed-in browser run pending EA-01 |
| R13-02 | Delivery, Sales, Finance chart groups; operational overview | same + kpi_series/kpi_by_rep/kpi_money | series vs Intl bucketing, per-rep sums, money hand-calculated, ops lists vs oracle, DST boundary, render tests (18), browser layout 26/26 | VERIFIED locally | real-browser signed-in check pending EA-01 |
| R13-03 | Detail navigation (cards, chart buckets, reps, operational lists) | /dashboard/drill + kpi_drilldown(_window) | window totals = bucket values; page carries period/filters/mode | VERIFIED locally (data); page itself coded, unexercised signed-in | |
| R13-04 | Permission-safe immediate updates, two users | Part 11 signals + scoped functions | tests/db/dashboard-refresh.test.ts | VERIFIED at database level; Realtime delivery in a browser NOT verified | EA-01 |
| R13-05 | Mobile layout | responsive grid, 24 px targets | Playwright at 360/390/768/1280 + first-screen check | VERIFIED on static render with production CSS | signed-in page not opened |

### P14 Advanced overview + Sales (Stage 6; sec 6,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R14-01 | 12 advanced KPIs with prior-period comparison and direction | /analytics: src/lib/analytics/advanced.ts, components/analytics/advanced-overview.tsx, shared filter-bar (custom second period) | values/abs/pct differences vs independent oracle for previous and custom periods, all filters, equals dashboard cards, scope (tests/db/sales-analytics.test.ts, tests/unit/analytics.test.tsx) | VERIFIED locally; not run against Supabase | signed-in page not opened (EA-01) |
| R14-02 | Per-representative metrics, rankings, comparison, order value with coverage | migration 16 (`kpi_sales_by_rep`, `kpi_rep_series`, submitted/sub_to_wh/order_value sets), src/lib/analytics/sales.ts, sales-analytics.tsx | per-rep figures = oracle (4 ranges × 2 modes × 4 filters), money/coverage hand-calculated and oracle, ranking/tie/direction unit tests, drill = number, series = Intl bucketing | VERIFIED locally | "warehouse processing" meaning is a default (OD-41) |
| R14-03 | Single and multiple representative selection | `reps` parameter, checkbox list, ≤ 12 | selection parsing tests; render with selection/idle rep | VERIFIED (logic, render) | browser interaction not exercised |
| R14-04 | Volume/value never equated with collected revenue | on-page wording + separate coverage | render test asserts wording | VERIFIED (render) | |
| R14-05 | Page 5 mobile layout | responsive cards/tables in scroll containers, ≥24 px targets | Playwright 360/390/768/1280, 28 checks | VERIFIED on static render with production CSS | signed-in page not opened |

### P15 Warehouse/delivery analytics (Stage 6; sec 6,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R15-01 | Warehouse metrics/charts incl. min/mean/max, longest waits | migration 17 (`kpi_members_wh`, `kpi_stats`, `kpi_series_stats`, `kpi_histogram`), src/lib/analytics/warehouse.ts, warehouse-analytics.tsx | sets/values vs oracle on warehouse-heavy fixtures (repeated, missing, out-of-order); min/mean/median/max reconciled in >100 non-empty cases; per-bucket means vs Intl bucketing; hand-calculated stages; cards = oracle = drill totals for all 8 date options | VERIFIED locally; not run against Supabase | signed-in page not opened (EA-01); OD-41/48 defaults |
| R15-02 | Delivery metrics/charts; late vs overdue distinction | src/lib/analytics/delivery.ts, delivery-analytics.tsx | delivered/verified/unverified/late/overdue = oracle = drill; hand-calculated late vs overdue vs reversed; histograms = JS binning; rep counts = oracle | VERIFIED locally | |
| R15-03 | Chart-to-order navigation (buckets, bins, stages, reps) | `kpi_drilldown_window`, `kpi_drilldown_value`, drill page `vf/vt/b/bg` | every histogram bin total = bin count; bucket windows = bar values; link tests | VERIFIED (data + markup) | browser clicks not exercised |
| R15-04 | Filters and scope apply to every figure | same functions, actor-scoped | 4 filter sets vs oracle; Sales users sum to staff; warehouse role sees no amounts | VERIFIED locally | |
| R15-05 | Live updates | Part 11 signals + scoped functions | tests/db/warehouse-delivery-refresh.test.ts: stage moves, signals, hidden users unchanged, reversal returns to overdue | VERIFIED at database level; Realtime in a browser NOT verified | EA-01 |
| R15-06 | Layout | responsive cards/tables/charts, ≥ 24 px targets | Playwright 360/390/768/1280, 28 checks | VERIFIED on static render with production CSS | signed-in page not opened |

### P16 Finance analytics (Stage 6; sec 6,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R16-01 | Confirmed/pending counts, rates, timings, trends, overdue, aging | migration 18 (`kpi_fin_rows`, `kpi_members_fin`), src/lib/analytics/finance.ts, finance-analytics.tsx | sets/values vs oracle (4 ranges × 2 modes × 4 filters, 110 random orders with reversals, repeats, missing/zero amounts); status partition = payment_confirmation counts; overdue Unavailable without a target; render tests | VERIFIED locally; not run against Supabase | signed-in page not opened (EA-01) |
| R16-02 | Real-amount collections only; value vs receipts vs balance | `kpi_finance_money`, `kpi_collections_series` | hand-calculated 14-order scenario (zero vs missing, reversed before/after cutoff, repeated, partial ledger receipts, other-currency ledger, overpaid, currency mismatch, variance); totals per currency = oracle sums; series = Intl bucketing; real-workflow reconciliation to orders.payment_status | VERIFIED locally | OD-55…60 are defaults pending owner approval (allocation rules) |
| R16-03 | Money restricted to authorised users (amounts, details, exports, live updates) | `kpi_members_all` gate, role flags, existing masked views | crafted drill/stats/histogram for 5 roles; kpi_finance_money/collections/kpi_money by role; API roles refused; sync_events columns carry no money | VERIFIED at database level | export files for finance reports arrive with Part 19 |
| R16-04 | Reconcile displayed totals to underlying valid records | same | tests/db/finance-refresh.test.ts (confirm → reverse → reconfirm vs an independent sum) | VERIFIED locally | |
| R16-05 | Live updates and layout | Part 11 signals; stacked money rows | signals heard by finance/administrator only; Playwright 360–1280 (28 checks) incl. money section | VERIFIED (database level; static render) | Realtime in a browser NOT verified |

### P17 Efficiency (Stage 6; sec 6,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R17-01 | 5 stage analyses; overlap-safe; matched cohorts; 10:00/12:00/13:00 fixture | migration 19 (`kpi_members_ee`), src/lib/analytics/efficiency.ts, efficiency-analytics.tsx | the specified fixture (2 h / 3 h / 3 h elapsed, cycle 7 h not 9 h), reverse order, tie, missing events, invalid pair, reopening, payment reversed after completion; page model from database output vs hand-worked means/shares; oracle on 140 random orders (4 ranges × 2 modes × 4 filters, > 400 set comparisons); stats reconcile | VERIFIED locally; not run against Supabase | signed-in page not opened (EA-01) |
| R17-02 | Per-stage completed/pending/delayed, % within target, mean wait, % of cycle | same | SLA hand case (within/outside/open-breached, no target ⇒ Unavailable); mean-wait split only where events exist; render tests | VERIFIED locally | |
| R17-03 | Overlap never summed; attribution documented; sample sizes disclosed | same | identity cycle = s1+s2+s3+post per matched order; attribution sums to 100 %; s4+s5 > post | VERIFIED locally | OD-62…66 are defaults |
| R17-04 | Layout | stage cards, additive share bar | Playwright 360–1280, 20 checks | VERIFIED on static render | signed-in page not opened |

### P18 Bottlenecks (Stage 6; sec 6,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R18-01 | Dept/stage/aging/repeat/outlier/trend with min evidence; drill to source IDs | migration 20 (`kpi_members_bn`, `kpi_members_bo`, `kpi_stage_baseline`, `kpi_delay_episodes`, `kpi_event_dept`), src/lib/analytics/bottlenecks.ts, bottleneck-analytics.tsx | known delays by stage; department reassignment (attributed at stage entry, not today's); repeat episodes (once, twice, three times, duplicate record, on-time then reversed, as-of cutoff); onsets across two periods; Tukey fence by hand (Q1 1 h, Q3 3 h, fence 6 h; 7 h flagged, 5 h not) and insufficient baseline; oracle on 140 random orders × 4 ranges × 2 modes × 4 filters (> 300 comparisons) + independent outlier computation; every bn_/bo_ segment = drill total = distinct ids; delayed total = Part 12 delayed set; page model from database output | VERIFIED locally; not run against Supabase | signed-in page not opened (EA-01); F12 end-to-end in a browser pending |
| R18-02 | Ties, sparse data, no blame, no forecast, empty states | same | topOf/trendOf boundary tests (14 cases), tie naming, below-minimum groups listed not ranked, wording checks | VERIFIED locally | |
| R18-03 | Drill from every chart/segment with filters and date basis | links + drill page | link assertions for every figure; `validDrill` accepts digits/hyphens, rejects injection-shaped values | VERIFIED (markup); the page itself not exercised signed in | |
| R18-04 | Rerun all analytics and Realtime checks | full suite | 40+ files incl. realtime, dashboard, sales, warehouse/delivery, finance, efficiency | VERIFIED locally | Realtime in a browser still NOT verified |

### P19 Reports/history (Stage 7; sec 3,6,7,12,16)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R19-01 | Page 6: full order history, delivered/pending history, verification and payment histories, status changes, user activity, import history | migration 21 (`history_events`, `history_snapshot`, `history_diff`, `history_activity`), src/server/reports.ts, src/lib/reports/history.ts, src/components/reports/*, src/app/(app)/reports/page.tsx | tests/db/history.test.ts (feed, filters, paging, scope and masks, activity admin-only), unit render tests | VERIFIED locally (database + render; the page itself not exercised signed in) | EA-01; Sales/Warehouse/Finance see only the explanatory text (OD-76) |
| R19-02 | History filters: range, order id, customer, representative, department, order status, payment, verification, user | same | one test per filter incl. [from,to) boundary, partial order number, user by id and name, kind groups | VERIFIED locally | |
| R19-03 | Reconstruct prior states from events after later corrections; before/after reversal | `app_private.hist_at`, `history_state`, `history_snapshot`, `history_diff` | reversal, correction (both bases), cancel/un-cancel, step-by-step chain, department at that moment, history does not move on re-ask | VERIFIED locally | Two bases (OD-77) |
| R19-04 | Historical search persists as status changes | event feed filters on order number/customer/user independent of current state | real workflow driven through register→deliver→verify→pay→reverse; every new event found | VERIFIED locally | |
| R19-05 | Excel + CSV for history and all seven report families; respect filters, permissions, complete result sets | `/api/export/history`, `/api/export/report`, `exportTables`, `kpi_export_orders`, `src/lib/reports/families.ts` | tests/db/report-exports.test.ts: 7 families × {CSV, XLSX} reopened; counts/ratios/stats/ID sets reconciled to the engine; permission matrix + audit counts; restricted fields; formula neutralisation | VERIFIED locally (file generation); routes signed-out 401 in smoke; signed-in download not exercised | EA-01 |
| R19-06 | Recheck both import formats, errors, batch history | existing import suites re-run in the full suite; Import-history section on page 6 | tests/db/import*.test.ts, tests/unit/import-*.test.ts(x) | VERIFIED locally (re-run, unchanged) | |

### P20 Retention/backup (Stage 8; sec 9,11,12,14)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R20-01 | Append-only history, soft delete, never auto-delete; authorised exports | migration 22 (`tg_never_purge` on orders truncate, assignments, import batches/errors), existing append-only triggers, docs/ops/RETENTION.md | tests/db/retention.test.ts: every public table purge-proof or allow-listed with a reason; DELETE and TRUNCATE refused on 8 populated history tables; no browser-facing write grants | VERIFIED locally | Three gaps found and closed (orders TRUNCATE; assignments; import batches/errors) |
| R20-02 | Backup/recovery documentation incl. plan, methods, RPO/RTO, rollback | docs/ops/BACKUP-RECOVERY.md | document review | CODED-UNVERIFIED for Supabase facts | Plan, backup window, PITR, RPO/RTO unavailable (need dashboard) |
| R20-03 | Isolated restore rehearsal | local pg_dump/pg_restore into a separate database | tests/db/retention.test.ts: identical row counts and hashes, identical reconstructed history, guards survive | VERIFIED locally (logical, local PostgreSQL only) | **BLOCKED** for Supabase: no second project / backup access; no RTO measured |

### P21 Acceptance (Stage 8; sec 11,15,16,17)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R21-01 | Suites: unit, integration, API, DB, RLS, E2E, analytics; F01–F20, E01–E13 individually | tests/acceptance/{matrix,matrix.test}.ts, scripts/acceptance-report.ts, docs/ACCEPTANCE.md | generated from a real run (962 tests: 962 passed, 0 failed, 0 skipped): 26 verified locally, 6 partial, 1 blocked (F19), 0 failed | VERIFIED locally for 26 items; F10, F14, F15, F17, F20, E12 PARTIAL; F19 BLOCKED | Signed-in browser / Supabase / production evidence missing (EA-01) |
| R21-02 | Security review: secrets, API auth/origin, injection, XSS, headers, dependencies | tests/security/*, next.config.ts headers, docs/ops/SECURITY.md | 15 security tests, CSP probe on a production build, `npm audit` recorded | VERIFIED locally; 3 audit advisories (exceljs chain) ACCEPTED pending owner (OD-86) | Auth rate limits, MFA, Realtime auth, Vercel protections untested |
| R21-03 | Regression: every earlier part's suite re-run | full run | 50 files, 962 tests, 0 failures | VERIFIED locally | |

### P22 Performance/release (Stage 8; sec 1,9,10,17)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R22-01 | Benchmarks, query plans, optimisation, secrets/bundle/log review | scripts/perf/{seed.sql,bench.ts}, migrations 23–25, tests/db/{kpi-facts-equivalence,visibility-fast-path,segments-skip}.test.ts, docs/ops/PERFORMANCE.md | 5k and 20k orders benchmarked; kpi_facts 1.1 s → 0.13 s (oracle test, 0 diffs); 25-row order list at 20k: admin 3.3 s → 0.03 s, Sales 2.0 s → 0.015 s (per-role equivalence test); kpi_segments without bottleneck families 9.0 s → 3.6 s; no console logging in src; bundle scan clean | VERIFIED locally for the changes made; **analytics (≈4–12 s estimated per page) and history snapshots (4–6 s) still miss a 3 s bar at 20k orders** | facts-once, set-based bottlenecks/history not done; Supabase-hosted latency unmeasured; OD-88 volume/response target unconfirmed |
| R22-02 | Setup/maintenance docs (env var names only) | docs/ops/PERFORMANCE.md (names, checklist, maintenance), SECURITY.md, RETENTION.md, BACKUP-RECOVERY.md | 964 tests passed, 0 failed, 0 skipped | VERIFIED (docs); no setup guide for a fresh Supabase project beyond supabase/README.md | |

### P23 Production deploy (Stage 9; sec 10,11,12,14,15,17)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R23-01 | Production deployment prerequisites: connectors, env var names, migrations, protection, rollback | docs/ops/DEPLOYMENT.md, tests/e2e/prod-smoke.cjs | Vercel project/deployments/domains/variables read (read-only); smoke script rehearsed locally 17/17 signed-out | **BLOCKED**: DB at migrations 1–13 (code needs 1–25), `SUPABASE_SERVICE_ROLE_KEY` not set, no production Supabase decision, Vercel host was unreachable until the owner allowed it (now reachable) | Owner actions listed in DEPLOYMENT.md (OD-92, OD-93) |
| R23-02 | Verified stable production URL with a live request and an authenticated session; F19 only on success | tests/e2e/prod-smoke.cjs, docs/ops/DEPLOYMENT.md | live signed-out request to the existing production URL: 16 passed, 2 failed (security headers missing: the deployed build is Part 10); signed-in part not run | **NOT VERIFIED** (F19 stays blocked): old build, no authenticated session | Steps 1–9 of docs/ops/DEPLOYMENT.md |

### P24 Final audit (Stage 9; sec 15,17,18)
| ID | Requirement | Implementation (planned) | Verification | Status | Gap |
|---|---|---|---|---|---|
| R24-01 | Reconcile F01–F20, E01–E13, D01–D22; final quality review; handover | docs/HANDOVER.md, docs/ACCEPTANCE.md | final run 984/984, tsc, eslint, build, bundle scan, local smokes; F/E individually (26 verified locally, 6 partial, 1 blocked); D01–D22 individually (1 verified-docs, 1 verified-local, 17 partial, 2 not met) | DONE as an audit — **the system is not complete**; first unresolved item F10; root cause EA-01 | Owner actions in HANDOVER.md §5 |

Total ledger rows: 79 (P01 rows are documentation-only; granular field/chart/action rows are added per part at start of that part, as each part's schema/UI is designed).
