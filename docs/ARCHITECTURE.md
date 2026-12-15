# Enterprise Sales Operations Management System — Business Rules & Architecture
Part 01 deliverable · Status: analysis only, no code written · Date: 2026-12-15

## 0. Source status (read first)
- Controlling spec "MASTER PROMPT 2.0" was **NOT supplied**. Everything below derives from the execution pack (Parts 00–24). Where the pack is silent, the item is an **open decision** (docs/DECISIONS.md), never an assumption.
- Original section numbers 1–18 are only known through the pack's index. Section *topics* in docs/REQUIREMENTS.md are **inferred** from which parts cite them and are unconfirmed.
- No repository, branch, Supabase project, Vercel project or GitHub connection exists in this environment. Nothing has been built, migrated or deployed.

## 1. Glossary
| Term | Definition (as used in this system) |
|---|---|
| Order | One customer order, keyed by generated `id` (uuid) and unique generated `order_number`. External references are stored separately. |
| Submission | Sales rep supplies an order for processing. Timestamp `submitted_at` (event). |
| Registration | Sales Operations accepts/enters the order as valid work. Event `order_registered`. |
| Order received at | `order_received_at`: business date/time the order was received from the customer. Distinct from `created_at` (row insert) and `submitted_at`/`registered_at` (events). **Open: OD-03**. |
| Warehouse receipt | Warehouse acknowledges the order (`warehouse_received`). Moves New → Pending Preparation. |
| Ready for collection | Preparation complete and goods staged. |
| Handover | Customer physically takes goods (`customer_handover`). |
| Delivery (recorded) | Actual delivery recorded in system (`delivery_recorded`); sets delivery_status = Delivered. Handover vs delivery may coincide (**OD-04**). |
| Internal verification / delivery confirmation | Sales Operations verifies the delivery. Domain `delivery_confirmation_status`. |
| Payment confirmation | Finance confirms collection. Domain `payment_status`. Independent of verification. |
| Completed | Delivered AND verification Confirmed AND payment Confirmed (derived, atomic). |
| Expected collection date | Business promise date for customer collection. NOT an SLA deadline. |
| SLA deadline | Computed from the configured SLA version bound at stage entry. |
| Delayed | Past SLA or expected deadline with relevant stage still unsatisfied (open condition). "Completed late" is separate history. |
| Reversal | Authorized undo of a confirmation, with reason; history preserved, new event appended. |
| Correction | Authorized exceptional change of recorded values with actor, reason, previous values. |
| Reopen | Completed order returns to Delivered after a reversal. Completion events are never deleted. |
| Stage snapshot | Immutable record of stage entry time, department, SLA version and calendar at that moment. |
| Eligible cohort | The identical order set used for numerator and denominator of a rate (Part 12). |
| Effective vs recorded timestamp | When it happened (user/system-supplied within rules) vs when the server stored it. |
| Idempotency key | Client-generated key making a retried command a no-op the second time. |

## 2. Canonical state model
Five independent domains, all stored on `orders` and only mutated through one transition service (Part 03), inside one DB transaction together with event, audit and snapshot rows.

| Domain | Values | Notes |
|---|---|---|
| warehouse_status | Pending Preparation, Preparing, Ready for Collection | Default Pending Preparation (as listed in pack). |
| delivery_status | Not Delivered, Delivered | |
| delivery_confirmation_status | Pending Confirmation, Confirmed | Only meaningful when Delivered (**A-02**). |
| payment_status | Pending, Confirmed | Eligibility before delivery is **OD-09**; default: Finance action blocked until Delivered. |
| order_status | New, Pending Preparation, Preparing, Ready for Collection, Delivered, Completed, Cancelled | Derived by service, except Cancelled (explicit). |

**Canonical source**: the five columns on `orders` are canonical *current* state. `order_stage_events` + `order_status_history` are canonical *history*. Current state must always equal the replay of events; a DB check/test (Part 03/21) verifies this. Derived facts (SLA status, delay, completion) are views/queries, not stored duplicates, except `order_status` which is stored and enforced by trigger/RPC.

**Invariants (enforced in DB, tested in Part 03)**
1. I1 order_status path: New → Pending Preparation → Preparing → Ready for Collection → Delivered; no skips; no backwards moves except reversal/correction rules below.
2. I2 delivery_status = Delivered ⇔ order_status ∈ {Delivered, Completed} (Cancelled orders never Delivered; see OD-08).
3. I3 Completed ⇔ Delivered ∧ confirmation=Confirmed ∧ payment=Confirmed (recomputed on every confirmation/reversal).
4. I4 Delivery never sets payment; payment never sets/verifies delivery. Newly delivered ⇒ confirmation=Pending Confirmation, payment unchanged.
5. I5 warehouse_status mirrors order_status for the preparation phase; after Delivered it stays Ready for Collection (final value) — **OD-12** to confirm.
6. I6 Cancelled is terminal except explicit authorized reopen (OD-08). Cancellation forbidden once Delivered unless via correction.
7. I7 Events append-only (no UPDATE/DELETE grants; trigger blocks).
8. I8 Every mutation carries actor, effective ts, recorded ts, reason where required.

## 3. Workflow trace (actor → state → event → SLA → screens → reports)
Pages: P1 Overview, P2 Add & Manage Orders, P3 Delivered Orders, P4 Pending Orders, P5 Analytics/BI, P6 Reports & History.

| # | Step | Actor | Prerequisite | Allowed action | Timestamp(s) | Responsible dept | Resulting state | Audit event | SLA clock | Screens | Reports |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Sales submission | Sales (own) / SalesOps | authenticated, valid form | create order | submitted_at, created_at, order_received_at | Sales | order_status New; warehouse Pending Preparation; others initial | order_submitted | start: registration SLA | P2, P4(New), P1 | Sales, KPI |
| 2 | Registration | SalesOps | order New, unregistered | register/complete data | registered_at | Sales Operations | New (registered) | order_registered | end: registration SLA; start: warehouse-receipt wait | P2, P4 | Sales, Efficiency |
| 3 | Warehouse receipt | Warehouse (assigned)/SalesOps | registered, New | acknowledge | warehouse_received_at | Warehouse | Pending Preparation | warehouse_received | start: prep-start SLA | P4, P1 | Warehouse |
| 4 | Preparation start | Warehouse | Pending Preparation | start | preparation_started_at | Warehouse | Preparing; warehouse=Preparing | preparation_started | end prep-start; start prep-completion SLA | P4 | Warehouse, Efficiency |
| 5 | Preparation complete | Warehouse | Preparing | complete | preparation_completed_at | Warehouse | (internal stamp; see step 6) | preparation_completed | end prep-completion SLA | P4 | Warehouse |
| 6 | Ready for collection | Warehouse | prep complete | mark ready | ready_at | Warehouse | Ready for Collection | ready_for_collection | start: ready-to-delivery SLA | P4 (Ready, Waiting customer), P1 | Warehouse, Delivery |
| 7 | Customer handover | Warehouse | Ready | record handover | handover_at | Warehouse | Ready (unchanged until delivery recorded) | customer_handover | — | P4 | Delivery |
| 8 | Recorded delivery | Warehouse / SalesOps | Ready (+handover per OD-04) | record delivery | delivered_at | Sales Operations (verification owner) | Delivered; delivery=Delivered; confirmation=Pending Confirmation; payment unchanged | delivery_recorded | end ready-to-delivery; start delivery→verification AND delivery→payment SLAs | P3 (pending section), P4 (pending conf./payment), P1 | Delivery, Efficiency |
| 9a | Internal verification | SalesOps (authorized) | Delivered, unconfirmed | check box | delivery_confirmed_at, by | Sales Operations | confirmation=Confirmed; Completed if payment Confirmed | delivery_verified [+ order_completed] | end verification SLA | P3 (confirmed section) | Delivery, Efficiency |
| 9b | Payment confirmation | Finance | Delivered (OD-09), unconfirmed | confirm with evidence | payment_confirmed_at, by | Finance | payment=Confirmed; Completed if verification Confirmed | payment_confirmed [+ order_completed] | end payment SLA | P3, P4, P5 Finance | Finance |
| 10 | Completion | system (service) | Delivered ∧ both Confirmed | auto | completed_at | — | Completed | order_completed | stop cycle clock | all | KPI cycle |
| R1 | Reverse verification | SalesOps/Admin (authorized) | confirmation=Confirmed | uncheck with reason | reversed_at, by | Sales Operations | Pending Confirmation; if was Completed → Delivered | delivery_verification_reversed [+ order_reopened] | restarts verification wait | P3 | History |
| R2 | Reverse payment | Finance/Admin | payment=Confirmed | reverse with reason | reversed_at, by | Finance | payment=Pending; Completed→Delivered | payment_reversed [+ order_reopened] | restarts payment wait | P3,P4 | Finance |
| C | Cancel | per OD-07 | not Delivered (OD-08) | cancel with reason | cancelled_at | — | Cancelled | order_cancelled | all open SLA stages closed as cancelled | P2,P6 | excluded from standard denominators |
| X | Correction | Admin (+SalesOps per OD-07) | reason required | amend fields | corrected_at | — | per correction | correction_applied (old/new) | recompute from effective times | P6 | History |
| D | Reassign department/rep | SalesOps/Admin | open order | reassign | reassigned_at | new dept | unchanged status | department_reassigned / representative_reassigned | snapshot new dept | P4 | Bottlenecks |

After step 8, steps 9a and 9b may occur in either order (or concurrently). Completion fires on whichever comes second.

## 4. Edge-case rules
- **Duplicates**: DB unique on `order_number` (generated) and optional unique `(source_system, external_reference)`. *Suspected* duplicate = same normalized phone + customer + received date ± window (config) → warning with link, user may proceed with reason; *confirmed* match = same external reference or idempotency key → rejected. Window and match keys are OD-06.
- **Idempotency**: every command carries a key; second submission returns the first result. Unique (order_id, command_key) stored.
- **Concurrent edits**: optimistic `version` column + row lock (`SELECT … FOR UPDATE`) in RPC; loser gets explicit conflict with current state.
- **Failed imports**: batch is all-or-nothing by default (explicit outcome); partial commit only if owner approves "valid rows only" mode (OD-14) with row-level skip report. Batch ID + file hash prevent duplicate re-import.
- **Reconnection**: Realtime is an invalidation signal only; client refetches through RLS-protected queries and resyncs on reconnect using `updated_at/version` cursor.
- **Cross-period**: Received counted in period of `order_received_at` (created_at only if OD-03 says so); Delivered counted in period of `delivered_at`; rates use one cohort per Part 12.
- **Reopening**: reversal after completion appends `order_reopened`; old `order_completed` event stays; a later re-completion appends a new `order_completed`. Cycle time uses the *latest valid* completion (documented in KPI-12; OD-17).
- **Timestamps**: server records `recorded_at = now()`; `effective_at` may be user-supplied only for authorized back-dating, must be ≤ now and ≥ previous stage; otherwise equals recorded_at. Back-dating policy is OD-05.

## 5. Role / action matrix (proposed, owner to confirm — OD-10)
Legend: ✔ allowed, O own rows only, A assigned only, F financial fields, — denied, ✔* with reason + audit.
| Action \ Role | Administrator | Sales Operations | Sales | Warehouse | Finance |
|---|---|---|---|---|---|
| View orders | ✔ | ✔ | O | A (non-financial) | ✔ (F) |
| Create / submit | ✔ | ✔ | ✔ (own) | — | — |
| Edit order details | ✔ | ✔ | O until registered | — | — |
| Update warehouse status | ✔ | ✔ | — | A | — |
| Record delivery | ✔ | ✔ | — | A | — |
| Confirm delivery (verify) | ✔ | ✔ | — | — | — |
| Reverse verification | ✔* | ✔* (if granted) | — | — | — |
| Confirm payment | ✔ | — | — | — | ✔ |
| Reverse payment | ✔* | — | — | — | ✔* (if granted) |
| Cancel | ✔* | ✔* (OD-07) | — | — | — |
| Correct recorded values | ✔* | ✔* limited (OD-07) | — | — | — |
| View amounts / payment records | ✔ | per OD-11 | O? (OD-11) | — | ✔ |
| Export | ✔ | ✔ (scoped) | O (scoped) | A (scoped) | ✔ (F) |
| Import | ✔ | ✔ | — | — | — |
| Manage users / settings / SLA | ✔ | — | — | — | — |
| Delete (hard) | ✔* exceptional, audited, OD-15 | — | — | — | — |
Enforcement layers: Zod at server boundary → server action authorization → Postgres RLS + column grants/RPC checks → Realtime RLS. No privileged key in client.

## 6. Architecture
```
Browser (Next.js App Router, React, Tailwind, Recharts)
  └─ Server Components / Route Handlers / Server Actions   ← Zod validation, session, authorization
       ├─ lib/domain/    pure business logic (transitions, SLA, KPI formulas) — no I/O, unit-tested
       ├─ lib/db/        typed Supabase queries + RPC wrappers (generated types)
       ├─ lib/metrics/   KPI engine (single source for Parts 12–19)
       ├─ lib/io/        XLSX/CSV import-export (server-only)
       └─ lib/realtime/  subscription + invalidation hooks
Supabase: Postgres (RLS, RPC transition functions, append-only events, views), Auth, Realtime
Vercel: preview → preprod → production; env vars by name only
```
Boundaries: UI never calls tables for writes; all writes go through `transition_order()` family RPCs (SECURITY INVOKER with explicit role checks, or DEFINER with strict internal checks). Analytics read through one metric layer producing both aggregates and contributing order-ID sets from the same predicate (guarantees drill-down = chart).
Proposed layout: `src/app/(app)/{overview,orders,delivered,pending,analytics,reports}`, `src/app/(app)/orders/[id]`, `src/app/(app)/admin/{users,sla,settings}`, `supabase/migrations`, `supabase/tests`, `tests/{unit,integration,e2e}`, `docs/`.
Dependencies (npm, to be pinned at Part 05): next, react, typescript(strict), tailwindcss, @supabase/supabase-js, @supabase/ssr, zod, recharts, xlsx-compatible lib (ExcelJS or SheetJS — choose by license/CVE review), papaparse/csv-parse, vitest, playwright, pgTAP or SQL test harness.

## 7. Data model overview (detail in Part 02)
Tables: departments, profiles (role, department), sales_representatives, orders, order_stage_events, order_status_history, order_assignments, delivery_confirmations, payment_confirmations, payments (amount, currency, evidence ref — OD-11/13), operational_notes, activity_logs, sla_settings (+ sla_setting_versions), order_stage_snapshots, import_batches, import_errors, calendar_config/holidays, report_runs (Part 19).
```mermaid
erDiagram
  departments ||--o{ profiles : has
  profiles ||--o{ orders : created_by
  sales_representatives ||--o{ orders : owns
  orders ||--o{ order_stage_events : has
  orders ||--o{ order_status_history : has
  orders ||--o{ delivery_confirmations : has
  orders ||--o{ payment_confirmations : has
  payment_confirmations ||--o{ payments : evidences
  orders ||--o{ operational_notes : has
  orders ||--o{ order_stage_snapshots : has
  sla_settings ||--o{ order_stage_snapshots : bound_version
  import_batches ||--o{ import_errors : has
  import_batches ||--o{ orders : provenance
  profiles ||--o{ activity_logs : acts
```
Phone numbers: text. No hard FK cascades from orders to history (RESTRICT). Soft-archive column, no auto-delete.

## 8. Event dictionary
order_submitted, order_registered, warehouse_received, preparation_started, preparation_completed, ready_for_collection, customer_handover, delivery_recorded, delivery_verified, delivery_verification_reversed, payment_confirmed, payment_reversed, order_completed, order_reopened, order_cancelled, department_reassigned, representative_reassigned, correction_applied, delay_reason_set, note_added, sla_version_bound, order_imported, import_batch_committed.
Each: order_id, event_type, previous/new status or values (jsonb), effective_at, recorded_at, actor_id, reason (required for reversals/cancel/correction/uncheck), idempotency_key, department_at_event, sla_version_id.

## 9. KPI dictionary (initial; formal build in Part 12)
Rules common to all: unique-order counts; half-open ranges [start,end) in the reporting timezone (OD-01); cancelled excluded from standard denominators; missing timestamp ⇒ excluded (never zero/updated_at); N/A for zero denominators; same cohort both sides of a rate.
| ID | Metric | Numerator / definition | Denominator / cohort | Timestamp basis | Open items |
|---|---|---|---|---|---|
| K01 | Received | distinct non-cancelled? orders | — | order_received_at in range | OD-03, cancelled inclusion |
| K02 | Delivered | distinct orders with delivery event | — | delivered_at in range | |
| K03 | Pending | incomplete, non-cancelled as of cutoff | — | as-of | OD-02 date population |
| K04 | Delivery completion % | delivered ∈ cohort | eligible cohort (received in range, non-cancelled) | received cohort | OD-16 |
| K05 | Delivery confirmation % | confirmed delivered | eligible delivered | delivered_at | |
| K06 | Payment confirmation % | payment confirmed | eligible payment orders | OD-09 | |
| K07 | Completed | delivered ∧ verified ∧ paid | — | completed_at | |
| K08 | On-time delivery % | delivered_at ≤ expected_collection_at | deliveries with deadline | delivered_at | missing deadline excluded |
| K09 | Avg preparation | mean(ready_at − preparation_started_at) valid pairs | | | |
| K10 | Avg delivery | mean(delivered_at − ready_at) | | | |
| K11 | Avg verification / payment | mean(confirm_at − delivered_at) each | | | |
| K12 | Avg cycle | mean(completed_at − order_received_at) | completed | | OD-17 reopen |
| K13 | Avg processing vs waiting | only where events support split | | | OD-18 |
| K14 | Delayed | distinct open orders past SLA/expected deadline | | as-of | |
Comparison: previous equivalent period, absolute and % change, zero-base handling, favorable/unfavorable/neutral direction per metric.

## 10. SLA model (Part 09 preview)
Config per (department, stage, order type): target duration+unit, effective_from, active, responsible dept, warning threshold %. Precedence: most specific (dept+stage+type) > (dept+stage) > (stage). Version and calendar bound at stage entry into snapshot; later edits never alter open snapshots. Missing rule ⇒ "Unavailable". Without configured working hours/holidays, durations are labelled elapsed calendar time. Statuses: Within SLA, Approaching SLA Breach, SLA Breached, Completed Within SLA, Completed Outside SLA. Time-based refresh via client timer + server-computed views (no DB write needed).

## 11. Retention, backup, test environments, release
- Retention: no auto-delete of orders/history; archival flag; destructive ops admin-only + audited (OD-15).
- Backups: **proposed only** — Supabase plan unknown. Need: plan tier, PITR availability, retention days, RPO/RTO owner targets. Plus scheduled logical export (pg_dump to private storage) as supplement. Restore rehearsal into isolated project in Part 20.
- Environments: local → Supabase *preprod* project → production (separate Supabase project + Vercel production). Test fixtures only in preprod/test schema. Production release separate, reviewed migrations, rollback plan = Vercel instant rollback + forward-only compensating migrations (down-migrations reviewed manually).
- CI proposal: typecheck, lint, unit, DB tests, e2e on preview.

## 12. Nine-stage roadmap
| Stage | Parts | Depends on | Exit criteria |
|---|---|---|---|
| 1 Analysis | 01 | owner decisions (non-blocking subset) | docs approved |
| 2 Data/Auth | 02,03,04 | repo + Supabase preprod access | migrations applied, RLS tests, transition tests pass |
| 3 Shell | 05 | 04 | six routes, auth, design system |
| 4 Operations | 06–10 | 02–05, SLA rules | create→complete flow end-to-end, imports |
| 5 Realtime | 11 | 06–08 | multi-user sync verified |
| 6 Analytics | 12–18 | 03, 09, 11 | KPI engine verified vs fixtures; pages 1,5 |
| 7 Reports | 19 | 12–18, 10 | history + 7 families × 2 formats |
| 8 Hardening | 20,21,22 | all | tests F01–F18,F20, E01–E13 pass; perf evidence |
| 9 Release | 23,24 | Vercel/Supabase prod access | verified prod URL, final audit |
Critical path: access (repo/Supabase/Vercel) → 02 → 03 → 04 → 05 → 06–08 → 12 → 13.

## 13. Part 01 walkthroughs (paper verification against rules above)
Fixture: order O1, representative R, rec 2026-01-31 22:00, ready 02-01 08:00.
**W1 verification first**: delivered 02-01 10:00 (confirm=Pending, pay=Pending, status Delivered) → verify 12:00 (confirm=Confirmed, status stays Delivered) → payment 13:00 (pay=Confirmed ⇒ Completed, event order_completed 13:00). Verification duration 2h, payment 3h, delivery→completion 3h (not 5h) ✔ Part 17 rule.
**W2 payment first**: delivered 10:00 → payment 11:00 (Delivered) → verify 12:00 ⇒ Completed 12:00. Opposite field untouched at each step ✔.
**W3 reversal after completion (E03)**: from W1 completed, uncheck verification 14:00 with reason ⇒ confirm=Pending Confirmation, pay=Confirmed unchanged, status Delivered, events: delivery_verification_reversed + order_reopened appended; order_completed(13:00) retained. Re-verify 15:00 ⇒ new order_completed 15:00. K12 uses latest completion (OD-17).
**W4 reversal of payment (E04)**: symmetric; verification unchanged.
**W5 cancel during preparation (E05)**: status Preparing → Cancelled with reason; open stage snapshot closed as "cancelled"; excluded from K04/K06 denominators; included in "Cancelled" card; retained in history; preparation durations NOT counted as completed pair.
**W6 cross-period**: received Jan 31 22:00 (Cairo/UTC-dependent!), delivered Feb 1 10:00 ⇒ Received in Jan, Delivered in Feb; K04 for January cohort counts it delivered only if "delivered as of report time" (cohort mode) vs Feb throughput counts it in Feb (event mode) — pack requires both kept separate (OD-16). Timezone shifts the received month if tz differs (OD-01) ⇒ **blocking-risk for Part 12, not for Part 02**.

### Ambiguities found
| ID | Ambiguity | Affected requirement IDs |
|---|---|---|
| A-01 | "New" vs "registered": is Sales submission a state or an event? | R-WF-01, R-WF-02, R-ST-02 |
| A-02 | delivery_confirmation_status default "Pending Confirmation" on undelivered orders is semantically N/A | R-ST-01, R-KPI-05 |
| A-03 | Page 3 section "Delivered–Pending Confirmation" vs P4 queue "Pending Delivery Confirmation": same set? (assumed identical, one query) | R-P3-01, R-P4-04 |
| A-04 | Handover vs delivery recorded: one action or two? | R-WF-07, R-WF-08 |
| A-05 | Can delivery itself be reversed? Pack lists only confirmation/payment reversals | R-ST-06 |
| A-06 | Cancellation after delivery/payment; reopening a cancelled order | R-ST-07 |
| A-07 | Overlapping queues: unique overall count rule needs defined union | R-P4-02 |
| A-08 | warehouse_status after Delivered | R-ST-03 |
| A-09 | Amount-less orders: payment confirmation without amount allowed? | R-FIN-02, R-KPI-06 |
