/* eslint-disable @typescript-eslint/no-require-imports */
/* Layout check for the overview dashboard in a real browser (Playwright/Chromium), at phone, tablet and desktop widths, using the production stylesheet.
 * Input: HTML of the dashboard body rendered by tests/unit/dashboard-view.test.tsx (DASH_HTML_OUT=<file>) and the built CSS from `npm run build`.
 * Usage: node tests/e2e/dashboard-layout.cjs <dashboard.html> <outdir>. It signs nothing and talks to no server: it measures what the markup does at each width. */
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const [html, out] = process.argv.slice(2); if (!html || !out) { console.error('usage: node dashboard-layout.cjs <html> <outdir>'); process.exit(2); }
const cssDir = path.join(__dirname, '../../.next/static/chunks'); const css = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n');
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body class="bg-gray-50 text-gray-900"><main class="mx-auto max-w-7xl p-3 sm:p-4">${fs.readFileSync(html, 'utf8')}</main></body></html>`;
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'page.html'), page);
(async () => {
  const browser = await chromium.launch(); let pass = 0, fail = 0; const check = (ok, name, extra = '') => { if (ok) pass++; else { fail++; console.log('FAIL', name, extra); } };
  for (const [w, h, name] of [[360, 740, 'phone-small'], [390, 844, 'phone'], [768, 1024, 'tablet'], [1280, 900, 'desktop']]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 }); const p = await ctx.newPage(); await p.setContent(page); await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
    const m = await p.evaluate(() => {
      const de = document.documentElement; const cards = [...document.querySelectorAll('[data-testid=cards] > article')]; const cols = new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size;
      const over = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > de.clientWidth + 1 && !e.closest('.overflow-x-auto'); }).map((e) => e.tagName + '.' + String(e.className).slice(0, 40)).slice(0, 5);
      const small = [...document.querySelectorAll('a, button, select, input')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 24 || r.width < 24) && !e.closest('table, svg, ul'); }).length;
      return { scrollW: de.scrollWidth, clientW: de.clientWidth, cards: cards.length, cols, over, small, svgs: [...document.querySelectorAll('svg')].every((s) => s.getBoundingClientRect().width <= de.clientWidth) };
    });
    check(m.scrollW <= m.clientW + 1, `${name}: no horizontal page scroll`, `${m.scrollW} > ${m.clientW}`); check(m.over.length === 0, `${name}: nothing outside the viewport except scrollable tables`, m.over.join(', '));
    check(m.cards === 12, `${name}: 12 cards`); check(w < 640 ? m.cols === 2 : w < 1024 ? m.cols === 3 : m.cols === 4, `${name}: card columns for width`, `cols=${m.cols}`); check(m.svgs, `${name}: charts fit`); check(m.small === 0, `${name}: controls at least 24px`, String(m.small));
    await p.screenshot({ path: path.join(out, `${name}.png`), fullPage: true }); console.log(name, JSON.stringify({ cols: m.cols, scrollW: m.scrollW, clientW: m.clientW })); await ctx.close();
  }
  // first screen: with the filters collapsed (the default) the first row of cards must be visible without scrolling on a phone and a laptop
  const def = path.join(path.dirname(html), path.basename(html).replace(/\.html$/, '.default.html'));
  if (fs.existsSync(def)) for (const [w, h] of [[390, 844], [1280, 800]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } }); const p = await ctx.newPage(); await p.setContent(page.replace(/<main[^>]*>[\s\S]*<\/main>/, `<main class="mx-auto max-w-7xl p-3 sm:p-4">${fs.readFileSync(def, 'utf8')}</main>`));
    const top = await p.evaluate(() => { const c = document.querySelector('[data-testid=cards] > article'); const r = c.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    check(top.bottom <= h, `${w}px: first card fully visible on the first screen`, JSON.stringify(top)); console.log(`first screen ${w}x${h}`, JSON.stringify(top)); await ctx.close();
  }
  await browser.close(); console.log(`layout checks: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
