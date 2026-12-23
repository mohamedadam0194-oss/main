import Link from 'next/link';
import { formatMoney } from '@/lib/format';
import { GRAIN_LABELS, type Grain } from '@/lib/dashboard/config';
import { buildSeries, bucketLabel, type SeriesPayload } from '@/lib/dashboard/build';
import { drillHref, analyticsHref } from '@/lib/dashboard/links';
import { collectionPoints, pickCurrency, type FinanceModel, type CollectionsPayload } from '@/lib/analytics/finance';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';
import { PartsBar, ColumnChart, LineChart, HBarChart } from '@/components/dashboard/charts';
import { DurationTable } from './warehouse-analytics';

export interface FinanceViewData { model: FinanceModel; series: SeriesPayload | null; colDay: CollectionsPayload | null; colMonth: CollectionsPayload | null; query: KpiQuery; raw: RawParams; grain: Grain; ccy?: string }
const link = (raw: RawParams, metric: string, segment: string, text: string, extra: { vf?: number; vt?: number | null } = {}) => <Link href={drillHref(raw, metric, segment, { src: 'analytics', ...extra })} prefetch={false} className="-my-1 inline-block min-h-8 min-w-6 py-1 text-brand underline">{text}</Link>;
const amt = (x: { total: number | string | null } | null | undefined, ccy: string) => (x && x.total !== null ? formatMoney(Math.round(Number(x.total) * 100) / 100, ccy) : null);

/** One measure: label and total on the first line, coverage and notes underneath — stacked so nothing is hidden off-screen on a phone. */
function MoneyRow({ label, sub, total, children }: { label: string; sub: string; total: string | null; children: React.ReactNode }) {
  return (<div className="px-3 py-2"><dt className="flex items-baseline justify-between gap-3"><span className="text-body">{label}<span className="block text-note text-muted">{sub}</span></span><span className="whitespace-nowrap text-section tabular-nums">{total ?? '—'}</span></dt><dd className="mt-1 text-note text-ink">{children}</dd></div>);
}
export function FinanceAnalytics({ d }: { d: FinanceViewData }) {
  const { model: m, raw, grain } = d;
  if (m.failed) return <div role="alert" className="rounded-control border border-late-fill bg-late-bg p-3 text-body text-late-text">Finance figures could not be calculated. Nothing is shown as zero.</div>;
  const evDay = buildSeries(d.series, 'ev_day', 'day', ['confirmed']), evMonth = buildSeries(d.series, 'ev_month', 'month', ['confirmed']); const rate = buildSeries(d.series, 'rate', grain, ['numerator', 'denominator'], { num: 'numerator', den: 'denominator' });
  const mon = m.money; const cov = m.coverage; const cardOf = (id: string) => m.cards.find((c) => c.id === id)!;
  const pick = pickCurrency(d.colDay, mon, d.ccy); const ccy = pick.current;
  const confDay = collectionPoints(d.colDay, 'confirmed', ccy), confMonth = collectionPoints(d.colMonth, 'confirmed', ccy), ledDay = collectionPoints(d.colDay, 'ledger', ccy), ledMonth = collectionPoints(d.colMonth, 'ledger', ccy);
  const hasLedger = [...ledDay, ...ledMonth].some((p) => p.total !== 0 || p.n > 0); const round = (v: number) => Math.round(v * 100) / 100;
  return (
    <div className="space-y-4">
      <p className="text-body text-ink" data-testid="fin-period">{d.query.period.label} · Africa/Cairo · {d.query.mode === 'asof' ? 'reversals recorded after the end of the period are not applied' : 'reversals are applied up to now'}.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="fin-cards">
        {m.cards.map((c) => (
          <article key={c.id} aria-label={c.label} className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="text-note font-medium text-ink" title={c.note}>{c.label}</h3>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{c.unavailable || c.display === 'N/A' || c.display === 'Unavailable' ? c.display : link(raw, c.metric, c.segment, c.display)}</p>{c.sub && <p className="text-note text-muted">{c.sub}</p>}<p className="mt-1 text-note text-muted">{c.note}</p></article>))}
      </div>

      <section aria-label="Time to confirm" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="mb-2 text-body font-semibold">Delivery → payment confirmation time</h3><DurationTable raw={raw} rows={[m.pay]} />
        <p className="mt-2 text-note text-muted">Measured from delivery to the confirmation, for payments confirmed in the period. Orders with a missing or out-of-order endpoint are listed and linked, never averaged.</p></section>

      <div className="grid gap-3 lg:grid-cols-2">
        <HBarChart title="Confirmed vs pending" caption="Orders delivered in the period" color="var(--chart-2)" bars={[{ label: 'Payment confirmed', value: Number(cardOf('confirmed').display.replace(/,/g, '')) || 0, href: drillHref(raw, 'payment_confirmation', 'numerator', { src: 'analytics' }) }, { label: 'Payment pending', value: Number(cardOf('pending').display.replace(/,/g, '')) || 0, href: drillHref(raw, 'payment_confirmation', 'pending_payment', { src: 'analytics' }) }]} />
        <PartsBar title="Payment status distribution" caption="Orders delivered in the period, each in exactly one status" parts={m.status.map((s) => ({ label: s.label, n: s.n, href: drillHref(raw, s.metric, s.segment, { src: 'analytics' }) }))} />
        <ColumnChart title="Daily payment confirmations" caption="Payments confirmed per day (by confirmation date)" color="var(--chart-2)" points={evDay.map((p) => ({ label: bucketLabel(p.bucket, 'day'), value: p.values.confirmed, href: drillHref(raw, 'payment_events', 'confirmed', { bucket: p.bucket, grain: 'day', src: 'analytics' }) }))} />
        <ColumnChart title="Monthly payment confirmations" caption="Payments confirmed per month" color="var(--chart-2)" points={evMonth.map((p) => ({ label: bucketLabel(p.bucket, 'month'), value: p.values.confirmed, href: drillHref(raw, 'payment_events', 'confirmed', { bucket: p.bucket, grain: 'month', src: 'analytics' }) }))} />
        <LineChart title={`${GRAIN_LABELS[grain]} confirmation rate`} caption="Share of orders delivered in each period whose payment is confirmed; gaps = nothing delivered" color="var(--chart-2)" points={rate.map((p) => ({ label: bucketLabel(p.bucket, grain), value: p.rate, detail: `${p.values.numerator} of ${p.values.denominator}` }))} />
        <ColumnChart title="Pending confirmations by age" caption="Delivered orders awaiting payment confirmation, by time since delivery" color="var(--chart-3)" points={m.ageBins.map((b) => ({ label: b.label, value: b.n, href: b.n > 0 ? drillHref(raw, 'fin_pending', 'orders', { src: 'analytics', vf: b.from, vt: b.to }) : undefined }))} />
      </div>

      <section aria-label="Money" className="min-w-0 rounded-group border border-line bg-surface p-3" data-testid="fin-money"><h3 className="mb-1 text-body font-semibold">Money: order value, confirmed receipts and outstanding balance</h3>
        <p className="mb-2 text-note text-ink">Three different things, never mixed: <b>order value</b> is the amount entered on the order; <b>confirmed receipts</b> are the amounts on Finance’s payment confirmation records; the <b>outstanding balance</b> is the order value of delivered orders still awaiting confirmation, less partial receipts recorded in the receipts ledger. Currencies are never added together, a missing amount is counted but never treated as zero, and only orders with a recorded amount are summed.</p>
        {!mon || !mon.order_value_visible ? <p role="status" className="text-body text-muted">Amounts are not shown for your role.</p> : mon.currencies.length === 0 ? <p role="status" className="text-body text-ink">No amounts are recorded for the orders in this period, so no monetary totals are shown. Counts above are unaffected.</p> : (
          <div className="space-y-3">
            {mon.currencies.map((c) => (
              <div key={c.currency} data-testid={`fin-money-${c.currency}`} className="rounded-control border border-line"><h4 className="border-b border-line bg-canvas px-3 py-1.5 text-body font-semibold">{c.currency}</h4>
                <dl className="divide-y divide-line">
                  <MoneyRow label="Order value" sub="orders delivered in the period" total={amt(c.order_value, c.currency)}>{c.order_value ? `${c.order_value.n} order(s) with an amount` : 'none'} · all currencies: {cov.valueRecorded} of {cov.valueRecorded + cov.valueMissing} delivered orders have an amount {cov.valueMissing > 0 && <>({link(raw, 'fin_value', 'missing', `${cov.valueMissing} without`)})</>}</MoneyRow>
                  <MoneyRow label="Awaiting payment confirmation (order value)" sub="delivered, not yet confirmed, at the end of the period" total={amt(c.pending_value, c.currency)}>{c.pending_value ? `${c.pending_value.n} order(s) with an amount` : 'none'} · this is order value, not an amount known to be collectible</MoneyRow>
                  {mon.receipts_visible && <>
                    <MoneyRow label="Confirmed receipts" sub="payments confirmed in the period, in-force record only" total={amt(c.receipts, c.currency)}>{c.receipts ? `${c.receipts.n} record(s) with an amount` : 'none'} · all currencies: {cov.receiptRecorded} of {cov.receiptRecorded + cov.receiptMissing} confirmations have an amount {cov.receiptMissing > 0 && <>({link(raw, 'fin_receipt', 'missing', `${cov.receiptMissing} without — not counted as zero`)})</>}{cov.variance > 0 && <> · {link(raw, 'fin_receipt', 'variance', `${cov.variance} differ from the order value`)} (settled by Finance, so not a balance)</>}{cov.mismatch > 0 && <> · {link(raw, 'fin_receipt', 'currency_mismatch', `${cov.mismatch} in a different currency than the order`)}</>}</MoneyRow>
                    <MoneyRow label="Outstanding balance" sub="order value less partial receipts, delivered and not yet confirmed" total={amt(c.balance, c.currency)}>{c.balance ? `${c.balance.n} order(s)` : 'none'} · all currencies: {cov.balanceRecorded} of {cov.pendingTotal} pending orders supported{cov.balanceMissing > 0 && <> · {link(raw, 'fin_balance', 'missing', `${cov.balanceMissing} no order amount`)}</>}{cov.balanceUnsupported > 0 && <> · {link(raw, 'fin_balance', 'unsupported', `${cov.balanceUnsupported} unsupported (receipts in another currency)`)} left out</>}{(c.balance?.overpaid ?? 0) > 0 && <> · {link(raw, 'fin_balance', 'overpaid', `${c.balance!.overpaid} overpaid (balance shown as 0)`)}</>}</MoneyRow>
                    <MoneyRow label="Receipts ledger, net" sub="partial receipts recorded in the period, less reversals" total={amt(c.ledger, c.currency)}>{c.ledger ? <>{link(raw, 'fin_ledger', 'orders', `${c.ledger.n} order(s)`)} with ledger entries</> : 'no ledger entries'} · shown separately from confirmed receipts; the two are never added</MoneyRow></>}
                </dl></div>))}
            {!mon.receipts_visible && <p className="text-note text-muted" role="note">Confirmed receipts, the outstanding balance and collections are visible to Finance and administrators only.</p>}
          </div>)}
      </section>

      {mon?.receipts_visible && (
        <section aria-label="Collections" className="min-w-0 space-y-3" data-testid="fin-collections"><div className="flex flex-wrap items-center gap-3"><h3 className="text-body font-semibold">Collections</h3>
          {pick.options.length > 1 && <nav aria-label="Currency" className="flex flex-wrap gap-2 text-body">{pick.options.map((o) => o === ccy ? <b key={o} className="rounded-control bg-brand-soft px-2 py-1 text-brand">{o}</b> : <Link key={o} href={analyticsHref(raw, { ccy: o })} prefetch={false} className="inline-block min-h-6 rounded px-2 py-1 text-brand underline">{o}</Link>)}</nav>}</div>
          {ccy === null ? <p role="status" className="rounded-group border border-dashed border-line bg-surface p-4 text-body text-ink">No confirmed receipts with a recorded amount in this period, so no collections are charted. Confirmations recorded without an amount are not treated as zero.</p> : (
            <div className="grid gap-3 lg:grid-cols-2">
              <ColumnChart title={`Daily confirmed collections (${ccy})`} caption="Amounts on payment confirmation records, by confirmation date; confirmations without an amount are not included (see the table)" unit={ccy} color="var(--chart-2)" points={confDay.map((p) => ({ label: bucketLabel(p.bucket, 'day'), value: round(p.total), href: p.n + p.missing > 0 ? drillHref(raw, 'fin_receipt', 'recorded', { bucket: p.bucket, grain: 'day', src: 'analytics' }) : undefined }))} />
              <ColumnChart title={`Monthly confirmed collections (${ccy})`} caption="Same, per month" unit={ccy} color="var(--chart-2)" points={confMonth.map((p) => ({ label: bucketLabel(p.bucket, 'month'), value: round(p.total), href: p.n + p.missing > 0 ? drillHref(raw, 'fin_receipt', 'recorded', { bucket: p.bucket, grain: 'month', src: 'analytics' }) : undefined }))} />
              {hasLedger && <ColumnChart title={`Daily ledger receipts, net (${ccy})`} caption="Partial receipts recorded per day, less reversals. A separate record from the confirmations above." unit={ccy} color="var(--chart-1)" points={ledDay.map((p) => ({ label: bucketLabel(p.bucket, 'day'), value: round(p.total) }))} />}
              {hasLedger && <ColumnChart title={`Monthly ledger receipts, net (${ccy})`} caption="Same, per month" unit={ccy} color="var(--chart-1)" points={ledMonth.map((p) => ({ label: bucketLabel(p.bucket, 'month'), value: round(p.total) }))} />}
            </div>)}
        </section>)}
    </div>
  );
}
