import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));

import { buildWarehouse, STAGES } from '@/lib/analytics/warehouse';
import { buildDelivery } from '@/lib/analytics/delivery';
import { summarise, seriesMeans, binViews, BIN_EDGES, BIN_LABELS, dur, type StatsPayload, type HistPayload, type RepCount, type SeriesStatsPayload } from '@/lib/analytics/stats';
import { WarehouseAnalytics } from '@/components/analytics/warehouse-analytics';
import { DeliveryAnalytics } from '@/components/analytics/delivery-analytics';
import { drillHref } from '@/lib/dashboard/links';
import { drillLabel } from '@/lib/dashboard/config';
import { parseKpiQuery } from '@/lib/kpi/filters';
import type { SegmentsPayload } from '@/lib/kpi/engine';

const NOW = new Date('2026-03-18T10:00:00Z'); const H = 3600, D = 86400;
const seg = (metric: string, segment: string, n: number) => ({ metric, segment, n, measured: 0, avg_seconds: null, sum_seconds: null });
const P = (rows: SegmentsPayload['segments'], sla = true): SegmentsPayload => ({ segments: rows, sla_configured: sla, mode: 'asof', from: '', to: '' });
const st = (n: number, min: number, avg: number, median: number, max: number) => ({ n, measured: n, min, avg, median, max, sum: avg * n });
const WSEG = P([seg('wh_received', 'orders', 40), seg('wh_open', 'awaiting_receipt', 2), seg('wh_open', 'awaiting_start', 5), seg('wh_open', 'preparing', 4), seg('wh_open', 'awaiting_collection', 9), seg('wh_delayed', 'orders', 6), seg('wh_delayed', 'in:preparing', 2), seg('wh_delayed', 'in:awaiting_collection', 4),
  seg('wh_completion', 'denominator', 40), seg('wh_completion', 'numerator', 30), seg('avg_preparation', 'invalid_pairs', 3), seg('avg_preparation', 'missing', 1), seg('wh_wait', 'missing', 2), seg('avg_delivery', 'invalid_pairs', 0)]);
const WST: StatsPayload = { receipt: st(38, 600, 1800, 1200, 7200), wait: st(30, 600, 2 * H, 1.5 * H, 9 * H), prep: st(26, H, 3 * H, 2.5 * H, 12 * H), deliv: st(20, H, 20 * H, 18 * H, 5 * D),
  open_awaiting_receipt: st(2, H, 2 * H, 2 * H, 3 * H), open_awaiting_start: st(5, H, 4 * H, 3 * H, 9 * H), open_preparing: st(4, H, 5 * H, 4 * H, 8 * H), open_awaiting_collection: st(9, H, 30 * H, 20 * H, 10 * D), delay: st(6, H, 2 * D, 2 * D, 9 * D),
  verif: st(15, 600, 3 * H, 2 * H, 30 * H), late: st(4, H, 30 * H, 26 * H, 3 * D), overdue: st(7, H, 4 * D, 3 * D, 20 * D) };
const bin = (xs: number[]) => ({ bins: xs.map((n, i) => ({ from: BIN_EDGES[i], to: BIN_EDGES[i + 1] ?? null, n })), below: 0, without_value: 0, total: xs.reduce((a, b) => a + b, 0) });
const HIST: HistPayload = { delay: bin([0, 1, 2, 1, 1, 1]), late: bin([0, 1, 1, 2, 0, 0]), over: bin([0, 0, 1, 2, 2, 2]) };
const raw = { range: 'this_month' }; const query = parseKpiQuery(raw, NOW);
const axis = ['2026-03-01', '2026-03-02', '2026-03-03']; const SERIES = { axes: { day: axis, week: ['2026-03-01'], month: ['2026-03-01'] }, rows: [{ key: 'recv', bucket: axis[0], segment: 'orders', n: 3 }, { key: 'ready', bucket: axis[1], segment: 'orders', n: 2 }, { key: 'del_day', bucket: axis[2], segment: 'orders', n: 5 }, { key: 'del_week', bucket: '2026-03-01', segment: 'orders', n: 5 }, { key: 'del_month', bucket: '2026-03-01', segment: 'orders', n: 5 }, { key: 'ver', bucket: axis[1], segment: 'confirmed', n: 4 }] };
const SST: SeriesStatsPayload = { axes: { day: axis }, rows: [{ key: 'prep', bucket: axis[0], n: 3, measured: 3, avg: 2 * H, max: 3 * H }, { key: 'verif', bucket: axis[1], n: 4, measured: 4, avg: H, max: 2 * H }, { key: 'wait', bucket: axis[2], n: 0, measured: 0, avg: null, max: null }] };
const REPS: RepCount[] = [{ rep_id: 'r1', name: 'Mona <i>x</i>', key: 'delivered', n: 12 }, { rep_id: 'r1', name: 'Mona <i>x</i>', key: 'verified', n: 8 }, { rep_id: 'r1', name: 'Mona <i>x</i>', key: 'unverified', n: 4 }, { rep_id: 'r1', name: 'Mona <i>x</i>', key: 'late', n: 2 }, { rep_id: 'r2', name: 'Karim', key: 'delivered', n: 5 }, { rep_id: 'r2', name: 'Karim', key: 'overdue', n: 3 }];
const DSEG = P([seg('delivered', 'orders', 25), seg('delivery_confirmation', 'numerator', 20), seg('delivery_confirmation', 'pending_confirmation', 5), seg('delivery_confirmation', 'denominator', 25), seg('on_time_delivery', 'numerator', 15), seg('on_time_delivery', 'denominator', 19), seg('on_time_delivery', 'late', 4), seg('on_time_delivery', 'excluded_no_deadline', 6),
  seg('delayed', 'past_deadline', 7), seg('delivery_completion', 'numerator', 30), seg('delivery_completion', 'not_delivered', 10), seg('avg_delivery', 'invalid_pairs', 1), seg('avg_verification', 'missing', 2)]);

describe('summaries', () => {
  it('min / mean / median / max are formatted, counted and never zero when empty', () => {
    const s = summarise('x', st(3, 60, 3600, 1800, 7200), 'm', 's', []); expect([s.n, s.min, s.avg, s.median, s.max]).toEqual([3, '1m', '1h 0m', '30m', '2h 0m']);
    const e = summarise('x', { n: 4, measured: 0, min: null, avg: null, median: null, max: null, sum: null }, 'm', 's', [{ label: 'a', n: 4, metric: 'm', segment: 'missing' }]); expect([e.n, e.avg, e.min, e.max]).toEqual([0, 'N/A', 'N/A', 'N/A']); expect(e.excluded.length).toBe(1);
    expect(summarise('x', undefined, 'm', 's', []).avg).toBe('N/A'); expect(summarise('x', st(1, 5, 5, 5, 5), 'm', 's', [{ label: 'a', n: 0, metric: 'm', segment: 'z' }]).excluded).toEqual([]); expect(dur(0)).toBe('<1m');
  });
  it('series means keep empty buckets as N/A (null) and zero-fill the axis; bins carry labels', () => {
    const m = seriesMeans(SST, 'wait', 'day'); expect(m).toHaveLength(3); expect(m.every((x) => x.avg === null && x.n === 0)).toBe(true); expect(seriesMeans(SST, 'prep', 'day')[0]).toMatchObject({ n: 3, avg: 2 * H }); expect(seriesMeans(null, 'prep', 'day')).toEqual([]);
    expect(binViews(HIST.late).map((b) => b.label)).toEqual(BIN_LABELS); expect(binViews(undefined)).toEqual([]);
  });
});

describe('warehouse model', () => {
  const m = buildWarehouse(WSEG, WST, HIST);
  it('cards: counts, completion cohort rate, wait before preparation', () => {
    const c = Object.fromEntries(m.cards.map((x) => [x.id, x])); expect([c.received.display, c.preparing.display, c.ready.display, c.pending.display, c.delayed.display]).toEqual(['40', '4', '9', '5', '6']);
    expect(c.completion).toMatchObject({ display: '75.0%', sub: '30 of 40 ready' }); expect(c.wait.display).toBe('2h 0m'); expect(c.pending.sub).toContain('2 registered, awaiting receipt');
  });
  it('N/A, not 0 %, when no order was received in the period; an empty wait is N/A', () => {
    const e = buildWarehouse(P([seg('wh_completion', 'denominator', 0)]), {}, null); const c = Object.fromEntries(e.cards.map((x) => [x.id, x])); expect(c.completion.display).toBe('N/A'); expect(c.wait.display).toBe('N/A'); expect(e.longestClosed).toBeNull(); expect(e.oldestOpen).toBeNull();
  });
  it('excluded endpoints are listed with counts; zero-count exclusions are dropped', () => { expect(m.prep.excluded.map((x) => [x.label, x.n])).toEqual([['ready recorded before start', 3], ['no preparation start recorded', 1]]); expect(m.wait.excluded.map((x) => x.n)).toEqual([2]); });
  it('stages in order, each with open count, ages, completed durations and delayed count; the longest are identified', () => {
    expect(m.stages.map((s) => s.stage.id)).toEqual(STAGES.map((s) => s.id)); const col = m.stages.find((s) => s.stage.id === 'awaiting_collection')!; expect([col.open, col.delayed]).toEqual([9, 4]); expect(col.openOldest).toBe(10 * D);
    expect(m.longestClosed!.stage.id).toBe('awaiting_collection'); expect(m.oldestOpen!.stage.id).toBe('awaiting_collection'); expect(m.stages.find((s) => s.stage.id === 'awaiting_receipt')!.delayed).toBe(0);   // none delayed there
    expect(m.status.map((s) => [s.label, s.n])).toEqual([['Pending preparation', 5], ['Preparing', 4], ['Ready for collection', 9]]);
  });
  it('failed payload is flagged, never rendered as zero', () => { expect(buildWarehouse(null, null, null).failed).toBe(true); expect(buildWarehouse(null, null, null).cards[0].display).toBe('Unavailable'); });
});

describe('delivery model', () => {
  const m = buildDelivery(DSEG, WST, HIST, REPS);
  it('cards separate delivered-late (history) from overdue-now (open work)', () => {
    const c = Object.fromEntries(m.cards.map((x) => [x.id, x])); expect([c.total.display, c.verified.display, c.unverified.display, c.vrate.display, c.late.display, c.overdue.display]).toEqual(['25', '20', '5', '80.0%', '4', '7']);
    expect(c.late.note).toContain('history'); expect(c.overdue.note).toContain('current work'); expect(c.late.metric).toBe('on_time_delivery'); expect(c.overdue.metric).toBe('delayed'); expect(c.ontime.display).toBe('78.9%'); expect(c.ontime.sub).toContain('6 without a date left out');
  });
  it('time summaries carry n, min/mean/median/max and what was left out', () => { expect(m.deliveryTime.avg).toBe('20h 0m'); expect(m.deliveryTime.excluded.map((x) => x.n)).toEqual([1]); expect(m.verificationTime.excluded.map((x) => x.label)).toEqual(['no delivery recorded']); });
  it('representatives are aggregated from keyed counts and sorted by delivered', () => { expect(m.reps.map((r) => [r.name, r.delivered, r.verified, r.unverified, r.late, r.overdue])).toEqual([['Mona <i>x</i>', 12, 8, 4, 2, 0], ['Karim', 5, 0, 0, 0, 3]]); });
  it('histograms for late and overdue are separate', () => { expect(m.lateBins.map((b) => b.n)).toEqual([0, 1, 1, 2, 0, 0]); expect(m.overdueBins.map((b) => b.n)).toEqual([0, 0, 1, 2, 2, 2]); });
  it('failed payload is unavailable, empty rep list is empty', () => { expect(buildDelivery(null, null, null, null).failed).toBe(true); expect(buildDelivery(DSEG, {}, null, null).reps).toEqual([]); });
});

/** All drill links in the markup as parameter objects (order-independent). */
const links = (h: string) => [...h.matchAll(/href="(\/dashboard\/drill\?[^"]+)"/g)].map((m) => Object.fromEntries(new URLSearchParams(m[1].replace(/&amp;/g, '&').split('?')[1])));
const hasLink = (h: string, want: Record<string, string | undefined>, absent: string[] = []) => links(h).some((l) => Object.entries(want).every(([k, v]) => l[k] === v) && absent.every((k) => !(k in l)));
const wv = (over = {}) => ({ model: buildWarehouse(WSEG, WST, HIST), series: SERIES, seriesStats: SST, query, raw, grain: 'day' as const, ...over });
const dv = (over = {}) => ({ model: buildDelivery(DSEG, WST, HIST, REPS), series: SERIES, seriesStats: SST, query, raw, grain: 'day' as const, ...over });
describe('rendering', () => {
  it('warehouse: required cards, preparation min/mean/median/max, status distribution, trends, stages, delays', () => {
    const h = renderToStaticMarkup(<WarehouseAnalytics d={wv()} />);
    for (const t of ['Received by warehouse', 'Preparing', 'Ready for collection', 'Pending preparation', 'Delayed', 'Preparation completion rate', 'Average wait before preparation', 'Minimum', 'Mean', 'Median', 'Maximum', 'Warehouse status distribution', 'Daily processing', 'Preparation performance over time', 'Pending by stage', 'Warehouse delays by stage', 'How overdue the delayed warehouse orders are', 'Longest typical time in a stage']) expect(h, t).toContain(t);
    expect((h.match(/data-testid="wh-cards"/g) ?? []).length).toBe(1); expect((h.match(/<article/g) ?? []).length).toBe(7); expect(h).toContain('Left out:'); expect(h).toContain('ready recorded before start'); expect(h).toContain('aria-label="Pending by stage"');
  });
  it('warehouse: every figure and bar links to its orders (stage, delayed-by-stage, histogram bin windows)', () => {
    const h = renderToStaticMarkup(<WarehouseAnalytics d={wv()} />);
    for (const want of [{ metric: 'wh_open', segment: 'awaiting_collection' }, { metric: 'wh_delayed', segment: 'in:preparing' }, { metric: 'wh_delayed', segment: 'orders', vf: '86400', vt: '259200' }, { metric: 'wh_received', segment: 'orders' }, { metric: 'avg_preparation', segment: 'invalid_pairs' }, { metric: 'wh_wait', segment: 'missing' }]) expect(hasLink(h, { ...want, src: 'analytics', range: 'this_month' }), JSON.stringify(want)).toBe(true);
    expect(hasLink(h, { metric: 'wh_delayed', segment: 'orders', vf: '604800' }, ['vt'])).toBe(true);   // the open-ended last bin has no upper bound
    expect(hasLink(h, { metric: 'wh_delayed', segment: 'orders', vf: '0' })).toBe(false);              // the empty first bin is not a link
  });
  it('warehouse: failed state and SLA note', () => { expect(renderToStaticMarkup(<WarehouseAnalytics d={wv({ model: buildWarehouse(null, null, null) })} />)).toContain('could not be calculated'); expect(renderToStaticMarkup(<WarehouseAnalytics d={wv({ model: buildWarehouse(P(WSEG.segments, false), WST, HIST) })} />)).toContain('No SLA targets are configured'); });
  it('delivery: required cards and charts, late vs overdue explained, rep table escaped', () => {
    const h = renderToStaticMarkup(<DeliveryAnalytics d={dv()} />);
    for (const t of ['Delivered', 'Delivered, verified', 'Delivered, unverified', 'Verification rate', 'Average ready → delivery', 'On-time delivery rate', 'Delivered late (history)', 'Overdue now (open work)', 'Average verification time', 'Daily deliveries', 'Weekly deliveries', 'Monthly deliveries', 'Delivered vs pending', 'Delivered: verified vs unverified', 'Daily verifications', 'Verification time over time', 'Deliveries by representative', 'Delivered late: how late (history)', 'Overdue now: how overdue (open work)', 'Delivered late and overdue now are different things']) expect(h, t).toContain(t);
    expect(h).not.toContain('<i>x</i>'); expect(h).toContain('&lt;i&gt;x&lt;/i&gt;'); expect((h.match(/<article/g) ?? []).length).toBe(9);
  });
  it('delivery: chart-to-order navigation for buckets, representatives and duration bins', () => {
    const h = renderToStaticMarkup(<DeliveryAnalytics d={dv()} />);
    for (const want of [{ metric: 'delivered', segment: 'orders', b: '2026-03-03', bg: 'day' }, { metric: 'delivered', segment: 'orders', bg: 'week' }, { metric: 'delivered', segment: 'orders', bg: 'month' }, { metric: 'on_time_delivery', segment: 'late', vf: '86400', vt: '259200' },
      { metric: 'delayed', segment: 'past_deadline', vf: '604800' }, { metric: 'delivery_confirmation', segment: 'numerator', rep: 'r1' }, { metric: 'verification_events', segment: 'confirmed', bg: 'day' }, { metric: 'delivery_completion', segment: 'not_delivered' }]) expect(hasLink(h, { ...want, src: 'analytics' }), JSON.stringify(want)).toBe(true);
    expect(hasLink(h, { metric: 'on_time_delivery', segment: 'late', vf: '0' })).toBe(false);   // empty bins are not links
  });
  it('delivery: no deliveries is a status message, not zero rows', () => { const h = renderToStaticMarkup(<DeliveryAnalytics d={dv({ model: buildDelivery(P([]), {}, null, []) })} />); expect(h).toContain('No deliveries or overdue orders'); expect(h).toContain('N/A'); });
  it('drill links carry value windows; labels exist for the new sets', () => {
    expect(drillHref(raw, 'wh_delayed', 'orders', { vf: 3600, vt: 21600, src: 'analytics' })).toMatch(/vf=3600&vt=21600/); expect(drillHref(raw, 'wh_delayed', 'orders', { vf: 0, vt: null })).not.toContain('vt=');
    for (const [m, s] of [['wh_open', 'preparing'], ['wh_delayed', 'in:preparing'], ['wh_wait', 'missing'], ['avg_preparation', 'invalid_pairs'], ['on_time_delivery', 'late'], ['delayed', 'past_deadline']]) expect(drillLabel(m, s)).not.toContain('/');
  });
  it('optionally writes the page HTML for the browser layout check', () => {
    if (process.env.WD_HTML_OUT) writeFileSync(process.env.WD_HTML_OUT, renderToStaticMarkup(<><div data-testid="wh-wrap"><WarehouseAnalytics d={wv()} /></div><div data-testid="del-wrap"><DeliveryAnalytics d={dv()} /></div></>)); expect(true).toBe(true);
  });
});
