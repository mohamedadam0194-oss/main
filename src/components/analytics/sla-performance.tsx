import { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/server/session';
import { parseListQuery, type RawParams } from '@/lib/list-query';
import { DATE_PRESETS, PRESET_LABELS, isoToLocalInput } from '@/lib/date-presets';
import { stageLabel, SLA_STAGES } from '@/domain/sla';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/states';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { formatDuration, formatNumber } from '@/lib/format';

interface Agg { stage: string; dept: string; intervals: number; cw: number; co: number; within: number; approaching: number; breached: number; unavailable: number; closedSeconds: number; closedMeasured: number }

async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const params = await searchParams;
  const me = await getSessionProfile(); if (!me) redirect('/login');
  const q = parseListQuery(params, [], { defaultSort: 'x' });
  const db = await createClient();
  let query = db.from('sla_performance_api').select('*').limit(5000);
  if (q.dateRange) query = query.gte('entered_day', isoToLocalInput(q.dateRange.from.toISOString()).slice(0, 10)).lt('entered_day', isoToLocalInput(q.dateRange.to.toISOString()).slice(0, 10));
  const { data, error } = await query;
  if (error) return <ErrorState title="SLA performance could not be loaded" retryHref="/analytics" />;
  const map = new Map<string, Agg>();
  for (const r of data ?? []) {
    const k = `${r.stage}|${r.responsible_department_code ?? ''}`;
    const a = map.get(k) ?? { stage: String(r.stage), dept: r.responsible_department_name ?? 'Unassigned', intervals: 0, cw: 0, co: 0, within: 0, approaching: 0, breached: 0, unavailable: 0, closedSeconds: 0, closedMeasured: 0 };
    a.intervals += r.intervals ?? 0; a.cw += r.completed_within ?? 0; a.co += r.completed_outside ?? 0; a.within += r.within_sla ?? 0; a.approaching += r.approaching ?? 0; a.breached += r.breached ?? 0;
    a.unavailable += r.unavailable ?? 0; a.closedSeconds += Number(r.closed_elapsed_seconds ?? 0); a.closedMeasured += r.closed_measured ?? 0; map.set(k, a);
  }
  const order = SLA_STAGES.map((s) => s.key as string);
  const rows = [...map.values()].sort((x, y) => order.indexOf(x.stage) - order.indexOf(y.stage) || x.dept.localeCompare(y.dept));
  const input = 'rounded-control border border-control bg-surface px-2 h-10 text-body';
  return (
    <>
      <form method="get" action="/analytics" className="mb-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-note font-medium">Stage started
          <select name="range" defaultValue={q.range ?? ''} className={input}><option value="">Any time</option>{DATE_PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-note font-medium">From (custom)<input name="from" type="date" defaultValue={q.from ?? ''} className={input} /></label>
        <label className="flex flex-col gap-1 text-note font-medium">To (custom)<input name="to" type="date" defaultValue={q.to ?? ''} className={input} /></label>
        <button type="submit" className="inline-flex h-10 items-center rounded-control bg-brand px-4 text-body font-medium text-on-fill">Apply</button>
        <Link href="/analytics" prefetch={false} className="inline-flex h-10 items-center rounded-control border border-control px-4 text-body">Reset</Link>
      </form>
      {q.rangeError && <p role="alert" className="mb-2 text-body text-late-text">{q.rangeError}</p>}
      {rows.length === 0 ? <EmptyState title="No SLA stage records in this period">Stage records appear as orders move through the workflow.</EmptyState> : (
        <div className="overflow-x-auto rounded-group border border-line bg-surface">
          <table className="min-w-full text-start text-body">
            <caption className="sr-only">SLA performance by stage and responsible department</caption>
            <thead className="bg-sunken text-note text-muted"><tr>
              {['Stage', 'Department', 'Stage records', 'Completed within', 'Completed outside', 'Completed within SLA %', 'Within SLA (open)', 'Approaching', 'Breached', 'No target', 'Average time (completed)'].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">{rows.map((r) => {
              const done = r.cw + r.co;
              return (<tr key={`${r.stage}|${r.dept}`}><th scope="row" className="px-3 py-2 font-medium">{stageLabel(r.stage)}</th><td className="px-3 py-2">{r.dept}</td><td className="px-3 py-2">{formatNumber(r.intervals)}</td>
                <td className="px-3 py-2">{formatNumber(r.cw)}</td><td className="px-3 py-2">{formatNumber(r.co)}</td><td className="px-3 py-2">{done === 0 ? '—' : `${Math.round((r.cw / done) * 1000) / 10} %`}</td>
                <td className="px-3 py-2">{formatNumber(r.within)}</td><td className="px-3 py-2">{formatNumber(r.approaching)}</td><td className="px-3 py-2">{formatNumber(r.breached)}</td>
                <td className="px-3 py-2">{formatNumber(r.unavailable)}</td><td className="px-3 py-2">{r.closedMeasured === 0 ? '—' : formatDuration(Math.round(r.closedSeconds / r.closedMeasured))}</td></tr>);
            })}</tbody>
          </table>
        </div>)}
      <p className="mt-2 text-note text-ink">Rates use only stage records that have a configured target (“No target” records are shown, never counted as within SLA). Times are working hours where the stage’s calendar has them, otherwise elapsed time. The table refreshes every minute because open records change with the clock.</p>
      <AutoRefresh seconds={60} />
    </>
  );
}

export function SlaPerformance({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <section aria-labelledby="slaperf" className="mb-8">
      <h2 id="slaperf" className="mb-2 text-section">SLA performance by department and stage</h2>
      <Suspense fallback={<TableSkeleton rows={4} />}><Content searchParams={searchParams} /></Suspense>
    </section>
  );
}
