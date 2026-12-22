/* eslint-disable @typescript-eslint/no-require-imports */
// Browser smoke test for the signed-out surface (protected routes, login, keyboard, a11y, mobile).
// Run: npm run build && PORT=3100 npx next start -p 3100 (with the Supabase env set) then: node tests/e2e/auth-smoke.cjs
// Requires the pre-installed Playwright (NODE_PATH) and @axe-core/playwright. NOT part of `npm test` (needs a running server and network to Supabase).
// Limits: it cannot sign in (no test users exist yet), so the signed-in shell, lists and order detail are NOT covered here.
const { chromium } = require('playwright') ;
const AxeBuilder = require('@axe-core/playwright').default;
const BASE = process.env.BASE || 'http://localhost:3100';
const routes = ['/analytics?range=this_week&grain=week&ccy=EGP&compare=previous&reps=3f2504e0-4f89-41d3-9a0c-0305e82c3301','/dashboard','/dashboard/drill?metric=received&segment=orders','/dashboard?range=last_week&compare=previous','/orders','/delivered','/pending','/analytics','/reports','/orders/00000000-0000-4000-8000-000000000000','/admin/users','/admin/settings'];
(async () => {
  const b = await chromium.launch();
  const out = [];
  for (const [name, vp] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1 }); const page = await ctx.newPage();
    for (const r of routes) {
      await page.goto(BASE + r); const u = new URL(page.url());
      out.push([name, 'unauth ' + r, u.pathname === '/login' && u.searchParams.get('next') === r ? 'PASS' : 'FAIL ' + page.url()]);
    }
    // login page
    await page.goto(BASE + '/login');
    await page.waitForLoadState('networkidle'); const h1 = await page.locator('h1').innerText();
    out.push([name, 'login heading', h1 === 'Sales Operations' ? 'PASS' : 'FAIL ' + h1]);
    const noWarn = await page.locator('main [role=alert]').count();
    out.push([name, 'login: no "not configured" warning (env set at runtime)', noWarn === 0 ? 'PASS' : 'FAIL']);
    // keyboard: tab order + visible focus
    await page.keyboard.press('Tab'); const f1 = await page.evaluate(() => document.activeElement?.getAttribute('name'));
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth);
    await page.keyboard.press('Tab'); const f2 = await page.evaluate(() => document.activeElement?.getAttribute('name'));
    await page.keyboard.press('Tab'); const f3 = await page.evaluate(() => document.activeElement?.tagName);
    out.push([name, 'keyboard order email>password>button', (f1==='email'&&f2==='password'&&f3==='BUTTON') ? 'PASS' : `FAIL ${f1},${f2},${f3}`]);
    out.push([name, 'focus visible (outline) on input', /^(solid|auto)/.test(outline) && !/^0px/.test(outline.split(' ')[1]) ? 'PASS ' + outline : 'FAIL ' + outline]);
    // bad login -> generic error from real Supabase auth
    await page.fill('input[name=email]', 'nobody@example.com'); await page.fill('input[name=password]', 'wrong-password-123');
    await page.click('button[type=submit]'); await page.waitForSelector('main p[role=alert]', { timeout: 20000 });
    const msg = await page.locator('main p[role=alert]').innerText();
    out.push([name, 'bad credentials -> generic error', msg === 'Sign-in failed. Check your email and password.' ? 'PASS' : 'FAIL ' + msg]);
    // no horizontal overflow
    const ov = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    out.push([name, 'login: no horizontal overflow', ov ? 'FAIL' : 'PASS']);
    // axe
    for (const p of ['/login', '/forbidden']) {
      await page.goto(BASE + p); const res = await new AxeBuilder({ page }).analyze();
      out.push([name, 'axe ' + p, res.violations.length === 0 ? 'PASS (0 violations)' : 'FAIL ' + res.violations.map(v => v.id + ':' + v.impact).join(',')]);
    }
    if (name === 'mobile') await page.screenshot({ path: (process.env.OUT || '.') + '/login-mobile.png' });
    await ctx.close();
  }
  // API endpoints answer JSON 401 (not a redirect) when signed out, including cross-site POSTs
  for (const [method, path, hdr] of [['GET', '/api/export/orders', {}], ['GET', '/api/export/pending?format=xlsx', {}], ['GET', '/api/export/delivered', {}], ['GET', '/api/export/history?view=events&format=csv', {}], ['GET', '/api/export/history?view=snapshot&s_at=2025-01-01&format=xlsx', {}], ['GET', '/api/export/report?family=sales&format=csv', {}], ['GET', '/api/export/report?family=finance&format=xlsx&part=orders', {}], ['GET', '/api/import/template', {}], ['GET', '/api/import/00000000-0000-4000-8000-000000000000/errors', {}],
    ['POST', '/api/import/preview', { Origin: 'https://evil.example' }], ['POST', '/api/import/validate', { Origin: BASE }], ['POST', '/api/import/commit', { Origin: BASE, 'Content-Type': 'application/json' }]]) {
    const res = await fetch(BASE + path, { method, headers: hdr, body: method === 'POST' ? '{}' : undefined, redirect: 'manual' }); const ct = res.headers.get('content-type') || '';
    out.push(['api', `${method} ${path} signed out`, res.status === 401 && ct.includes('json') ? 'PASS' : `FAIL ${res.status} ${ct}`]);
  }
  await b.close();
  for (const r of out) console.log(r.join(' | '));
  const f = out.filter(r => r[2].startsWith('FAIL')).length; console.log(`TOTAL ${out.length} checks, ${out.length - f} pass, ${f} fail`);
})().catch(e => { console.error(e); process.exit(1); });
