# Production deployment (Part 23)

**Status: BLOCKED — nothing was deployed, migrated or changed on Vercel or Supabase in Part 23.** This page records what was observed, what is missing, the exact order of steps, and how success is decided. F19 stays **blocked** until the verification below passes.

## Observed state (Vercel, read-only calls; 2026-12-22)
| Item | Observation |
|---|---|
| Project | `sales-dashboard` (Next.js, Node 26.x, Fluid compute, region iad1, function timeout 300 s), team plan **hobby** |
| Latest production deployment | READY, built from commit `2d8dba1` (**Part 10**, branch `claude/tender-keller-i18wq5`) — i.e. it predates Parts 11–22; an earlier production build of the same commit ended in ERROR |
| Domains | `sales-dashboard-gamma-orcin.vercel.app` (verified), `sales-dashboard-riwaq-smart.vercel.app`, a branch alias; **no custom domain** |
| Deployment protection | Vercel Authentication (SSO) is ON for deployments other than custom domains, **but the production alias answers anonymous requests** (observed below): the stable production `.vercel.app` URL is publicly reachable; preview/branch URLs are protected |
| Environment variables | `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (public values) for production, preview, development. **`SUPABASE_SERVICE_ROLE_KEY` is not set** |
| Reachability from this environment | Blocked at first (proxy HTTP 403); after the owner allowed the host `sales-dashboard-gamma-orcin.vercel.app` in the environment settings, live requests worked (below) |
| **Live signed-out check of the current production deployment** (Part 10 build) | `GET /login` 200; signed-out pages 307 → `/login`; `/api/export/*` and `POST /api/import/validate` 401; static assets 200; HSTS present; no secret-shaped strings. **FAIL: no CSP, no `X-Content-Type-Options`/`X-Frame-Options`/referrer policy** — those were added in Part 21 and are not in this old build. `tests/e2e/prod-smoke.cjs`: 16 passed, 2 failed, signed-in part SKIPPED |
| Supabase | Project `arjxezuvfvsljtscgwni` has migrations 1–13 only (per the owner). The code needs 1–25. There is **one** Supabase project: preprod and "production" would share it |

## Why a production deployment now would be wrong
1. **The database is behind the code.** Pages and server functions call objects created by migrations 14–25 (analytics, reports, retention, performance). On a project with 1–13 they fail at runtime.
2. **Server-side data access needs `SUPABASE_SERVICE_ROLE_KEY`**, which is absent. The key pasted in chat earlier is treated as exposed and was never used; the owner must roll it and enter the new one in Vercel.
3. **Part 00 keeps preprod and production separate.** There is no separate production Supabase project, no backup/PITR facts (docs/ops/BACKUP-RECOVERY.md) and no confirmed domain. Promoting the preprod database to production data is an owner decision (OD-92).
4. **Smoke-testing needs an authenticated session** on a test user that does not exist yet (EA-01). Signed-out checks already work against the stable URL.

## Ordered steps (owner actions marked ▶; everything else can be done by Claude once access exists)
1. ▶ Decide the target (OD-92): reuse project `arjxezuvfvsljtscgwni` as production, or create a separate production project and run `supabase/preprod-apply.sql` there.
2. ▶ Apply the migrations to that project (SQL Editor): empty project → run `supabase/preprod-apply.sql`; project with 1–13 → run files 14–25 individually in order (`docs/ops/RETENTION.md`, `supabase/README.md`). Claude may do this through the Supabase connector **only after the owner names the target project and says so**.
3. ▶ Roll the exposed Supabase secret key; enter the new value **yourself** as `SUPABASE_SERVICE_ROLE_KEY` (Vercel → Project → Settings → Environment Variables, Production only, Sensitive) — never in chat or git.
4. ▶ Create the first administrator and a test user per role in Supabase Auth (set `profiles.role`); keep the credentials in your own password manager.
5. ▶ Decide the stable URL (OD-93): the production `.vercel.app` alias is already publicly reachable; keep it, or attach a **custom domain**. Preview URLs stay protected (a bypass link would be needed to smoke-test a preview).
6. Deploy HEAD of the release branch to **production** (`target: production`); wait for READY; read build logs.
7. Run `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=<proxy CA> BASE=https://<production-url> node tests/e2e/prod-smoke.cjs` (signed-out part) and the same with `SMOKE_EMAIL`/`SMOKE_PASSWORD` set in the shell for the signed-in part; run `BASE=… node tests/e2e/auth-smoke.cjs` for the browser/accessibility pass.
8. Run the signed-in acceptance flows (F10, F14, F15, F17, F20, E12) with two browsers, then regenerate docs/ACCEPTANCE.md.
9. Only if steps 6–8 pass **against the production URL**: mark F19 verified, record the URL, deployment id, commit and date.

## Variable reference (names only)
| Name | Public? | Where | Notes |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | Vercel production/preview/development | already set; also feeds the CSP `connect-src` at build time |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes (publishable key) | same | already set |
| `SUPABASE_SERVICE_ROLE_KEY` | **no — secret** | Vercel production only | missing; server-only, never `NEXT_PUBLIC_` |
| `SMOKE_EMAIL`, `SMOKE_PASSWORD` | **no — secret** | your own shell only, for the smoke script | never committed, pasted or stored |

## Rollback
Vercel → Deployments → promote the previous READY deployment (instant, no data change); the previous production deployment is marked as a rollback candidate. Database changes are forward-only migrations: for a bad migration follow docs/ops/BACKUP-RECOVERY.md. Rolling back the app to code older than migration 14 is not supported once 14–25 are applied.

## Acceptance of Part 23 (what "done" means)
A stable production URL answers live requests, `prod-smoke.cjs` passes fully **including the signed-in part**, the signed-in acceptance flows pass on that URL, and the evidence (command output, deployment id, commit) is recorded without secrets. A preview or local build never substitutes.

## What was verified in Part 23
* **Live request to the existing production URL** (owner allowed the host): signed-out smoke 16 passed, 2 failed (missing security headers — the deployed build is Part 10, before Part 21). This is a real production URL answering real requests, but it is **old code**, so it does **not** verify the current system and **F19 is not verified** (no authenticated session, wrong build).
* `tests/e2e/prod-smoke.cjs` written and rehearsed **locally** against a production build (`next start`): 17 passed, 0 failed, signed-in part skipped. This proves the script works; it is **not** evidence about any Vercel deployment.
* Vercel project, deployment, domain and variable state read through the Vercel connector (above). No write calls were made.


## Update 2026-12-22
Step 2 (apply migrations 14–25) is done for project `arjxezuvfvsljtscgwni`, authorised by the owner and verified by catalog queries (see docs/PROGRESS.md). Remaining owner steps: server key in Vercel, test users, URL decision, redeploy, signed-in smoke.
