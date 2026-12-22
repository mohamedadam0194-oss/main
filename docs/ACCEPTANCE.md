# Acceptance results (F01–F20, E01–E13)

Generated from a real run: 984 tests, 984 passed, 0 failed, 0 skipped (2026-12-22T21:26:43.726Z). Environment: local PostgreSQL 16 + Node 22 test runs; **no signed-in browser, no Supabase project, no production deployment** (EA-01).

**Summary:** 26 verified locally · 6 partial (blocked part named) · 1 blocked · 0 failed · 0 unverified. A skipped, missing or failed test is never counted as a pass.

| ID | Item | Status | Environment | Expected | Actual (this run) |
|---|---|---|---|---|---|
| F01 | create and persist | **VERIFIED (local)** | local PG16 | A submitted/created order is stored with an automatic ID, creator and time, and reopens identically from a new connection | 2 passed, 0 failed, 0 skipped |
| F02 | unique IDs | **VERIFIED (local)** | local PG16 | Order numbers are unique and increasing, even under concurrent submissions and repeated requests | 3 passed, 0 failed, 0 skipped |
| F03 | edit and search | **VERIFIED (local)** | local PG16 | Edits record only what changed with the old and new values; stale edits are refused; orders are found by number and customer within the caller’s scope | 3 passed, 0 failed, 0 skipped |
| F04 | warehouse transitions | **VERIFIED (local)** | local PG16 | The full chain New → Completed works with exact state after each step; skipped or doubled steps are refused | 3 passed, 0 failed, 0 skipped |
| F05 | delivered appears unverified | **VERIFIED (local)** | local PG16 | A newly delivered order enters Pending Confirmation with its actual delivery time and payment pending | 1 passed, 0 failed, 0 skipped |
| F06 | check moves to confirmed | **VERIFIED (local)** | local PG16 | Verification uses the server clock and the verifier’s identity, moves the order to Confirmed and appends history | 1 passed, 0 failed, 0 skipped |
| F07 | uncheck preserves history | **VERIFIED (local)** | local PG16 | Unchecking needs authorisation and a reason, records who and when, returns the order to pending and keeps the past | 2 passed, 0 failed, 0 skipped |
| F08 | payment independent | **VERIFIED (local)** | local PG16 | Payment confirmation is independent of verification; payment before delivery is impossible | 2 passed, 0 failed, 0 skipped |
| F09 | completion needs delivered + both checks | **VERIFIED (local)** | local PG16 | Completion happens exactly once, only when delivered, verified and paid, in either order, even under simultaneous confirmation | 3 passed, 0 failed, 0 skipped |
| F10 | six pages agree | **PARTIAL — local evidence only; blocked part unproven** | preprod signed in | The six pages show consistent numbers for the same data (cards = order lists = queues = analytics) | 15 passed, 0 failed, 0 skipped |
| F11 | correct analytics | **VERIFIED (local)** | local PG16 + fixtures | Every analytics figure equals an independently written oracle and its own order list, for all families, date options and roles | 53 passed, 0 failed, 0 skipped |
| F12 | bottlenecks link to delayed orders | **VERIFIED (local)** | local PG16 + render | Every bottleneck figure equals its contributing orders and links to them | 8 passed, 0 failed, 0 skipped |
| F13 | relevant timestamps | **VERIFIED (local)** | local PG16 | Stage timestamps and users are recorded separately from recording time; impossible orderings are refused | 3 passed, 0 failed, 0 skipped |
| F14 | live multi-user updates | **PARTIAL — local evidence only; blocked part unproven** | preprod, two browsers | Changes reach the right users, in order, without business data in the signal, and a reconnecting client catches up exactly | 7 passed, 0 failed, 0 skipped |
| F15 | persistence after logout / browser closure | **PARTIAL — local evidence only; blocked part unproven** | preprod, prod | Data and history survive sign-out, browser closure and a new session | 2 passed, 0 failed, 0 skipped |
| F16 | searchable history | **VERIFIED (local)** | local PG16 | History is searchable by range, order, customer, representative, department, status, payment, verification and user, and stays searchable after status changes | 2 passed, 0 failed, 0 skipped |
| F17 | working XLSX and CSV exports | **PARTIAL — local evidence only; blocked part unproven** | local PG16 | Every export reopens in both formats with the right IDs, totals, columns and masked fields, and respects filters and permissions | 13 passed, 0 failed, 0 skipped |
| F18 | enforced permissions | **VERIFIED (local)** | local PG16 | Row scope, field masks, write paths, privilege grants and role changes are enforced in the database for every role | 16 passed, 0 failed, 0 skipped |
| F19 | verified Vercel production URL | **BLOCKED** | production | A stable production URL answers live requests and an authenticated session works | no automated test applies |
| F20 | every critical button / filter / form / chart works | **PARTIAL — local evidence only; blocked part unproven** | preprod signed in | Every control is wired and operable, every chart has a text alternative and data table, every filter keeps its state | 8 passed, 0 failed, 0 skipped |
| E01 | payment before verification after delivery | **VERIFIED (local)** | local PG16 | Payment can be confirmed first; verification untouched; completion only when verification follows; recorded once | 2 passed, 0 failed, 0 skipped |
| E02 | verification before payment | **VERIFIED (local)** | local PG16 | Verification first leaves payment pending until Finance acts; completion at the second confirmation | 2 passed, 0 failed, 0 skipped |
| E03 | reverse verification after completion | **VERIFIED (local)** | local PG16 | Reopens the order, keeps the original events and completion, leaves payment unchanged, and re-completes with a second completion event | 2 passed, 0 failed, 0 skipped |
| E04 | reverse payment after completion | **VERIFIED (local)** | local PG16 | Verification unchanged; order returns to the pending-payment queue only; history kept | 1 passed, 0 failed, 0 skipped |
| E05 | cancel during preparation | **VERIFIED (local)** | local PG16 | Open stages close, workflow freezes, history is kept, the order leaves every queue | 2 passed, 0 failed, 0 skipped |
| E06 | warehouse overdue | **VERIFIED (local)** | local PG16 | An order becomes overdue by the passing of time alone, with approaching/overdue as separate warnings | 2 passed, 0 failed, 0 skipped |
| E07 | concurrent edits | **VERIFIED (local)** | local PG16, two connections | Exactly one of two writers with the same version wins; no lost update | 2 passed, 0 failed, 0 skipped |
| E08 | duplicate Excel imports | **VERIFIED (local)** | local PG16 | Re-uploading the same file is blocked unless explicitly allowed; duplicates against the database are found; retries never duplicate | 4 passed, 0 failed, 0 skipped |
| E09 | unauthorized delivery check | **VERIFIED (local)** | local PG16 | An unauthorised verification is denied and changes nothing | 2 passed, 0 failed, 0 skipped |
| E10 | unauthorized payment confirmation | **VERIFIED (local)** | local PG16 | An unauthorised payment confirmation or reversal is denied and changes nothing | 2 passed, 0 failed, 0 skipped |
| E11 | invalid transition | **VERIFIED (local)** | local PG16 | Invalid transitions are rejected clearly and change nothing | 18 passed, 0 failed, 0 skipped |
| E12 | disconnect and reconnect | **PARTIAL — local evidence only; blocked part unproven** | preprod, real browsers | A client that was offline catches up exactly on reconnect | 9 passed, 0 failed, 0 skipped |
| E13 | forced mid-transaction failure | **VERIFIED (local)** | local PG16 | State, events, history, snapshots and command log roll back together; nothing partial remains | 2 passed, 0 failed, 0 skipped |

## Evidence and gaps per item

### F01 — create and persist: VERIFIED (local)
- Expected: A submitted/created order is stored with an automatic ID, creator and time, and reopens identically from a new connection
- Evidence: db/orders.test.ts → “Sales submits an order for their own rep” (1 test)
- Evidence: db/orders.test.ts → “created data is found by number and customer and reopens identically from a new connection” (1 test)

### F02 — unique IDs: VERIFIED (local)
- Expected: Order numbers are unique and increasing, even under concurrent submissions and repeated requests
- Evidence: db/orders.test.ts → “order numbers are unique and increasing” (1 test)
- Evidence: db/orders.test.ts → “two connections, same key at the same time: exactly one order” (1 test)
- Evidence: db/schema.test.ts → “rejects duplicate order_number” (1 test)

### F03 — edit and search: VERIFIED (local)
- Expected: Edits record only what changed with the old and new values; stale edits are refused; orders are found by number and customer within the caller’s scope
- Evidence: db/orders.test.ts → “records previous/new values of only what changed” (1 test)
- Evidence: db/orders.test.ts → “stale version is rejected” (1 test)
- Evidence: db/orders.test.ts → “scoped: Sales sees only own submissions” (1 test)

### F04 — warehouse transitions: VERIFIED (local)
- Expected: The full chain New → Completed works with exact state after each step; skipped or doubled steps are refused
- Evidence: db/transitions.test.ts → “walks New → … → Completed with exact state after every step” (1 test)
- Evidence: db/transitions.test.ts → “rejects skips deeper in the chain and double steps” (1 test)
- Evidence: db/queues.test.ts → “moves New → received → preparing → ready → delivered” (1 test)

### F05 — delivered appears unverified: VERIFIED (local)
- Expected: A newly delivered order enters Pending Confirmation with its actual delivery time and payment pending
- Evidence: db/delivered.test.ts → “a newly delivered order enters Pending Confirmation” (1 test)

### F06 — check moves to confirmed: VERIFIED (local)
- Expected: Verification uses the server clock and the verifier’s identity, moves the order to Confirmed and appends history
- Evidence: db/delivered.test.ts → “verification uses the server clock and the verifier’s identity” (1 test)

### F07 — uncheck preserves history: VERIFIED (local)
- Expected: Unchecking needs authorisation and a reason, records who and when, returns the order to pending and keeps the past
- Evidence: db/delivered.test.ts → “unchecking needs authorization and a reason” (1 test)
- Evidence: db/transitions.test.ts → “E03 reverse verification after completion” (1 test)

### F08 — payment independent: VERIFIED (local)
- Expected: Payment confirmation is independent of verification; payment before delivery is impossible
- Evidence: db/transitions.test.ts → “verification first: payment untouched until Finance acts” (1 test)
- Evidence: db/delivered.test.ts → “payment before delivery is impossible” (1 test)

### F09 — completion needs delivered + both checks: VERIFIED (local)
- Expected: Completion happens exactly once, only when delivered, verified and paid, in either order, even under simultaneous confirmation
- Evidence: db/transitions.test.ts → “payment first: verification untouched; completion at verification” (1 test)
- Evidence: db/transitions.test.ts → “Finance and Sales Operations confirming simultaneously yields exactly one completion” (1 test)
- Evidence: db/schema.test.ts → “accepts every valid combination, including both confirmation orders” (1 test)

### F10 — six pages agree: PARTIAL — local evidence only; blocked part unproven
- Expected: The six pages show consistent numbers for the same data (cards = order lists = queues = analytics)
- Evidence: db/dashboard.test.ts → “every card equals its order list and the independent oracle” (12 tests)
- Evidence: db/queues.test.ts → “each order is one row; overlaps are visible and the total is distinct” (1 test)
- Evidence: db/delivered.test.ts → “counts agree with the rows” (1 test)
- Evidence: unit/components.test.tsx → “renders the six primary pages in order” (1 test)
- **Not proven:** Cross-page agreement is proven at the data layer on local PostgreSQL; the six rendered pages were never compared signed in.
- **Needed:** Signed-in browser session against a real Supabase project (no verified user or service-role key in this environment, EA-01)

### F11 — correct analytics: VERIFIED (local)
- Expected: Every analytics figure equals an independently written oracle and its own order list, for all families, date options and roles
- Evidence: db/kpi.test.ts → “independent oracle vs the database on randomised fixtures” (9 tests)
- Evidence: db/dashboard.test.ts → “independent oracle for the dashboard extensions” (6 tests)
- Evidence: db/sales-analytics.test.ts → “independent oracle” (7 tests)
- Evidence: db/warehouse-delivery.test.ts → “independent oracle on warehouse-heavy random fixtures” (9 tests)
- Evidence: db/finance.test.ts → “independent oracle on random fixtures” (5 tests)
- Evidence: db/efficiency.test.ts → “independent oracle on random fixtures” (4 tests)
- Evidence: db/bottlenecks.test.ts → “independent oracle on random fixtures” (6 tests)
- Evidence: db/report-exports.test.ts → “every count in the summary equals the number of distinct orders” (7 tests)

### F12 — bottlenecks link to delayed orders: VERIFIED (local)
- Expected: Every bottleneck figure equals its contributing orders and links to them
- Evidence: db/bottlenecks.test.ts → “every segment equals its contributing orders” (6 tests)
- Evidence: unit/dashboard-view.test.tsx → “drill links carry the period, filters and mode” (1 test)
- Evidence: unit/bottlenecks.test.tsx → “top bottlenecks are department × stage cells” (1 test)

### F13 — relevant timestamps: VERIFIED (local)
- Expected: Stage timestamps and users are recorded separately from recording time; impossible orderings are refused
- Evidence: db/queues.test.ts → “actual-time entries: stage timestamps and users are logged separately” (1 test)
- Evidence: db/transitions.test.ts → “rejects effective times that precede an earlier recorded stage” (1 test)
- Evidence: db/schema.test.ts → “preserves effective_at distinct from recorded_at” (1 test)

### F14 — live multi-user updates: PARTIAL — local evidence only; blocked part unproven
- Expected: Changes reach the right users, in order, without business data in the signal, and a reconnecting client catches up exactly
- Evidence: db/realtime.test.ts → “who is told about what” (4 tests)
- Evidence: db/realtime.test.ts → “signals carry no business data” (2 tests)
- Evidence: unit/sync-provider.test.tsx → “connection indicator” (1 test)
- **Not proven:** Signal generation, scoping, replay and the client refresh logic are tested; delivery over Supabase Realtime to two real browsers (and its latency) was never observed.
- **Needed:** Two signed-in browsers on a deployed preprod with migrations applied and Realtime enabled

### F15 — persistence after logout / browser closure: PARTIAL — local evidence only; blocked part unproven
- Expected: Data and history survive sign-out, browser closure and a new session
- Evidence: db/orders.test.ts → “reopens identically from a new connection” (1 test)
- Evidence: db/upgrade.test.ts → “keeps data and timestamps” (1 test)
- **Not proven:** Persistence is proven across database connections only; sign-out/close/reopen with real Supabase Auth sessions was not performed.
- **Needed:** Signed-in browser session against a real Supabase project (no verified user or service-role key in this environment, EA-01)

### F16 — searchable history: VERIFIED (local)
- Expected: History is searchable by range, order, customer, representative, department, status, payment, verification and user, and stays searchable after status changes
- Evidence: db/history.test.ts → “every filter narrows to exactly the matching events” (1 test)
- Evidence: db/history.test.ts → “found by order number and customer at every stage” (1 test)

### F17 — working XLSX and CSV exports: PARTIAL — local evidence only; blocked part unproven
- Expected: Every export reopens in both formats with the right IDs, totals, columns and masked fields, and respects filters and permissions
- Evidence: db/import-export.test.ts → “every authorised row, once, across pages” (4 tests)
- Evidence: db/import-export.test.ts → “the export permission gate and its audit trail” (1 test)
- Evidence: db/report-exports.test.ts → “reopens with the documented columns” (7 tests)
- Evidence: db/report-exports.test.ts → “export permission matrix” (1 test)
- **Not proven:** Files were generated and reopened with the same libraries that wrote them, not downloaded through a signed-in browser or opened in desktop Excel.
- **Needed:** Signed-in browser session against a real Supabase project (no verified user or service-role key in this environment, EA-01)

### F18 — enforced permissions: VERIFIED (local)
- Expected: Row scope, field masks, write paths, privilege grants and role changes are enforced in the database for every role
- Evidence: db/permissions.test.ts → “row scope per role” (6 tests)
- Evidence: db/permissions.test.ts → “field-level masking” (6 tests)
- Evidence: db/permissions.test.ts → “privilege inventory” (1 test)
- Evidence: db/permissions.test.ts → “JWT role claims are ignored” (1 test)
- Evidence: db/transitions.test.ts → “forbids exactly the roles the matrix forbids” (1 test)
- Evidence: security/security.test.ts → “no secret” (1 test)

### F19 — verified Vercel production URL: BLOCKED
- Expected: A stable production URL answers live requests and an authenticated session works
- **Not proven:** Part 23. No production deployment exists or was verified; a preview or local build cannot verify production.
- **Needed:** Vercel production project, domain decision, Supabase env vars set by the owner, applied migrations

### F20 — every critical button / filter / form / chart works: PARTIAL — local evidence only; blocked part unproven
- Expected: Every control is wired and operable, every chart has a text alternative and data table, every filter keeps its state
- Evidence: unit/components.test.tsx → “action dialog” (3 tests)
- Evidence: unit/components.test.tsx → “page 3 controls” (2 tests)
- Evidence: unit/dashboard-view.test.tsx → “delivery, sales and finance chart groups carry every required chart” (1 test)
- Evidence: unit/dashboard-view.test.tsx → “the filter bar offers all eight date options” (1 test)
- Evidence: security/security.test.ts → “no dead” (1 test)
- **Not proven:** Controls are verified in rendered markup, by unit tests and by layout checks at four widths; the actions were never clicked through in a signed-in browser, and only signed-out pages were opened.
- **Needed:** Signed-in browser session against a real Supabase project (no verified user or service-role key in this environment, EA-01)

### E01 — payment before verification after delivery: VERIFIED (local)
- Expected: Payment can be confirmed first; verification untouched; completion only when verification follows; recorded once
- Evidence: db/transitions.test.ts → “payment first: verification untouched; completion at verification” (1 test)
- Evidence: db/delivered.test.ts → “payment first, then verification: completes” (1 test)

### E02 — verification before payment: VERIFIED (local)
- Expected: Verification first leaves payment pending until Finance acts; completion at the second confirmation
- Evidence: db/transitions.test.ts → “verification first: payment untouched until Finance acts” (1 test)
- Evidence: db/delivered.test.ts → “verification first, then payment: completes” (1 test)

### E03 — reverse verification after completion: VERIFIED (local)
- Expected: Reopens the order, keeps the original events and completion, leaves payment unchanged, and re-completes with a second completion event
- Evidence: db/transitions.test.ts → “E03 reverse verification after completion” (1 test)
- Evidence: db/history.test.ts → “before and after a reversal” (1 test)

### E04 — reverse payment after completion: VERIFIED (local)
- Expected: Verification unchanged; order returns to the pending-payment queue only; history kept
- Evidence: db/transitions.test.ts → “E04 reverse payment after completion” (1 test)

### E05 — cancel during preparation: VERIFIED (local)
- Expected: Open stages close, workflow freezes, history is kept, the order leaves every queue
- Evidence: db/transitions.test.ts → “cancels during preparation, closes open stages, freezes workflow, keeps history” (1 test)
- Evidence: db/queues.test.ts → “cancellation during preparation removes the order from every queue” (1 test)

### E06 — warehouse overdue: VERIFIED (local)
- Expected: An order becomes overdue by the passing of time alone, with approaching/overdue as separate warnings
- Evidence: db/queues.test.ts → “expected collection: overdue and approaching are separate warnings” (1 test)
- Evidence: db/sla.test.ts → “within -> approaching -> breached purely with the passing of time” (1 test)

### E07 — concurrent edits: VERIFIED (local)
- Expected: Exactly one of two writers with the same version wins; no lost update
- Evidence: db/transitions.test.ts → “lost update prevented” (1 test)
- Evidence: db/orders.test.ts → “stale version is rejected” (1 test)

### E08 — duplicate Excel imports: VERIFIED (local)
- Expected: Re-uploading the same file is blocked unless explicitly allowed; duplicates against the database are found; retries never duplicate
- Evidence: db/import.test.ts → “re-uploading the same file under a new key is blocked” (1 test)
- Evidence: db/import-export.test.ts → “duplicates against the database are found before commit” (2 tests)
- Evidence: db/import.test.ts → “two operators submitting the same key at once produce one batch” (1 test)

### E09 — unauthorized delivery check: VERIFIED (local)
- Expected: An unauthorised verification is denied and changes nothing
- Evidence: db/transitions.test.ts → “unauthorised verification denied (E09)” (1 test)
- Evidence: db/permissions.test.ts → “unauthorised confirmation / reversal are denied and change nothing” (1 test)

### E10 — unauthorized payment confirmation: VERIFIED (local)
- Expected: An unauthorised payment confirmation or reversal is denied and changes nothing
- Evidence: db/transitions.test.ts → “payment reversal by an unauthorised role is denied” (1 test)
- Evidence: db/delivered.test.ts → “only Finance and administrators can confirm or reverse payment” (1 test)

### E11 — invalid transition: VERIFIED (local)
- Expected: Invalid transitions are rejected clearly and change nothing
- Evidence: db/transitions.test.ts → “invalid transitions are rejected clearly and change nothing” (17 tests)
- Evidence: db/transitions.test.ts → “rejects skips deeper in the chain and double steps” (1 test)

### E12 — disconnect and reconnect: PARTIAL — local evidence only; blocked part unproven
- Expected: A client that was offline catches up exactly on reconnect
- Evidence: db/realtime.test.ts → “three roles stay consistent; a client that was offline catches up exactly” (1 test)
- Evidence: db/realtime.test.ts → “replay after missing events” (1 test)
- Evidence: unit/sync-core.test.ts → “connection lifecycle” (7 tests)
- **Not proven:** Replay is proven at the database; a real browser losing and regaining its Realtime connection was not exercised.
- **Needed:** Two signed-in browsers on a deployed preprod with Realtime enabled

### E13 — forced mid-transaction failure: VERIFIED (local)
- Expected: State, events, history, snapshots and command log roll back together; nothing partial remains
- Evidence: db/transitions.test.ts → “rolls back state, events, history, snapshots and command log together” (1 test)
- Evidence: db/import.test.ts → “an unexpected failure while recording the outcome aborts the whole import” (1 test)
