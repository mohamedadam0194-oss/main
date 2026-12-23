import Link from 'next/link';
import { GRAIN_LABELS, type Grain } from '@/lib/dashboard/config';
import { buildSeries, bucketLabel, type SeriesPayload } from '@/lib/dashboard/build';
import { drillHref } from '@/lib/dashboard/links';
import { dur, seriesMeans, type SeriesStatsPayload, type DurationSummary } from '@/lib/analytics/stats';
import type { WarehouseModel } from '@/lib/analytics/warehouse';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';
import { PartsBar, MultiLineChart, ValueLineChart, HBarChart, ColumnChart } from '@/components/dashboard/charts';

export interface WarehouseViewData { model: WarehouseModel; series: SeriesPayload | null; seriesStats: SeriesStatsPayload | null; query: KpiQuery; raw: RawParams; grain: Grain }
const link = (raw: RawParams, metric: string, segment: string, text: string, extra: { vf?: number; vt?: number | null } = {}) => <Link href={drillHref(raw, metric, segment, { src: 'analytics', ...extra })} prefetch={false} className="-my-1 inline-block min-h-8 min-w-6 py-1 text-brand underline">{text}</Link>;

export function DurationTable({ rows, raw }: { rows: DurationSummary[]; raw: RawParams }) {
  return (
    <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-start text-body"><thead><tr className="border-b border-line text-note"><th scope="col" className="py-1 pe-3">Measure</th><th scope="col" className="py-1 pe-3 text-right">Orders (n)</th><th scope="col" className="py-1 pe-3 text-right">Minimum</th><th scope="col" className="py-1 pe-3 text-right">Mean</th><th scope="col" className="py-1 pe-3 text-right">Median</th><th scope="col" className="py-1 text-right">Maximum</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.label} className="border-b border-line align-top"><th scope="row" className="py-1 pe-3 font-normal">{r.label}
          {r.excluded.length > 0 && <span className="block text-note text-muted">Left out: {r.excluded.map((e, i) => <span key={e.segment}>{i ? '; ' : ''}{link(raw, e.metric, e.segment, `${e.n} ${e.label}`)}</span>)}</span>}</th>
          <td className="py-1 pe-3 text-right tabular-nums">{r.n ? link(raw, r.metric, r.segment, String(r.n)) : '0'}</td><td className="py-1 pe-3 text-right tabular-nums">{r.min}</td><td className="py-1 pe-3 text-right tabular-nums font-medium">{r.avg}</td><td className="py-1 pe-3 text-right tabular-nums">{r.median}</td><td className="py-1 text-right tabular-nums">{r.max}</td></tr>))}</tbody></table></div>
  );
}

export function WarehouseAnalytics({ d }: { d: WarehouseViewData }) {
  const { model: m, raw, grain } = d; const lab = (b: string) => bucketLabel(b, grain);
  if (m.failed) return <div role="alert" className="rounded-control border border-late-fill bg-late-bg p-3 text-body text-late-text">Warehouse figures could not be calculated. Nothing is shown as zero.</div>;
  const recv = buildSeries(d.series, 'recv', grain, ['orders']), ready = buildSeries(d.series, 'ready', grain, ['orders']); const prep = seriesMeans(d.seriesStats, 'prep', grain), wait = seriesMeans(d.seriesStats, 'wait', grain);
  const hdur = (v: number) => dur(v);
  return (
    <div className="space-y-4">
      <p className="text-body text-ink" data-testid="wh-period">{d.query.period.label} · Africa/Cairo · {d.query.mode === 'asof' ? 'stage positions are read as of the end of the period' : 'stage positions are read as they are now'}.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="wh-cards">
        {m.cards.map((c) => (
          <article key={c.id} aria-label={c.label} className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="text-note font-medium text-ink" title={c.note ?? undefined}>{c.label}</h3>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{c.display === 'N/A' || c.display === 'Unavailable' ? c.display : link(raw, c.metric, c.segment, c.display)}</p>{c.sub && <p className="text-note text-muted">{c.sub}</p>}{c.note && <p className="mt-1 text-note text-muted">{c.note}</p>}</article>))}
      </div>
      <section aria-label="Preparation time" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="mb-2 text-body font-semibold">Preparation time: minimum, mean, median, maximum</h3>
        <DurationTable raw={raw} rows={[m.prep, m.wait]} />
        <p className="mt-2 text-note text-muted">Only orders with both timestamps in a valid order are measured; the others are listed above and opened with their link, never averaged or counted as zero. Preparation time runs from the start of preparation to ready for collection, for orders that became ready in the period.</p></section>

      <div className="grid gap-3 lg:grid-cols-2">
        <PartsBar title="Warehouse status distribution" caption="Open warehouse work at the end of the period" parts={m.status.map((s) => ({ label: s.label, n: s.n, href: drillHref(raw, s.metric, s.segment, { src: 'analytics' }) }))} />
        <MultiLineChart title={`${GRAIN_LABELS[grain]} processing`} caption="Orders received by the warehouse and orders that became ready, per period" labels={recv.map((p) => lab(p.bucket))} series={[{ name: 'Received by warehouse', values: recv.map((p) => p.values.orders) }, { name: 'Ready for collection', values: ready.map((p) => p.values.orders) }]} />
        <ValueLineChart title="Preparation performance over time" caption="Mean preparation time (start → ready) per period; gaps are periods with no measurable order" points={prep.map((p) => ({ label: lab(p.bucket), value: p.avg, n: p.n }))} format={hdur} />
        <ValueLineChart title="Wait before preparation over time" caption="Mean time from warehouse receipt to preparation start, per period" color="var(--chart-3)" points={wait.map((p) => ({ label: lab(p.bucket), value: p.avg, n: p.n }))} format={hdur} />
      </div>

      <section aria-label="Stages" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="mb-1 text-body font-semibold">Pending by stage and the stages with the longest waits</h3>
        {(m.longestClosed || m.oldestOpen) && <p className="mb-2 rounded-control bg-brand-soft p-2 text-body text-brand" data-testid="longest">
          {m.longestClosed && <>Longest typical time in a stage: <b>{m.longestClosed.stage.label.toLowerCase()}</b> — mean {m.longestClosed.closed.avg} (n={m.longestClosed.closed.n}). </>}
          {m.oldestOpen && <>Oldest order sitting in a stage now: <b>{m.oldestOpen.stage.label.toLowerCase()}</b> — {dur(m.oldestOpen.openOldest)}.</>}</p>}
        <div className="overflow-x-auto"><table className="w-full min-w-[46rem] text-start text-body" data-testid="stage-table"><thead><tr className="border-b border-line text-note"><th scope="col" className="py-1 pe-3">Stage</th><th scope="col" className="py-1 pe-3 text-right">In stage now</th><th scope="col" className="py-1 pe-3 text-right">Mean / oldest age now</th><th scope="col" className="py-1 pe-3 text-right">Delayed now</th><th scope="col" className="py-1 pe-3 text-right">Time in stage, completed: mean</th><th scope="col" className="py-1 pe-3 text-right">Median</th><th scope="col" className="py-1 text-right">Maximum</th></tr></thead>
          <tbody>{m.stages.map((s) => (
            <tr key={s.stage.id} className={`border-b border-line align-top ${m.longestClosed?.stage.id === s.stage.id ? 'bg-brand-soft' : ''}`}><th scope="row" className="py-1 pe-3 font-normal">{s.stage.label}<span className="block text-note text-muted">{s.stage.closedLabel}</span></th>
              <td className="py-1 pe-3 text-right tabular-nums">{s.open === null ? 'Unavailable' : s.open === 0 ? '0' : link(raw, 'wh_open', s.stage.id, String(s.open))}</td><td className="py-1 pe-3 text-right tabular-nums">{s.openMean === null ? '—' : `${dur(s.openMean)} / ${dur(s.openOldest)}`}</td>
              <td className="py-1 pe-3 text-right tabular-nums">{s.delayed === null ? '—' : s.delayed === 0 ? '0' : link(raw, 'wh_delayed', `in:${s.stage.id}`, String(s.delayed))}</td>
              <td className="py-1 pe-3 text-right tabular-nums font-medium">{s.closed.avg}{s.closed.n > 0 && <span className="block text-note font-normal text-muted">n={s.closed.n}</span>}</td><td className="py-1 pe-3 text-right tabular-nums">{s.closed.median}</td><td className="py-1 text-right tabular-nums">{s.closed.max}</td></tr>))}</tbody></table></div>
        <p className="mt-2 text-note text-muted">Each open order is in exactly one stage — the one its latest event puts it in. “Preparing” is active work, the others are waits; all are shown as time in stage so they can be compared. Highlighted: the stage with the longest mean completed time.</p></section>

      <div className="grid gap-3 lg:grid-cols-2">
        <HBarChart title="Pending by stage" caption="Orders in each stage at the end of the period" bars={m.stages.map((s) => ({ label: s.stage.label, value: s.open ?? 0, href: s.open ? drillHref(raw, 'wh_open', s.stage.id, { src: 'analytics' }) : undefined }))} />
        <HBarChart title="Warehouse delays by stage" caption="Open orders past their expected date (or SLA target), by the stage they are in" color="var(--chart-3)" bars={m.stages.map((s) => ({ label: s.stage.label, value: s.delayed ?? 0, href: s.delayed ? drillHref(raw, 'wh_delayed', `in:${s.stage.id}`, { src: 'analytics' }) : undefined }))} />
        <ColumnChart title="How overdue the delayed warehouse orders are" caption={`Delay = time since the expected collection date. ${m.delayedTotal ?? 0} delayed order(s); orders delayed only through an SLA target have no date to measure and are not in the bars.`} unit="orders" color="var(--chart-3)"
          points={m.delayHist.map((b) => ({ label: b.label, value: b.n, href: b.n > 0 ? drillHref(raw, 'wh_delayed', 'orders', { src: 'analytics', vf: b.from, vt: b.to }) : undefined }))} />
      </div>
      {m.slaConfigured === false && <p className="text-note text-muted" role="note">No SLA targets are configured, so “delayed” uses the expected collection date only.</p>}
    </div>
  );
}
