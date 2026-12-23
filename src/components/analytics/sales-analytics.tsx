import Link from 'next/link';
import { formatMoney } from '@/lib/format';
import { GRAIN_LABELS, type Grain } from '@/lib/dashboard/config';
import { bucketLabel } from '@/lib/dashboard/build';
import { drillHref } from '@/lib/dashboard/links';
import { MEASURES, MEASURE_BY_ID, MIN_SAMPLE, MAX_CHARTED, rankReps, bestOf, totalRow, valueSummary, fmtMeasure, type SalesPayload, type SalesRow, type Measure } from '@/lib/analytics/sales';
import type { RepSeriesPayload } from '@/server/analytics';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';
import { HBarChart, StackedBars, MultiLineChart } from '@/components/dashboard/charts';

export interface SalesViewData { query: KpiQuery; raw: RawParams; grain: Grain; payload: SalesPayload | null; series: RepSeriesPayload | null; repOptions: { id: string; name: string }[]; selected: string[]; rankBy: string; errors: string[] }

/** Checkbox list + ranking measure, rendered inside the shared filter form so one Apply updates everything. */
export function SalesSelector({ repOptions, selected, rankBy }: { repOptions: { id: string; name: string }[]; selected: string[]; rankBy: string }) {
  return (
    <details className="mt-2" open={selected.length > 0 || rankBy !== 'submitted'}><summary className="cursor-pointer text-body font-medium text-brand">Sales: choose representatives to compare</summary>
      <fieldset className="mt-2"><legend className="text-note font-medium">Representatives (none ticked = all you can see; up to 12)</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{repOptions.map((r) => <label key={r.id} className="flex min-h-6 items-center gap-2 text-body"><input type="checkbox" name="reps" value={r.id} defaultChecked={selected.includes(r.id)} className="h-6 w-6" />{r.name}</label>)}
          {repOptions.length === 0 && <p className="text-body text-muted">No representatives are visible to you.</p>}</div></fieldset>
      <label className="mt-2 flex max-w-xs flex-col gap-1 text-note font-medium">Rank by
        <select name="rank" defaultValue={rankBy} className="rounded-control border border-control bg-surface px-2 h-10 text-body">{MEASURES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
    </details>
  );
}

const cellLink = (raw: RawParams, rep: string | null, m: Measure, text: string, enabled = true) => rep && enabled ? <Link href={drillHref(raw, m.metric, m.segment, { rep, src: 'analytics' })} prefetch={false} className="-my-1 inline-block min-h-8 min-w-6 py-1 text-brand underline">{text}</Link> : <span>{text}</span>;
const low = (m: Measure, r: SalesRow) => m.kind !== 'count' && m.sample(r) > 0 && m.sample(r) < MIN_SAMPLE;

export function SalesAnalytics({ d }: { d: SalesViewData }) {
  const { raw, grain } = d;
  if (!d.payload) return <div role="alert" className="rounded-control border border-late-fill bg-late-bg p-3 text-body text-late-text">Sales figures could not be calculated. Nothing is shown as zero.</div>;
  const all = d.payload.rows; const shown = d.selected.length ? all.filter((r) => r.rep_id && d.selected.includes(r.rep_id)) : all;
  const idle = d.selected.filter((id) => !all.some((r) => r.rep_id === id)).map((id) => d.repOptions.find((o) => o.id === id)?.name ?? 'Unknown representative');
  const measure = MEASURE_BY_ID.get(d.rankBy) ?? MEASURES[0]; const ranked = rankReps(shown, measure); const total = totalRow(shown);
  const byVolume = [...shown].sort((a, b) => b.submitted - a.submitted || a.name.localeCompare(b.name));
  const axis = d.series?.axes[grain] ?? []; const labels = axis.map((b) => bucketLabel(b, grain)); const charted = byVolume.slice(0, MAX_CHARTED);
  const line = (key: string) => charted.map((r) => ({ name: r.name, values: axis.map((b) => d.series?.rows.find((x) => x.key === key && x.rep_id === r.rep_id && x.bucket === b)?.n ?? 0) }));
  const ms = d.payload.money_visible;
  return (
    <div className="space-y-4">
      <p className="text-body text-ink" data-testid="sales-scope">{shown.length} representative{shown.length === 1 ? '' : 's'} shown{d.selected.length ? ' (your selection)' : ' (everyone you can see)'} · {d.query.period.label} · Africa/Cairo.</p>
      {d.errors.length > 0 && <div role="alert" className="rounded-control border border-wait-fill bg-wait-bg p-3 text-body text-wait-text"><ul className="list-disc ps-5">{d.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}
      {idle.length > 0 && <p role="status" className="rounded-control border border-line bg-surface p-2 text-body text-ink">No activity in this period for: {idle.join(', ')}.</p>}
      {shown.length === 0 ? <p role="status" className="rounded-group border border-dashed border-line bg-surface p-6 text-center text-body text-ink">No representative activity in this period for these filters.</p> : (<>
        <section aria-label="Representative figures" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="mb-2 text-body font-semibold">Representative figures</h3>
          <div className="overflow-x-auto"><table className="w-full min-w-[56rem] text-start text-body" data-testid="rep-table">
            <thead><tr className="border-b border-line text-note"><th scope="col" className="py-1 pe-3">Representative</th>{MEASURES.map((m) => <th key={m.id} scope="col" className="py-1 pe-3 text-right" title={m.note}>{m.label}</th>)}</tr></thead>
            <tbody>{shown.map((r) => <tr key={r.rep_id ?? 'none'} className="border-b border-line"><th scope="row" className="py-1 pe-3 font-normal">{r.name}</th>
              {MEASURES.map((m) => { const v = m.value(r); const txt = fmtMeasure(m, v); return <td key={m.id} className="py-1 pe-3 text-right tabular-nums">{cellLink(raw, r.rep_id, m, txt, m.kind === 'count' || v !== null)}{m.kind !== 'count' && v !== null && <span className={`block text-note ${low(m, r) ? 'text-wait-text' : 'text-muted'}`}>n={m.sample(r)}{low(m, r) ? ' (low)' : ''}</span>}</td>; })}</tr>)}</tbody>
            <tfoot><tr className="border-t-2 border-line font-medium"><th scope="row" className="py-1 pe-3">All shown</th>{MEASURES.map((m) => <td key={m.id} className="py-1 pe-3 text-right tabular-nums">{fmtMeasure(m, m.value(total))}{m.kind !== 'count' && <span className="block text-note font-normal text-muted">n={m.sample(total)}</span>}</td>)}</tr></tfoot></table></div>
          <p className="mt-2 text-note text-muted">Submitted counts orders Sales submitted in the period (a later cancellation does not remove it). Delivered, Completed and Cancelled count events in the period; Pending and Delayed are the position at the end of it. Delivery rate uses orders received in the period. “n” is the number of orders behind a rate or average; below {MIN_SAMPLE} it is flagged (low). Totals weight each average by its orders.</p></section>

        <section aria-label="Ranking" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="text-body font-semibold">Ranking by {measure.label.toLowerCase()}</h3>
          <p className="mb-2 text-note text-muted">{measure.direction === 'lower' ? 'Lower is better.' : 'Higher is better.'} {measure.note} Equal values share a rank; representatives without a value (N/A) are listed last. Change the measure under “Sales: choose representatives to compare”.</p>
          <ol className="space-y-1.5" data-testid="ranking">{ranked.map((x) => { const max = Math.max(1e-9, ...ranked.map((y) => y.value ?? 0)); return (
            <li key={x.row.rep_id ?? 'none'} className="grid grid-cols-[2rem_minmax(0,8rem)_1fr_auto] items-center gap-2 text-body"><span className="font-semibold tabular-nums">{x.rank ?? '—'}</span><span className="truncate" title={x.row.name}>{x.row.name}</span>
              <span className="h-3 rounded-control bg-sunken" aria-hidden="true"><span className="block h-3 rounded-control bg-brand" style={{ width: `${x.value === null ? 0 : (x.value / max) * 100}%` }} /></span>
              <span className="tabular-nums">{fmtMeasure(measure, x.value)}{measure.kind !== 'count' && x.value !== null && <span className={`ms-1 text-note ${x.lowSample ? 'text-wait-text' : 'text-muted'}`}>n={x.sample}{x.lowSample ? ' (low)' : ''}</span>}</span></li>); })}</ol></section>

        <div className="grid gap-3 lg:grid-cols-2">
          <HBarChart title="Orders submitted by representative" bars={byVolume.map((r) => ({ label: r.name, value: r.submitted, href: r.rep_id ? drillHref(raw, 'submitted', 'orders', { rep: r.rep_id, src: 'analytics' }) : undefined }))} />
          <StackedBars title="Delivered vs pending" caption="Delivered in the period and still pending at its end, per representative" aLabel="Delivered" bLabel="Pending" rows={byVolume.map((r) => ({ label: r.name, a: r.delivered, b: r.pending, hrefA: r.rep_id ? drillHref(raw, 'delivered', 'orders', { rep: r.rep_id, src: 'analytics' }) : undefined, hrefB: r.rep_id ? drillHref(raw, 'pending', 'orders', { rep: r.rep_id, src: 'analytics' }) : undefined }))} />
          <MultiLineChart title={`${GRAIN_LABELS[grain]} volume submitted`} caption="Orders submitted per period, per representative" labels={labels} series={line('submitted')} hidden={Math.max(0, shown.length - charted.length)} />
          <MultiLineChart title={`${GRAIN_LABELS[grain]} deliveries`} caption="Orders delivered per period, per representative" labels={labels} series={line('delivered')} hidden={Math.max(0, shown.length - charted.length)} />
        </div>

        <section aria-label="Side-by-side comparison" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="mb-2 text-body font-semibold">Side-by-side comparison</h3>
          <div className="overflow-x-auto"><table className="w-full text-start text-body" style={{ minWidth: `${14 + (shown.length + 1) * 8}rem` }} data-testid="compare-table">
            <thead><tr className="border-b border-line text-note"><th scope="col" className="py-1 pe-3">Measure</th>{shown.map((r) => <th key={r.rep_id ?? 'none'} scope="col" className="py-1 pe-3 text-right">{r.name}</th>)}<th scope="col" className="py-1 text-right">All shown</th></tr></thead>
            <tbody>{MEASURES.map((m) => { const best = bestOf(shown, m); return (
              <tr key={m.id} className="border-b border-line"><th scope="row" className="py-1 pe-3 font-normal"><span title={m.note}>{m.label}</span><span className="block text-note text-muted">{m.direction === 'lower' ? 'lower is better' : 'higher is better'}</span></th>
                {shown.map((r) => { const v = m.value(r); const isBest = best !== null && v !== null && Math.abs(v - best) < 1e-9; return <td key={r.rep_id ?? 'none'} className={`py-1 pe-3 text-right tabular-nums ${isBest ? 'font-semibold' : ''}`}>{fmtMeasure(m, v)}{isBest && <span className="ms-1 rounded-control bg-done-bg px-1 text-note font-medium text-done-text">best</span>}{low(m, r) && <span className="block text-note text-wait-text">n={m.sample(r)} (low)</span>}</td>; })}
                <td className="py-1 text-right tabular-nums">{fmtMeasure(m, m.value(total))}</td></tr>); })}</tbody></table></div>
          <p className="mt-2 text-note text-muted">“best” marks the better value among the representatives shown, in the better direction of each measure (fewer delays and a shorter time are better; more deliveries and a higher rate are better). Nothing is marked when fewer than two values exist or all are equal.</p></section>

        <section aria-label="Order value" className="min-w-0 rounded-group border border-line bg-surface p-3"><h3 className="mb-1 text-body font-semibold">Order value (as recorded on orders)</h3>
          <p className="mb-2 text-note text-ink"><b>This is the amount entered on submitted orders. It is not collected revenue</b> — payment is confirmed separately (see Payment confirmation on the Overview Dashboard and in Finance). Cancelled orders are left out. Only orders with a recorded amount are summed; the rest are counted as “no amount”, never as zero.</p>
          {!ms ? <p className="text-body text-muted" role="status">Amounts are not shown for your role.</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[40rem] text-start text-body" data-testid="value-table"><thead><tr className="border-b border-line text-note"><th scope="col" className="py-1 pe-3">Representative</th><th scope="col" className="py-1 pe-3 text-right">Orders with an amount</th><th scope="col" className="py-1 pe-3 text-right">Coverage</th><th scope="col" className="py-1 pe-3 text-right">Total recorded value</th><th scope="col" className="py-1 text-right">Average per order</th></tr></thead>
              <tbody>{[...shown, total].map((r, i) => { const v = valueSummary(r); const last = i === shown.length; return (
                <tr key={r.rep_id ?? `t${i}`} className={`border-b border-line ${last ? 'border-t-2 border-t-gray-300 font-medium' : ''}`}><th scope="row" className="py-1 pe-3 font-normal">{last ? 'All shown' : r.name}</th>
                  <td className="py-1 pe-3 text-right tabular-nums">{v ? `${v.recorded} of ${v.orders}` : '—'}{v && v.orders - v.recorded > 0 && <span className="block text-note text-muted">{v.orders - v.recorded} with no amount</span>}</td>
                  <td className="py-1 pe-3 text-right tabular-nums">{v && v.coverage !== null ? `${v.coverage.toFixed(0)}%` : 'N/A'}</td>
                  <td className="py-1 pe-3 text-right tabular-nums">{v && v.items.length ? v.items.map((x) => <span key={x.currency} className="block">{formatMoney(x.total, x.currency)}</span>) : 'No amounts recorded'}</td>
                  <td className="py-1 text-right tabular-nums">{v && v.items.length ? v.items.map((x) => <span key={x.currency} className="block">{formatMoney(Math.round(x.average * 100) / 100, x.currency)}</span>) : '—'}</td></tr>); })}</tbody></table></div>)}
        </section>
      </>)}
    </div>
  );
}
