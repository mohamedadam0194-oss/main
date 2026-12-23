import Link from 'next/link';
import { drillHref } from '@/lib/dashboard/links';
import { DIRECTION_LABEL, type AdvRow } from '@/lib/analytics/advanced';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';

const TONE: Record<string, string> = { Better: 'text-done-text', Worse: 'text-late-text', Neutral: 'text-ink', 'No change': 'text-ink', 'Not comparable': 'text-muted' };
const ARROW = (abs: number | null) => (abs === null ? '' : abs > 0 ? '▲' : abs < 0 ? '▼' : '■');

export function AdvancedOverview({ rows, query, raw, failed }: { rows: AdvRow[]; query: KpiQuery; raw: RawParams; failed: boolean }) {
  const cmp = query.compare.period;
  return (
    <div>
      <p className="mb-3 text-body text-ink" data-testid="adv-period">Period: <b>{query.period.label}</b>{cmp ? <> · compared with <b>{cmp.label}</b></> : <> · no comparison selected (choose “Previous period” or a second period under Custom dates, chart grain and comparison)</>}. Africa/Cairo time. {query.mode === 'asof' ? 'States are read as of the end of each period.' : 'States are read as they are now.'}</p>
      {failed && <div role="alert" className="mb-3 rounded-control border border-late-fill bg-late-bg p-3 text-body text-late-text">The figures could not be calculated. Nothing is shown as zero.</div>}
      <div data-testid="adv-cards" className="divide-y divide-line rounded-group border border-line bg-surface">
        <div aria-hidden className="hidden gap-x-4 bg-sunken px-4 py-2 text-note text-muted md:grid md:grid-cols-[minmax(0,2.2fr)_repeat(4,minmax(0,1fr))_minmax(0,1.1fr)]"><span>Metric</span><span>This period</span><span>Previous</span><span>Difference</span><span>Change</span><span>Direction</span></div>
        {rows.map((r) => {
          const link = (text: string) => r.state === 'value' || r.state === 'na' ? <Link href={drillHref(raw, r.drill.metric, r.drill.segment, { src: 'analytics' })} prefetch={false} className="-my-1 inline-flex min-h-10 items-center text-brand underline">{text}</Link> : null;
          return (
            <article key={r.id} aria-label={r.label} className="grid min-w-0 gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[minmax(0,2.2fr)_repeat(4,minmax(0,1fr))_minmax(0,1.1fr)] md:items-center">
              <div className="min-w-0">
                <h2 className="text-body font-semibold text-ink">{r.label}</h2>
                <p className="text-note text-muted">{DIRECTION_LABEL[r.direction]}</p>
                {r.reason && <p className="text-note text-muted">{r.reason}</p>}
                {r.notes.map((t) => <p key={t} className="text-note text-muted">{t}</p>)}
                <p className="text-note text-muted">{r.drill.note}. {link('Show orders')}</p>
              </div>
              <p className="text-section tabular-nums" title={r.reason ?? undefined}><span className="text-note font-normal text-muted md:sr-only">This period </span>{r.display}</p>
              {r.change ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 border-t border-line pt-2 text-body md:contents md:border-0 md:pt-0">
                  <dt className="text-muted md:sr-only">Previous</dt><dd className="tabular-nums">{r.previousDisplay}</dd>
                  <dt className="text-muted md:sr-only">Difference</dt><dd className="tabular-nums">{ARROW(r.change.abs)} {r.absText}</dd>
                  <dt className="text-muted md:sr-only">Change</dt><dd className="tabular-nums">{r.pctText || '—'}</dd>
                  <dt className="text-muted md:sr-only">Direction</dt><dd className={`font-medium ${TONE[r.verdictText] ?? ''}`}>{r.verdictText}</dd>
                </dl>) : <p className="text-note text-muted md:col-span-4">No comparison selected</p>}
            </article>);
        })}
      </div>
      <p className="mt-3 text-note text-muted">Differences for rates are in percentage points (pp). For delays and times, a fall is better; for deliveries, completions and rates, a rise is better. Figures use the same definitions as the Overview Dashboard.</p>
    </div>
  );
}
