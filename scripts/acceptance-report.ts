/** Builds docs/ACCEPTANCE.md from a real vitest JSON run: `npx vitest run --reporter=json --outputFile=<results.json>` then `npx tsx scripts/acceptance-report.ts <results.json>`.
 *  Each item's status comes only from the tests its locators resolve to in that run: a missing, failed or skipped test can never count as a pass. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ALL_ITEMS, type Item } from '../tests/acceptance/matrix';

const root = join(__dirname, '..'); const file = process.argv[2]; if (!file) { console.error('usage: acceptance-report <vitest-results.json>'); process.exit(2); }
const res = JSON.parse(readFileSync(file, 'utf8')) as { numTotalTests: number; numPassedTests: number; numFailedTests: number; numPendingTests: number; startTime: number; testResults: { name: string; assertionResults: { fullName: string; title: string; status: string }[] }[] };
const byFile = new Map(res.testResults.map((f) => [relative(root, f.name), f.assertionResults]));
interface Out { item: Item; status: string; counts: { pass: number; fail: number; skip: number }; missing: string[]; failed: string[]; evidence: string[] }
const out: Out[] = ALL_ITEMS.map((item) => {
  const counts = { pass: 0, fail: 0, skip: 0 }; const missing: string[] = []; const failed: string[] = []; const evidence: string[] = [];
  for (const l of item.locators) { const hits = (byFile.get(l.file) ?? []).filter((a) => a.fullName.includes(l.match) || a.title.includes(l.match)); if (hits.length === 0) { missing.push(`${l.file}: ${l.match}`); continue; }
    for (const h of hits) { if (h.status === 'passed') counts.pass++; else if (h.status === 'failed') { counts.fail++; failed.push(h.fullName); } else counts.skip++; } evidence.push(`${l.file.replace('tests/', '')} → “${l.match}” (${hits.length} test${hits.length > 1 ? 's' : ''})`); }
  const clean = counts.fail === 0 && counts.skip === 0 && missing.length === 0; const hasTests = counts.pass > 0;
  const status = !clean ? 'FAILED' : item.blocked ? (hasTests ? 'PARTIAL — local evidence only; blocked part unproven' : 'BLOCKED') : hasTests ? 'VERIFIED (local)' : 'UNVERIFIED';
  return { item, status, counts, missing, failed, evidence };
});
const n = (p: string) => out.filter((o) => o.status.startsWith(p)).length;
const lines: string[] = [];
lines.push('# Acceptance results (F01–F20, E01–E13)', '', `Generated from a real run: ${res.numTotalTests} tests, ${res.numPassedTests} passed, ${res.numFailedTests} failed, ${res.numPendingTests} skipped (${new Date(res.startTime).toISOString()}). Environment: local PostgreSQL 16 + Node 22 test runs; **no signed-in browser, no Supabase project, no production deployment** (EA-01).`, '',
  `**Summary:** ${n('VERIFIED')} verified locally · ${n('PARTIAL')} partial (blocked part named) · ${n('BLOCKED')} blocked · ${n('FAILED')} failed · ${n('UNVERIFIED')} unverified. A skipped, missing or failed test is never counted as a pass.`, '',
  '| ID | Item | Status | Environment | Expected | Actual (this run) |', '|---|---|---|---|---|---|');
for (const o of out) lines.push(`| ${o.item.id} | ${o.item.title} | **${o.status}** | ${o.item.env} | ${o.item.expected} | ${o.item.locators.length ? `${o.counts.pass} passed, ${o.counts.fail} failed, ${o.counts.skip} skipped${o.missing.length ? `, ${o.missing.length} locator(s) not found` : ''}` : 'no automated test applies'} |`);
lines.push('', '## Evidence and gaps per item', '');
for (const o of out) { lines.push(`### ${o.item.id} — ${o.item.title}: ${o.status}`, `- Expected: ${o.item.expected}`); for (const e of o.evidence) lines.push(`- Evidence: ${e}`); for (const f of o.failed) lines.push(`- **FAILED:** ${f}`); for (const m of o.missing) lines.push(`- **NOT FOUND:** ${m}`); if (o.item.blocked) lines.push(`- **Not proven:** ${o.item.blocked.reason}`, `- **Needed:** ${o.item.blocked.needs}`); lines.push(''); }
writeFileSync(join(root, 'docs/ACCEPTANCE.md'), lines.join('\n')); console.log(lines.slice(0, 8).join('\n').split('\n').slice(2, 5).join('\n'));
if (n('FAILED') > 0) process.exit(1);
