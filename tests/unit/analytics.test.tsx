import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));

import { buildAdvanced, ADVANCED } from '@/lib/analytics/advanced';
import { MEASURES, MEASURE_BY_ID, rankReps, bestOf, totalRow, valueSummary, parseSelection, rate, MIN_SAMPLE, MAX_COMPARE, type SalesRow, type SalesPayload } from '@/lib/analytics/sales';
import { buildCards } from '@/lib/dashboard/build';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { AdvancedOverview } from '@/components/analytics/advanced-overview';
import { SalesAnalytics, SalesSelector, type SalesViewData } from '@/components/analytics/sales-analytics';
import { FilterBar } from '@/components/dashboard/filter-bar';
import type { SegmentsPayload } from '@/lib/kpi/engine';

const NOW = new Date('2026-03-18T10:00:00Z');
const seg = (metric: string, segment: string, n: number, avg: number | null = null, measured = avg === null ? 0 : n) => ({ metric, segment, n, measured, avg_seconds: avg, sum_seconds: avg === null ? null : avg * n });
const P = (rows: ReturnType<typeof seg>[], sla = true): SegmentsPayload => ({ segments: rows, sla_configured: sla, mode: 'asof', from: '', to: '' });
const CUR = P([seg('received', 'orders', 40), seg('delivered', 'orders', 30), seg('pending', 'orders', 8), seg('delivery_confirmation', 'numerator', 24), seg('delivery_confirmation', 'denominator', 30), seg('delivery_confirmation', 'pending_confirmation', 6), seg('payment_confirmation', 'numerator', 15), seg('payment_confirmation', 'denominator', 30),
  seg('completed', 'orders', 14), seg('avg_cycle', 'valid_pairs', 14, 100000), seg('avg_delivery', 'valid_pairs', 30, 7200), seg('on_time_delivery', 'numerator', 18), seg('on_time_delivery', 'denominator', 20), seg('delayed', 'orders', 3), seg('avg_processing', 'valid_pairs', 14, 5400)]);
const PREV = P([seg('received', 'orders', 32), seg('delivered', 'orders', 36), seg('pending', 'orders', 5), seg('delivery_confirmation', 'numerator', 18), seg('delivery_confirmation', 'denominator', 36), seg('delivery_confirmation', 'pending_confirmation', 18), seg('payment_confirmation', 'numerator', 27), seg('payment_confirmation', 'denominator', 36),
  seg('completed', 'orders', 14), seg('avg_cycle', 'valid_pairs', 14, 130000), seg('avg_delivery', 'valid_pairs', 36, 3600), seg('on_time_delivery', 'numerator', 10), seg('on_time_delivery', 'denominator', 20), seg('delayed', 'orders', 0), seg('avg_processing', 'valid_pairs', 14, 5400)]);

describe('advanced overview rows', () => {
  const rows = buildAdvanced(CUR, PREV); const by = (id: string) => rows.find((r) => r.id === id)!;
  it('has exactly the twelve required metrics in the required order', () => expect(rows.map((r) => r.label)).toEqual(['Received', 'Delivered', 'Pending', 'Verification rate', 'Pending verifications', 'Payment confirmation rate', 'Completed', 'Average cycle time', 'Average delivery time', 'On-time delivery rate', 'Delayed', 'Average processing time']));
  it('shows value, previous value, absolute and percentage difference per metric', () => {
    expect(by('received')).toMatchObject({ display: '40', previousDisplay: '32', absText: '+8', pctText: '+25.0%' });
    expect(by('verification_rate')).toMatchObject({ display: '80.0%', previousDisplay: '50.0%', absText: '+30.0 pp', pctText: '+60.0%' });
    expect(by('avg_delivery')).toMatchObject({ display: '2h 0m', previousDisplay: '1h 0m', absText: '+1h 0m', pctText: '+100.0%' });
  });
  it('direction is per metric: more deliveries is better, more delays is worse, a longer delivery time is worse, a falling backlog of verifications is better', () => {
    expect(by('delivered')).toMatchObject({ absText: '−6', verdictText: 'Worse', direction: 'higher' });             // 30 vs 36: fewer deliveries
    expect(by('delayed')).toMatchObject({ absText: '+3', verdictText: 'Worse', direction: 'lower', pctText: 'n/a (previous was 0)' });   // more delays; zero base has no percentage
    expect(by('avg_delivery').verdictText).toBe('Worse'); expect(by('avg_cycle')).toMatchObject({ verdictText: 'Better', absText: expect.stringContaining('−') });
    expect(by('pending_verifications')).toMatchObject({ display: '6', previousDisplay: '18', verdictText: 'Better' }); expect(by('received').verdictText).toBe('Neutral'); expect(by('completed').verdictText).toBe('No change'); expect(by('on_time')).toMatchObject({ verdictText: 'Better', absText: '+40.0 pp' });
    expect(by('pending').verdictText).toBe('Worse');
  });
  it('a falling number of delays and a falling number of deliveries get opposite verdicts', () => {
    const down = (m: string, a: number, b: number) => buildAdvanced(P([seg(m, 'orders', a)]), P([seg(m, 'orders', b)])).find((r) => r.id === m)!.verdictText; expect([down('delayed', 2, 5), down('delivered', 2, 5)]).toEqual(['Better', 'Worse']);
  });
  it('without a comparison no difference columns are produced', () => { const r = buildAdvanced(CUR, null); expect(r.every((x) => x.change === null && x.previousDisplay === null)).toBe(true); });
  it('N/A and unavailable states are not compared and not zeroed', () => {
    const none = buildAdvanced(P([]), P([seg('delivery_confirmation', 'denominator', 5), seg('delivery_confirmation', 'numerator', 4)])); const v = none.find((r) => r.id === 'verification_rate')!; expect(v).toMatchObject({ state: 'na', display: 'N/A', absText: 'Not comparable' });
    const failed = buildAdvanced(null, null); expect(failed.every((r) => r.state === 'unavailable' && r.display === 'Unavailable')).toBe(true);
  });
  it('consistent with the Overview Dashboard: the shared metrics equal the cards from the same payload', () => {
    const cards = buildCards(CUR, null); const pair: [string, string][] = [['received', 'received'], ['delivered', 'delivered'], ['pending', 'pending'], ['completed', 'completed'], ['delayed', 'delayed'], ['pending_verifications', 'awaiting_verification'], ['payment_rate', 'payment_rate']];
    for (const [a, c] of pair) expect(by(a).display, a).toBe(cards.find((x) => x.id === c)!.display);
  });
  it('every row names the orders behind it', () => { for (const d of ADVANCED) expect(by(d.id).drill.metric).toBe(d.metric); });
});

const R = (name: string, o: Partial<SalesRow> = {}): SalesRow => ({ rep_id: `id-${name}`, name, submitted: 10, delivered: 5, pending: 3, completed: 2, cancelled: 1, delayed: 1, cohort: 10, cohort_delivered: 6, processing_avg: 3600, processing_n: 6, cycle_avg: 86400, cycle_n: 6, sub_wh_avg: 7200, sub_wh_n: 8, sub_wh_invalid: 0, value_orders: 8, value_recorded: 6, value: [{ currency: 'EGP', total: 6000, n: 6 }], ...o });
describe('ranking and comparison', () => {
  const rows = [R('Amal', { delivered: 9, delayed: 4, cohort: 10, cohort_delivered: 9 }), R('Bassem', { delivered: 9, delayed: 0, cohort: 4, cohort_delivered: 4 }), R('Cara', { delivered: 3, delayed: 2, cohort: 0, cohort_delivered: 0, processing_avg: null, processing_n: 0 }), R('Dina', { delivered: 12, delayed: 2, cohort: 20, cohort_delivered: 10 })];
  it('higher-is-better ranks the largest first and equal values share a rank (competition ranking)', () => { const r = rankReps(rows, MEASURE_BY_ID.get('delivered')!); expect(r.map((x) => [x.row.name, x.rank])).toEqual([['Dina', 1], ['Amal', 2], ['Bassem', 2], ['Cara', 4]]); });
  it('lower-is-better (delays) ranks the smallest first — the opposite of deliveries', () => { const r = rankReps(rows, MEASURE_BY_ID.get('delayed')!); expect(r[0].row.name).toBe('Bassem'); expect(r.at(-1)!.row.name).toBe('Amal'); expect(r.map((x) => x.rank)).toEqual([1, 2, 2, 4]); });
  it('representatives with no value (N/A) are listed last without a rank, never as zero or best', () => { const r = rankReps(rows, MEASURE_BY_ID.get('delivery_rate')!); expect(r.at(-1)).toMatchObject({ rank: null, value: null }); expect(r.at(-1)!.row.name).toBe('Cara'); expect(r[0].row.name).toBe('Bassem'); const p = rankReps(rows, MEASURE_BY_ID.get('processing')!); expect(p.at(-1)!.row.name).toBe('Cara'); });
  it('small samples are flagged for rates and means but not for plain counts', () => { const r = rankReps(rows, MEASURE_BY_ID.get('delivery_rate')!); expect(r.find((x) => x.row.name === 'Bassem')!.lowSample).toBe(4 < MIN_SAMPLE); expect(r.find((x) => x.row.name === 'Dina')!.lowSample).toBe(false); expect(rankReps(rows, MEASURE_BY_ID.get('delivered')!).every((x) => !x.lowSample)).toBe(true); });
  it('best-of marks the better value in each measure’s direction, and nothing when there is nothing to compare', () => {
    expect(bestOf(rows, MEASURE_BY_ID.get('delayed')!)).toBe(0); expect(bestOf(rows, MEASURE_BY_ID.get('delivered')!)).toBe(12); expect(bestOf([rows[0]], MEASURE_BY_ID.get('delivered')!)).toBeNull(); expect(bestOf([R('x'), R('y')], MEASURE_BY_ID.get('delivered')!)).toBeNull();
  });
  it('the combined row sums counts and weights averages by their orders (never an average of averages)', () => {
    const t = totalRow([R('a', { processing_avg: 1000, processing_n: 1 }), R('b', { processing_avg: 4000, processing_n: 3 })]); expect(Number(t.processing_avg)).toBe((1000 + 4000 * 3) / 4); expect(t.processing_n).toBe(4); expect(t.submitted).toBe(20); expect(rate(t)).toBeCloseTo(60, 9);
    expect(totalRow([R('a', { processing_avg: null, processing_n: 0 })]).processing_avg).toBeNull();
  });
  it('every measure has a direction and drill target', () => { for (const m of MEASURES) { expect(['higher', 'lower']).toContain(m.direction); expect(m.metric.length).toBeGreaterThan(0); } });
  it('order value: totals per currency, average only over orders with an amount, coverage stated, hidden when masked', () => {
    const v = valueSummary(R('a', { value_orders: 10, value_recorded: 4, value: [{ currency: 'EGP', total: 2000, n: 3 }, { currency: 'USD', total: 90, n: 1 }] }))!; expect(v.coverage).toBe(40); expect(v.items).toEqual([{ currency: 'EGP', total: 2000, n: 3, average: 2000 / 3 }, { currency: 'USD', total: 90, n: 1, average: 90 }]);
    expect(valueSummary(R('m', { value: null, value_orders: null, value_recorded: null }))).toBeNull(); expect(valueSummary(R('z', { value_orders: 0, value_recorded: 0, value: [] }))!.coverage).toBeNull();
  });
  it('selection: single, multiple (repeated or comma separated), duplicates dropped, invalid reported, capped', () => {
    const a = '3f2504e0-4f89-41d3-9a0c-0305e82c3301', b = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';
    expect(parseSelection(a).ids).toEqual([a]); expect(parseSelection([a, b, a]).ids).toEqual([a, b]); expect(parseSelection(`${a},${b}`).ids).toEqual([a, b]); expect(parseSelection(undefined)).toEqual({ ids: [], errors: [] });
    expect(parseSelection(['nope', a]).errors.length).toBe(1); expect(parseSelection(['nope', a]).ids).toEqual([a]); expect(parseSelection(a, new Set([b])).errors[0]).toMatch(/cannot see/);
    const many = Array.from({ length: 15 }, (_, i) => `3f2504e0-4f89-41d3-9a0c-0305e82c33${String(10 + i)}`); const r = parseSelection(many); expect(r.ids.length).toBe(MAX_COMPARE); expect(r.errors.length).toBe(1);
  });
});

const REPS = [R('Amal <b>x</b>', { delivered: 9 }), R('Bassem', { delayed: 0, cohort: 3, cohort_delivered: 3 })]; const PAYLOAD: SalesPayload = { rows: REPS, money_visible: true };
const axis = ['2026-03-01', '2026-03-02', '2026-03-03'];
const view = (over: Partial<SalesViewData> = {}, raw: Record<string, string> = { range: 'this_month' }): SalesViewData => ({ query: parseKpiQuery(raw, NOW), raw, grain: 'day', payload: PAYLOAD, repOptions: [{ id: 'id-Amal <b>x</b>', name: 'Amal <b>x</b>' }, { id: 'id-Bassem', name: 'Bassem' }], selected: [], rankBy: 'submitted', errors: [],
  series: { axes: { day: axis }, rows: [{ key: 'submitted', rep_id: 'id-Bassem', bucket: axis[1], segment: 'orders', n: 4 }, { key: 'delivered', rep_id: 'id-Bassem', bucket: axis[2], segment: 'orders', n: 2 }] }, ...over });
describe('rendering', () => {
  it('advanced overview: twelve cards, comparison fields, direction text, links to the orders', () => {
    const h = renderToStaticMarkup(<AdvancedOverview rows={buildAdvanced(CUR, PREV)} query={parseKpiQuery({ range: 'this_month', compare: 'previous' }, NOW)} raw={{ range: 'this_month', compare: 'previous' }} failed={false} />);
    expect((h.match(/<article/g) ?? []).length).toBe(12); for (const t of ['Previous', 'Difference', 'Change', 'Direction', 'Higher is better', 'Lower is better', 'Worse', 'Better', 'compared with']) expect(h, t).toContain(t);
    expect(h).toContain('src=analytics'); expect(h).toContain('metric=delayed&amp;segment=orders'); expect(h).toContain('percentage points');
  });
  it('advanced overview without comparison explains how to choose one', () => { expect(renderToStaticMarkup(<AdvancedOverview rows={buildAdvanced(CUR, null)} query={parseKpiQuery({}, NOW)} raw={{}} failed={false} />)).toContain('no comparison selected'); });
  it('a failed query is reported, not shown as zero', () => { const h = renderToStaticMarkup(<AdvancedOverview rows={buildAdvanced(null, null)} query={parseKpiQuery({}, NOW)} raw={{}} failed />); expect(h).toContain('could not be calculated'); expect(h).toContain('Unavailable'); });
  it('Sales: figures table, ranking, charts, side-by-side comparison, order value — with the revenue warning', () => {
    const h = renderToStaticMarkup(<SalesAnalytics d={view()} />);
    for (const t of ['Representative figures', 'Ranking by submitted', 'Orders submitted by representative', 'Delivered vs pending', 'Daily volume submitted', 'Daily deliveries', 'Side-by-side comparison', 'Order value (as recorded on orders)']) expect(h, t).toContain(t);
    for (const l of ['Submitted', 'Delivered', 'Pending', 'Completed', 'Cancelled', 'Delivery completion rate', 'Average processing time', 'Average cycle time', 'Submission → warehouse receipt']) expect(h, l).toContain(l);
    expect(h).toContain('not collected revenue'); expect(h).toContain('6 of 8'); expect(h).toContain('25%'); expect(h).toContain('best'); expect(h).not.toContain('<b>x</b>'); expect(h).toContain('rep=id-Bassem');
  });
  it('Sales: partial amounts are counted, not zeroed; masked for roles without amounts; no amounts at all says so', () => {
    expect(renderToStaticMarkup(<SalesAnalytics d={view()} />)).toContain('2 with no amount');
    expect(renderToStaticMarkup(<SalesAnalytics d={view({ payload: { rows: REPS.map((r) => ({ ...r, value: null, value_orders: null, value_recorded: null })), money_visible: false } })} />)).toContain('Amounts are not shown for your role');
    expect(renderToStaticMarkup(<SalesAnalytics d={view({ payload: { rows: [R('Solo', { value_orders: 3, value_recorded: 0, value: [] })], money_visible: true } })} />)).toContain('No amounts recorded');
  });
  it('Sales: selection narrows the rows and totals; a selected rep without activity is named; one rep gives no “best” badge', () => {
    const h = renderToStaticMarkup(<SalesAnalytics d={view({ selected: ['id-Bassem', 'id-Ghost'], repOptions: [{ id: 'id-Bassem', name: 'Bassem' }, { id: 'id-Ghost', name: 'Ghost' }] })} />); expect(h).toContain('1 representative shown (your selection)'); expect(h).toContain('No activity in this period for: Ghost'); expect(h).not.toContain('Amal'); expect(h).not.toContain('>best<');
  });
  it('Sales: empty and failed states', () => { expect(renderToStaticMarkup(<SalesAnalytics d={view({ payload: { rows: [], money_visible: true } })} />)).toContain('No representative activity'); expect(renderToStaticMarkup(<SalesAnalytics d={view({ payload: null })} />)).toContain('could not be calculated'); });
  it('Sales: ranking by delays puts the fewest first and says lower is better', () => { const h = renderToStaticMarkup(<SalesAnalytics d={view({ rankBy: 'delayed' })} />); expect(h).toContain('Ranking by delayed'); expect(h).toContain('Lower is better.'); const rk = h.slice(h.indexOf('data-testid="ranking"')); expect(rk.indexOf('Bassem')).toBeLessThan(rk.indexOf('Amal')); });
  it('the shared filter bar offers a second period for custom comparisons and carries the Sales selector', () => {
    const q = parseKpiQuery({ range: 'this_month', compare: 'custom', range2: 'last_month' }, NOW); const h = renderToStaticMarkup(<FilterBar action="/analytics" query={q} raw={{ compare: 'custom', range2: 'last_month' }} grain="day" repOptions={[{ id: 'r1', name: 'Mona' }]} deptOptions={[]} extra={<SalesSelector repOptions={[{ id: 'r1', name: 'Mona' }]} selected={['r1']} rankBy="delayed" />} />);
    for (const t of ['A second period I choose', 'Second period', 'name="range2"', 'name="reps"', 'name="rank"', 'action="/analytics"']) expect(h, t).toContain(t); expect(h).toMatch(/<option value="last_month" selected/);
  });
  it('optionally writes the page HTML for the browser layout check', () => {
    if (process.env.ANALYTICS_HTML_OUT) { const q = parseKpiQuery({ range: 'this_month', compare: 'previous' }, NOW); const reps = ['Amal', 'Bassem', 'Cara', 'Dina', 'Eman', 'Farid', 'Gamal'].map((n, i) => R(n, { submitted: 30 - i * 3, delivered: 20 - i, delayed: i }));
      writeFileSync(process.env.ANALYTICS_HTML_OUT, renderToStaticMarkup(<><FilterBar action="/analytics" query={q} raw={{}} grain="day" repOptions={reps.map((r) => ({ id: r.rep_id!, name: r.name }))} deptOptions={[]} extra={<SalesSelector repOptions={reps.map((r) => ({ id: r.rep_id!, name: r.name }))} selected={[]} rankBy="submitted" />} />
        <div data-testid="adv-wrap"><AdvancedOverview rows={buildAdvanced(CUR, PREV)} query={q} raw={{}} failed={false} /></div><SalesAnalytics d={view({ payload: { rows: reps, money_visible: true }, selected: [], series: { axes: { day: axis }, rows: reps.flatMap((r) => axis.map((b, i) => ({ key: 'submitted', rep_id: r.rep_id, bucket: b, segment: 'orders', n: i + 1 }))) } })} /></>)); }
    expect(true).toBe(true);
  });
});
