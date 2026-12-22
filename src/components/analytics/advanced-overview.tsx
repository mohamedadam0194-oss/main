import Link from 'next/link';
import { drillHref } from '@/lib/dashboard/links';
import { DIRECTION_LABEL, type AdvRow } from '@/lib/analytics/advanced';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';

const TONE: Record<string, string> = { Better: 'text-green-800', Worse: 'text-red-800', Neutral: 'text-gray-700', 'No change': 'text-gray-700', 'Not comparable': 'text-gray-600' };
const ARROW = (abs: number | null) => (abs === null ? '' : abs > 0 ? '▲' : abs < 0 ? '▼' : '■');

export function AdvancedOverview({ rows, query, raw, failed }: { rows: AdvRow[]; query: KpiQuery; raw: RawParams; failed: boolean }) {
  const cmp = query.compare.period;
  return (
    <div>
      <p className="mb-3 text-sm text-gray-700" data-testid="adv-period">Period: <b>{query.period.label}</b>{cmp ? <> · compared with <b>{cmp.label}</b></> : <> · no comparison selected (choose “Previous period” or a second period under Custom dates, chart grain and comparison)</>}. Africa/Cairo time. {query.mode === 'asof' ? 'States are read as of the end of each period.' : 'States are read as they are now.'}</p>
      {failed && <div role="alert" className="mb-3 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">The figures could not be calculated. Nothing is shown as zero.</div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="adv-cards">
        {rows.map((r) => {
          const link = (text: string) => r.state === 'value' || r.state === 'na' ? <Link href={drillHref(raw, r.drill.metric, r.drill.segment, { src: 'analytics' })} prefetch={false} className="-my-1 inline-block min-h-8 py-1 text-blue-800 underline">{text}</Link> : <span>{text}</span>;
          return (
            <article key={r.id} aria-label={r.label} className="min-w-0 rounded-lg border border-gray-200 bg-white p-3">
              <h3 className="text-sm font-semibold text-gray-900">{r.label}</h3>
              <p className="text-xs text-gray-600">{DIRECTION_LABEL[r.direction]}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums" title={r.reason ?? undefined}>{r.display}</p>
              {r.reason && <p className="text-xs text-gray-600">{r.reason}</p>}
              {r.notes.map((t) => <p key={t} className="text-xs text-gray-600">{t}</p>)}
              {r.change && (
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 border-t border-gray-100 pt-2 text-xs">
                  <dt className="text-gray-600">Previous</dt><dd className="tabular-nums">{r.previousDisplay}</dd>
                  <dt className="text-gray-600">Difference</dt><dd className="tabular-nums">{ARROW(r.change.abs)} {r.absText}</dd>
                  <dt className="text-gray-600">Change</dt><dd className="tabular-nums">{r.pctText || '—'}</dd>
                  <dt className="text-gray-600">Direction</dt><dd className={`font-medium ${TONE[r.verdictText] ?? ''}`}>{r.verdictText}</dd>
                </dl>)}
              <p className="mt-2 text-xs text-gray-600">{r.drill.note}. {link('Show orders')}</p>
            </article>);
        })}
      </div>
      <p className="mt-3 text-xs text-gray-600">Differences for rates are in percentage points (pp). For delays and times, a fall is better; for deliveries, completions and rates, a rise is better. Figures use the same definitions as the Overview Dashboard.</p>
    </div>
  );
}
