/* eslint-disable @typescript-eslint/no-require-imports */
/* Layout check for the Warehouse and Delivery analytics sections at phone, tablet and desktop widths, using the production stylesheet.
 * Input: HTML rendered by tests/unit/warehouse-delivery.test.tsx (WD_HTML_OUT=<file>) and the CSS from `npm run build`. Usage: node tests/e2e/wd-layout.cjs <page.html> <outdir> */
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const [html, out] = process.argv.slice(2); if (!html || !out) { console.error('usage: node wd-layout.cjs <html> <outdir>'); process.exit(2); }
const cssDir = path.join(__dirname, '../../.next/static/chunks'); const css = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n');
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body class="bg-gray-50 text-gray-900"><main class="mx-auto max-w-7xl p-3 sm:p-4">${fs.readFileSync(html, 'utf8')}</main></body></html>`;
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch(); let pass = 0, fail = 0; const check = (ok, name, extra = '') => { if (ok) pass++; else { fail++; console.log('FAIL', name, extra); } };
  for (const [w, h, name] of [[360, 740, 'phone-small'], [390, 844, 'phone'], [768, 1024, 'tablet'], [1280, 900, 'desktop']]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } }); const p = await ctx.newPage(); await p.setContent(page); await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
    const m = await p.evaluate(() => {
      const de = document.documentElement; const grid = (id) => [...document.querySelectorAll(`[data-testid=${id}] > article`)]; const cols = (id) => new Set(grid(id).map((c) => Math.round(c.getBoundingClientRect().left))).size; const wh = grid('wh-cards'), del = grid('del-cards'), fin = grid('fin-cards');
      const over = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > de.clientWidth + 1 && !e.closest('.overflow-x-auto'); }).map((e) => e.tagName + '.' + String(e.className).slice(0, 40)).slice(0, 5);
      const small = [...document.querySelectorAll('a, button, select, input')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 24 || r.width < 24) && !e.closest('svg'); }).map((e) => e.tagName + ' ' + (e.textContent || e.name || '').slice(0, 20) + ' ' + Math.round(e.getBoundingClientRect().height));
      const tables = [...document.querySelectorAll('table')].filter((t) => !t.closest('details:not([open])') && !t.closest('.overflow-x-auto')).length;
      return { scrollW: de.scrollWidth, clientW: de.clientWidth, wh: wh.length, del: del.length, fin: fin.length, finCols: cols('fin-cards'), whCols: cols('wh-cards'), delCols: cols('del-cards'), over, small, tables, svgs: [...document.querySelectorAll('svg')].every((s) => s.getBoundingClientRect().width <= de.clientWidth + 1) };
    });
    check(m.scrollW <= m.clientW + 1, `${name}: no horizontal page scroll`, `${m.scrollW} > ${m.clientW}`); check(m.over.length === 0, `${name}: nothing outside the viewport except scrollable tables`, m.over.join(', '));
    const want = w < 768 ? 2 : w < 1280 ? 3 : 4; if (m.wh) { check(m.wh === 7 && m.del === 9, `${name}: 7 warehouse and 9 delivery cards`, `${m.wh}/${m.del}`); check(m.whCols === want && m.delCols === want, `${name}: card columns for width`, `wh=${m.whCols} del=${m.delCols} want=${want}`); } if (m.fin) { check(m.fin === 7, `${name}: 7 finance cards`, String(m.fin)); check(m.finCols === want, `${name}: finance card columns`, `fin=${m.finCols} want=${want}`); } check(m.tables === 0, `${name}: every table sits in a scroll container`, String(m.tables));
    check(m.svgs, `${name}: charts fit`); check(m.small.length === 0, `${name}: controls at least 24px`, m.small.slice(0, 4).join(' | '));
    await p.screenshot({ path: path.join(out, `${name}.png`), fullPage: true }); console.log(name, JSON.stringify({ whCols: m.whCols, delCols: m.delCols, scrollW: m.scrollW, clientW: m.clientW })); await ctx.close();
  }
  await browser.close(); console.log(`warehouse/delivery layout checks: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
