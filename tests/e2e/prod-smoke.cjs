/* eslint-disable @typescript-eslint/no-require-imports */
// Production smoke test. Usage:  BASE=https://<production-url> node tests/e2e/prod-smoke.cjs
// Part 1 (always): signed-out checks over plain HTTPS - headers, redirects, unauthenticated API refusals, static assets, no secrets in the page.
// Part 2 (only if SMOKE_EMAIL and SMOKE_PASSWORD are set in YOUR shell - never paste them anywhere else): signs in with a real test user in a browser, loads the main pages, signs out.
// Behind an HTTPS proxy (e.g. the cloud agent): run with NODE_USE_ENV_PROXY=1 and NODE_EXTRA_CA_CERTS=<proxy CA bundle> so Node's fetch uses it.
// Exit code 0 only if every executed check passed. A skipped part is reported as SKIPPED, never as a pass. Output contains no cookies, tokens or credentials.
const BASE = (process.env.BASE || '').replace(/\/$/, '');
if (!/^https?:\/\//.test(BASE)) { console.error('Set BASE to the full URL, e.g. BASE=https://example.vercel.app'); process.exit(2); }
const out = []; const rec = (name, ok, detail = '') => { out.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const get = (p, o = {}) => fetch(BASE + p, { redirect: 'manual', ...o });
(async () => {
  const isHttps = BASE.startsWith('https://');
  const r = await get('/login'); const html = await r.text(); const h = (k) => r.headers.get(k) || '';
  rec('GET /login answers 200', r.status === 200, `status ${r.status}`);
  rec('CSP present with frame-ancestors none and object-src none', /frame-ancestors 'none'/.test(h('content-security-policy')) && /object-src 'none'/.test(h('content-security-policy')));
  rec('nosniff, X-Frame-Options DENY, referrer policy', h('x-content-type-options') === 'nosniff' && h('x-frame-options') === 'DENY' && !!h('referrer-policy'));
  if (isHttps) rec('HSTS present', /max-age=\d{7,}/.test(h('strict-transport-security')));
  rec('login page names the app and has a form', /Sales Operations/.test(html) && /<form/.test(html));
  rec('no service-role key, JWT or secret-shaped string in the page', !/sb_secret_|service_role|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\./.test(html));
  for (const p of ['/', '/orders', '/dashboard', '/analytics', '/reports', '/admin/users']) { const x = await get(p); const loc = x.headers.get('location') || ''; rec(`signed-out ${p} redirects to /login`, [301, 302, 303, 307, 308].includes(x.status) && /\/login/.test(loc), `status ${x.status}`); }
  for (const p of ['/api/export/orders', '/api/export/history', '/api/export/finance']) { const x = await get(p); rec(`signed-out GET ${p} is refused`, x.status === 401 || x.status === 403 || ([307, 308, 302, 303].includes(x.status) && /\/login/.test(x.headers.get('location') || '')), `status ${x.status}`); }
  const post = await get('/api/import/validate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); rec('signed-out POST /api/import/validate is refused', [401, 403].includes(post.status) || ([307, 308, 302, 303].includes(post.status)), `status ${post.status}`);
  const nf = await get('/definitely-not-a-page'); const nft = await nf.text(); rec('signed-out unknown route is 404 or sent to /login, with no stack trace', (nf.status === 404 || ([302, 303, 307, 308].includes(nf.status) && /\/login/.test(nf.headers.get('location') || ''))) && !/\bat\s+\S+\s+\(.*:\d+:\d+\)/.test(nft), `status ${nf.status}`);
  const assets = [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1]).slice(0, 6); let assetsOk = assets.length > 0;
  for (const a of assets) { const x = await get(a); if (x.status !== 200) assetsOk = false; } rec('static assets referenced by /login load', assetsOk, `${assets.length} checked`);

  const email = process.env.SMOKE_EMAIL, password = process.env.SMOKE_PASSWORD;
  if (!email || !password) { console.log('SKIPPED  signed-in checks (SMOKE_EMAIL / SMOKE_PASSWORD not set). The production URL is NOT fully verified without them.'); }
  else {
    const { chromium } = require('playwright'); const b = await chromium.launch(); const ctx = await b.newContext(); const page = await ctx.newPage(); const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 120)); }); page.on('pageerror', (e) => errors.push(String(e).slice(0, 120)));
    await page.goto(BASE + '/login'); await page.fill('input[type=email]', email); await page.fill('input[type=password]', password); await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => null), page.click('button[type=submit]')]);
    rec('sign-in leaves /login', !new URL(page.url()).pathname.startsWith('/login'), new URL(page.url()).pathname);
    for (const p of ['/dashboard', '/orders', '/analytics', '/reports']) { const resp = await page.goto(BASE + p); rec(`signed-in ${p} loads`, !!resp && resp.status() < 400 && !new URL(page.url()).pathname.startsWith('/login'), `status ${resp && resp.status()}`); }
    rec('no console or page errors while signed in', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.getByRole('button', { name: /account menu/i }).first().click().catch(() => null); const so = page.getByRole('menuitem', { name: /sign out|log out/i }); if (await so.count()) { await so.first().click(); await page.waitForURL(/\/login/, { timeout: 15000 }).catch(() => null); rec('sign-out returns to /login', /\/login/.test(page.url())); await page.goto(BASE + '/orders'); rec('after sign-out /orders redirects to /login', /\/login/.test(page.url())); } else rec('sign-out control found', false);
    await b.close();
  }
  const failed = out.filter((x) => !x.ok).length; console.log(`\n${out.length - failed} passed, ${failed} failed${email && password ? '' : ', signed-in part SKIPPED'}`); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('smoke aborted:', String(e).slice(0, 200)); process.exit(1); });
