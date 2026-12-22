# Performance and release readiness (Part 22)

All numbers are from a **local PostgreSQL 16 scratch database** on the development container (shared CPU, no network, no Supabase, no PgBouncer, cold-ish cache, one connection). They show *relative* cost and *scaling*; they are **not** a prediction of Supabase latency. Reproduce with `npx tsx scripts/perf/bench.ts 5000 --label=x` (seeds a deterministic synthetic dataset through `scripts/perf/seed.sql`, runs 3 repetitions per case, reports the median, drops the scratch DB).

Dataset (deterministic): 5,000 orders / 24,487 events, and 20,000 orders / 97,258 events — realistic stage drop-off (≈95% registered … ≈70% paid), 8 representatives, EGP/USD amounts, one year of dates. **Not covered:** SLA snapshots (the seed creates none, so the SLA columns of `kpi_facts` were not stressed), corrections/reversals at volume (covered for correctness, not timing), concurrent users, Realtime load, the Next.js server and network.

## Findings and optimisations (migrations 23, 24, 25)
**F-PERF-1 (fixed, migration 23).** `app_private.kpi_facts` looked up ten milestones per order with correlated sub-queries and every KPI family called it again: ≈1.1 s per call at 5,000 orders. It now reads the event log once, set-based. Proof of equivalence: `tests/db/kpi-facts-equivalence.test.ts` loads the original definition (migration 14) as an oracle and compares both row for row for five actors × six cutoffs on random event logs with reversals, corrections, cancellations and out-of-order times (0 differences). 1.1 s → 0.13 s at 5,000 orders.

**F-PERF-2 (fixed, migrations 23–24).** Row scope and masking were evaluated per row: every API view called `order_visible(o)` (auth.uid() + a profile lookup) and `app_role()` several times for **every row of the table before sorting and limiting**. The caller's role is now resolved once per statement; administrator, Sales Operations and Sales pass the filter without a per-row call (Sales via its own representative ids, looked up once); only warehouse and finance still call the original function, and an unknown or inactive caller (NULL role) is still refused by every branch. 25-row order list at 20,000 orders: administrator 3.3 s → 0.03 s, Sales 2.0 s → 0.015 s; search by customer 4.2 s → 0.04 s; `pending_queue_counts_api` 4.1 s → ≈1 s. Same fast path in `kpi_facts`, `history_events` and `history_state`; new index `orders_updated_idx` (the lists' default sort). Proof: `tests/db/visibility-fast-path.test.ts` compares, for all six roles (two Sales with separate representatives, warehouse, finance), the rows of `orders_api`, `order_milestones_api`, `order_events_api` and `kpi_facts` with `order_visible_for`, plus inactive and unknown users and a cross-representative lookup by id; and, on the 20,000-order scratch data, 12 of 13 views hash-identical per role before/after (the 13th, `pending_queue_api`, contains elapsed-time columns that change every second, so only row counts could be compared: equal).

**F-PERF-3 (fixed, migration 25).** Every page called `kpi_segments`, which computes all eight metric families, although only the Bottlenecks page, the dashboard and the report families read the two Bottlenecks families (`bn`, `bo`) — about two thirds of the cost. `kpi_segments` has an optional `p_skip` (default NULL = unchanged). The Warehouse, Delivery, Finance and Efficiency loaders pass `['bn','bo']`; Bottlenecks, the overview and the dashboard do not. `tests/db/segments-skip.test.ts`: for five roles the skipped result equals the full result minus the bn/bo metrics exactly; a static test fails if a skipping page ever mentions a `bn_`/`bo_` metric or if any other loader starts skipping. 9.0 s → 3.6 s per call at 20,000 orders.

## Measurements (median ms; local PostgreSQL 16, noisy: repeat runs of the same code differ by up to ±30%)
| Case | 5k, original (ms) | 20k, after migration 23 (ms) | 20k, now (ms) |
|---|---:|---:|---:|
| kpi_segments, year, admin | 15335 | 12366 | 9016 |
| kpi_segments, month, admin | 13776 | 6916 | 4423 |
| kpi_segments, year, Sales (scoped) | 920 | 2990 | 1657 |
| kpi_segments, year, current mode | 13794 | 11081 | 8705 |
| kpi_drilldown delivered (page of 50) | 1091 | 662 | 466 |
| kpi_stats (preparation, cycle) | 1127 | 939 | 506 |
| kpi_sales_by_rep, year | 3525 | 3052 | 1611 |
| kpi_finance_money, year | 959 | 685 | 561 |
| kpi_series delivered by month | 1689 | 844 | 416 |
| kpi_members_for efficiency+bottlenecks | 3222 | 4139 | 5379 |
| kpi_export_orders (kpi family, 7 sections) | 1794 | 1282 | 1001 |
| kpi_segments, year, skipping bn/bo (Warehouse, Delivery, Finance, Efficiency pages) | – | – | 3633 |
| history_events, newest page, no filter | 176 | 461 | 209 |
| history_events, by customer | 4 | 3 | 4 |
| history_events, by order number | 31 | 86 | 130 |
| history_events, one month | 37 | 102 | 118 |
| history_snapshot, now, page of 25 | 1085 | 4025 | 4930 |
| history_snapshot, mid-year, filtered | 564 | 2549 | 4590 |
| history_diff, two moments | 1211 | 5044 | 6206 |
| orders_api list page (admin) | 1069 | 3330 | 30 |
| orders_api list page (Sales) | 507 | 1922 | 15 |
| orders_api search by customer | 1105 | 4175 | 43 |
| pending_queue_api page | 7 | 8 | 6 |
| pending_queue_counts_api | 1169 | 4099 | 1408 |
| delivered_queue_api page | 402 | 436 | 546 |
| order_events_api, one order | 1 | 1 | 1 |
| analytics page bundle (11 calls, year) | 54158 | 42117 | 31835 |

(“–” = not measured in that run. The analytics bundle row keeps its original composition — 11 calls that all compute every family — so it stays comparable; a real page is cheaper because of F-PERF-3.)

## Verdict — better, still NOT release-ready for analytics at 20,000 orders
Every heavy case scales **linearly** with orders; nothing is quadratic.
* **Lists and queues: meet a 3 s bar at 20,000 orders** for administrator, Sales Operations and Sales (≤ 0.05 s for a page, search and Sales scope); `pending_queue_counts_api` ≈1 s; delivered queue ≈0.5 s; history events ≤ 0.2 s. Warehouse/finance scoped lists were not benchmarked with owned data (the per-row path is unchanged for them).
* **Analytics: a page ≈ one `kpi_segments` (≈3.6 s with skip, ≈9 s without) plus stats/series calls (0.4–1.7 s each), run in parallel — an ESTIMATE of roughly 4–6 s per page at 20,000 orders and ≈10–12 s for the Bottlenecks page (summed from the call timings above; no page was timed end to end, and the real pages also pay the Next.js server and network).** Above a 3 s bar. Remaining cost: every metric family still recomputes `kpi_facts` (≈0.2 s each, six to eight times per call), and the Bottlenecks family (`kpi_members_bn` ≈3 s) uses per-order correlated sub-queries (departments at stage entry, delay episodes).
* **History snapshot / diff: 4–6 s at 20,000 orders.** `app_private.hist_at` is called nine times per order (correlated); the same set-based rewrite as F-PERF-1 applies. Page limit is applied after all states are computed.
* Not stressed: SLA snapshots (the seed creates none), concurrent users, Realtime, the Next.js server, the network, Supabase-hosted latency.

## Recommended next steps (not done)
1. Compute facts once per `kpi_segments` call (single volatile entry point materialising `kpi_facts` for the call) — expected ≈ ÷2 on the non-bottleneck families.
2. Set-based `kpi_members_bn` (stage-entry department and delay episodes from one pass over the event log) — expected ≈ ÷3 on Bottlenecks; needs an oracle test like F-PERF-1.
3. Set-based `history_state` (`hist_at`), and apply `limit/offset` before reconstructing states.
4. Cache analytics per (scope, filters, period) for a short time, invalidated by the Realtime signal (OD-88: how stale may a figure be?).
5. Re-measure on the real Supabase instance — not possible from this environment (EA-01).

## Release-readiness checklist (status)
| Item | Status |
|---|---|
| Typecheck, lint, production build, bundle scan | verified (see PROGRESS) |
| Full automated suite | verified locally (see PROGRESS) |
| Security review and headers | verified locally (docs/ops/SECURITY.md) |
| Backup/retention/restore | rehearsed locally only; Supabase backups/PITR unknown (docs/ops/BACKUP-RECOVERY.md) |
| Performance at 20k orders | lists/queues pass a 3 s bar; analytics ≈4–12 s and history snapshots 4–6 s **do not** (above) |
| Migrations 14–25 applied to Supabase | **not done** (owner action; `supabase/preprod-apply.sql` verified to apply cleanly in one transaction on an empty local database) |
| Signed-in browser verification | **not done** (EA-01) |
| Production deployment | not started (Part 23, blocked) |

## Environment variable NAMES (values only in Vercel/Supabase settings, never in git or chat)
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (public), `SUPABASE_SERVICE_ROLE_KEY` (server-only secret).

## Maintenance
* After any change to `kpi_facts` or a KPI family: run `npx vitest run tests/db` and `npx tsx scripts/perf/bench.ts 5000`.
* Combined script: regenerate `supabase/preprod-apply.sql` as the concatenation of `supabase/migrations/*.sql` (header lines explain partial application).
* `npm run report:acceptance` after a JSON test run refreshes docs/ACCEPTANCE.md.
