# DECISIONS (updated Part 01)
Categories: **OD** owner decision (affects accuracy/authority) · **ST** safe technical choice (made) · **EA** external access · **OP** optional improvement. "Default" = editable, stored as configuration, work proceeds on it unless it blocks a dependent ID.

## Owner decisions (unresolved; defaults proceed on unaffected work)
| ID | Question | Default in force | Affected IDs |
|---|---|---|---|
| OD-01 | Reporting timezone, week start, business calendar (working days/hours/holidays) | Africa/Cairo, week starts Sunday, 24h elapsed time (labelled “elapsed”) | P09, P12–P18, F11 |
| OD-02 | Expected-collection cutoff when only a date is given | end of that business day (next-day 00:00 exclusive) | KPI-08, P07 |
| OD-03 | Which timestamp defines “Received” (submission / registration / order_received_at / created) | `order_received_at`, configurable | KPI-01, F11 |
| OD-04 | Cancellation rights; hard-delete rights | Admin+Sales Ops cancel pre-delivery; Sales own New only; delete Admin explicit | E05, P04 |
| OD-05 | Who may reverse verification/payment/delivery and exceptional corrections | Admin all; Sales Ops reverses verification; Finance reverses payment; delivery reversal/corrections Admin only | E03, E04, E09, E10 |
| OD-06 | Payment eligibility (before delivery allowed?) and partial payments | NOT allowed before delivery; partial receipts recorded, Finance confirms settlement | E01, KPI-06, P16 |
| OD-07 | Duplicate identity (confirmed vs suspected) | external ref/idempotency = confirmed; phone+name+received date+description = suspected | P06, E08 |
| OD-08 | SLA ownership of ready→delivery (customer-dependent wait) | Warehouse | P09, P18 |
| OD-09 | Handover vs delivery semantics | two events; delivery_at defaults to handover | P07, KPI-08/10 |
| OD-10 | Processing vs waiting definition | active=start→ready; waiting=queue intervals | KPI-14, P17 |
| OD-11 | Export scope and sensitive fields (phone, amounts per role) | exports = on-screen authorised scope; Warehouse no amounts; Sales own rows | P04, P10, P19 |
| OD-12 | Currency | single EGP, per-record currency column, no conversion | P16 |
| OD-13 | Retention, backup frequency, RPO/RTO, responsible owner | indefinite retention; RPO 24h/RTO 4h proposed | P20 |
| OD-14 | Historical import (past orders, which events exist) | imported with provenance, no fabricated events; missing ⇒ N/A | P10, P12 |
| OD-15 | Retire legacy `index.html`? | keep until parity sign-off | P02 |
| OD-16 | UI language/direction | English LTR with i18n structure (existing app is Arabic RTL) | P05 |
| OD-17 | Denominator cohort: “delivered by cutoff” vs “ever delivered” | by cutoff (point-in-time), alternative selectable | KPI-04–06 |
| OD-19 | Duplicate handling at creation | Confirmed = same external source+reference: never created, cannot be overridden. Suspected = same normalised phone digits + customer name + received day (Cairo) + description, excluding cancelled orders: blocked unless the user ticks “different order” and gives a reason (recorded as duplicate_overridden with the matches). Sales are told a match exists but not given other owners’ order numbers | P06 |
| OD-20 | Who may create/edit | Create: administrator, sales_operations (can register in the same step), sales (own rep only, unregistered submission). Edit: admin always (reason required for completed/cancelled); sales_ops until completed/cancelled; sales own order only while New and unregistered; reassigning the rep needs a reason and is not available to Sales | P06 |
| OD-21 | Time rules (superseded by P09) | Waiting = elapsed clock time since the current stage began. Overdue = expected collection date passed while not delivered. “Approaching” and “long wait” windows are **administrator settings** (no default): until set the warnings are off. Delayed queue = delay reason OR collection overdue OR SLA breached | P07/P09 |
| OD-24 | SLA mechanics | See docs/analysis/05-sla-rules.md: stage entry/end, precedence (order type > department > newest effective date; newest inactive version = no rule), snapshot at entry, “days” only for elapsed rules, boundaries (elapsed == target is not a breach; approaching at >= warning), unavailable never counts as within | P09 |
| OD-22 | Warehouse visibility of registered work | Warehouse sees registered orders still in New (to receive them), plus its department's orders and open user assignments; never unregistered submissions | P07 |
| OD-23 | Payment evidence | Confirmation records optional amount (order currency), method and evidence reference exactly as entered; blank stays NULL. Amount/method/evidence visible to administrator and Finance only. No fixed method list, no default amount | P08 |
| OD-25 | Import/export rules | See docs/analysis/06-import-export.md: xlsx+csv, 2 MB/2000 rows, Cairo time for undated times and date-only = 00:00, day-first dd/mm/yyyy, formulas rejected, numeric phone cells rejected, all-or-nothing default (valid-rows-only optional), only admin/Sales Ops import, same file cannot be imported twice unless forced, exports up to 50 000 rows via the caller’s scoped views | P10 |
| OD-26 | Realtime design | Publish only the data-free `sync_events` signal table (scoped by RLS); clients re-read through the permission-aware views. Business tables are never published. Missed-event replay by id; client refresh debounced 400 ms / min 1.5 s apart | P11 |
| OD-18 | Order types (needed for SLA applicability): list of types, or none | `orders.order_type` nullable free text; SLA rule with NULL type applies to all | P09 |

## Safe technical choices (made)
ST-01 Stack per Part 00 (Next.js App Router, strict TS, Tailwind, Supabase, Zod, Recharts, SheetJS-compatible/ExcelJS, PapaParse, Vitest, Playwright).
ST-02 Single transition function in Postgres; TS mirrors; client never writes status columns.
ST-03 Events append-only; derived tables written in the same transaction.
ST-04 `timestamptz` + effective/recorded pair; phones as text; `ON DELETE RESTRICT`.
ST-05 Optimistic `row_version` + `FOR UPDATE` + idempotency keys.
ST-06 Realtime used as invalidation trigger with RLS-scoped refetch.
ST-07 Configuration (SLA, calendar, defaults) versioned, never hardcoded.
ST-08 Local SQL tests on PostgreSQL 16 for constraints/migrations; RLS/Auth/Realtime tests only on real Supabase preprod.

## External access
| ID | Needed | Status (verified 2026-12-11) | Secure next step |
|---|---|---|---|
| EA-01 | Supabase preprod project (URL, anon key, service key, DB URL) | **missing**; no env vars, no CLI | Owner adds as session secrets/environment variables via Claude environment settings (never chat); or grants Supabase connector |
| EA-02 | Supabase production project | missing; not to be touched before P23 | same |
| EA-03 | Vercel project/team (preprod + production) | Vercel MCP tools listed, not exercised; no project selected | Owner names team/project; authorise connection |
| EA-04 | GitHub repo `mohamedadam0194-oss/main` | read/write OK on branch `claude/tender-keller-i18wq5`; repo default branch is `claude/inspiring-mccarthy-q4p1f1` (public) | Owner sets branch policy / release branch |
| EA-05 | Docker/Supabase CLI for local Supabase | Docker CLI present, daemon not running; Supabase CLI absent | Install via npx/npm if network allows; else rely on preprod |
| EA-06 | Test accounts for 5 roles in preprod | not created | created in P04 via admin API on preprod |

## Optional improvements (not committed)
OP-01 Arabic/RTL UI. OP-02 Email/WhatsApp notifications on delay. OP-03 Barcode scan at handover. OP-04 Scheduled report email. OP-05 Delivery proof photo/signature. OP-06 Customer master table.

ST-09 (Part 02) Migrations are forward-only, versioned by timestamp; status/event vocabularies stored as text+CHECK and mirrored in src/domain/status.ts (test enforces equality). NULL-safe CHECKs via coalesce. No ON DELETE CASCADE. SLA versions immutable (new row per change).
ST-10 Vercel team `riwaq-smart` project `sales-dashboard` (prj_Zl4GOXb4Wo9dNJaOq0ePDURRco0y) chosen by owner as the preprod app project (EA-03 partially resolved); production project still to be decided.
ST-11 Legacy single-file app moved to legacy/index.html (git mv, history kept); not retired.
ST-12 (Part 03) Transition authority is a SECURITY DEFINER SQL function executable by service_role only; actor id supplied by the trusted server boundary; roles checked inside the function and again by RLS in Part 04. Completion is applied in the same UPDATE as the second confirmation. Confirmation timestamps are server time only.

## Part 12 decisions (KPI engine) — defaults pending owner confirmation
- **OD-27 One definition, two readings.** Every metric is a set of contributing orders per segment (`app_private.kpi_members`); counts, ratios, means and drill-downs are aggregates/selections of that same set, so a figure can never disagree with its order list.
- **OD-28 As-of vs current.** Default mode `asof` evaluates state at the end of the range (a reversal/cancellation recorded later does not rewrite the past); `current` evaluates today's state of the events in range. Both selectable; the mode is part of the query and shown.
- **OD-29 Verification and payment times use server record time** (`recorded_at`), delivery and lifecycle events use effective time; completion = the latest of delivered/verified/paid.
- **OD-30 Unreliable mean.** If more than half of the candidate pairs are invalid the mean is N/A (reason `unreliable`); the share is the constant `UNRELIABLE_INVALID_SHARE` = 0.5.
- **OD-31 Waiting time (default of OD-10).** Waiting = (warehouse receipt → preparation start) + (ready → delivered) + (delivered → completion); processing = preparation start → ready. Verification and payment overlap and are never added.
- **OD-32 Delayed** = incomplete, not cancelled, and (expected collection date passed with nothing delivered OR an open SLA stage over its snapshot target). Without SLA targets the SLA part is reported *unavailable*, not zero. Completed-late is history and kept separate.
- **OD-33 Previous period** = same calendar unit immediately before (day/week/month/year) or same length for custom; % change undefined (zero-base) when the base is 0; favourable/unfavourable per metric direction; received is neutral.

## Part 13 decisions (Overview dashboard) — defaults pending owner confirmation
- **OD-34 Charts are server-rendered SVG** (no Recharts dependency, no client JS): readable without a pointer, with text alternatives and data tables, testable by rendering.
- **OD-35 Cards mix cohorts and events deliberately**, each labelled: Received/Delivery rate use the received cohort; Delivered/Completed/Cancelled count events in the period; verification/payment cards use the delivered-in-period population; Pending/Delayed/operational lists are as-of period end.
- **OD-36 Cancelled card** counts by cancellation time (a cancellation undone later is not counted); Received excludes orders cancelled by period end unless "count cancelled" is chosen.
- **OD-37 Operational overview** = position at period end (current position when the period includes today); lists overlap by design and say so on the page.
- **OD-38 Chart grain** defaults to day (≤ 45 days), week (≤ ~6 months), month; user-selectable; at most 400 buckets.
- **OD-39 Money** only from payment records (confirmed) and order amounts (pending), per currency, never zero-filled; hidden where the role may not see amounts.
- **OD-40 Drill-downs** carry the page's period, filters and mode; chart buckets use Cairo-midnight half-open windows.

## Part 14 decisions (Advanced overview and Sales analytics) — defaults pending owner confirmation
- **OD-41 “Submission → warehouse processing”** is measured from Sales submission (`submitted_at`) to the warehouse receiving the order (`warehouse_received`), because that is the first warehouse handling. If you mean submission → preparation start, say so; the set is one line in migration 16.
- **OD-42 “Submitted”** uses `submitted_at` (Sales’ own time), not the business receipt date used by Received on page 1; the two are different measures and both are labelled. Orders cancelled later stay submitted.
- **OD-43 Order value** = recorded `order_amount` of submitted, non-cancelled orders, per currency, with coverage; it is never described as revenue or collected value.
- **OD-44 Ranking** is competition ranking in each measure’s better direction; N/A last; samples below 5 are flagged, not removed. “Delayed”, “pending”, “cancelled” and all times rank lower-is-better.
- **OD-45 Rep delivery rate** uses the same received cohort as the dashboard table; averages in totals are weighted by n.
- **OD-46 Selection** is limited to 12 representatives; charts draw the six highest by volume, the table and data tables show all.
- **OD-47 Custom comparison** takes any second period (preset or dates) and uses the same rules as the previous-period comparison.

## Part 15 decisions (Warehouse and delivery analytics) — defaults pending owner confirmation
- **OD-48 Preparation time** = preparation start → ready for collection (as in KPI-09), measured for orders that became ready in the period; the separate “preparation completed” event is not used as an endpoint. **Wait before preparation** = warehouse receipt → preparation start.
- **OD-49 Warehouse stages** are awaiting receipt → awaiting start → preparing → awaiting collection; an open order belongs to the stage of its latest event (so an order with no registration record but a ready time is still counted). Ready-to-delivery time is the customer-side wait that OD-08 assigns to the warehouse.
- **OD-50 Longest waits** are ranked by mean completed time in stage (and, separately, by the oldest open order); sample sizes are shown.
- **OD-51 Delayed in the warehouse** = open order in a warehouse stage past its expected collection date or over an SLA target; its delay duration is time since the expected date (SLA-only delays have no duration and are not in the distribution).
- **OD-52 Delivered late vs overdue now** are separate measures with separate sets and charts; a reversed delivery is overdue, not late.
- **OD-53 Delay bins** < 1 h, 1–6 h, 6–24 h, 1–3 days, 3–7 days, 7+ days.
- **OD-54 Median** is reported beside min/mean/max (linear interpolation).

## Part 16 decisions (Finance analytics) — defaults pending owner approval of the money rules
- **OD-55 Three quantities.** Order value (entered on the order), confirmed receipts (amount on Finance’s in-force confirmation record) and outstanding balance (order value less ledger receipts, unconfirmed delivered orders only) are separate figures with separate labels and are never added to each other.
- **OD-56 Allocation.** A payment confirmation settles the whole order (no partial settlement); partial receipts are recorded in the `payments` ledger and only reduce the balance of an order that is not yet confirmed (OD-06). A smaller receipt on a confirmed order is a variance, never a collectible balance.
- **OD-57 Currency.** Totals per currency; a receipt is reported in the currency of its record; a record whose currency differs from the order’s is flagged; a ledger in a different currency makes the balance unsupported.
- **OD-58 Reversal.** A receipt exists only while the latest valid confirmation event is not reversed, as of the cutoff (as-of mode) or now (current); repeated confirmations count once, at the latest record.
- **OD-59 Missing vs zero.** Missing amounts are counted and listed, never summed as zero; a recorded 0 is a genuine zero; totals state coverage; with no amounts at all, totals are suppressed.
- **OD-60 Visibility.** Order values: roles that may see amounts. Confirmed receipts, balance, ledger and collections: administrator and finance (as `payment_confirmations_api` / `payments_api` already enforce). Warehouse: no money.
- **OD-61 Overdue payment confirmation** = open delivery → payment stage past its SLA target; Unavailable without a target; orders delivered before a target existed are not classified.

## Part 17 decisions (End-to-end efficiency) — defaults pending owner confirmation
- **OD-62 Chain.** Receipt → start → ready → delivered → (verification ∥ payment). Registration → warehouse receipt is outside the five stages named in the brief; the cycle is measured from warehouse receipt to completion (completion = the later of verification and payment, as everywhere else).
- **OD-63 Matched cohort.** Orders completed in the period with every step recorded and in order; shares and “longest stage” use it; per-stage min/mean/max use all valid pairs. Fewer than 5 matched orders ⇒ flagged low evidence.
- **OD-64 Overlap.** s4 and s5 are shown as separate elapsed intervals (non-additive); the additive attribution gives delivery → completion to whichever finished last, with a separate bucket for ties.
- **OD-65 Waiting vs active.** Stated only where events support it: s1, s3, s4, s5 are waiting; s2 is active with a hand-off wait split out when `preparation_completed` exists; s3 is split at the handover event when present.
- **OD-66 Reopened stages.** The final verification/payment counts; the pending age of a reopened stage runs from the reversal; as-of views ignore reversals recorded after the cutoff.

## Part 18 decisions (Bottlenecks and delay analysis) — defaults pending owner confirmation
- **OD-67 Delay** is Part 12's (past the expected date with nothing delivered, or past an SLA target), measured as time past the limit; the larger when both apply.
- **OD-68 Department at event time** = `department_id` of the event that began the stage; "Not recorded" otherwise. Reassignments never move an earlier delay.
- **OD-69 Repeat delay** = two or more delay episodes (undelivered stretches past the expected date, separated by deliveries; a reversed delivery starts a new one). SLA-based repeats are not defined because a reopened SLA stage restarts its clock.
- **OD-70 Comparison window** = previous equivalent period, always shown. **Increasing** needs ≥ 5 onsets now, ≥ 3 more and ≥ 25 % more than before; both < 5 is "not enough evidence".
- **OD-71 Outliers** = open stage age beyond the Tukey fence of the last 90 days of completed durations for that stage, only with a baseline of ≥ 10; no outlier is judged otherwise.
- **OD-72 Minimum evidence** = 5 orders to rank or name; ties name all tied groups; groups below the minimum are listed with n.
- **OD-73 Greatest-delay stage** is named by total delay time with the longest average beside it; both need ≥ 5 delayed orders in the stage.
- **OD-74 Rows overlap**: an order may sit in several stages/departments; rows are not additive and the order total is separate.
- **OD-75 No forecasts, no blame wording**: the page describes where orders are held and which department held them when the stage began.
- **OD-76 Who sees history and exports**: the complete history search, past-state reconstruction and import history are for administrators and Sales Operations (matches `can_export('history')`); user activity for administrators only. Sales, Warehouse and Finance see an explanation and, for Finance, only the Finance report exports. Each order's own timeline remains on its page for every role that may open the order.
- **OD-77 Two reconstruction bases**: "as it was known then" replays only events recorded (and corrections recorded) before the moment; "as corrected today" applies every authorised correction to the past. Default is "as it was known then" so a snapshot never changes when someone corrects history later; the other basis answers "what really happened". Reversals count only when they happened before the moment in the chosen sense.
- **OD-78 Snapshot status vocabulary**: a reconstructed state uses Cancelled / Completed (delivered, verified and paid) / Delivered / Ready for Collection / Preparing / Pending Preparation / Registered / New, derived from the latest un-reversed milestones. It deliberately does not copy the stored status column, which only knows the present.
- **OD-79 Report export shape**: every family exports a Summary table (every figure on the analytics page with its n and an explicit state value / na / unavailable, never a zero for "not measured") and an Orders table (one row per section and contributing order). Excel carries both as sheets; CSV carries one (`part=summary|orders`). Durations are in seconds, rates in percent, money in the order currency, and different currencies are never added.
- **OD-80 Export limit**: more than 50,000 matching rows is refused with 413 rather than truncated; the page says to narrow the filters.
- **OD-81 Customer phone numbers are not part of any report or history export** (not needed for analysis; available from the order list export for roles that may see them).
- **OD-82 Retention is indefinite**: no purge or archival job; orders archived not deleted. A legal deletion deadline, if any, is an owner decision needing a reviewed design.
- **OD-83 Proposed (unconfirmed) recovery targets**: RPO ≤ 24 h without PITR, RTO ≤ 4 h; to be replaced by measured values after a real Supabase restore rehearsal.
- **OD-84 Purge guards allow updates** on assignments and import batches (they legitimately change); only DELETE/TRUNCATE are blocked.
- **OD-85 CSP keeps `'unsafe-inline'`** for scripts and styles (no nonces) so pages can stay cached; all other CSP directives are strict.
- **OD-86 exceljs dependency advisories accepted** (in-memory reads, trusted roles, limits); the suggested "fix" is a downgrade; re-check on each release.
- **OD-87 Acceptance status is generated, not hand-written**: docs/ACCEPTANCE.md is produced from a real test run by `scripts/acceptance-report.ts`; an item with a blocked part can never read "verified".
- **OD-88 Performance bar and data volume**: what order volume and analytics response time are required (this review assumes interactive ≤ 3 s at the expected volume). Unconfirmed default: ≤ 3 s for any page at 20,000 orders.
- **OD-89 Optimise the security boundary** (role resolved once per statement, migration 24): AUTHORISED by the owner's instruction "Optimise further"; done with per-role equivalence tests (the original function remains the rule for warehouse/finance). **Facts-once-per-request** and set-based bottleneck/history functions are NOT done (see docs/ops/PERFORMANCE.md).
- **OD-91 Pages skip metric families they never read** (`kpi_segments p_skip`, migration 25): Warehouse, Delivery, Finance, Efficiency skip bn/bo; a static test guards the list.
- **OD-90 Benchmarks are local only**; Supabase-hosted latency is unmeasured.
- **OD-92 Production data target**: reuse Supabase project `arjxezuvfvsljtscgwni` as production, or create a separate production project (Part 00 keeps preprod and production separate). No default taken; nothing was changed.
- **OD-93 Stable URL**: the production `.vercel.app` alias is publicly reachable (verified live); choose whether to keep it or attach a custom domain. Preview URLs are protected. No default taken.


## UI redesign (branch redesign/ui)
- **D-UI-01 Reference file missing.** The brief points to `reference/overview.html`, which was not in the repository or the message. Phase 1 uses the token values printed in the brief's colour table; everything the table does not give (status fill/text/background, brand-soft, chart series, shadow) was chosen here. Phase 2's "matches the reference in feel" cannot be checked until the owner supplies the file.
- **D-UI-02 Status colours.** Light: done #2F8F5B/#1E6B42/#E4F3EA, wait #D9A21B/#7A5400/#FBF1D3, active #3B76D0/#234E94/#E3ECFA, late #D14343/#A12626/#FBE4E4, void #8A8799/#4F4B5E/#E9EAF0 (fill/text/background). Dark equivalents lighten fills and darken backgrounds. Text-on-background contrast was chosen to be at least 4.5:1; axe finds no violation on the phase-1 screens, a full contrast audit is phase 6.
- **D-UI-03 Chart series** use brand first, then teal, amber and slate-blue (not the status colours), so a series never reads as "late" or "done".
- **D-UI-04 Token names** describe meaning (`done-*`, `wait-*`, `active-*`, `late-*`, `void-*`) rather than hues, mapped from the old palette classes by script. Old `blue-*` text became `brand` (links), old `blue-*` status became `active-*`.
- **D-UI-05 Theme** is stored in `localStorage` (`so-theme`: light, dark, system) and applied by an inline `next/script` (beforeInteractive) before content paints; without JavaScript the system preference applies through CSS.
- **D-UI-06 Fonts** IBM Plex Sans + IBM Plex Sans Arabic through `next/font/google` (self-hosted by Next at build time, so the CSP is unchanged).
- **D-UI-07 Packages added:** `lucide-react` (icons), `@base-ui/react` (menus now; sheets, tabs, popovers, tooltips, command menu in later phases), dev dependency `axe-core` (accessibility scans). No chart library.
- **D-UI-08 Navigation counts:** Pending shows `pending_queue_counts_api.total_unique`, Delivered shows `delivered_queue_counts_api.pending_confirmation` for the signed-in role, read with the user's own client; a failed read shows no count rather than a wrong one.
- **D-UI-09 Sign out** moved into the account menu (accessible name "<name> <role>, account menu"); `tests/e2e/prod-smoke.cjs` opens the menu first.
- **D-UI-10 `/dev/ui/[screen]`** renders real components with fixed sample data, never touches Supabase, and is closed in production by the proxy (404) and by the page (`notFound`). `tests/unit/theme-and-dev-ui.test.ts` covers both; a production build answers 404.
- **D-UI-11 Overview keeps all 12 figures** (a business requirement with a test) under a disclosure; the page leads with four headline figures: Received, Delivered, Pending, Delayed. Change if you want different ones.
- **D-UI-12 Order sheet is read-only.** Actions stay on the order page so confirmations, reasons and version checks are unchanged.
- **D-UI-13 Tabs on the Overview render all three panels** (data is already loaded; instant switch). The Analytics tabs will render only the open tab, as the brief says.
- **D-UI-14 Orders list drops the placeholder SLA column** ("Not configured" on every row). SLA status remains on Pending. Reversible by re-adding a real value once the orders view exposes one.
- **D-UI-15 Delivered uses `?tab=verified`** and reads only the open tab; paging keys per tab are unchanged.
- **D-UI-16 Saved layout** is browser storage on the device (`so-cols:<page>`), not a server preference, so it follows the person's browser, not their account.
- **D-UI-17 Order path** is computed from the nine recorded stage times (`src/lib/order-progress.ts`), not from status text, so it cannot disagree with the Stage times section. Verified and Payment are shown as two parallel checks because the rules allow either order.
- **D-UI-18 Analytics tabs by URL** (`?tab=`), one tab's data per request. Overview rows keep `article` elements so the existing unit tests and screen readers see the same twelve named items.

## EELAF brand (2026-12-23)
- D-BR-01 Source: the EELAF Brand Guidelines (V3). Circuit Red #CC3333 is the single accent (`--brand`); Graphite #1E2832 is ink, the dark-mode surface and the wordmark colour on light. Grays follow the guideline neutrals. Bright Yolk #EFDC60 appears only as a chart colour in dark mode.
- D-BR-02 Logo: drawn from the vector artwork on guideline page 9 (primary lockup), not redrawn. `EelafLogo` (lockup) and `EelafMark` (emblem; sidebar when narrow, favicon). The wordmark turns white on dark surfaces, which the guidelines allow (counter-colour version). Grayscale versions are not used.
- D-BR-03 Type: Acumin Variable Concept is a licensed font and is not in the repo, so it is listed first and used only where installed; Arial is the documented fallback and renders Latin text; Cairo (Arabic) is loaded for Arabic text. Send the Acumin files to switch to the primary face.
- D-BR-04 Red is now both the brand colour and the "late" status colour. Status colours are unchanged and always carry words ("Late"), so meaning never depends on colour alone; if this reads as confusing in use, the status red can be shifted to a deeper crimson without touching the brand token.
- D-BR-05 Dark-mode brand is a lighter coral (#EF7878) so red text and buttons keep contrast on Graphite. Axe: 0 violations on all sample screens in light and dark at 390 and 1280.
