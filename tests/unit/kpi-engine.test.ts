import { describe, it, expect } from 'vitest';
import { buildMetric, buildMetrics, type SegmentsPayload, type SegmentRow } from '../../src/lib/kpi/engine';
import { compareValues, verdictFor } from '../../src/lib/kpi/compare';
import { METRICS, METRIC_BY_ID } from '../../src/lib/kpi/dictionary';
import { resolvePeriod, previousPeriod } from '../../src/lib/kpi/periods';
import { parseKpiQuery, rpcFilters } from '../../src/lib/kpi/filters';

const seg = (metric: string, segment: string, n: number, avg: number | null = null, measured = avg === null ? 0 : n): SegmentRow => ({ metric, segment, n, measured, avg_seconds: avg, sum_seconds: avg === null ? null : avg * n });
const pl = (rows: SegmentRow[], sla = true): SegmentsPayload => ({ segments: rows, sla_configured: sla, mode: 'asof', from: '', to: '' });
const m = (id: string, p: SegmentsPayload | null) => buildMetric(METRIC_BY_ID.get(id)!, p);
const NOW = new Date('2026-03-18T10:00:00Z');   // a Wednesday

describe('dictionary', () => {
  it('documents every metric completely and uses unique ids', () => {
    expect(new Set(METRICS.map((x) => x.id)).size).toBe(METRICS.length);
    for (const d of METRICS) { for (const f of ['grain', 'population', 'numerator', 'denominator', 'exclusions', 'timestamp', 'mode'] as const) expect(d[f].length, `${d.id}.${f}`).toBeGreaterThanOrEqual(1); expect(d.segments.some((s) => s.key === d.drillDefault), d.id).toBe(true); }
  });
});

describe('engine: zero vs N/A vs unavailable', () => {
  it('a count of nothing is a real zero', () => expect(m('received', pl([]))).toMatchObject({ state: 'value', value: 0 }));
  it('a ratio with no denominator is N/A, never 0%', () => expect(m('delivery_completion', pl([]))).toMatchObject({ state: 'na', value: null, reason: 'zero_denominator' }));
  it('a ratio computes from the same cohort on both sides', () => expect(m('delivery_completion', pl([seg('delivery_completion', 'numerator', 3), seg('delivery_completion', 'denominator', 4)]))).toMatchObject({ value: 75, numerator: 3, denominator: 4 }));
  it('0 of N is 0 %, not N/A', () => expect(m('payment_confirmation', pl([seg('payment_confirmation', 'denominator', 5)]))).toMatchObject({ state: 'value', value: 0 }));
  it('a mean without valid pairs is N/A; with valid pairs it is the database mean', () => {
    expect(m('avg_preparation', pl([seg('avg_preparation', 'missing', 2)]))).toMatchObject({ state: 'na', reason: 'no_valid_pairs' });
    expect(m('avg_preparation', pl([seg('avg_preparation', 'valid_pairs', 4, 7200), seg('avg_preparation', 'missing', 1)]))).toMatchObject({ state: 'value', value: 7200, contributing: 4 });
  });
  it('more than half invalid pairs is N/A (unreliable); exactly half is still reported', () => {
    expect(m('avg_delivery', pl([seg('avg_delivery', 'valid_pairs', 1, 100), seg('avg_delivery', 'invalid_pairs', 2)]))).toMatchObject({ state: 'na', reason: 'unreliable' });
    expect(m('avg_delivery', pl([seg('avg_delivery', 'valid_pairs', 2, 100), seg('avg_delivery', 'invalid_pairs', 2)]))).toMatchObject({ state: 'value', value: 100 });
  });
  it('processing time without full evidence is N/A with its own reason', () => expect(m('avg_processing', pl([seg('avg_processing', 'insufficient_evidence', 3)]))).toMatchObject({ state: 'na', reason: 'insufficient_evidence' }));
  it('no payload (query failed) is unavailable, not zero', () => { for (const d of METRICS) expect(m(d.id, null)).toMatchObject({ state: 'unavailable', value: null }); });
  it('delayed/completed-late without SLA targets say so and mark the SLA part unavailable', () => {
    const r = m('delayed', pl([seg('delayed', 'orders', 2), seg('delayed', 'past_deadline', 2), seg('delayed', 'sla_breach', 0)], false));
    expect(r.value).toBe(2); expect(r.parts.find((p) => p.key === 'sla_breach')).toMatchObject({ state: 'unavailable', n: null }); expect(r.notes.join(' ')).toMatch(/No SLA targets/);
    expect(m('delayed', pl([seg('delayed', 'sla_breach', 1), seg('delayed', 'orders', 1)], true)).parts.find((p) => p.key === 'sla_breach')).toMatchObject({ state: 'value', n: 1 });
  });
  it('on-time notes the deliveries without a deadline', () => expect(m('on_time_delivery', pl([seg('on_time_delivery', 'numerator', 1), seg('on_time_delivery', 'denominator', 2), seg('on_time_delivery', 'excluded_no_deadline', 3)])).notes.join(' ')).toMatch(/3 deliveries/));
  it('buildMetrics covers the whole dictionary in order', () => expect(buildMetrics(pl([])).map((x) => x.id)).toEqual(METRICS.map((x) => x.id)));
});

describe('comparison', () => {
  const v = (id: string, value: number | null, state: 'value' | 'na' = 'value') => ({ ...m('received', pl([])), id, value, state, direction: METRIC_BY_ID.get(id)!.direction });
  it('absolute and percentage change', () => expect(compareValues(v('delivered', 15), v('delivered', 10))).toMatchObject({ abs: 5, pct: 50, pctState: 'value', verdict: 'favorable' }));
  it('direction decides favourable: lower-is-better metric going down is favourable, up is not', () => {
    expect(compareValues(v('delayed', 3), v('delayed', 5)).verdict).toBe('favorable'); expect(compareValues(v('delayed', 6), v('delayed', 5)).verdict).toBe('unfavorable');
    expect(compareValues(v('received', 6), v('received', 5)).verdict).toBe('neutral'); expect(verdictFor(-1, 'higher')).toBe('unfavorable');
  });
  it('a zero base has no percentage but is still compared', () => expect(compareValues(v('delivered', 4), v('delivered', 0))).toMatchObject({ abs: 4, pct: null, pctState: 'zero_base', verdict: 'favorable' }));
  it('unchanged, and zero to zero', () => { expect(compareValues(v('delivered', 5), v('delivered', 5))).toMatchObject({ abs: 0, pct: 0, verdict: 'unchanged' }); expect(compareValues(v('delivered', 0), v('delivered', 0))).toMatchObject({ abs: 0, pct: null, pctState: 'na', verdict: 'unchanged' }); });
  it('N/A on either side cannot be compared', () => expect(compareValues(v('delivered', null, 'na'), v('delivered', 3))).toMatchObject({ abs: null, verdict: 'na' }));
  it('percentage points for % metrics (80 % vs 60 %)', () => expect(compareValues(v('delivery_completion', 80), v('delivery_completion', 60))).toMatchObject({ abs: 20, verdict: 'favorable' }));
  it('negative base uses its magnitude so the sign of the % follows the change', () => expect(compareValues(v('delivered', -5), v('delivered', -10)).pct).toBe(50));
});

describe('periods (Africa/Cairo, half-open)', () => {
  const p = (range: string) => { const r = resolvePeriod({ range }, NOW); if (!r.period) throw new Error(r.error); return r.period; };
  it('previous equivalent period for each preset is the same unit immediately before and touches the current one', () => {
    for (const r of ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year']) { const cur = p(r), prev = previousPeriod(cur); expect(prev.to.getTime(), r).toBe(cur.from.getTime()); expect(prev.from.getTime()).toBeLessThan(prev.to.getTime()); }
    const cur = p('this_month'); expect(previousPeriod(cur).from.toISOString()).toBe('2026-01-31T22:00:00.000Z');   // 1 Feb 00:00 Cairo (UTC+2)
    expect(previousPeriod(p('today')).from.toISOString()).toBe('2026-03-16T22:00:00.000Z');
    expect(previousPeriod(p('this_week')).from.toISOString()).toBe('2026-03-07T22:00:00.000Z');                            // Sunday 8 Mar 00:00 Cairo -> previous Sunday 1 Mar
    expect(previousPeriod(p('this_year')).from.toISOString()).toBe('2024-12-31T22:00:00.000Z');
  });
  it('custom previous period has the same length', () => { const r = resolvePeriod({ from: '2026-03-10', to: '2026-03-12' }, NOW).period!; const prev = previousPeriod(r); expect(r.to.getTime() - r.from.getTime()).toBe(prev.to.getTime() - prev.from.getTime()); expect(prev.to.getTime()).toBe(r.from.getTime()); });
  it('labels show the selected dates; the end shown is the last included day', () => { expect(p('last_month').label).toMatch(/Last Month/); expect(resolvePeriod({ from: '2026-03-10', to: '2026-03-12' }, NOW).period!.label).toContain('Custom'); });
  it('invalid or reversed custom ranges are errors, not guesses', () => { expect(resolvePeriod({ from: '2026-03-12', to: '2026-03-10' }, NOW).period).toBeNull(); expect(resolvePeriod({ range: 'forever' }, NOW).period).toBeNull(); });
});

describe('filters', () => {
  const q = (o: Record<string, string>) => parseKpiQuery(o, NOW);
  it('defaults to this month, as-of mode, no comparison, no filters', () => { const r = q({}); expect(r.mode).toBe('asof'); expect(r.compare.kind).toBe('none'); expect(r.filters).toEqual({}); expect(r.errors).toEqual([]); });
  it('accepts every documented filter', () => {
    const r = q({ rep: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', dept: '3f2504e0-4f89-41d3-9a0c-0305e82c3302', warehouse: 'Preparing', delivery: 'delivered', verification: 'pending', payment: 'confirmed', sla: 'breached', basis: 'created_at', include_cancelled: '1', mode: 'current' });
    expect(r.errors).toEqual([]); expect(Object.keys(rpcFilters(r.filters)).sort()).toEqual(['basis', 'delivery', 'dept', 'include_cancelled', 'payment', 'rep', 'sla', 'verification', 'warehouse']); expect(r.mode).toBe('current');
  });
  it('drops invalid values visibly instead of widening or guessing', () => { const r = q({ rep: 'not-a-uuid', warehouse: 'x', sla: 'late', basis: 'updated_at', delivery: 'maybe' }); expect(r.filters).toEqual({}); expect(r.errors.length).toBe(5); });
  it('previous and custom comparison', () => { expect(q({ compare: 'previous', range: 'last_month' }).compare.period).not.toBeNull(); const c = q({ compare: 'custom', range: 'this_month', range2: 'last_month' }); expect(c.compare.kind).toBe('custom'); expect(q({ compare: 'custom', range2: 'bogus' }).errors.join()).toMatch(/Second period/); });
  it('a bad primary range falls back to this month and says so', () => { const r = q({ from: '2026-03-12', to: '2026-03-10' }); expect(r.errors.length).toBe(1); expect(r.period.preset).toBe('this_month'); });
});
