import Link from 'next/link';

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div role="status" className="rounded-group border border-dashed border-control bg-surface p-10 text-center">
      <svg viewBox="0 0 48 24" aria-hidden className="mx-auto mb-3 h-6 w-12" fill="none" stroke="var(--control)" strokeWidth="2.5" strokeLinecap="round"><path d="M2 12h14c8 0 8-8 16-8h14M16 12c8 0 8 8 16 8h14" /></svg>
      <p className="text-section text-ink">{title}</p>
      {children && <p className="mt-1 text-body text-muted">{children}</p>}
    </div>
  );
}

/** Failed query. `retryHref` re-requests the same URL (server components re-run on navigation). Internal error text is never shown. */
export function ErrorState({ title = 'This could not be loaded', retryHref }: { title?: string; retryHref: string }) {
  return (
    <div role="alert" className="rounded-group border border-late-fill bg-late-bg p-6">
      <p className="font-medium text-late-text">{title}</p>
      <p className="mt-1 text-body text-late-text">Nothing was changed. Check your connection and try again.</p>
      <Link href={retryHref} prefetch={false} className="mt-3 inline-block rounded-control border border-late-fill px-3 py-1.5 text-body font-medium text-late-text hover:bg-late-bg">Retry</Link>
    </div>
  );
}

/** A module that is deliberately not built yet. Says so plainly: no sample numbers, no dead controls. */
export function PendingModule({ part, children }: { part: string; children: React.ReactNode }) {
  return (
    <div role="status" className="rounded-group border border-wait-fill bg-wait-bg p-6">
      <p className="font-medium text-wait-text">Not built yet — planned in {part}</p>
      <p className="mt-1 text-body text-wait-text">{children}</p>
    </div>
  );
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse space-y-2">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-11 rounded-control bg-sunken" />)}
    </div>
  );
}

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-title text-ink">{title}</h1>
      {children}
    </div>
  );
}
