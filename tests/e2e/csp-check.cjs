/* eslint-disable @typescript-eslint/no-require-imports */
/* Loads /login from a running production build (next start -p 3100) and reports the security headers and any CSP violation. Usage: node tests/e2e/csp-check.cjs */
const { chromium } = require('playwright');
(async () => { const b = await chromium.launch(); const p = await b.newPage(); const issues = []; p.on('console', (m) => { if (/Content Security Policy|CSP/i.test(m.text())) issues.push(m.text()); }); p.on('pageerror', (e) => issues.push('pageerror ' + e.message));
  const r = await p.goto('http://localhost:3100/login'); const h = r.headers(); await p.waitForTimeout(1500);
  console.log(JSON.stringify({ status: r.status(), csp: !!h['content-security-policy'], nosniff: h['x-content-type-options'], xfo: h['x-frame-options'], hsts: !!h['strict-transport-security'], hydrated: await p.evaluate(() => document.querySelectorAll('form').length), issues })); await b.close(); })();
