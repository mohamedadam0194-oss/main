# Security review (Part 21)

Scope: this repository as built through Part 20, verified on local PostgreSQL and Node only. Not tested against a live Supabase project, a deployed site, or with real signed-in sessions.

## Verified controls (automated; see docs/ACCEPTANCE.md and tests/security, tests/db/permissions.test.ts)
| Area | Control | Evidence |
|---|---|---|
| Authentication / roles | Every API route starts with `authorizeApi` (verified session + role allow-list); every POST/PUT/PATCH/DELETE also requires a same-origin request; routes never echo raw database errors | tests/security/security.test.ts |
| Authorisation | Row scope and field masks in role-scoped security-barrier views; writes only through service-role functions; JWT role claims ignored; roles cannot change themselves; last administrator protected | tests/db/permissions.test.ts |
| Privileges | `anon` holds nothing; `authenticated` holds SELECT on whitelisted views only; RLS enabled and forced everywhere; no browser-facing INSERT/UPDATE/DELETE/TRUNCATE | permissions + retention tests |
| Secrets | No Supabase secret/access tokens, private keys, JWTs or Vercel tokens in any tracked file; `.env.example` is names only; client modules never reference the service-role key or server modules; bundle scan finds no service-role references | security tests + `npm run check:bundle` |
| Injection | Hostile text in every history/snapshot/activity filter, KPI drill-down and list query is treated as data (no error, no change, no delay); list queries are allow-listed | tests/security/injection.test.ts, tests/unit/list-query.test.ts |
| XSS | React escaping; no `dangerouslySetInnerHTML`; untrusted text escaped in dashboards; exports neutralise spreadsheet formulas | security tests, dashboard-view and export tests |
| Browser headers | CSP (`default-src 'self'`, no framing, no objects, connections only to self and the Supabase project), `nosniff`, `X-Frame-Options: DENY`, referrer and permissions policy, HSTS — present on a running production build and the login page loads and hydrates with no CSP violation | tests/security + tests/e2e/csp-check.cjs |
| Audit | Exports (allowed and denied), imports, administration are written to the append-only audit log | permissions + export tests |
| Integrity | Append-only history; purge guards (migration 22); idempotency; row locks | Part 3/20 tests |

## Findings
1. **CSP allows `'unsafe-inline'` for scripts and styles.** A nonce-based policy requires dynamic rendering of every page, which would remove the cached shell. Accepted for now (OD-85); the remaining directives still block framing, foreign origins and plugins. Revisit with Part 22 measurements.
2. **Dependency audit (`npm audit --omit=dev`): 3 findings, all via `exceljs@4.4.0`** — `unzipper` ≤ 0.12.4 (Zip Slip, high; file-write on extraction) and `uuid` < 11.1.1 (buffer bounds with a caller-supplied buffer, moderate). The only suggested fix is a *downgrade* to exceljs 1.7.0, which is not acceptable. Exposure here: uploads are read in memory (no extraction to disk) and only by administrators and Sales Operations, size- and row-limited; the application never passes a buffer to `uuid`. **Accepted risk, owner to confirm (OD-86); re-check when exceljs publishes a fixed release.**
3. **Not tested:** brute-force/rate limiting of sign-in (Supabase Auth settings), password policy and MFA (Supabase dashboard), email-confirmation settings, Supabase Realtime authorisation with real JWTs, Vercel firewall/deployment protection, CORS on the Supabase project, backups' access control. These need the real project and are listed as open.
4. The earlier exposed Supabase secret key and access token (pasted in chat) must be rotated by the owner. They were never used or stored.

## Not a pass
Nothing here claims production security. F18 is verified at the database/code level only.
