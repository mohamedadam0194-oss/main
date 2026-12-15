# Decisions Register
Classes: **OWNER** (changes accuracy/authority; needs the business owner) · **SAFE** (technical choice made, reversible) · **ACCESS** (external capability needed) · **OPT** (optional improvement).
"Interim default" = configurable, used so unaffected work can proceed; NOT an owner approval.

## A. Owner decisions (open)
| ID | Question | Interim default (editable) | Blocks | Affected req |
|---|---|---|---|---|
| OD-01 | Reporting timezone (all date presets, day boundaries) | Store UTC; configurable setting `reporting_timezone`; value must be confirmed | Part 12 verification | R-KPI-*, R-DASH-* |
| OD-02 | Week start day; business calendar (working days/hours, holidays) | ISO Monday; elapsed calendar time labelled as such | Part 09, 12 | R-SLA-*, R-KPI-03 |
| OD-03 | Which timestamp defines "Received": submitted, registered, warehouse receipt, or `order_received_at` entered by user | `order_received_at` (field in the pack); created_at kept separate | Part 12 | R-KPI-01 |
| OD-04 | Handover vs delivery: one action or two events? Is customer collection = delivery? | Two events allowed; delivery requires Ready; handover optional | Part 07 | R-WF-07/08 |
| OD-05 | Back-dating policy for effective timestamps (who, how far) | Server time only; back-dating by Admin with reason | Part 03 | R-ST-08 |
| OD-06 | Duplicate identity keys and suspected-duplicate window | confirmed = external ref / idempotency key; suspected = phone+customer+±1 day | Part 06 | R-ORD-05 |
| OD-07 | Who may cancel; who may correct/reverse | Cancel: Admin, SalesOps; correct: Admin only | Part 04 | R-SEC-* |
| OD-08 | Cancellation after delivery; reopening cancelled orders | Not allowed after Delivered; no reopen of Cancelled | Part 03 | R-ST-07 |
| OD-09 | Payment eligibility: allowed before delivery? partial payments? | Payment confirmation only after Delivered; single full confirmation; no partials | Part 08, 16 | R-FIN-* |
| OD-10 | Confirm proposed role/action matrix (ARCHITECTURE §5) | as proposed | Part 04 | R-SEC-* |
| OD-11 | Sensitive fields: who sees amount, phone, payment evidence; export scope | Amount/payment: Admin, Finance; phone: all with row access | Part 04, 19 | R-SEC-*, R-EXP-* |
| OD-12 | warehouse_status after Delivered | stays Ready for Collection | Part 03 | R-ST-03 |
| OD-13 | Currency model (single vs multi), amounts precision, whether actual collection amount may differ from order amount | single currency per deployment, numeric(14,2); separate payments table | Part 02, 16 | R-FIN-* |
| OD-14 | Import mode: all-or-nothing vs valid-rows-only; historical import status handling (are imported orders at mid-states allowed?) | all-or-nothing | Part 10 | R-IMP-* |
| OD-15 | Hard-delete policy (who, when, ever) | none; archive only; Admin exceptional with audit | Part 20 | R-RET-* |
| OD-16 | Rate cohort basis: received-cohort vs event-throughput presentation | show both, labelled | Part 12 | R-KPI-04 |
| OD-17 | Cycle time after reopening: use latest completion or first | latest valid | Part 12, 17 | R-KPI-12 |
| OD-18 | Processing vs waiting split definition | only where events support; else N/A | Part 12, 17 | R-KPI-13 |
| OD-19 | SLA ownership per stage (which department is accountable) and order types | per pack list; order type single "Standard" | Part 09 | R-SLA-* |
| OD-20 | Initial departments list and roles→department mapping | Sales, Sales Operations, Warehouse, Finance, Administration | Part 02 | R-DB-* |
| OD-21 | Delay-reason vocabulary (free text vs controlled list) | controlled list + other | Part 07 | R-P4-* |
| OD-22 | Expected collection cutoff time-of-day (date vs datetime) | datetime with timezone | Part 06 | R-ORD-03 |

## B. Safe technical decisions (made)
| ID | Decision | Reason |
|---|---|---|
| SD-01 | UUID PK + separate generated `order_number` (sequence-backed, prefix configurable) | uniqueness under concurrency |
| SD-02 | timestamptz everywhere; conversion in metric layer only | tz correctness |
| SD-03 | State changes only via DB RPC functions; direct table writes revoked for app roles | atomicity + RLS |
| SD-04 | Append-only events enforced by triggers + no UPDATE/DELETE grants | immutable history |
| SD-05 | Optimistic `version` + `FOR UPDATE` + idempotency keys | lost-update protection |
| SD-06 | Realtime = invalidation signal; data refetched via RLS-protected queries | no unauthorized payloads |
| SD-07 | One metric layer produces aggregate and order-ID set from the same predicate | drill-down parity |
| SD-08 | Spreadsheet formula-injection neutralization on export (prefix `'` for = + - @), formulas never evaluated on import | security |
| SD-09 | Spreadsheet library chosen at Part 10 after license/CVE check | supply chain |
| SD-11 | Build in repo `mohamedadam0194-oss/main` (owner choice, 2026-12-15). Existing `index.html` (Arabic RTL prototype dashboard) left untouched at repo root; not deleted or migrated yet. Arabic/RTL need must be confirmed because the prototype is `lang=ar dir=rtl`. | owner instruction |
| SD-10 | Supabase *preprod* is the dev target; production separate project | Part 00 |

## C. External access needed (nothing available now)
| ID | Needed | Secure channel | Needed by |
|---|---|---|---|
| AC-01 | ~~Git repository~~ **RESOLVED 2026-12-15**: `mohamedadam0194-oss/main` cloned to /home/user/main (branch claude/inspiring-mccarthy-q4p1f1). | — | — |
| AC-02 | Supabase **preprod** project + connection via secure env/connector (never pasted in chat) | Vercel/Supabase integration or secret manager | Part 02 |
| AC-03 | Vercel project (preview/preprod) | account connection | Part 05 |
| AC-04 | Production Supabase + Vercel production + domain | owner-approved | Part 23 |
| AC-05 | MASTER PROMPT 2.0 file | upload to project | Part 01 closure / any time |
| AC-06 | Supabase plan tier & backup settings (read-only view) | owner | Part 20 |
Currently observed: no Supabase/Vercel credentials in environment; Supabase and Vercel MCP connectors listed for Vercel only (Supabase connector not seen). Not verified further.

## D. Optional improvements (not scheduled)
Dark mode; Arabic/RTL i18n (data may be Arabic — confirm with owner; affects font/layout choices early); saved views; email alerts for SLA breach; scheduled report delivery.
