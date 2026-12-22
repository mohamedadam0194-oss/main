import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));

import { DashboardView, type DashboardViewData } from '@/components/dashboard/dashboard-view';
import { buildCards, buildOps, buildDeptDelays, type SeriesPayload, type RepRow } from '@/lib/dashboard/build';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { bucketWindow, drillHref, dashboardHref, viewParams } from '@/lib/dashboard/links';
import { defaultGrain, drillLabel, CARDS, OPS } from '@/lib/dashboard/config';
import type { SegmentsPayload } from '@/lib/kpi/engine';

const NOW = new Date('2026-03-18T10:00:00Z');
const seg = (metric: string, segment: string, n: number) => ({ metric, segment, n, measured: 0, avg_seconds: null, sum_seconds: null });
const payload = (rows: ReturnType<typeof seg>[], sla = true): SegmentsPayload => ({ segments: rows, sla_configured: sla, mode: 'asof', from: '', to: '' });
const FULL = payload([seg('received', 'orders', 40), seg('delivered', 'orders', 25), seg('pending', 'orders', 12), seg('delivery_confirmation', 'pending_confirmation', 5), seg('delivery_confirmation', 'numerator', 20), seg('delivery_confirmation', 'denominator', 25),
  seg('payment_confirmation', 'numerator', 15), seg('payment_confirmation', 'pending_payment', 10), seg('payment_confirmation', 'denominator', 25), seg('completed', 'orders', 14), seg('cancelled', 'orders', 2), seg('delayed', 'orders', 4),
  seg('delivery_completion', 'numerator', 30), seg('delivery_completion', 'denominator', 40), seg('ops', 'in_warehouse', 6), seg('ops', 'ready_for_collection', 5), seg('ops', 'waiting_collection', 3), seg('ops', 'delivered_unverified', 5), seg('ops', 'delivered_awaiting_payment', 10),
  seg('ops', 'approaching_sla', 2), seg('ops', 'delayed_dept:warehouse', 3), seg('ops', 'delayed_dept:unassigned', 1)]);
const axis = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'];
const SERIES: SeriesPayload = { axes: { day: axis }, rows: [
  ...axis.flatMap((b, i) => [{ key: 'delivered', bucket: b, segment: 'orders', n: i + 1 }, { key: 'received', bucket: b, segment: 'orders', n: 2 * i }]),
  { key: 'delivery_rate', bucket: axis[0], segment: 'numerator', n: 3 }, { key: 'delivery_rate', bucket: axis[0], segment: 'denominator', n: 4 }, { key: 'pay_events', bucket: axis[1], segment: 'confirmed', n: 3 }] };
const REPS: RepRow[] = [{ rep_id: 'r1', name: 'Mona <script>alert(1)</script>', received: 25, delivered: 15, completed: 9, cohort: 25, cohort_delivered: 20 }, { rep_id: 'r2', name: 'Karim', received: 15, delivered: 10, completed: 5, cohort: 15, cohort_delivered: 10 }];
const data = (over: Partial<DashboardViewData> = {}, raw: Record<string, string> = { range: 'this_month' }, p: SegmentsPayload | null = FULL, prev: SegmentsPayload | null = null): DashboardViewData => {
  const query = parseKpiQuery(raw, NOW);
  return { query, raw, grain: 'day', cards: buildCards(p, prev), ops: buildOps(p), deptDelays: buildDeptDelays(p, { warehouse: 'Warehouse' }), series: SERIES, reps: REPS,
    money: { visible: true, currencies: [{ currency: 'EGP', confirmed_amount: 12500.5, confirmed_with_amount: 3, pending_amount: 800, pending_with_amount: 1 }], confirmed_without_amount: 1, pending_without_amount: 0 },
    repOptions: [{ id: 'r1', name: 'Mona' }], deptOptions: [{ id: 'd1', name: 'Warehouse' }], slaConfigured: true, failed: { cards: false, series: false, reps: false, money: false }, ...over };
};
const html = (d: DashboardViewData) => renderToStaticMarkup(<DashboardView d={d} />);

describe('overview dashboard rendering', () => {
  it('shows exactly the 12 required cards, in order, each with its number and a link to its orders', () => {
    const h = html(data()); const labels = [...h.matchAll(/<article[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual(['Received', 'Delivered', 'Pending', 'Delivered, awaiting verification', 'Delivered, verified', 'Payment confirmed', 'Payment pending', 'Fully completed', 'Cancelled', 'Delayed', 'Overall delivery rate', 'Payment confirmation rate']);
    expect(labels.length).toBe(CARDS.length); expect(h).toContain('75.0%'); expect(h).toContain('60.0%');       // 30/40, 15/25
    expect(h).toContain('href="/dashboard/drill?range=this_month&amp;metric=received&amp;segment=orders"'); expect(h).toContain('30 of 40');
  });
  it('zero data: counts show 0, rates show N/A (never 0%), and the charts say there is no data', () => {
    const h = html(data({ series: { axes: { day: [] }, rows: [] }, reps: [], money: { visible: true, currencies: [] } }, { range: 'today' }, payload([])));
    expect((h.match(/N\/A/g) ?? []).length).toBeGreaterThanOrEqual(2); expect(h).not.toContain('0.0%'); expect(h).toContain('No data in this period'); expect(h).toContain('No representative activity'); expect(h).toContain('no monetary value is shown');
  });
  it('a failed query is reported, never shown as zero', () => {
    const h = html(data({ failed: { cards: true, series: false, reps: false, money: true }, money: null }, {}, null)); expect(h).toContain('could not be calculated'); expect(h).toContain('Unavailable'); expect(h).toContain('Payment values could not be loaded');
  });
  it('operational overview: six lists, delayed by department, and the overlap explanation', () => {
    const h = html(data()); for (const o of OPS) expect(h, o.label).toContain(o.label); expect(h).toContain('Delayed orders by department'); expect(h).toContain('How these lists overlap'); expect(h).toContain('Warehouse'); expect(h).toContain('Unassigned');
    expect(h).toContain('segment=delayed_dept%3Awarehouse');
  });
  it('approaching-SLA tile explains when no SLA targets exist', () => { expect(html(data({ slaConfigured: false }))).toContain('No SLA targets configured.'); });
  it('delivery, sales and finance chart groups carry every required chart, each with a text alternative and data table', () => {
    const h = html(data()); for (const t of ['Daily deliveries', 'Delivered vs pending', 'Delivery completion rate', 'On-time delivery rate', 'Orders received by representative', 'Daily order intake', 'Distribution of orders', 'Top representatives by volume', 'Comparative performance',
      'Confirmed vs pending payments', 'Payment confirmation rate trend', 'Daily payment confirmations']) expect(h, t).toContain(t);
    expect((h.match(/Show data table/g) ?? []).length).toBeGreaterThanOrEqual(9); expect(h).toContain('role="img"');
  });
  it('chart bars link to the orders of that bucket; rep bars link to that representative’s orders', () => {
    const h = html(data()); expect(h).toContain('metric=delivered&amp;segment=orders&amp;b=2026-03-03&amp;bg=day'); expect(h).toContain('metric=received&amp;segment=orders&amp;rep=r2');
  });
  it('rate gaps: periods without a denominator are N/A in the data table, not 0%', () => { const h = html(data()); expect(h).toContain('<td class="border-b border-gray-100 py-1 pr-3 tabular-nums">N/A</td>'); });
  it('untrusted text is escaped', () => { const h = html(data()); expect(h).not.toContain('<script>'); expect(h).toContain('&lt;script&gt;'); });
  it('money is shown only from real records; hidden for roles without amounts; unrecorded amounts are counted not zeroed', () => {
    expect(html(data())).toContain('EGP'); expect(html(data())).toContain('1 confirmed payment(s)'); expect(html(data({ money: { visible: false, currencies: [] } }))).toContain('Amounts are not shown for your role');
  });
  it('the filter bar offers all eight date options, every documented filter, and keeps the selection', () => {
    const h = html(data({}, { range: 'last_week', rep: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', delivery: 'delivered' })); for (const l of ['Today', 'Yesterday', 'This Week', 'Last Week', 'This Month', 'Last Month', 'This Year', 'Custom Date Range']) expect(h, l).toContain(`>${l}</option>`);
    for (const l of ['Representative', 'Department', 'Warehouse status', 'Delivery', 'Verification', 'Payment', 'SLA status']) expect(h).toContain(l); expect(h).toMatch(/<option value="last_week" selected/);
  });
  it('the selected dates are written out, in Cairo time, with the comparison period when asked', () => {
    const h = html(data({}, { range: 'last_week', compare: 'previous' })); expect(h).toContain('Last Week:'); expect(h).toContain('compared with'); expect(h).toContain('Africa/Cairo');
    const c = buildCards(FULL, payload([seg('received', 'orders', 20), seg('delivered', 'orders', 0)])); const rec = c.find((x) => x.id === 'received')!; expect(rec.change!.abs).toBe(20); expect(c.find((x) => x.id === 'delivered')!.change!.pctState).toBe('zero_base');
    const h2 = renderToStaticMarkup(<DashboardView d={data({ cards: c }, { range: 'this_month', compare: 'previous' })} />); expect(h2).toContain('new — previous was 0'); expect(h2).toContain('▲ +5');
  });
  it('invalid parameters are explained, never silently replaced', () => { expect(html(data({}, { range: 'custom', from: '2026-03-12', to: '2026-03-10' }))).toContain('Enter a valid start and end date'); });
  it('optionally writes the HTML for the browser layout check', () => { if (process.env.DASH_HTML_OUT) writeFileSync(process.env.DASH_HTML_OUT, html(data({}, { range: 'this_month', compare: 'previous' }, FULL, payload([seg('received', 'orders', 30), seg('delivered', 'orders', 28), seg('delayed', 'orders', 7)])))); if (process.env.DASH_HTML_OUT) writeFileSync(process.env.DASH_HTML_OUT.replace(/\.html$/, '.default.html'), html(data())); expect(true).toBe(true); });
});

describe('links and grains', () => {
  it('drill links carry the period, filters and mode of the page they came from — and nothing else', () => {
    const raw = { range: 'last_month', rep: 'abc', mode: 'current', evil: '1', page: '3', metric: 'x' }; const u = new URLSearchParams(drillHref(raw, 'received', 'orders').split('?')[1]);
    expect(Object.fromEntries(u)).toEqual({ range: 'last_month', rep: 'abc', mode: 'current', metric: 'received', segment: 'orders' }); expect(viewParams(raw).has('evil')).toBe(false); expect(dashboardHref(raw, { compare: 'previous' })).toContain('compare=previous');
    expect(new URLSearchParams(drillHref(raw, 'received', 'orders', { rep: 'zzz' }).split('?')[1]).get('rep')).toBe('zzz');
  });
  it('bucket windows are Cairo-midnight half-open intervals (UTC+2 in winter, UTC+3 in summer)', () => {
    expect(bucketWindow('2026-01-10', 'day')!.from.toISOString()).toBe('2026-01-09T22:00:00.000Z'); expect(bucketWindow('2026-01-10', 'day')!.to.toISOString()).toBe('2026-01-10T22:00:00.000Z');
    expect(bucketWindow('2025-07-14', 'day')!.from.toISOString()).toBe('2025-07-13T21:00:00.000Z'); expect(bucketWindow('2026-03-01', 'week')!.to.toISOString()).toBe('2026-03-07T22:00:00.000Z'); expect(bucketWindow('2026-02-01', 'month')!.to.toISOString()).toBe('2026-02-28T22:00:00.000Z');
    expect(bucketWindow('nope', 'day')).toBeNull(); expect(bucketWindow('2026-01-10', 'hour' as never)).toBeNull();
  });
  it('default grain follows the period length', () => { const d = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86400000); expect([defaultGrain(d(0), d(1)), defaultGrain(d(0), d(31)), defaultGrain(d(0), d(120)), defaultGrain(d(0), d(365))]).toEqual(['day', 'day', 'week', 'month']); });
  it('drill labels are human readable and cover every card and operational list', () => {
    for (const c of CARDS) expect(drillLabel(c.metric, c.segment)).not.toContain('/'); for (const o of OPS) expect(drillLabel('ops', o.segment)).toBe(o.label); expect(drillLabel('ops', 'delayed_dept:warehouse', { warehouse: 'Warehouse' })).toBe('Delayed — Warehouse');
  });
});
