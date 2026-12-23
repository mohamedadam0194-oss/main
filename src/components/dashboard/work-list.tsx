import Link from 'next/link';
import type { WorkList as WorkListData } from '@/server/work-list';
import { formatDuration } from '@/lib/format';
import { dashboardHref } from '@/lib/dashboard/links';
import type { RawParams } from '@/lib/list-query';
import { ErrorState, EmptyState } from '@/components/ui/states';
import { ChevronRight } from 'lucide-react';

/** A short list of real orders, each opening the order sheet in place (?peek=). Rows show the one next step the person can take. */
export function WorkList({ list, raw }: { list: WorkListData; raw: RawParams }) {
  return (
    <section aria-labelledby="work-h" className="rounded-group border border-line bg-surface" data-testid="work-list">
      <h2 id="work-h" className="px-4 pt-4 text-section">{list.title}</h2>
      {list.error ? <div className="p-4"><ErrorState title="The work list could not be loaded" retryHref="/dashboard" /></div>
        : list.items.length === 0 ? <div className="p-4"><EmptyState title="Nothing is waiting for you right now" /></div>
        : <ul className="mt-2 divide-y divide-line">{list.items.map((o) => (
          <li key={`${o.kind}-${o.id}`}>
            <Link href={dashboardHref(raw, { peek: o.id })} prefetch={false} scroll={false} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand">
              <span className="min-w-0 flex-1"><span className="block truncate text-body font-medium">{o.number} <span className="font-normal text-muted">· <bdi>{o.customer}</bdi></span></span>
                <span className="block text-note text-muted">{o.status}{o.waitingSeconds !== null && <> · waiting {formatDuration(o.waitingSeconds)}</>}{o.late && <b className="ms-2 text-late-text">Late</b>}</span></span>
              {o.next && <span className="hidden shrink-0 rounded-badge bg-brand-soft px-2 py-1 text-note font-medium text-brand min-[720px]:inline">{o.next}</span>}
              <ChevronRight size={20} aria-hidden className="shrink-0 text-muted rtl:rotate-180" />
            </Link>
          </li>))}</ul>}
      <p className="border-t border-line px-4 py-2 text-note"><Link href="/pending" className="text-brand underline">All pending orders</Link></p>
    </section>
  );
}
