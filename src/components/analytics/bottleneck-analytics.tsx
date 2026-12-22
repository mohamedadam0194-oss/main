import Link from 'next/link';
import { GRAIN_LABELS, type Grain } from '@/lib/dashboard/config';
import { buildSeries, bucketLabel, type SeriesPayload } from '@/lib/dashboard/build';
import { drillHref } from '@/lib/dashboard/links';
import { dur } from '@/lib/analytics/stats';
import { BN_STAGES, MIN_EVIDENCE, MIN_RISE, RISE_RATIO, BASELINE_MIN, type BottleneckModel, type Ranked } from '@/lib/analytics/bottlenecks';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';
import { ColumnChart, MultiLineChart } from '@/components/dashboard/charts';

export interface BottleneckViewData { model: BottleneckModel; series: SeriesPayload | null; query: KpiQuery; prevLabel: string; raw: RawParams; grain: Grain }
const link = (raw: RawParams, metric: string, segment: string, text: string) => <Link href={drillHref(raw, metric, segment, { src: 'analytics' })} prefetch={false} className="-my-1 inline-block min-h-8 min-w-6 py-1 text-blue-800 underline">{text}</Link>;
const TREND_TEXT = { increasing: 'Increasing', no_clear_increase: 'No clear increase', insufficient: 'Not enough evidence' } as const;

function Finding({ title, r, insufficient, noun, extra }: { title: string; r: ReturnType<typeof import('@/lib/analytics/bottlenecks').topOf>; noun: string; insufficient?: boolean; extra?: React.ReactNode }) {
  const top: Ranked | null = r.top;
  return (
    <article aria-label={title} className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="text-xs font-medium text-gray-700">{title}</h3>
      {top ? <><p className="mt-1 text-lg font-semibold">{top.labels.join(' and ')}</p><p className="text-xs text-gray-600">{top.text}{top.tie ? ` each — a tie between ${top.labels.length}` : ''} · {noun}</p>{extra}</>
        : <p className="mt-1 text-sm text-gray-700">{insufficient ? 'Nothing to name.' : `Not enough evidence to name one: fewer than ${MIN_EVIDENCE} ${noun} in any group.`}</p>}
      {r.insufficient.length > 0 && <p className="mt-1 text-xs text-gray-600">Below the evidence minimum (not ranked): {r.insufficient.map((i) => `${i.label} (n=${i.n})`).join(', ')}.</p>}
    </article>
  );
}

export function BottleneckAnalytics({ d }: { d: BottleneckViewData }) {
  const { model: m, raw, grain } = d;
  if (m.failed) return <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">Bottleneck figures could not be calculated. Nothing is shown as zero.</div>;
  const onset = buildSeries(d.series, 'onset', grain, ['orders']); const dseg = m.depts.map((r) => `dept:${r.dept.code}`); const onsetD = buildSeries(d.series, 'onset_dept', grain, dseg);
  const lines = m.depts.filter((r) => r.onsetCur > 0).map((r) => ({ name: r.dept.name, values: onsetD.map((p) => p.values[`dept:${r.dept.code}`] ?? 0) }));
  const lab = (b: string) => bucketLabel(b, grain); const increasing = m.depts.filter((r) => r.trend.flag === 'increasing');
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-700" data-testid="bn-period">{d.query.period.label} · compared with {d.prevLabel} · Africa/Cairo · {d.query.mode === 'asof' ? 'positions are read as of the end of the period' : 'positions are read as they are now'}.</p>
      <div role="note" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950" data-testid="bn-method"><b>How to read this.</b> It shows where orders are held up, not who is at fault: a department appears for the stage it held <i>when that stage began</i> (not the department that holds the order today). Nothing is ranked, named or flagged on fewer than <b>{MIN_EVIDENCE}</b> orders, and no forecast is made. A row can share orders with other rows (an order may be held in more than one stage or department; verification and payment overlap), so rows do not add up — the order total is shown separately.</div>
      {m.emptyState && <div role="status" className="rounded-lg border border-dashed border-gray-300 bg-white p-4 text-sm text-gray-800" data-testid="bn-empty">{m.emptyState}</div>}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="bn-findings">
        <article aria-label="Delayed orders" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="text-xs font-medium text-gray-700">Delayed orders now</h3>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{m.delayedTotal === null ? 'Unavailable' : m.delayedTotal === 0 ? '0' : link(raw, 'bn_delayed', 'orders', String(m.delayedTotal))}</p>
          <p className="text-xs text-gray-600">Average delay {m.delayStats.mean} · median {m.delayStats.median} · longest {m.delayStats.max} (n={m.delayStats.n}). Delay = time past the expected date or SLA target.</p></article>
        <Finding title="Department with the most delayed orders" r={m.mostDelayedDept} noun="delayed orders" extra={<p className="text-xs text-gray-600">Counted by the department at the time the stage began.</p>} />
        <Finding title="Department with the longest average processing" r={m.longestProcessingDept} noun="completed preparations (start → ready) per department, minimum 5" />
        <Finding title="Stage causing the greatest delay (total delay time)" r={m.greatestDelayStage.byTotal} noun="delayed orders in the stage" extra={m.greatestDelayStage.byMean.top ? <p className="text-xs text-gray-600">Longest average delay per order: {m.greatestDelayStage.byMean.top.labels.join(' and ')} ({m.greatestDelayStage.byMean.top.text}).</p> : null} />
        <article aria-label="Increasing delays" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="text-xs font-medium text-gray-700">Departments with increasing delays</h3>
          {increasing.length ? <><p className="mt-1 text-lg font-semibold">{increasing.map((r) => r.dept.name).join(', ')}</p><p className="text-xs text-gray-600">more orders went past their expected date than in {d.prevLabel}, with at least {MIN_EVIDENCE} now, +{MIN_RISE} or more and +{Math.round((RISE_RATIO - 1) * 100)}% or more.</p></> : <p className="mt-1 text-sm text-gray-700">None flagged. A department is flagged only on the evidence rule above; the table below shows every department with its numbers.</p>}</article>
        <article aria-label="Repeated delays" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="text-xs font-medium text-gray-700">Repeated delays</h3>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{m.repeat.total ? link(raw, 'bn_repeat', 'repeat', String(m.repeat.total)) : '0'}</p>
          <p className="text-xs text-gray-600">Orders delayed in two or more separate episodes ({m.repeat.two ? link(raw, 'bn_repeat', 'episodes_2', `${m.repeat.two} with two`) : '0 with two'}, {m.repeat.threePlus ? link(raw, 'bn_repeat', 'episodes_3plus', `${m.repeat.threePlus} with three or more`) : '0 with three or more'}). An episode is a stretch undelivered past the expected date; a reversed delivery starts a new one.</p></article>
      </div>

      {m.topCells.length > 0 && <section aria-label="Top bottlenecks" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="mb-2 text-sm font-semibold">Top bottlenecks (department × stage, at least {MIN_EVIDENCE} delayed orders)</h3>
        <ol className="space-y-1 text-sm" data-testid="top-cells">{m.topCells.map((c, i) => <li key={`${c.dept.code}${c.stageId}`}>{i + 1}. <b>{c.dept.name}</b> — {c.stage}: {link(raw, 'bn_delayed', `cell:${c.dept.code}:${c.stageId}`, `${c.n} delayed orders`)}</li>)}</ol>
        <p className="mt-1 text-xs text-gray-600">Equal counts are listed in alphabetical order of department; the order carries no meaning beyond the count.</p></section>}

      <section aria-label="Delays by department and stage" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="mb-2 text-sm font-semibold">Delays by department and process stage</h3>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="dept-cards">{m.depts.map((r) => (
          <article key={r.dept.code} aria-label={r.dept.name} className="min-w-0 rounded border border-gray-200 p-3"><h4 className="text-sm font-semibold">{r.dept.name}</h4>
            <p className="text-xs text-gray-600">{r.delayed ? link(raw, 'bn_delayed', `dept:${r.dept.code}`, `${r.delayed} delayed order${r.delayed === 1 ? '' : 's'}`) : '0 delayed orders'}{r.meanDelay !== null ? ` · average delay ${dur(r.meanDelay)}` : ''}{r.processing.n ? ` · average preparation ${r.processing.avg === null ? 'N/A' : dur(r.processing.avg)} (n=${r.processing.n}${r.processing.n < MIN_EVIDENCE ? ', too few to rank' : ''})` : ''}</p>
            <dl className="mt-1 divide-y divide-gray-100 text-sm">{BN_STAGES.map((s) => <div key={s.id} className="flex justify-between gap-3 py-1"><dt className="text-xs text-gray-700">{s.label}</dt><dd className="tabular-nums">{r.cells[s.id] ? link(raw, 'bn_delayed', `cell:${r.dept.code}:${s.id}`, String(r.cells[s.id])) : '0'}</dd></div>)}</dl></article>))}</div>
        {m.unassignedDelays > 0 && <p className="mt-2 text-xs text-gray-600">“Not recorded”: {link(raw, 'bn_delayed', 'dept:unassigned', `${m.unassignedDelays} order(s)`)} had no department recorded when the stage began; they are shown, not guessed.</p>}</section>

      <section aria-label="Delays by stage" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="mb-2 text-sm font-semibold">Delays by stage</h3>
        <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-left text-sm" data-testid="stage-delay-table"><thead><tr className="border-b border-gray-300 text-xs"><th scope="col" className="py-1 pr-3">Stage</th><th scope="col" className="py-1 pr-3 text-right">Delayed orders (n)</th><th scope="col" className="py-1 pr-3 text-right">Average delay</th><th scope="col" className="py-1 pr-3 text-right">Longest</th><th scope="col" className="py-1 text-right">New delays this period</th></tr></thead>
          <tbody>{m.stages.map((s) => <tr key={s.id} className="border-b border-gray-100"><th scope="row" className="py-1 pr-3 font-normal">{s.label}{s.n > 0 && !s.enough && <span className="block text-xs text-gray-600">below {MIN_EVIDENCE}: not ranked</span>}</th><td className="py-1 pr-3 text-right tabular-nums">{s.n ? link(raw, 'bn_delayed', `stage:${s.id}`, String(s.n)) : '0'}</td><td className="py-1 pr-3 text-right tabular-nums">{s.mean === null ? 'N/A' : dur(s.mean)}</td><td className="py-1 pr-3 text-right tabular-nums">{s.max === null ? 'N/A' : dur(s.max)}</td><td className="py-1 text-right tabular-nums">{s.onset ? link(raw, 'bn_onset', `stage:${s.id}`, String(s.onset)) : '0'}</td></tr>)}</tbody></table></div></section>

      <div className="grid gap-3 lg:grid-cols-2">
        <ColumnChart title="Delayed orders by age" caption="How long past the expected date or SLA target each delayed order is" color="#b45309" points={m.aging.map((b) => ({ label: b.label, value: b.n, href: b.n > 0 ? drillHref(raw, 'bn_delayed', 'orders', { src: 'analytics', vf: b.from, vt: b.to }) : undefined }))} />
        <ColumnChart title={`${GRAIN_LABELS[grain]} new delays`} caption="Orders whose expected date fell in each period without having been delivered" color="#b45309" points={onset.map((p) => ({ label: lab(p.bucket), value: p.values.orders, href: p.values.orders > 0 ? drillHref(raw, 'bn_onset', 'orders', { bucket: p.bucket, grain, src: 'analytics' }) : undefined }))} />
        <div className="lg:col-span-2"><MultiLineChart title="New delays by department over time" caption="Department as of the moment the expected date passed. Departments with no new delays are not drawn." labels={onsetD.map((p) => lab(p.bucket))} series={lines} /></div>
      </div>

      <section aria-label="Department comparison" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="mb-2 text-sm font-semibold">Are any department’s delays increasing?</h3>
        <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-left text-sm" data-testid="trend-table"><thead><tr className="border-b border-gray-300 text-xs"><th scope="col" className="py-1 pr-3">Department</th><th scope="col" className="py-1 pr-3 text-right">New delays, this period</th><th scope="col" className="py-1 pr-3 text-right">{d.prevLabel}</th><th scope="col" className="py-1 pr-3 text-right">Change</th><th scope="col" className="py-1">Reading</th></tr></thead>
          <tbody>{m.depts.map((r) => <tr key={r.dept.code} className="border-b border-gray-100"><th scope="row" className="py-1 pr-3 font-normal">{r.dept.name}</th><td className="py-1 pr-3 text-right tabular-nums">{r.onsetCur ? link(raw, 'bn_onset', `dept:${r.dept.code}`, String(r.onsetCur)) : '0'}</td><td className="py-1 pr-3 text-right tabular-nums">{r.onsetPrev}</td>
            <td className="py-1 pr-3 text-right tabular-nums">{r.trend.change > 0 ? '+' : ''}{r.trend.change}{r.trend.pct !== null ? ` (${r.trend.pct > 0 ? '+' : ''}${r.trend.pct.toFixed(0)}%)` : r.onsetPrev === 0 && r.onsetCur > 0 ? ' (new)' : ''}</td><td className="py-1 text-xs"><b>{TREND_TEXT[r.trend.flag]}</b>{r.trend.flag === 'insufficient' && <span className="block text-gray-600">fewer than {MIN_EVIDENCE} in both periods</span>}</td></tr>)}</tbody></table></div>
        <p className="mt-2 text-xs text-gray-600">Comparison window: the previous equivalent period ({d.prevLabel}). “Increasing” needs at least {MIN_EVIDENCE} new delays now, at least {MIN_RISE} more than before and at least {Math.round((RISE_RATIO - 1) * 100)}% more. Anything smaller is shown with its numbers but not called a trend.</p></section>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="bn-exceeded">
        {[{ k: 'overdue', t: 'Past expected date, still open', v: m.exceeded.overdueNow, metric: 'delayed', seg: 'past_deadline', note: 'open work' }, { k: 'late', t: 'Delivered after the expected date', v: m.exceeded.deliveredLate, metric: 'on_time_delivery', seg: 'late', note: 'history' },
          { k: 'onset', t: 'Went past the expected date this period', v: m.exceeded.onsets, metric: 'bn_onset', seg: 'orders', note: m.exceeded.onsetsPrev === null ? '' : `${m.exceeded.onsetsPrev} in ${d.prevLabel}` },
          { k: 'verif', t: 'Delivered, awaiting verification', v: m.awaiting.verification, metric: 'ops', seg: 'delivered_unverified', note: m.awaiting.verificationAge }, { k: 'pay', t: 'Delivered, awaiting payment', v: m.awaiting.payment, metric: 'ops', seg: 'delivered_awaiting_payment', note: m.awaiting.paymentAge }].map((c) => (
          <article key={c.k} aria-label={c.t} className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="text-xs font-medium text-gray-700">{c.t}</h3><p className="mt-1 text-2xl font-semibold tabular-nums">{c.v === null ? 'Unavailable' : c.v === 0 ? '0' : link(raw, c.metric, c.seg, String(c.v))}</p><p className="text-xs text-gray-600">{c.note}</p></article>))}
      </div>

      <section aria-label="Unusually long waits" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="mb-2 text-sm font-semibold">Unusually long waits</h3>
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3" data-testid="outliers">{m.outliers.map((o) => (
          <article key={o.stage} aria-label={o.label} className="min-w-0 rounded border border-gray-200 p-2 text-sm"><h4 className="text-xs font-semibold">{o.label}</h4>
            {o.enough ? <p className="text-xs text-gray-700">Fence {dur(o.fence)} (typical {dur(o.q1)}–{dur(o.q3)}, n={o.baselineN}) · <b>{o.flagged ? link(raw, 'bo_outlier', String(o.stage), `${o.flagged} open order${o.flagged === 1 ? '' : 's'} longer`) : '0 open orders longer'}</b></p>
              : <p className="text-xs text-gray-700">Not judged: only {o.baselineN} completed in the 90 days to the period end; at least {BASELINE_MIN} are needed.</p>}</article>))}</div>
        <p className="mt-2 text-xs text-gray-600">Method: an open stage is “unusually long” when its age exceeds the upper fence Q3 + 1.5 × (Q3 − Q1) of that stage’s completed durations over the 90 days ending at the period end (Tukey’s rule). It marks orders that deserve a look, not a verdict.</p></section>
    </div>
  );
}
