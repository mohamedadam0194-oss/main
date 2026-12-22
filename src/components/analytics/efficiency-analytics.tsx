import Link from 'next/link';
import { drillHref } from '@/lib/dashboard/links';
import { dur } from '@/lib/analytics/stats';
import { MIN_COHORT, type EfficiencyModel } from '@/lib/analytics/efficiency';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';
import { DurationBars, DurationShareBar } from '@/components/dashboard/charts';

export interface EfficiencyViewData { model: EfficiencyModel; query: KpiQuery; raw: RawParams }
const link = (raw: RawParams, metric: string, segment: string, text: string) => <Link href={drillHref(raw, metric, segment, { src: 'analytics' })} prefetch={false} className="-my-1 inline-block min-h-8 min-w-6 py-1 text-blue-800 underline">{text}</Link>;
const pct = (v: number | null) => (v === null ? 'N/A' : `${v.toFixed(1)}%`);

function Kv({ k, children }: { k: string; children: React.ReactNode }) { return <div className="flex items-start justify-between gap-3 py-1.5"><dt className="text-xs text-gray-600">{k}</dt><dd className="min-w-0 text-right">{children}</dd></div>; }
export function EfficiencyAnalytics({ d }: { d: EfficiencyViewData }) {
  const { model: m, raw } = d;
  if (m.failed) return <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">Efficiency figures could not be calculated. Nothing is shown as zero.</div>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-700" data-testid="ee-period">{d.query.period.label} · Africa/Cairo · {d.query.mode === 'asof' ? 'positions are read as of the end of the period' : 'positions are read as they are now'}.</p>
      <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950" data-testid="ee-headline">
        {m.longest ? <>Longest stage (matched cohort, mean elapsed time): <b>{m.longest.labels.join(' and ')}</b> — {m.longest.text}{m.longest.tie ? ' (tied)' : ''}. {m.longestPath && <>On the critical path (the time that actually adds up to the cycle): <b>{m.longestPath.labels.join(' and ')}</b> — {m.longestPath.text}.</>}</> : <>No order completed the whole chain with every step recorded in this period, so no stage can be called the longest.</>}
        <span className="mt-1 block text-xs">Matched cohort: <b>{m.cohortN}</b> order{m.cohortN === 1 ? '' : 's'} completed in the period with every step recorded and in order{m.cohortExcluded > 0 && <> ({link(raw, 'ee_cohort', 'excluded', `${m.cohortExcluded} completed but not matchable`)} — left out of the shares, still counted in each stage’s own figures)</>}.
          {m.lowEvidence && <b className="ml-1 text-amber-900"> Low evidence: fewer than {MIN_COHORT} matched orders — treat stage comparisons as indicative only.</b>}</span></div>
      <div role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="overlap-note"><b>Verification and payment overlap.</b> {m.overlapNote} Their shares of the cycle below are therefore marked “elapsed — not additive”; the additive attribution gives the time after delivery to whichever confirmation finished last.</div>

      <section aria-label="Stage analysis" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="mb-2 text-sm font-semibold">Stage analysis</h3>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="stage-analysis">
          {m.stages.map((r) => (
            <article key={r.stage.id} aria-label={r.stage.label} className="min-w-0 rounded border border-gray-200 p-3">
              <h4 className="text-sm font-semibold">{r.stage.label}</h4>
              <p className="text-xs text-gray-600">{r.stage.kind === 'mixed' ? 'active + waiting' : r.stage.kind}{r.stage.overlap ? ' · overlaps with the other confirmation' : ''}</p>
              {r.excluded.length > 0 && <p className="text-xs text-gray-600">Left out: {r.excluded.map((e, i) => <span key={e.segment}>{i ? '; ' : ''}{link(raw, e.metric, e.segment, `${e.n} ${e.label}`)}</span>)}</p>}
              <dl className="mt-2 divide-y divide-gray-100 text-sm">
                <Kv k="Completed (n)">{r.completed.n ? link(raw, r.stage.closedMetric, r.stage.closedSegment, String(r.completed.n)) : '0'}</Kv>
                <Kv k="Min · mean · max"><span className="tabular-nums">{r.completed.min} · <b>{r.completed.avg}</b> · {r.completed.max}</span></Kv>
                <Kv k="Pending now">{r.pending.n ? <>{link(raw, 'ee_open', r.stage.id, String(r.pending.n))}<span className="block text-xs text-gray-600">mean age {r.pending.meanAge}, oldest {r.pending.oldest}</span></> : '0'}</Kv>
                <Kv k="Delayed">{r.target.delayed === null ? <span title="No SLA target for this stage">Unavailable</span> : <>{r.target.delayed ? link(raw, 'ee_delayed', r.stage.id, String(r.target.delayed)) : '0'}<span className="block text-xs text-gray-600">{r.target.withTargetOpen} of {r.pending.n} pending have a target</span></>}</Kv>
                <Kv k="Within target">{r.target.pctWithin === null ? (r.target.available ? 'N/A' : 'Unavailable') : <b>{pct(r.target.pctWithin)}</b>}<span className="block text-xs text-gray-600">{r.target.within + r.target.outside > 0 ? <>{link(raw, 'ee_within', r.stage.id, `${r.target.within} within`)} · {link(raw, 'ee_outside', r.stage.id, `${r.target.outside} outside`)}</> : r.target.available ? 'none completed' : 'no SLA target'}</span></Kv>
                <Kv k="Mean wait"><b>{r.meanWait.text}</b><span className="block text-xs text-gray-600">{r.meanWait.note}</span></Kv>
                <Kv k="Share of cycle (matched)">{pct(r.shareOfCycle)}<span className="block text-xs text-gray-600">{r.stage.overlap ? 'elapsed — not additive' : `mean ${r.cohort.avg}`}{r.cohort.n ? ` · n=${r.cohort.n}` : ''}</span></Kv>
              </dl></article>))}
        </div>
        <p className="mt-2 text-xs text-gray-600">Completed durations count only stages that have finished; open stages are never averaged into them — they appear as “pending now” with their age. Targets are the ones recorded when each stage began; stages without one show “Unavailable”, not zero. Min / mean / max cover every order with a valid pair (n shown); “share of cycle” uses the matched cohort so every stage is measured on the same orders.</p></section>

      <div className="grid gap-3 lg:grid-cols-2">
        <DurationBars title="Stage duration (matched cohort)" caption="Mean elapsed time per stage for orders that completed the whole chain in the period" note="Delivery → verification and delivery → payment run at the same time: compare them with each other, never add them."
          rows={m.stages.map((r) => ({ label: r.stage.short, seconds: r.cohort.avgSeconds, text: r.cohort.avg, n: r.cohort.n, tag: r.stage.overlap ? 'overlaps' : undefined, longest: !!m.longest && m.longest.labels.includes(r.stage.short), href: drillHref(raw, 'ee_cohort', r.stage.id, { src: 'analytics' }) }))} />
        <DurationBars title="Stage duration (all valid pairs)" caption="Mean over every order with both timestamps in a valid order — larger samples, different orders per stage" rows={m.stages.map((r) => ({ label: r.stage.short, seconds: r.completed.avgSeconds, text: r.completed.avg, n: r.completed.n, tag: r.stage.overlap ? 'overlaps' : undefined, href: drillHref(raw, r.stage.closedMetric, r.stage.closedSegment, { src: 'analytics' }) }))} />
        <DurationShareBar title="Where the cycle goes (additive)" caption="Matched cohort; the time after delivery goes to whichever confirmation finished last, so the parts add up to 100 %" total={m.cycle.avg}
          parts={m.attribution.map((a) => ({ label: a.label, seconds: a.seconds, share: a.share, n: a.orders, text: a.seconds === null ? 'N/A' : dur(m.cycle.n ? a.seconds / m.cycle.n : null), href: drillHref(raw, a.metric, a.segment, { src: 'analytics' }) }))} note={`Shares add up to ${m.attributionSum === null ? 'N/A' : m.attributionSum.toFixed(1) + '%'}. Times shown are per matched order.`} />
        <section aria-label="Delivery to completion" className="min-w-0 rounded-lg border border-gray-200 bg-white p-3"><h3 className="text-sm font-semibold">Delivery → completion</h3>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{m.post.avg}</p><p className="text-xs text-gray-600">mean elapsed time from delivery until both verification and payment are confirmed (n={m.post.n}; min {m.post.min}, median {m.post.median}, max {m.post.max}). It is the <b>longer</b> of the two confirmations, not their sum.</p>
          <p className="mt-2 text-xs text-gray-700">Whole cycle, warehouse receipt → completion: mean <b>{m.cycle.avg}</b> (min {m.cycle.min}, max {m.cycle.max}, n={m.cycle.n}). Cycle = receipt → start + start → ready + ready → delivered + delivery → completion.</p></section>
      </div>
    </div>
  );
}
