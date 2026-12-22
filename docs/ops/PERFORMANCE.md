# Performance and release readiness (Part 22)

All numbers are from a **local PostgreSQL 16 scratch database** on the development container (shared CPU, no network, no Supabase, no PgBouncer, cold-ish cache, one connection). They show *relative* cost and *scaling*; they are **not** a prediction of Supabase latency. Reproduce with `npx tsx scripts/perf/bench.ts 5000 --label=x` (seeds a deterministic synthetic dataset through `scripts/perf/seed.sql`, runs 3 repetitions per case, reports the median, drops the scratch DB).

Dataset (deterministic): 5,000 orders / 24,487 events, and 20,000 orders / 97,258 events — realistic stage drop-off (≈95% registered … ≈70% paid), 8 representatives, EGP/USD amounts, one year of dates. **Not covered:** SLA snapshots (the seed creates none, so the SLA columns of `kpi_facts` were not stressed), corrections/reversals at volume (covered for correctness, not timing), concurrent users, Realtime load, the Next.js server and network.

## Findings and the one optimisation made (migration 23)
**F-PERF-1 (fixed).** `app_private.kpi_facts` looked up ten milestones per order with ten correlated sub-queries, and every KPI family called it again. At 5,000 orders one call took ≈1.1 s and the whole analytics bundle ≈54 s. Migration 23 reads the event log once, set-based. **Proof of equivalence:** `tests/db/kpi-facts-equivalence.test.ts` loads the original definition from migration 14 as an oracle and compares both row for row for five actors × six cutoffs on random event logs containing reversals, corrections, cancellations and out-of-order times (0 differences); the full existing KPI suite (≈400 tests) still passes. Result: one call 1.1 s → 0.13 s; analytics bundle 54 s → 11 s at 5,000 orders.

## Measurements (median ms)
| Case | 5k before (ms) | 5k after (ms) | 20k after (ms) | 20k/5k |
|---|---:|---:|---:|---:|
| kpi_segments, year, admin | 15335 | 3272 | 12366 | 3.8× |
| kpi_segments, month, admin | 13776 | 1590 | 6916 | 4.3× |
| kpi_segments, year, Sales (scoped) | 920 | 765 | 2990 | 3.9× |
| kpi_segments, year, current mode | 13794 | 3021 | 11081 | 3.7× |
| kpi_drilldown delivered (page of 50) | 1091 | 220 | 662 | 3.0× |
| kpi_stats (preparation, cycle) | 1127 | 228 | 939 | 4.1× |
| kpi_sales_by_rep, year | 3525 | 719 | 3052 | 4.2× |
| kpi_finance_money, year | 959 | 169 | 685 | 4.1× |
| kpi_series delivered by month | 1689 | 179 | 844 | 4.7× |
| kpi_members_for efficiency+bottlenecks | 3222 | 1360 | 4139 | 3.0× |
| kpi_export_orders (kpi family, 7 sections) | 1794 | 338 | 1282 | 3.8× |
| history_events, newest page, no filter | 176 | 122 | 461 | 3.8× |
| history_events, by customer | 4 | 5 | 3 | 0.6× |
| history_events, by order number | 31 | 23 | 86 | 3.7× |
| history_events, one month | 37 | 27 | 102 | 3.8× |
| history_snapshot, now, page of 25 | 1085 | 1262 | 4025 | 3.2× |
| history_snapshot, mid-year, filtered | 564 | 598 | 2549 | 4.3× |
| history_diff, two moments | 1211 | 1178 | 5044 | 4.3× |
| orders_api list page (admin) | 1069 | 826 | 3330 | 4.0× |
| orders_api list page (Sales) | 507 | 514 | 1922 | 3.7× |
| orders_api search by customer | 1105 | 894 | 4175 | 4.7× |
| pending_queue_api page | 7 | 7 | 8 | 1.1× |
| pending_queue_counts_api | 1169 | 1163 | 4099 | 3.5× |
| delivered_queue_api page | 402 | 410 | 436 | 1.1× |
| order_events_api, one order | 1 | 1 | 1 | 1.0× |
| analytics page bundle (11 calls, year) | 54158 | 11418 | 42117 | 3.7× |

## Verdict — NOT release-ready for large volumes
Every heavy case scales **linearly** with orders (3.0–4.7× for 4× the data), no case is quadratic. But:
* **Analytics page: ≈11 s at 5,000 orders, ≈42 s at 20,000** (11 calls). Not acceptable for an interactive page at 20k orders. Remaining cost: every KPI family still recomputes the facts (≈8× per `kpi_segments`) and `kpi_members_bn` adds ≈1 s at 5k.
* **List pages: `orders_api` ≈0.8 s at 5k, ≈3.3 s at 20k for a 25-row page**, `pending_queue_counts_api` ≈4 s at 20k. The plan shows a sequential scan evaluating the visibility function (`app_private.order_visible`, a security-definer call with a profile lookup) once per row *before* sorting and limiting.
* History snapshot/diff: 1–5 s at 20k. History event paging and filters by order/customer are fast (≤0.1 s, ≤0.5 s unfiltered).
* Indexes: the event table already has indexes on order, type/time, actor, recorded time, department; no index change was justified by the plans examined. Untested: trigram search with a real `pg_trgm` index on customer name beyond the 3 ms case above.

## Recommended next steps (not done — each changes the security boundary or the engine, so each needs its own reviewed step)
1. **Compute facts once per request** (e.g. materialise `kpi_facts` per (actor, cutoff) in a single volatile entry point, or an incrementally-maintained facts table updated by the event trigger). Expected: analytics roughly ÷5–8. Needs the same oracle-style equivalence test.
2. **Make row visibility index-friendly**: role-specific predicates resolved once per statement (role looked up once, not per row) so sorting/limit can use `created_at` indexes. Must re-run the whole permissions matrix.
3. Cache analytics per (filters, hour) in the Next layer with the Realtime signal as invalidation (OD needed: how stale may a KPI be).
4. Re-measure on the real Supabase instance (connection pooler, instance size) — **not measurable from this environment** (TCP to Supabase is blocked, EA-01).

## Release-readiness checklist (status)
| Item | Status |
|---|---|
| Typecheck, lint, production build, bundle scan | verified (see PROGRESS) |
| Full automated suite | verified locally (see PROGRESS) |
| Security review and headers | verified locally (docs/ops/SECURITY.md) |
| Backup/retention/restore | rehearsed locally only; Supabase backups/PITR unknown (docs/ops/BACKUP-RECOVERY.md) |
| Performance at 20k+ orders | **fails the interactive bar** (above) |
| Migrations 14–23 applied to Supabase | **not done** (owner action; `supabase/preprod-apply.sql` verified to apply cleanly in one transaction on an empty local database) |
| Signed-in browser verification | **not done** (EA-01) |
| Production deployment | not started (Part 23, blocked) |

## Environment variable NAMES (values only in Vercel/Supabase settings, never in git or chat)
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (public), `SUPABASE_SERVICE_ROLE_KEY` (server-only secret).

## Maintenance
* After any change to `kpi_facts` or a KPI family: run `npx vitest run tests/db` and `npx tsx scripts/perf/bench.ts 5000`.
* Combined script: regenerate `supabase/preprod-apply.sql` as the concatenation of `supabase/migrations/*.sql` (header lines explain partial application).
* `npm run report:acceptance` after a JSON test run refreshes docs/ACCEPTANCE.md.
