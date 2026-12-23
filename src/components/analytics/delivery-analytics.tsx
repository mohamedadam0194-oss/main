import Link from 'next/link';
import { GRAIN_LABELS, type Grain } from '@/lib/dashboard/config';
import { buildSeries, bucketLabel, type SeriesPayload } from '@/lib/dashboard/build';
import { drillHref } from '@/lib/dashboard/links';
import { dur, seriesMeans, type SeriesStatsPayload } from '@/lib/analytics/stats';
import type { DeliveryModel } from '@/lib/analytics/delivery';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';
import { ColumnChart, SplitBar, StackedBars, ValueLineChart } from '@/components/dashboard/charts';
import { DurationTable } from './warehouse-analytics';

export interface DeliveryViewData { model: DeliveryModel; series: SeriesPayload | null; seriesStats: SeriesStatsPayload | null; query: KpiQuery; raw: RawParams; grain: Grain }
const link = (raw: RawParams, metric: string, segment: string, text: string, rep?: string) => <Link href={drillHref(raw, metric, segment, { src: 'analytics', rep })} prefetch={false} className="-my-1 inline-block min-h-8 min-w-6 py-1 text-brand underline">{text}</Link>;

export function DeliveryAnalytics({ d }: { d: DeliveryViewData }) {
  const { model: m, raw, grain } = d;
  if (m.failed) return <div role="alert" className="rounded-control border border-late-fill bg-late-bg p-3 text-body text-late-text">Delivery figures could not be calculated. Nothing is shown as zero.</div>;
  const days = (['day', 'week', 'month'] as const).map((g) => ({ g, pts: buildSeries(d.series, `del_${g}`, g, ['orders']) }));
  const ver = buildSeries(d.series, 'ver', grain, ['confirmed']); const vmean = seriesMeans(d.seriesStats, 'verif', grain);
  return (
    <div className="space-y-4">
      <p className="text-body text-ink" data-testid="del-period">{d.query.period.label} · Africa/Cairo.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="del-cards">
        {m.cards.map((c) => (
          <article key={c.id} aria-label={c.label} className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="text-note font-medium text-ink" title={c.note}>{c.label}</h3>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{c.display === 'N/A' || c.display === 'Unavailable' ? c.display : link(raw, c.metric, c.segment, c.display)}</p>{c.sub && <p className="text-note text-muted">{c.sub}</p>}<p className="mt-1 text-note text-muted">{c.note}</p></article>))}
      </div>
      <div role="note" className="rounded-group border border-wait-fill bg-wait-bg p-3 text-body text-wait-text" data-testid="late-vs-overdue"><b>Delivered late and overdue now are different things.</b> “Delivered late” counts deliveries already made after the expected date: it is history and can only grow as time passes. “Overdue now” counts orders still waiting, past their date: it is open work and falls when they are delivered. An order whose delivery was reversed returns to overdue and leaves delivered-late.</div>

      <section aria-label="Delivery times" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="mb-2 text-body font-semibold">Delivery and verification times: minimum, mean, median, maximum</h3>
        <DurationTable raw={raw} rows={[m.deliveryTime, m.verificationTime, m.lateTime, m.overdueTime]} />
        <p className="mt-2 text-note text-muted">Orders whose timestamps are missing or out of order are listed and linked, never averaged. “How late” and “How overdue” measure from the expected collection date.</p></section>

      <div className="grid gap-3 lg:grid-cols-2">
        {days.map(({ g, pts }) => <ColumnChart key={g} title={`${GRAIN_LABELS[g]} deliveries`} caption="Orders delivered in each period (by delivery date)" points={pts.map((p) => ({ label: bucketLabel(p.bucket, g), value: p.values.orders, href: drillHref(raw, 'delivered', 'orders', { bucket: p.bucket, grain: g, src: 'analytics' }) }))} />)}
        <SplitBar title="Delivered vs pending" caption="Orders received in the period: delivered by its end, or not yet" a={{ label: 'Delivered', value: m.cohort.delivered, href: drillHref(raw, 'delivery_completion', 'numerator', { src: 'analytics' }) }} b={{ label: 'Not yet delivered', value: m.cohort.pending, href: drillHref(raw, 'delivery_completion', 'not_delivered', { src: 'analytics' }) }} />
        <SplitBar title="Delivered: verified vs unverified" caption="Orders delivered in the period" a={{ label: 'Verified', value: m.verification.verified, href: drillHref(raw, 'delivery_confirmation', 'numerator', { src: 'analytics' }) }} b={{ label: 'Unverified', value: m.verification.unverified, href: drillHref(raw, 'delivery_confirmation', 'pending_confirmation', { src: 'analytics' }) }} />
        <ColumnChart title={`${GRAIN_LABELS[grain]} verifications`} caption="Deliveries verified in each period (by verification date)" color="var(--chart-2)" points={ver.map((p) => ({ label: bucketLabel(p.bucket, grain), value: p.values.confirmed, href: drillHref(raw, 'verification_events', 'confirmed', { bucket: p.bucket, grain, src: 'analytics' }) }))} />
        <ValueLineChart title="Verification time over time" caption="Mean time from delivery to verification, per period" color="var(--chart-2)" points={vmean.map((p) => ({ label: bucketLabel(p.bucket, grain), value: p.avg, n: p.n }))} format={(v) => dur(v)} />
        <StackedBars title="Deliveries by representative" caption="Orders delivered in the period: verified and unverified" aLabel="Verified" bLabel="Unverified" rows={m.reps.map((r) => ({ label: r.name, a: r.verified, b: r.unverified, hrefA: r.rep_id ? drillHref(raw, 'delivery_confirmation', 'numerator', { rep: r.rep_id, src: 'analytics' }) : undefined, hrefB: r.rep_id ? drillHref(raw, 'delivery_confirmation', 'pending_confirmation', { rep: r.rep_id, src: 'analytics' }) : undefined }))} />
        <ColumnChart title="Delivered late: how late (history)" caption="Deliveries made after the expected date, by how late. Already delivered." color="var(--chart-1)" points={m.lateBins.map((b) => ({ label: b.label, value: b.n, href: b.n > 0 ? drillHref(raw, 'on_time_delivery', 'late', { src: 'analytics', vf: b.from, vt: b.to }) : undefined }))} />
        <ColumnChart title="Overdue now: how overdue (open work)" caption="Orders not yet delivered past the expected date, by how overdue." color="var(--chart-3)" points={m.overdueBins.map((b) => ({ label: b.label, value: b.n, href: b.n > 0 ? drillHref(raw, 'delayed', 'past_deadline', { src: 'analytics', vf: b.from, vt: b.to }) : undefined }))} />
      </div>

      <section aria-label="By representative" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="mb-2 text-body font-semibold">Deliveries by representative</h3>
        {m.reps.length === 0 ? <p className="py-3 text-center text-body text-muted" role="status">No deliveries or overdue orders in this period.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-start text-body" data-testid="del-rep-table"><thead><tr className="border-b border-line text-note"><th scope="col" className="py-1 pe-3">Representative</th><th scope="col" className="py-1 pe-3 text-right">Delivered</th><th scope="col" className="py-1 pe-3 text-right">Verified</th><th scope="col" className="py-1 pe-3 text-right">Unverified</th><th scope="col" className="py-1 pe-3 text-right">Delivered late (history)</th><th scope="col" className="py-1 text-right">Overdue now</th></tr></thead>
            <tbody>{m.reps.map((r) => <tr key={r.rep_id ?? 'none'} className="border-b border-line"><th scope="row" className="py-1 pe-3 font-normal">{r.name}</th>
              {([['delivered', 'delivered', 'orders'], ['verified', 'delivery_confirmation', 'numerator'], ['unverified', 'delivery_confirmation', 'pending_confirmation'], ['late', 'on_time_delivery', 'late'], ['overdue', 'delayed', 'past_deadline']] as const).map(([k, metric, segment]) => <td key={k} className="py-1 pe-3 text-right tabular-nums last:pe-0">{r[k] > 0 && r.rep_id ? link(raw, metric, segment, String(r[k]), r.rep_id) : r[k]}</td>)}</tr>)}</tbody></table></div>)}</section>
    </div>
  );
}
