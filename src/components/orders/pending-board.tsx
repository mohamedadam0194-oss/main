import Link from 'next/link';
import { QUEUES } from '@/domain/queues';
import { formatDuration } from '@/lib/format';
import { hrefWith, type RawParams } from '@/lib/list-query';

const STAGES = QUEUES.filter((q) => q.key !== 'delayed');

/** Board view of the same orders as the table: one column per stage, a card per order. Cards open the quick view. Only the orders on the current page are shown. */
export function PendingBoard({ rows, params, detailHref }: { rows: Record<string, unknown>[]; params: RawParams; detailHref: (r: Record<string, unknown>) => string }) {
  const lanes = STAGES.map((s) => ({ ...s, rows: rows.filter((r) => STAGES.find((x) => r[x.flag] === true)?.key === s.key) }));
  const placed = lanes.reduce((n, l) => n + l.rows.length, 0);
  return (
    <div data-testid="board">
      <div className="flex snap-x gap-3 overflow-x-auto pb-2">
        {lanes.map((l) => (
          <section key={l.key} aria-label={`${l.label}, ${l.rows.length} on this page`} className="w-72 shrink-0 snap-start rounded-group bg-sunken p-2">
            <h2 className="flex items-center justify-between px-2 py-1 text-body font-semibold">{l.label}<span className="rounded-badge bg-surface px-1.5 text-note tabular-nums">{l.rows.length}</span></h2>
            <ul className="space-y-2">
              {l.rows.map((r) => (
                <li key={String(r.id)} className="rounded-control border border-line bg-surface p-3">
                  <Link prefetch={false} scroll={false} href={hrefWith('/pending', params, { peek: String(r.id) })} className="block focus-visible:outline-2 focus-visible:outline-brand">
                    <span className="block text-body font-medium">{String(r.order_number ?? '—')}</span>
                    <span className="block truncate text-body text-muted"><bdi>{String(r.customer_name ?? '—')}</bdi></span>
                    <span className="mt-1 flex items-center justify-between text-note text-muted"><span>{typeof r.waiting_seconds === 'number' ? `Waiting ${formatDuration(r.waiting_seconds)}` : ''}</span>{r.q_delayed === true || r.collection_overdue === true ? <b className="text-late-text">Late</b> : null}</span>
                  </Link>
                  <Link prefetch={false} href={detailHref(r)} className="mt-1 inline-block text-note text-brand underline">Open order</Link>
                </li>))}
              {l.rows.length === 0 && <li className="px-2 py-3 text-note text-muted">Nothing here on this page.</li>}
            </ul>
          </section>))}
      </div>
      {placed < rows.length && <p className="mt-2 text-note text-muted">{rows.length - placed} order(s) on this page are not in a stage column; see the table view.</p>}
    </div>
  );
}
