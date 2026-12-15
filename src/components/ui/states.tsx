import Link from 'next/link';

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div role="status" className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center">
      <p className="font-medium text-gray-900">{title}</p>
      {children && <p className="mt-1 text-sm text-gray-600">{children}</p>}
    </div>
  );
}

/** Failed query. `retryHref` re-requests the same URL (server components re-run on navigation). Internal error text is never shown. */
export function ErrorState({ title = 'This could not be loaded', retryHref }: { title?: string; retryHref: string }) {
  return (
    <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-6">
      <p className="font-medium text-red-900">{title}</p>
      <p className="mt-1 text-sm text-red-800">Nothing was changed. Check your connection and try again.</p>
      <Link href={retryHref} prefetch={false} className="mt-3 inline-block rounded border border-red-700 px-3 py-1.5 text-sm font-medium text-red-900 hover:bg-red-100">Retry</Link>
    </div>
  );
}

/** A module that is deliberately not built yet. Says so plainly: no sample numbers, no dead controls. */
export function PendingModule({ part, children }: { part: string; children: React.ReactNode }) {
  return (
    <div role="status" className="rounded-lg border border-yellow-300 bg-yellow-50 p-6">
      <p className="font-medium text-yellow-900">Not built yet — planned in {part}</p>
      <p className="mt-1 text-sm text-yellow-900">{children}</p>
    </div>
  );
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse space-y-2">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-9 rounded bg-gray-200" />)}
    </div>
  );
}

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-semibold text-gray-900">{title}</h1>
      {children}
    </div>
  );
}
