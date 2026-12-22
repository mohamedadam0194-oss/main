import { hrefWith, type RawParams } from '@/lib/list-query';

/** Export of ALL rows matching the current filters (not just the visible page). Paging and view-state params are dropped; filters are kept. */
export function ExportLinks({ endpoint, params, extra = {} }: { endpoint: string; params: RawParams; extra?: Record<string, string> }) {
  const drop = { page: null, ppage: null, cpage: null, size: null, cols: null, h_page: null, s_page: null, a_page: null } as const;
  const link = (format: 'csv' | 'xlsx', label: string) => (
    <a href={hrefWith(endpoint, params, { ...drop, ...extra, format })} download className="rounded border border-gray-400 px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">{label}</a>
  );
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Export all filtered rows">
      <span className="text-sm text-gray-700">Export all filtered rows:</span>{link('xlsx', 'Excel (.xlsx)')}{link('csv', 'CSV')}
    </div>
  );
}
