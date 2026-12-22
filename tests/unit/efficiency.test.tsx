import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));

import { buildEfficiency, E_STAGES, EE_STAT_SPECS, MIN_COHORT } from '@/lib/analytics/efficiency';
import { EfficiencyAnalytics } from '@/components/analytics/efficiency-analytics';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { drillLabel } from '@/lib/dashboard/config';
import type { SegmentsPayload } from '@/lib/kpi/engine';
import type { StatsPayload } from '@/lib/analytics/stats';

const NOW = new Date('2026-03-18T10:00:00Z'); const raw = { range: 'this_month' }; const query = parseKpiQuery(raw, NOW); const H = 3600;
const seg = (metric: string, segment: string, n: number) => ({ metric, segment, n, measured: 0, avg_seconds: null, sum_seconds: null });
const P = (rows: SegmentsPayload['segments'], sla = true): SegmentsPayload => ({ segments: rows, sla_configured: sla, mode: 'asof', from: '', to: '' });
const st = (n: number, min: number, avg: number, median: number, max: number) => ({ n, measured: n, min, avg, median, max, sum: avg * n });
/** the worked example: four matched orders, s1 1 h, s2 2 h, s3 1 h, s4 3.75 h, s5 2.5 h, post 4 h, cycle 8 h */
const STATS: StatsPayload = { c1: st(20, 600, 1.2 * H, H, 5 * H), c2: st(18, H, 2 * H, 2 * H, 6 * H), c3: st(16, H, 6 * H, 4 * H, 30 * H), c4: st(14, 600, 3 * H, 2 * H, 20 * H), c5: st(15, 600, 4 * H, 3 * H, 40 * H),
  o1: st(3, 600, H, H, 2 * H), o2: st(2, H, 2 * H, 2 * H, 3 * H), o3: st(4, H, 5 * H, 4 * H, 9 * H), o4: st(1, H, H, H, H), o5: st(2, H, 3 * H, 3 * H, 5 * H),
  k1: st(4, H, H, H, H), k2: st(4, 2 * H, 2 * H, 2 * H, 2 * H), k3: st(4, H, H, H, H), k4: st(4, 2 * H, 3.75 * H, 2.5 * H, 8 * H), k5: st(4, 2 * H, 2.5 * H, 2.5 * H, 3 * H),
  k_cycle: st(4, 6 * H, 8 * H, 7 * H, 12 * H), k_post: st(4, 2 * H, 4 * H, 3 * H, 8 * H), k_post_ver: st(2, 3 * H, 5.5 * H, 5.5 * H, 8 * H), k_post_pay: st(1, 3 * H, 3 * H, 3 * H, 3 * H), k_post_tie: st(1, 2 * H, 2 * H, 2 * H, 2 * H),
  prep_active: st(15, 1.5 * H, 1.5 * H, 1.5 * H, 1.5 * H), prep_lag: st(15, 1800, 1800, 1800, 1800), ready_handover: st(10, 2400, 2 * H, 2 * H, 3 * H), handover_delivery: st(10, 1200, 1200, 1200, 1200) };
const SEG = P([seg('ee_open', 's1', 3), seg('ee_open', 's2', 2), seg('ee_open', 's3', 4), seg('ee_open', 's4', 1), seg('ee_open', 's5', 2), seg('wh_wait', 'missing', 2), seg('avg_verification', 'invalid_pairs', 1), seg('ee_cohort', 'excluded', 2),
  seg('ee_within', 's1', 9), seg('ee_outside', 's1', 1), seg('ee_target', 's1', 2), seg('ee_delayed', 's1', 1)]);
const view = (model = buildEfficiency(SEG, STATS)) => ({ model, query, raw });
const links = (h: string) => [...h.matchAll(/href="(\/dashboard\/drill\?[^"]+)"/g)].map((m) => Object.fromEntries(new URLSearchParams(m[1].replace(/&amp;/g, '&').split('?')[1])));
const hasLink = (h: string, want: Record<string, string>) => links(h).some((l) => Object.entries(want).every(([k, v]) => l[k] === v));

describe('efficiency model', () => {
  const m = buildEfficiency(SEG, STATS);
  it('five stages in order, with kinds that claim only what events support', () => {
    expect(E_STAGES.map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4', 's5']); expect(E_STAGES.map((s) => s.kind)).toEqual(['waiting', 'mixed', 'waiting', 'waiting', 'waiting']); expect(E_STAGES.filter((s) => s.overlap).map((s) => s.id)).toEqual(['s4', 's5']);
    expect(EE_STAT_SPECS.length).toBeLessThanOrEqual(30); expect(new Set(EE_STAT_SPECS.map((s) => s.key)).size).toBe(EE_STAT_SPECS.length);
  });
  it('per stage: completed n and min/mean/max, pending count with age, left-out pairs, share of the cycle on the matched cohort', () => {
    const [s1, , , s4] = m.stages; expect([s1.completed.n, s1.completed.min, s1.completed.avg, s1.completed.max]).toEqual([20, '10m', '1h 12m', '5h 0m']); expect(s1.pending).toEqual({ n: 3, meanAge: '1h 0m', oldest: '2h 0m' });
    expect(s1.excluded.map((e) => [e.label, e.n])).toEqual([['a time is missing', 2]]); expect(s4.excluded.map((e) => [e.label, e.n])).toEqual([['out of order', 1]]); expect([s1.shareOfCycle, s4.shareOfCycle]).toEqual([12.5, 46.875]);
  });
  it('% within target and delayed come from the target recorded at stage entry; stages without a target are Unavailable, not zero', () => {
    const [s1, s2] = m.stages; expect(s1.target).toMatchObject({ available: true, within: 9, outside: 1, pctWithin: 90, delayed: 1, withTargetOpen: 2 }); expect(s2.target).toMatchObject({ available: false, pctWithin: null, delayed: null }); expect(m.slaAny).toBe(true);
  });
  it('mean wait separates waiting from active only where events exist, and says so otherwise', () => {
    expect(m.stages[0].meanWait.text).toBe('1h 12m'); expect(m.stages[1].meanWait.text).toBe('30m'); expect(m.stages[1].meanWait.note).toContain('active work'); expect(m.stages[2].meanWait.note).toContain('ready → handover');
    const noSplit = buildEfficiency(SEG, { ...STATS, prep_lag: { n: 0, measured: 0, min: null, avg: null, median: null, max: null, sum: null }, ready_handover: { n: 0, measured: 0, min: null, avg: null, median: null, max: null, sum: null } }); expect(noSplit.stages[1].meanWait.text).toBe('N/A'); expect(noSplit.stages[1].meanWait.note).toContain('not separable'); expect(noSplit.stages[2].meanWait.note).toContain('no handover events');
  });
  it('the longest stage is named from the matched cohort; ties are reported as ties; the critical path is separate', () => {
    expect(m.longest).toEqual({ labels: ['Delivery → verification'], tie: false, text: '3h 45m' }); expect(m.longestPath!.labels[0]).toContain('Delivery → completion');
    const tied = buildEfficiency(SEG, { ...STATS, k2: st(4, 2 * H, 3.75 * H, 3 * H, 5 * H) }); expect(tied.longest!.tie).toBe(true); expect(tied.longest!.labels).toEqual(['Start → ready', 'Delivery → verification']);
  });
  it('attribution is additive (100 %) while the elapsed shares of the two confirmations are not', () => { expect(m.attribution.map((a) => a.share)).toEqual([12.5, 25, 12.5, 34.375, 9.375, 6.25]); expect(m.attributionSum).toBeCloseTo(100, 9); expect((m.stages[3].shareOfCycle ?? 0) + (m.stages[4].shareOfCycle ?? 0)).toBeGreaterThan(50); });
  it('sample sizes are disclosed and low evidence is flagged; no completed chain means no longest stage', () => {
    expect([m.cohortN, m.cohortExcluded, m.lowEvidence]).toEqual([4, 2, 4 < MIN_COHORT]); const none = buildEfficiency(P([]), {}); expect(none.longest).toBeNull(); expect(none.cohortN).toBe(0); expect(none.lowEvidence).toBe(false); expect(none.stages[0].completed.avg).toBe('N/A'); expect(none.stages[0].shareOfCycle).toBeNull();
  });
  it('a failed query is flagged', () => { expect(buildEfficiency(null, null).failed).toBe(true); });
});

describe('efficiency view', () => {
  it('headline, overlap warning, five-stage table, charts and the delivery → completion card', () => {
    const h = renderToStaticMarkup(<EfficiencyAnalytics d={view()} />);
    for (const t of ['Longest stage (matched cohort', 'Delivery → verification', 'Matched cohort:', 'Low evidence', 'Verification and payment overlap', 'not additive', 'Stage analysis', 'Completed (n)', 'Min · mean · max', 'Pending now', 'Delayed', 'Within target', 'Mean wait', 'Share of cycle (matched)', 'Stage duration (matched cohort)', 'Stage duration (all valid pairs)', 'Where the cycle goes (additive)', 'Delivery → completion', 'the longer of the two', 'longest']) expect(h, t).toContain(t);
    expect((h.match(/<article/g) ?? []).length).toBe(5); expect(h).toContain('data-testid="stage-analysis"'); expect(h).toContain('elapsed — not additive'); expect(h).toContain('Unavailable'); expect(h).toContain('Shares add up to 100.0%');
  });
  it('every figure and bar opens its orders', () => {
    const h = renderToStaticMarkup(<EfficiencyAnalytics d={view()} />);
    for (const want of [{ metric: 'wh_wait', segment: 'valid_pairs' }, { metric: 'ee_open', segment: 's4' }, { metric: 'ee_delayed', segment: 's1' }, { metric: 'ee_within', segment: 's1' }, { metric: 'ee_outside', segment: 's1' }, { metric: 'ee_cohort', segment: 'excluded' }, { metric: 'ee_cohort', segment: 's5' }, { metric: 'ee_cohort', segment: 'post_ver' }, { metric: 'avg_verification', segment: 'invalid_pairs' }, { metric: 'wh_wait', segment: 'missing' }]) expect(hasLink(h, { ...want, src: 'analytics' }), JSON.stringify(want)).toBe(true);
  });
  it('failed and empty states', () => {
    expect(renderToStaticMarkup(<EfficiencyAnalytics d={view(buildEfficiency(null, null))} />)).toContain('could not be calculated'); const e = renderToStaticMarkup(<EfficiencyAnalytics d={view(buildEfficiency(P([]), {}))} />); expect(e).toContain('No order completed the whole chain'); expect(e).toContain('N/A');
  });
  it('drill labels exist for every efficiency set', () => { for (const k of ['ee_cohort|orders', 'ee_cohort|excluded', 'ee_cohort|post_ver', 'ee_open|s4', 'ee_delayed|s2', 'ee_within|s3', 'ee_outside|s5']) { const [a, b] = k.split('|'); expect(drillLabel(a, b)).not.toContain('/'); } });
  it('optionally writes the HTML for the browser layout check', () => { if (process.env.EE_HTML_OUT) writeFileSync(process.env.EE_HTML_OUT, renderToStaticMarkup(<div data-testid="ee-wrap"><EfficiencyAnalytics d={view()} /></div>)); expect(true).toBe(true); });
});
