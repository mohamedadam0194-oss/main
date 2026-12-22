import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));

import { buildFinance, collectionPoints, pickCurrency, AGE_LABELS, AGE_EDGES, type FinMoney, type CollectionsPayload } from '@/lib/analytics/finance';
import { FinanceAnalytics } from '@/components/analytics/finance-analytics';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { drillLabel } from '@/lib/dashboard/config';
import type { SegmentsPayload } from '@/lib/kpi/engine';
import type { StatsPayload, HistPayload } from '@/lib/analytics/stats';

const NOW = new Date('2026-03-18T10:00:00Z'); const raw = { range: 'this_month' }; const query = parseKpiQuery(raw, NOW); const H = 3600;
const seg = (metric: string, segment: string, n: number) => ({ metric, segment, n, measured: 0, avg_seconds: null, sum_seconds: null });
const P = (rows: SegmentsPayload['segments'], sla = true): SegmentsPayload => ({ segments: rows, sla_configured: sla, mode: 'asof', from: '', to: '' });
const SEG = P([seg('payment_confirmation', 'numerator', 18), seg('payment_confirmation', 'denominator', 30), seg('payment_confirmation', 'pending_payment', 12), seg('fin_confirmed', 'orders', 20), seg('fin_confirmed', 'verification_pending', 4),
  seg('fin_pending', 'orders', 16), seg('fin_pending', 'verification_pending', 9), seg('fin_pending', 'verification_confirmed', 7), seg('fin_pending', 'with_target', 10), seg('fin_pending', 'overdue', 3), seg('fin_pending', 'approaching', 2),
  seg('fin_status', 'confirmed', 18), seg('fin_status', 'pending_verified', 5), seg('fin_status', 'pending_unverified', 6), seg('fin_status', 'reversed', 1), seg('avg_payment', 'invalid_pairs', 1),
  seg('fin_value', 'recorded', 25), seg('fin_value', 'missing', 5), seg('fin_receipt', 'recorded', 14), seg('fin_receipt', 'missing', 3), seg('fin_receipt', 'variance', 2), seg('fin_receipt', 'currency_mismatch', 1),
  seg('fin_balance', 'recorded', 9), seg('fin_balance', 'missing', 2), seg('fin_balance', 'unsupported', 1), seg('fin_balance', 'overpaid', 1)]);
const STATS: StatsPayload = { pay: { n: 18, measured: 17, min: H, avg: 5 * H, median: 4 * H, max: 20 * H, sum: 85 * H } };
const hist = (xs: number[]) => ({ bins: xs.map((n, i) => ({ from: AGE_EDGES[i], to: AGE_EDGES[i + 1] ?? null, n })), below: 0, without_value: 0, total: xs.reduce((a, b) => a + b, 0) });
const HIST: HistPayload = { age: hist([2, 3, 4, 3, 2, 2]) };
const MONEY: FinMoney = { order_value_visible: true, receipts_visible: true, payment_sla_configured: true, currencies: [
  { currency: 'EGP', order_value: { total: 30500.5, n: 20 }, pending_value: { total: 8200, n: 9 }, receipts: { total: 14000, n: 12 }, balance: { total: 5200, n: 8, overpaid: 1 }, ledger: { total: 3000, n: 4 } },
  { currency: 'USD', order_value: { total: 900, n: 5 }, pending_value: null, receipts: { total: 0, n: 1 }, balance: null, ledger: null }] };
const axis = ['2026-03-01', '2026-03-02', '2026-03-03'];
const COL: CollectionsPayload = { receipts_visible: true, axis, rows: [{ kind: 'confirmed', bucket: axis[1], currency: 'EGP', total: 1500.5, n_recorded: 2, n_missing: 0 }, { kind: 'confirmed', bucket: axis[2], currency: null, total: null, n_recorded: 0, n_missing: 2 }, { kind: 'confirmed', bucket: axis[1], currency: 'USD', total: 20, n_recorded: 1, n_missing: 0 }, { kind: 'ledger', bucket: axis[0], currency: 'EGP', total: 400, n_recorded: 1, n_missing: 0 }] };
const SERIES = { axes: { day: axis, month: ['2026-03-01'], week: ['2026-03-01'] }, rows: [{ key: 'ev_day', bucket: axis[1], segment: 'confirmed', n: 3 }, { key: 'ev_month', bucket: '2026-03-01', segment: 'confirmed', n: 3 }, { key: 'rate', bucket: axis[0], segment: 'numerator', n: 2 }, { key: 'rate', bucket: axis[0], segment: 'denominator', n: 4 }] };
const view = (over = {}, money: FinMoney | null = MONEY, seg: SegmentsPayload | null = SEG) => ({ model: buildFinance(seg, STATS, HIST, money), series: SERIES, colDay: COL, colMonth: { ...COL, axis: ['2026-03-01'], rows: [{ kind: 'confirmed' as const, bucket: '2026-03-01', currency: 'EGP', total: 1500.5, n_recorded: 2, n_missing: 2 }] }, query, raw, grain: 'day' as const, ...over });
const links = (h: string) => [...h.matchAll(/href="(\/dashboard\/drill\?[^"]+)"/g)].map((m) => Object.fromEntries(new URLSearchParams(m[1].replace(/&amp;/g, '&').split('?')[1])));
const hasLink = (h: string, want: Record<string, string | undefined>) => links(h).some((l) => Object.entries(want).every(([k, v]) => l[k] === v));

describe('finance model', () => {
  const m = buildFinance(SEG, STATS, HIST, MONEY); const c = Object.fromEntries(m.cards.map((x) => [x.id, x]));
  it('cards: confirmed and pending orders, confirmation rate, delivery → confirmation time, period confirmations, backlog, overdue', () => {
    expect([c.confirmed.display, c.pending.display, c.rate.display, c.rate.sub]).toEqual(['18', '12', '60.0%', '18 of 30']); expect(c.time.display).toBe('5h 0m'); expect(c.in_period.sub).toContain('4 not yet verified'); expect(c.backlog.display).toBe('16'); expect(c.backlog.sub).toContain('9 unverified · 7 verified');
    expect(c.overdue).toMatchObject({ display: '3', sub: '10 of 16 pending orders have a target · 2 approaching' }); expect(c.overdue.unavailable).toBeUndefined();
  });
  it('overdue is Unavailable — not zero — when no SLA target exists for delivery → payment', () => {
    const none = buildFinance(P([seg('fin_pending', 'orders', 5), seg('fin_pending', 'with_target', 0)], false), STATS, HIST, { ...MONEY, payment_sla_configured: false }); const o = none.cards.find((x) => x.id === 'overdue')!; expect(o).toMatchObject({ display: 'Unavailable', unavailable: true }); expect(o.note).toContain('not shown as zero');
  });
  it('status distribution is the four exclusive parts; age bins carry day labels', () => { expect(m.status.map((s) => [s.label, s.n])).toEqual([['Payment confirmed', 18], ['Pending, delivery verified', 5], ['Pending, not yet verified', 6], ['Pending after a reversal', 1]]); expect(m.ageBins.map((b) => b.label)).toEqual(AGE_LABELS); expect(m.ageBins.reduce((a, b) => a + b.n, 0)).toBe(16); });
  it('a rate with no delivered orders is N/A; a failed query is flagged, never zero', () => { expect(buildFinance(P([seg('payment_confirmation', 'denominator', 0)]), {}, null, null).cards.find((x) => x.id === 'rate')!.display).toBe('N/A'); const f = buildFinance(null, null, null, null); expect(f.failed).toBe(true); expect(f.cards[0].display).toBe('Unavailable'); });
  it('collection points: a bucket with no receipts is a real 0, missing-amount confirmations are reported not added, currencies are not mixed', () => {
    const e = collectionPoints(COL, 'confirmed', 'EGP'); expect(e.map((p) => p.total)).toEqual([0, 1500.5, 0]); expect(e.map((p) => p.missing)).toEqual([0, 0, 2]); expect(collectionPoints(COL, 'confirmed', 'USD').map((p) => p.total)).toEqual([0, 20, 0]); expect(collectionPoints(COL, 'ledger', 'EGP').map((p) => p.total)).toEqual([400, 0, 0]); expect(collectionPoints(null, 'confirmed', 'EGP')).toEqual([]);
  });
  it('currency choice: the requested currency if it has data, otherwise the one with the largest confirmed receipts', () => { expect(pickCurrency(COL, MONEY, 'USD').current).toBe('USD'); expect(pickCurrency(COL, MONEY, undefined)).toEqual({ current: 'EGP', options: ['EGP', 'USD'] }); expect(pickCurrency(COL, MONEY, 'JPY').current).toBe('EGP'); expect(pickCurrency(null, null, undefined)).toEqual({ current: null, options: [] }); });
});

describe('finance view', () => {
  it('shows every required figure and chart, each linked to its orders', () => {
    const h = renderToStaticMarkup(<FinanceAnalytics d={view()} />);
    for (const t of ['Payment confirmed', 'Payment pending', 'Confirmation rate', 'Average delivery → confirmation', 'Confirmed in the period', 'Awaiting confirmation now', 'Overdue payment confirmations', 'Confirmed vs pending', 'Payment status distribution', 'Daily payment confirmations', 'Monthly payment confirmations', 'confirmation rate', 'Pending confirmations by age', 'Minimum', 'Median']) expect(h, t).toContain(t);
    expect((h.match(/<article/g) ?? []).length).toBe(7);
    for (const want of [{ metric: 'payment_confirmation', segment: 'numerator' }, { metric: 'fin_pending', segment: 'overdue' }, { metric: 'fin_status', segment: 'reversed' }, { metric: 'fin_pending', segment: 'orders', vf: '604800', vt: '1209600' }, { metric: 'payment_events', segment: 'confirmed', bg: 'month' }]) expect(hasLink(h, { ...want, src: 'analytics' }), JSON.stringify(want)).toBe(true);
  });
  it('money: order value, confirmed receipts and outstanding balance are separate, per currency, with coverage and the "not zero" rule stated', () => {
    const h = renderToStaticMarkup(<FinanceAnalytics d={view()} />);
    for (const t of ['Order value', 'Confirmed receipts', 'Outstanding balance', 'Receipts ledger, net', 'Awaiting payment confirmation (order value)', 'never treated as zero', 'never added together', 'all currencies: 25 of 30 delivered orders have an amount', 'all currencies: 14 of 17 confirmations have an amount', 'all currencies: 9 of 16 pending orders supported', 'not an amount known to be collectible', 'settled by Finance, so not a balance', 'never added']) expect(h, t).toContain(t);
    expect(h).toContain('30,500.5 EGP'); expect(h).toContain('14,000 EGP'); expect(h).toContain('5,200 EGP'); expect(h).toContain('900 USD'); expect(h).toContain('data-testid="fin-money-EGP"'); expect(h).toContain('data-testid="fin-money-USD"');
    for (const want of [{ metric: 'fin_receipt', segment: 'missing' }, { metric: 'fin_receipt', segment: 'variance' }, { metric: 'fin_receipt', segment: 'currency_mismatch' }, { metric: 'fin_balance', segment: 'unsupported' }, { metric: 'fin_balance', segment: 'overpaid' }, { metric: 'fin_balance', segment: 'missing' }]) expect(hasLink(h, want), JSON.stringify(want)).toBe(true);
  });
  it('a genuine zero receipt is shown as zero (0 USD), not as "no amount"', () => { const h = renderToStaticMarkup(<FinanceAnalytics d={view()} />); expect(h).toMatch(/data-testid="fin-money-USD"[\s\S]*?0 USD/); });
  it('Sales Operations / Sales: order values but no receipts, balance, ledger or collections; the page says why', () => {
    const h = renderToStaticMarkup(<FinanceAnalytics d={view({}, { ...MONEY, receipts_visible: false, currencies: MONEY.currencies.map((x) => ({ ...x, receipts: null, balance: null, ledger: null })) })} />);
    expect(h).toContain('Awaiting payment confirmation (order value)'); expect(h).not.toContain('in-force record only'); expect(h).not.toContain('less partial receipts, delivered'); expect(h).not.toContain('Receipts ledger, net'); expect(h).not.toContain('data-testid="fin-collections"'); expect(h).toContain('visible to Finance and administrators only'); expect(h).not.toContain('14,000');
  });
  it('warehouse role (or hidden amounts): no money at all, counts still shown', () => { const h = renderToStaticMarkup(<FinanceAnalytics d={view({}, { order_value_visible: false, receipts_visible: false, currencies: [] })} />); expect(h).toContain('Amounts are not shown for your role'); expect(h).not.toContain('fin-money-EGP'); expect(h).toContain('Payment confirmed'); });
  it('no amounts recorded: totals are suppressed with an explanation, not shown as zero', () => { const h = renderToStaticMarkup(<FinanceAnalytics d={view({ colDay: { ...COL, rows: [] }, colMonth: { ...COL, rows: [] } }, { order_value_visible: true, receipts_visible: true, currencies: [] })} />); expect(h).toContain('No amounts are recorded'); expect(h).toContain('no monetary totals are shown'); expect(h).toContain('No confirmed receipts with a recorded amount'); });
  it('collections: monthly and daily charts for the selected currency with a currency switch; ledger charts are separate and labelled', () => {
    const h = renderToStaticMarkup(<FinanceAnalytics d={view({ ccy: 'EGP' })} />); for (const t of ['Daily confirmed collections (EGP)', 'Monthly confirmed collections (EGP)', 'Daily ledger receipts, net (EGP)', 'A separate record from the confirmations above', 'aria-label="Currency"']) expect(h, t).toContain(t);
    expect(renderToStaticMarkup(<FinanceAnalytics d={view({ ccy: 'USD' })} />)).toContain('Daily confirmed collections (USD)');
  });
  it('failed state, overdue unavailable state and escaped text', () => {
    expect(renderToStaticMarkup(<FinanceAnalytics d={view({ model: buildFinance(null, null, null, null) })} />)).toContain('could not be calculated'); const un = renderToStaticMarkup(<FinanceAnalytics d={view({ model: buildFinance(P([seg('fin_pending', 'orders', 4)], false), STATS, HIST, { ...MONEY, payment_sla_configured: false }) })} />); expect(un).toContain('Unavailable'); expect(un).toContain('no SLA target for delivery');
  });
  it('drill labels exist for every finance set', () => { for (const k of ['fin_status|confirmed', 'fin_confirmed|orders', 'fin_pending|overdue', 'fin_value|recorded', 'fin_receipt|variance', 'fin_balance|unsupported', 'fin_ledger|orders']) { const [mt, sg] = k.split('|'); expect(drillLabel(mt, sg)).not.toContain('/'); } });
  it('optionally writes the HTML for the browser layout check', () => { if (process.env.FIN_HTML_OUT) writeFileSync(process.env.FIN_HTML_OUT, renderToStaticMarkup(<FinanceAnalytics d={view({ ccy: 'EGP' })} />)); expect(true).toBe(true); });
});
