import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));

import { buildBottlenecks, topOf, trendOf, bnStatSpecs, MIN_EVIDENCE, BN_STAGES, type Dept, type Baseline } from '@/lib/analytics/bottlenecks';
import { BottleneckAnalytics } from '@/components/analytics/bottleneck-analytics';
import { validDrill, drillHref } from '@/lib/dashboard/links';
import { drillLabel } from '@/lib/dashboard/config';
import { parseKpiQuery } from '@/lib/kpi/filters';
import type { SegmentsPayload } from '@/lib/kpi/engine';
import type { StatsPayload } from '@/lib/analytics/stats';

const NOW = new Date('2026-03-18T10:00:00Z'); const raw = { range: 'this_month' }; const query = parseKpiQuery(raw, NOW); const H = 3600, D = 86400;
const DEPTS: Dept[] = [{ code: 'warehouse', name: 'Warehouse' }, { code: 'finance', name: 'Finance' }, { code: 'sales-ops2', name: 'Sales Operations' }];
const seg = (metric: string, segment: string, n: number) => ({ metric, segment, n, measured: 0, avg_seconds: null, sum_seconds: null });
const P = (rows: SegmentsPayload['segments'], sla = true): SegmentsPayload => ({ segments: rows, sla_configured: sla, mode: 'asof', from: '', to: '' });
const st = (n: number, avg: number, max = avg * 2) => ({ n, measured: n, min: avg / 2, avg, median: avg, max, sum: avg * n });
const CUR = P([seg('bn_delayed', 'orders', 18), seg('bn_delayed', 'stage:s2', 7), seg('bn_delayed', 'stage:s3', 7), seg('bn_delayed', 'stage:s1', 3), seg('bn_delayed', 'stage:s5', 2), seg('bn_delayed', 'dept:warehouse', 9), seg('bn_delayed', 'dept:finance', 9), seg('bn_delayed', 'dept:sales-ops2', 3), seg('bn_delayed', 'dept:unassigned', 2),
  seg('bn_delayed', 'cell:warehouse:s2', 6), seg('bn_delayed', 'cell:warehouse:s3', 3), seg('bn_delayed', 'cell:finance:s3', 4), seg('bn_delayed', 'cell:finance:s5', 2), seg('bn_delayed', 'cell:finance:s2', 1), seg('bn_onset', 'orders', 14), seg('bn_onset', 'dept:warehouse', 9), seg('bn_onset', 'dept:finance', 6), seg('bn_onset', 'dept:sales-ops2', 1),
  seg('bn_repeat', 'repeat', 3), seg('bn_repeat', 'episodes_2', 2), seg('bn_repeat', 'episodes_3plus', 1), seg('bo_outlier', 's3', 2), seg('delayed', 'past_deadline', 11), seg('on_time_delivery', 'late', 6), seg('ops', 'delivered_unverified', 5), seg('ops', 'delivered_awaiting_payment', 8)]);
const PREV = P([seg('bn_onset', 'orders', 9), seg('bn_onset', 'dept:warehouse', 4), seg('bn_onset', 'dept:finance', 5), seg('bn_onset', 'dept:sales-ops2', 1)]);
const STATS: StatsPayload = { delay: st(18, 2 * D, 20 * D), st_s1: st(3, D), st_s2: st(7, 3 * D), st_s3: st(7, 2 * D), st_s5: st(2, D), dp_warehouse: st(9, 2.5 * D), dp_finance: st(9, 2 * D), 'dp_sales-ops2': st(3, D), pr_warehouse: st(12, 3 * H), pr_finance: st(6, 3 * H), 'pr_sales-ops2': st(4, 9 * H), open_s4: st(5, 6 * H), open_s5: st(8, 10 * H) };
const BASE: Baseline[] = [{ stage: 's1', n: 40, q1: H, median: 2 * H, q3: 3 * H, fence: 6 * H, enough: true }, { stage: 's2', n: 12, q1: 2 * H, median: 3 * H, q3: 4 * H, fence: 7 * H, enough: true }, { stage: 's3', n: 22, q1: 3 * H, median: 5 * H, q3: 9 * H, fence: 18 * H, enough: true }, { stage: 's4', n: 4, q1: H, median: H, q3: 2 * H, fence: 3.5 * H, enough: false }];
const view = (model = buildBottlenecks(CUR, PREV, STATS, null, BASE, DEPTS)) => ({ model, series: { axes: { day: ['2026-03-01', '2026-03-02'] }, rows: [{ key: 'onset', bucket: '2026-03-01', segment: 'orders', n: 3 }, { key: 'onset_dept', bucket: '2026-03-01', segment: 'dept:warehouse', n: 2 }, { key: 'onset_dept', bucket: '2026-03-02', segment: 'dept:finance', n: 1 }] }, query, prevLabel: '01 Feb 2026 – 28 Feb 2026', raw, grain: 'day' as const });
const links = (h: string) => [...h.matchAll(/href="(\/dashboard\/drill\?[^"]+)"/g)].map((m) => Object.fromEntries(new URLSearchParams(m[1].replace(/&amp;/g, '&').split('?')[1])));
const hasLink = (h: string, want: Record<string, string>) => links(h).some((l) => Object.entries(want).every(([k, v]) => l[k] === v));

describe('ranking rules', () => {
  const fmt = (v: number) => String(v);
  it('names the largest group that has enough evidence; a tie names every tied group; ties are never broken silently', () => {
    expect(topOf([{ label: 'A', value: 9, n: 9 }, { label: 'B', value: 7, n: 7 }], fmt).top).toMatchObject({ labels: ['A'], tie: false }); expect(topOf([{ label: 'A', value: 9, n: 9 }, { label: 'B', value: 9, n: 9 }, { label: 'C', value: 4, n: 4 }], fmt).top).toMatchObject({ labels: ['A', 'B'], tie: true });
  });
  it('groups below the minimum are listed as such and can never win — even with the largest value', () => {
    const r = topOf([{ label: 'Small', value: 99, n: MIN_EVIDENCE - 1 }, { label: 'Big', value: 3, n: 8 }], fmt); expect(r.top!.labels).toEqual(['Big']); expect(r.insufficient).toEqual([{ label: 'Small', n: MIN_EVIDENCE - 1 }]);
    expect(topOf([{ label: 'X', value: 5, n: 2 }, { label: 'Y', value: 1, n: 1 }], fmt).top).toBeNull(); expect(topOf([], fmt).top).toBeNull(); expect(topOf([{ label: 'N', value: null, n: 9 }], fmt).top).toBeNull();
  });
});
describe('"increasing" rule: enough evidence AND a real rise AND a proportional rise', () => {
  it.each([[5, 0, 'increasing'], [4, 0, 'insufficient'], [4, 4, 'insufficient'], [6, 5, 'no_clear_increase'], [10, 5, 'increasing'], [5, 2, 'increasing'], [8, 7, 'no_clear_increase'], [12, 10, 'no_clear_increase'], [13, 10, 'increasing'], [13, 11, 'no_clear_increase'], [12, 9, 'increasing'], [20, 18, 'no_clear_increase'], [3, 9, 'no_clear_increase'], [2, 3, 'insufficient']])('now %i vs before %i → %s', (cur, prev, flag) => { expect(trendOf(cur, prev).flag).toBe(flag); });
  it('reports the change and a percentage only when there is a base', () => { expect(trendOf(9, 4)).toMatchObject({ change: 5, pct: 125 }); expect(trendOf(5, 0).pct).toBeNull(); });
});
describe('model', () => {
  const m = buildBottlenecks(CUR, PREV, STATS, null, BASE, DEPTS);
  it('named findings use only groups with enough evidence, and ties are reported as ties', () => {
    expect(m.mostDelayedDept.top).toMatchObject({ tie: true, value: 9 }); expect([...m.mostDelayedDept.top!.labels].sort()).toEqual(['Finance', 'Warehouse']);                                     // 9 and 9: both named
    expect(m.mostDelayedDept.insufficient.map((i) => i.label).sort()).toEqual(['Not recorded', 'Sales Operations']);                           // 2 and 3: below the minimum
    expect(m.longestProcessingDept.top).toMatchObject({ tie: true }); expect([...m.longestProcessingDept.top!.labels].sort()).toEqual(['Finance', 'Warehouse']);                                          // Sales Operations averages 9 h but on only 4 preparations: not ranked
    expect(m.longestProcessingDept.insufficient).toEqual([{ label: 'Sales Operations', n: 4 }]); expect(m.greatestDelayStage.byTotal.top!.labels).toEqual(['Being prepared']); expect(m.greatestDelayStage.byMean.top!.labels).toEqual(['Being prepared']);
  });
  it('stage rows carry their own counts; stages with fewer than the minimum are marked and not named', () => { expect(m.stages.find((s) => s.id === 's1')).toMatchObject({ n: 3, enough: false }); expect(m.stages.find((s) => s.id === 's2')).toMatchObject({ n: 7, enough: true }); });
  it('top bottlenecks are department × stage cells with enough orders, largest first', () => { expect(m.topCells.map((c) => [c.dept.name, c.stageId, c.n])).toEqual([['Warehouse', 's2', 6]]); });
  it('department rows compare with the previous window and flag only on the rule', () => {
    const w = m.depts.find((d) => d.dept.code === 'warehouse')!, f = m.depts.find((d) => d.dept.code === 'finance')!, s = m.depts.find((d) => d.dept.code === 'sales-ops2')!;
    expect([w.onsetCur, w.onsetPrev, w.trend.flag]).toEqual([9, 4, 'increasing']); expect([f.trend.flag, s.trend.flag]).toEqual(['no_clear_increase', 'insufficient']);
  });
  it('outliers are judged only where the baseline has at least 10 completed durations', () => { expect(m.outliers.map((o) => [o.stage, o.enough, o.flagged])).toEqual([['s1', true, 0], ['s2', true, 0], ['s3', true, 2], ['s4', false, 0], ['s5', false, 0]]); });
  it('repeated delays, exceeded dates and awaiting counts come straight from the sets', () => { expect(m.repeat).toEqual({ total: 3, two: 2, threePlus: 1 }); expect(m.exceeded).toEqual({ overdueNow: 11, deliveredLate: 6, onsets: 14, onsetsPrev: 9 }); expect([m.awaiting.verification, m.awaiting.payment]).toEqual([5, 8]); expect(m.awaiting.verificationAge).toContain('oldest 12h'); });
  it('sparse data: fewer than the minimum delayed orders names nothing and explains why', () => {
    const few = buildBottlenecks(P([seg('bn_delayed', 'orders', 3), seg('bn_delayed', 'dept:warehouse', 3), seg('bn_delayed', 'stage:s2', 3)]), P([]), { delay: st(3, D) }, null, [], DEPTS); expect(few.mostDelayedDept.top).toBeNull(); expect(few.emptyState).toContain('fewer than 5'); expect(few.topCells).toEqual([]);
  });
  it('none delayed is a true zero with its own explanation; a failed query is flagged and not zero', () => { expect(buildBottlenecks(P([]), P([]), {}, null, [], DEPTS).emptyState).toContain('true zero'); const f = buildBottlenecks(null, null, null, null, null, DEPTS); expect(f.failed).toBe(true); expect(f.emptyState).toBeNull(); });
  it('stat specs stay within the database limit even with many departments', () => { expect(bnStatSpecs(DEPTS).length).toBeLessThanOrEqual(30); expect(bnStatSpecs(Array.from({ length: 6 }, (_, i) => ({ code: `d${i}`, name: `D${i}` }))).length).toBeLessThanOrEqual(30); });
});
describe('view', () => {
  it('findings, matrix, stage table, trend table, outliers, method — and every number opens its orders', () => {
    const h = renderToStaticMarkup(<BottleneckAnalytics d={view()} />);
    for (const t of ['Delayed orders now', 'Department with the most delayed orders', 'Department with the longest average processing', 'Stage causing the greatest delay', 'Departments with increasing delays', 'Repeated delays', 'Top bottlenecks', 'Delays by department and process stage', 'Delays by stage', 'Delayed orders by age', 'new delays', 'New delays by department over time', 'Are any department’s delays increasing?', 'Past expected date, still open', 'Delivered after the expected date', 'Delivered, awaiting verification', 'Delivered, awaiting payment', 'Unusually long waits', 'Tukey', 'a tie between 2']) expect(h, t).toContain(t);
    for (const want of [{ metric: 'bn_delayed', segment: 'orders' }, { metric: 'bn_delayed', segment: 'cell:warehouse:s2' }, { metric: 'bn_delayed', segment: 'stage:s3' }, { metric: 'bn_delayed', segment: 'dept:sales-ops2' }, { metric: 'bn_onset', segment: 'dept:warehouse' }, { metric: 'bn_repeat', segment: 'episodes_3plus' }, { metric: 'bo_outlier', segment: 's3' }, { metric: 'ops', segment: 'delivered_awaiting_payment' }, { metric: 'delayed', segment: 'past_deadline' }]) expect(hasLink(h, { ...want, src: 'analytics' }), JSON.stringify(want)).toBe(true);
    expect(h).toContain('Not judged: only 4 completed'); expect(h).toContain('Increasing'); expect(h).toContain('Not enough evidence'); expect(h).toContain('No clear increase');
  });
  it('says where delays sit, not who is at fault; no forecast language', () => { const h = renderToStaticMarkup(<BottleneckAnalytics d={view()} />); expect(h).toContain('not who is at fault'); for (const w of ['blame', 'worst', 'forecast to', 'will be late', 'predict']) expect(h.toLowerCase()).not.toContain(w); expect(h).toContain('no forecast is made'); });
  it('empty and failed states are explained', () => { expect(renderToStaticMarkup(<BottleneckAnalytics d={view(buildBottlenecks(P([]), P([]), {}, null, [], DEPTS))} />)).toContain('true zero'); expect(renderToStaticMarkup(<BottleneckAnalytics d={view(buildBottlenecks(null, null, null, null, null, DEPTS))} />)).toContain('could not be calculated'); });
  it('delay-age bins link with value windows', () => { const h = renderToStaticMarkup(<BottleneckAnalytics d={view(buildBottlenecks(CUR, PREV, STATS, { delay: { bins: [0, 86400, 259200, 604800, 1209600, 2592000].map((f, i, a) => ({ from: f, to: a[i + 1] ?? null, n: i === 2 ? 4 : 0 })), below: 0, without_value: 0, total: 4 } }, BASE, DEPTS))} />); expect(hasLink(h, { metric: 'bn_delayed', segment: 'orders', vf: '259200', vt: '604800' })).toBe(true); });
  it('optionally writes the HTML for the browser layout check', () => { if (process.env.BN_HTML_OUT) writeFileSync(process.env.BN_HTML_OUT, renderToStaticMarkup(<div data-testid="bn-wrap"><BottleneckAnalytics d={view()} /></div>)); expect(true).toBe(true); });
});
describe('drill links and labels for every bottleneck set', () => {
  it('segments with digits, hyphens and department codes are accepted; injection-shaped values are not', () => {
    for (const [m, s] of [['ee_open', 's4'], ['bn_delayed', 'cell:sales-ops2:s5'], ['bn_delayed', 'dept:unassigned'], ['bo_outlier', 's3'], ['wh_open', 'awaiting_start'], ['bn_dur', 'dur:s2:warehouse']]) expect(validDrill(m, s), `${m}/${s}`).toBe(true);
    for (const [m, s] of [['received; drop table orders', 'orders'], ['Received', 'orders'], ['received', ''], ['received', "a'b"], ['received', 'a b'], ['received', 'x'.repeat(200)], ['1abc', 'orders']]) expect(validDrill(m, s), `${m}/${s}`).toBe(false);
  });
  it('every stage and department produces a readable label', () => { for (const s of BN_STAGES) { expect(drillLabel('bn_delayed', `stage:${s.id}`)).not.toContain('/'); expect(drillLabel('bn_delayed', `cell:warehouse:${s.id}`, { warehouse: 'Warehouse' })).toContain('Warehouse'); } expect(drillLabel('bn_onset', 'dept:finance', { finance: 'Finance' })).toBe('Went past the expected date — Finance'); expect(drillLabel('bo_outlier', 's4')).toContain('verification'); expect(drillHref(raw, 'bn_delayed', 'cell:finance:s3', { src: 'analytics' })).toContain('cell%3Afinance%3As3'); });
});
