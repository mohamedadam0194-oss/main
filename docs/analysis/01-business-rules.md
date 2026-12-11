# 01 — Business Rules and Process Map (Part 01)

Status: DOCUMENTED (analysis only; nothing implemented). Defaults marked **[D]** are editable, non-critical, stored as configuration, never hardcoded. Items marked **[OD-n]** need an owner decision (see DECISIONS.md). Ambiguities are **AMB-n** (section 8).

## 1. Time concepts (all `timestamptz`, stored UTC, displayed/aggregated in the configured business timezone)
| Name | Meaning | Who/what sets it |
|---|---|---|
| `submitted_at` | Sales hands the order to Sales Operations | Server time at submit (or import provenance) |
| `created_at` | Row inserted in the database | Server; immutable. System fact, never a business date |
| `registered_at` | Sales Operations accepts/registers the order | Server time at registration |
| `order_received_at` | Business date/time the customer order was received **[D: defaults to submitted_at, user-editable by Sales/SalesOps before warehouse receipt; later changes are corrections]** | User + audit |
| `warehouse_received_at` | Warehouse acknowledges receipt of the work | Server time of warehouse action |
| `preparation_started_at`, `preparation_completed_at`, `ready_at` | Preparation milestones | Server time **[D]**; warehouse may supply an earlier effective time with reason (≤ now, ≥ previous milestone) |
| `handover_at` | Warehouse physically releases goods to customer/carrier | Effective time + recorded time |
| `delivered_at` | Actual delivery effective time (customer has goods) | **[D]** defaults to handover time when customer collects from warehouse |
| `verified_at` / `payment_confirmed_at` | Confirmation events | **Server time only**, never user-supplied |
| `completed_at` | Instant all three completion conditions first became true in the current valid chain | System-derived |
Every event carries two timestamps: **effective_at** (when it happened in the business) and **recorded_at** (server clock when written). Analytics use effective_at; audit uses recorded_at. `updated_at` is never used as a business time (Part 12).

**Submission vs registration vs receipt [OD-03, AMB-01]:** three distinct facts. Default: *Received* KPI counts by `order_received_at`; cohort basis is a documented configurable setting, shown on every card.
**Handover vs delivery [OD-09]:** two events. Handover is required before delivery; both may be recorded in one action (same effective time). Delivery KPIs use `delivered_at`.

## 2. Canonical state (Part 03 domains; independent columns on `orders`)
- `order_status`: New · Pending Preparation · Preparing · Ready for Collection · Delivered · Completed · Cancelled — **the only lifecycle pointer; written only by the transition function**.
- `warehouse_status`: Pending Preparation · Preparing · Ready for Collection (null/“Not Received” while order is New is represented as NULL; see AMB-04).
- `delivery_status`: Not Delivered · Delivered.
- `delivery_confirmation_status`: Pending Confirmation · Confirmed (meaningful only when delivered; stored as Pending Confirmation otherwise **[D]** and shown as “Not applicable” in UI).
- `payment_status`: Pending · Confirmed.
Derived, never stored: Completed-eligibility, SLA status, delayed flag, waiting durations, queue membership.

### Allowed combinations (enforced by CHECK + transition function)
| order_status | warehouse | delivery | confirmation | payment |
|---|---|---|---|---|
| New | NULL | Not Delivered | Pending | Pending |
| Pending Preparation | Pending Preparation | Not Delivered | Pending | Pending |
| Preparing | Preparing | Not Delivered | Pending | Pending |
| Ready for Collection | Ready for Collection | Not Delivered | Pending | Pending |
| Delivered | Ready for Collection | Delivered | Pending/Confirmed | Pending/Confirmed — **not both Confirmed** |
| Completed | Ready for Collection | Delivered | Confirmed | Confirmed |
| Cancelled | frozen at last value | frozen at last value | frozen | frozen (see BR-34) |
Payment=Confirmed while Not Delivered is **rejected** [OD-06 default: no prepayment confirmation]. Payment confirmed does not imply delivery and delivery never sets payment.

## 3. Business rules
Lifecycle
- BR-01 Order path is strictly New → Pending Preparation → Preparing → Ready for Collection → Delivered. No skips, no backward moves except via a defined reversal/correction.
- BR-02 Completed is derived: delivery=Delivered ∧ confirmation=Confirmed ∧ payment=Confirmed. It is recalculated in the same transaction as any confirmation, reversal or correction.
- BR-03 Newly delivered orders always start `Pending Confirmation` and `payment_status` unchanged (Pending unless Finance already confirmed — impossible by BR-07).
- BR-04 Verification and Finance confirmation are independent and may occur in either order after delivery; neither changes the other.
- BR-05 Handover precedes or equals delivery; delivery effective time ≥ handover ≥ ready ≥ preparation_start ≥ warehouse_receipt ≥ registration ≥ submission (monotonic chain, validated; violations rejected unless an authorised correction explains them).
- BR-06 Preparation complete and ready are two events; they are recorded together by default (same effective time) and the status only changes at *ready* (see AMB-03).
- BR-07 Payment confirmation requires `delivery_status = Delivered` **[OD-06, default]**.
- BR-08 Verification requires `delivery_status = Delivered`; checking is by Sales Operations (or Admin) only; Warehouse/Sales/Finance cannot.
Reversals / reopening
- BR-09 Unchecking verification and reversing payment both require authorisation and a reason; they append a reversal event (never delete the original) and set the field back to Pending.
- BR-10 If the order was Completed, a reversal sets `order_status` Delivered and appends `order_reopened`; the original `order_completed` event and `completed_at` history are preserved. Re-satisfying conditions appends a new `order_completed`.
- BR-11 Reversing verification leaves payment unchanged and vice-versa. After reversal the order re-enters the correct pending queue(s).
- BR-12 Reversal of delivery itself is an **exceptional correction** (Admin only [OD-05]): status returns to Ready for Collection, both confirmations are system-reversed with cascade events citing the parent correction, completion events preserved.
- BR-13 Each reversal/correction stores previous values, new values, actor, reason, effective_at, recorded_at.
Cancellation
- BR-14 Cancellation allowed from New, Pending Preparation, Preparing, Ready for Collection. Not from Delivered/Completed (those use delivery-reversal or a return process — out of scope, [OD-04]).
- BR-15 Cancellation requires reason and actor; Admin and Sales Operations may cancel any order; Sales may cancel only own orders still New **[D, OD-04]**; Warehouse and Finance never.
- BR-16 Cancelled orders keep all history and remain searchable; excluded from standard completion denominators and from pending/delayed counts unless a metric states otherwise; open stage intervals are closed as `cancelled` and never enter completed-duration averages.
- BR-17 Un-cancel is Admin-only exceptional correction with reason; restores the previous status; `order_cancelled` event preserved.
Corrections
- BR-18 Non-lifecycle fields (customer, phone, rep, description, amount, expected collection, notes) are editable by Sales Operations/Admin (Sales: own, before warehouse receipt). Every edit logs old/new values.
- BR-19 Corrections to lifecycle timestamps/state are Admin-only exceptional corrections with reason; they append a `correction_applied` event; earlier events are never updated or deleted; analytics use the latest valid effective value via “current valid event” views.
- BR-20 Events and audit tables are append-only (UPDATE/DELETE blocked by trigger and privilege).
Concurrency / duplicates / imports
- BR-21 Every mutating command carries an idempotency key and the expected `row_version`; a stale version returns 409 with the current state; a repeated key returns the original result and writes nothing.
- BR-22 Transitions lock the order row (`FOR UPDATE`) and write state + event + audit + stage snapshot in one transaction.
- BR-23 `order_number` is system-generated, unique, never reused, never editable. External references are a separate column with unique (source, reference).
- BR-24 **Confirmed duplicate**: same (source, external_reference) or same idempotency key → rejected, returns existing record. **Suspected duplicate** **[D, OD-07]**: same normalised phone + normalised customer name + same received date + same description → allowed only after the user acknowledges the match with reason; flagged for review; both records keep distinct IDs.
- BR-25 Imports: whole-file validation then explicit outcome — either all rows committed in one transaction, or the operator explicitly chooses “import valid rows only”, which reports skipped rows and is recorded as such. Never silent partial import. Retries (same file hash + batch key) cannot duplicate.
- BR-26 Reconnection: on reconnect the client refetches (resync) rather than trusting missed events; mutations are never queued locally; failures are shown with retry.
SLA / delay
- BR-27 SLA targets are configuration rows (department, stage, order type, duration, unit, warning threshold, effective date, active, responsible department). No hardcoded targets. Missing rule → status “SLA not configured”, never “Within SLA”.
- BR-28 The rule version and calendar in force at stage entry are snapshotted on the stage record; later config changes do not alter existing stages.
- BR-29 Expected collection deadline ≠ SLA deadline; both are tracked separately. “Delayed” = SLA breached **or** past expected collection with the relevant stage unsatisfied; `delay_reason` is free-text/coded and optional until delayed.
- BR-30 Time is wall-clock elapsed unless working hours/holidays are configured **[OD-01]**; every duration is labelled “elapsed” or “working”.
Security / data
- BR-31 Customer and financial fields are visible per role/row (ROLE matrix in 02-architecture.md); amounts shown only where recorded; absent ≠ zero.
- BR-32 Orders and history are never auto-deleted; deletion is Admin-only, explicit, audited; archival preferred.
- BR-33 Money: per-record currency **[D: EGP, OD-12]**; no conversion; totals never mix currencies; amounts optional.
- BR-34 A cancelled order’s payment/verification state is frozen for reporting; cancellation after a recorded payment is blocked (cancellation only pre-delivery, and payment requires delivery by BR-07, so the case cannot arise).
- BR-35 Partial payments **[OD-06b, D]**: individual receipts may be recorded; `payment_status` becomes Confirmed only by Finance’s explicit settlement confirmation (and, when an amount exists, receipts ≥ amount, else it warns and requires a reason).

## 4. Step map — Sales submission → Completion
Columns: actor · prerequisite · allowed action · timestamps (effective/recorded) · dept responsible · resulting state (order / warehouse / delivery / confirm / payment) · audit event · SLA · screens · reports.

| # | Step | Actor | Prerequisite | Allowed action | Timestamps | Dept | Resulting state | Audit event | SLA | Screens | Reports |
|---|---|---|---|---|---|---|---|---|---|---|---|
| S1 | Sales submission | Sales (own), Sales Ops, Admin | Authenticated; required fields valid | Submit new order | `submitted_at`, `order_received_at`, `created_at` | Sales | New / – / ND / Pending / Pending | `order_submitted`, `order_created` | Registration clock starts | P2 form, P4 New Orders | Sales intake, history |
| S2 | Sales Operations registration | Sales Ops, Admin | S1; not duplicate (BR-24) | Register (validate, assign dept/rep, set expected collection) | `registered_at` | Sales Ops | New / – (unchanged) | `order_registered` | Registration SLA ends | P2, P4 New | Sales, KPI |
| S3 | Warehouse receipt | Warehouse (assigned), Admin | S2 | Acknowledge receipt | `warehouse_received_at` | Warehouse | Pending Preparation / Pending Prep | `warehouse_received` (+ `department_reassigned` if dept changes) | Receipt→start clock starts | P4 Pending Prep | Warehouse |
| S4 | Preparation start | Warehouse | S3 | Start preparation | `preparation_started_at` | Warehouse | Preparing / Preparing | `preparation_started` | Prep-start SLA ends; prep-completion starts | P4 Preparing | Warehouse, efficiency |
| S5 | Preparation complete | Warehouse | S4 | Complete preparation | `preparation_completed_at` | Warehouse | (status unchanged: Preparing; milestone recorded) | `preparation_completed` | Prep-completion SLA ends | P4 | Warehouse |
| S6 | Ready for collection | Warehouse | S5 | Mark ready | `ready_at` | Warehouse | Ready for Collection / Ready | `ready_for_collection` | Ready→delivery clock starts | P4 Ready | Warehouse, delivery |
| S7 | Customer handover | Warehouse, Sales Ops | S6 | Record handover | `handover_at` (eff.+rec.) | Warehouse | unchanged | `customer_handover` | — | P4 | Delivery |
| S8 | Recorded delivery | Warehouse, Sales Ops (Admin) | S7 | Record delivery | `delivered_at` (eff.), recorded | Warehouse/Sales Ops | Delivered / Ready / Delivered / Pending / unchanged | `delivery_recorded` | Ready→delivery ends; verification and payment clocks start together | P3 pending section, P1 | Delivery, KPI |
| S9 | Pending verification | System | S8 | (state) appears in P3 unchecked list | — | Sales Ops | confirm = Pending | — (implied by S8) | Delivery→verification running | P3, P4 | Delivery, efficiency |
| S10 | Sales Ops verification | Sales Ops, Admin | delivered | Check box | `verified_at` (server), actor | Sales Ops | confirm = Confirmed | `delivery_verified` | Verification SLA ends | P3 confirmed | Delivery, efficiency |
| S11 | Confirmed delivery | System | S10 | (state) listed in P3 confirmed | — | — | — | — | — | P3 | KPI |
| S12 | Finance confirmation | Finance, Admin | delivered (BR-07) | Confirm payment (+ evidence, amount if known) | `payment_confirmed_at` (server) | Finance | payment = Confirmed | `payment_confirmed` | Payment SLA ends | P3/P4 Finance queue | Finance |
| S13 | Completion | System (derived) | S10 ∧ S12 | auto-complete in same transaction as the later of S10/S12 | `completed_at` | — | Completed | `order_completed` | Cycle ends | all | KPI, history |
S10 and S12 may occur in either order (S8 → S12 → S10 or S8 → S10 → S12); the later one triggers S13.
Cancellation/reversal/correction/reopen rows are in section 6.

### Resulting-state ownership
Which fields each command may write is defined by the transition service only (Part 03); direct table writes by any client role are revoked.

## 5. SLA stage definitions (inputs to Part 09)
| SLA | Start (entry) | End | Responsible dept [D] |
|---|---|---|---|
| Registration | `submitted_at` | `registered_at` | Sales Operations |
| Preparation start | `warehouse_received_at` | `preparation_started_at` | Warehouse |
| Preparation completion | `preparation_started_at` | `ready_at` | Warehouse |
| Ready-to-delivery | `ready_at` | `delivered_at` | Warehouse [OD-08: customer-dependent waiting may belong to Sales Ops] |
| Delivery-to-verification | `delivered_at` | `verified_at` | Sales Operations |
| Delivery-to-payment | `delivered_at` | `payment_confirmed_at` | Finance |
Gap: registered → warehouse receipt hand-off has no SLA in Part 09 (AMB-05). Processing vs waiting **[OD-10, D]**: *active* = start→ready (and registration work); *waiting* = queue intervals (receipt→start, ready→delivery, delivery→verification, delivery→payment). Evidence-limited: shown only when both bounding events exist.

## 6. Exceptional flows
| Flow | Actor | Rule | Events | State effect |
|---|---|---|---|---|
| Cancel (pre-delivery) | per BR-15 | reason required; during Preparing allowed | `order_cancelled` (+ stage close `cancelled`) | Cancelled; prior state kept in event |
| Un-cancel | Admin | reason | `order_uncancelled` | restores prior status |
| Reverse verification | Sales Ops (if authorised), Admin | reason | `delivery_verification_reversed` (+ `order_reopened` if Completed) | confirm=Pending; payment untouched |
| Reverse payment | Finance (if authorised), Admin | reason | `payment_reversed` (+ `order_reopened`) | payment=Pending; confirm untouched |
| Reverse delivery | Admin | reason, cascades | `correction_applied`, `delivery_reversed`, cascade reversals | Ready for Collection, ND |
| Reassign rep / dept | Sales Ops, Admin | reason optional(rep: required) | `rep_reassigned`, `department_reassigned` | assignment only; department-at-event-time kept |
| Edit fields | per BR-18 | version check | `order_edited` | no lifecycle change |
| Concurrent edit | any | stale version → 409 | none | none |
| Duplicate submit | any | idempotent replay or BR-24 | `duplicate_flagged` (suspected only) | none / flag |
| Failed import | importer | per BR-25 | `import_*` | batch outcome recorded; no orders on rollback |
| Reconnect | client | resync | none | none |

## 7. Walkthroughs (illustrative fixtures only — these are test scenarios, not data)
Times in business timezone **[D: Africa/Cairo]**, day D.
**W1 Verification first.** 09:00 S1/S2 → … → delivered 10:00. Verify 12:00 ⇒ confirm=Confirmed, payment Pending, order stays Delivered (no completion). Finance 13:00 ⇒ payment Confirmed ⇒ Completed at 13:00. Cycle ends 13:00. Delivery→verification 2h, delivery→payment 3h, delivery→completion 3h (overlap-safe; not 5h).
**W2 Payment first.** Delivered 10:00. Finance 11:00 ⇒ payment Confirmed, order Delivered, confirm Pending. Verify 12:00 ⇒ Completed 12:00. Delivery→payment 1h, →verification 2h, →completion 2h.
**W3 Reverse verification after completion (from W1).** 14:00 reverse with reason ⇒ confirm=Pending, payment=Confirmed, order Delivered; events: `delivery_verification_reversed`, `order_reopened`; original `delivery_verified` and `order_completed` preserved. Order returns to “Delivered – Pending Confirmation” and “Pending Delivery Confirmation” queue only (not payment queue). Re-verify 15:00 ⇒ second `order_completed`; KPI uses latest valid chain (completed_at 15:00) [AMB-06].
**W4 Reverse payment after completion (from W2).** Symmetric: payment=Pending, confirm=Confirmed ⇒ pending-payment queue only.
**W5 Cancellation during preparation.** Preparing since 09:30; Sales Ops cancels 10:15 with reason ⇒ order Cancelled, open “preparing” stage closed `cancelled`, excluded from avg-preparation and from pending/delayed; still found by search; history retained. Warehouse queue entry disappears; later attempts to mark ready are rejected (invalid transition).
**W6 Cross-period delivery.** Order received 30th 22:00 (month M), ready 31st 23:30, delivered 1st 00:30 (month M+1) (boundary in business tz). Received counts in M; Delivered counts in M+1; delivery-completion rate for cohort M includes it only if “as-of” mode includes later deliveries (historical) vs excludes (point-in-time) — both defined in KPI dictionary; event throughput counts it in M+1; on-time uses expected_collection deadline. UTC vs Cairo boundary differs by 2–3h, so rule: ranges are half-open in business tz.

## 8. Ambiguities and affected IDs
| ID | Ambiguity | Default taken | Affects |
|---|---|---|---|
| AMB-01 | Part 12: “Received = created in range” vs “keep received_at and created_at distinct” | Count by `order_received_at`, selectable basis, label on card | KPI-01, Part 12–14, F11 |
| AMB-02 | Whether the warehouse sees New orders | Warehouse sees only after registration + dept assignment (assigned work) | Part 04/07, E-queues |
| AMB-03 | Prep-complete vs ready: two events, one status | Both events; status moves at ready; may be one action | Part 03/07, KPI avg prep |
| AMB-04 | warehouse_status has no value for New | NULL until warehouse receipt | Part 02 CHECKs |
| AMB-05 | No SLA for registered→warehouse receipt | Tracked as stage but SLA optional | Part 09/17 |
| AMB-06 | Cycle time/completion after reopen+re-complete | Use latest valid completion; first completion preserved | KPI-11, F09, E03/E04 |
| AMB-07 | Seven Part 07 queues overlap | Overall unique count distinct; overlaps documented | Part 07/13, F10 |
| AMB-08 | Original sections 1–18 text not supplied; only cited in parts | Requirements derived from parts 00–24 | all |
| AMB-09 | Payment-before-delivery | Rejected by default (OD-06) | Part 03/08, E01 |
| AMB-10 | Delivery-time editing/backdating limits | effective ≤ now, ≥ handover; extra backdating needs reason | Part 03/07 |
