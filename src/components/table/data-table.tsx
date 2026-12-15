import Link from 'next/link';
import { hrefWith, type ColumnDef, type ListQuery, type RawParams } from '@/lib/list-query';

export interface Cell { (row: Record<string, unknown>): React.ReactNode }

/** Server-rendered table. Sorting and paging are links that keep every active filter in the URL, so drill-down and Back restore the view. */
export interface ParamKeys { page: string; sort: string; dir: string }
export function DataTable({ base, params, columns, query, rows, total, cells, detailHref, keys = { page: 'page', sort: 'sort', dir: 'dir' }, caption = 'Orders' }: {
  base: string; params: RawParams; columns: ColumnDef[]; query: ListQuery; rows: Record<string, unknown>[]; total: number;
  cells: Record<string, Cell>; detailHref: (row: Record<string, unknown>) => string; keys?: ParamKeys; caption?: string;
}) {
  const shown = columns.filter((c) => query.columns.includes(c.key));
  const pages = Math.max(1, Math.ceil(total / query.size));
  const first = total === 0 ? 0 : (query.page - 1) * query.size + 1;
  const last = Math.min(total, query.page * query.size);
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="min-w-full text-left text-sm">
          <caption className="sr-only">{caption}, page {query.page} of {pages}</caption>
          <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-600">
            <tr>
              {shown.map((c) => {
                const active = query.sort === c.key;
                return (
                  <th key={c.key} scope="col" aria-sort={active ? (query.dir === 'asc' ? 'ascending' : 'descending') : c.sortable ? 'none' : undefined} className="whitespace-nowrap px-3 py-2 font-semibold">
                    {c.sortable ? (
                      <Link prefetch={false} className="focus-visible:outline-2 focus-visible:outline-blue-700" href={hrefWith(base, params, { [keys.sort]: c.key, [keys.dir]: active && query.dir === 'asc' ? 'desc' : 'asc', [keys.page]: 1 })}>
                        {c.label}<span aria-hidden="true">{active ? (query.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                      </Link>
                    ) : c.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => (
              <tr key={String(r.id)} className="hover:bg-gray-50">
                {shown.map((c, i) => (
                  <td key={c.key} className="px-3 py-2 align-top">
                    {i === 0 ? <Link prefetch={false} className="font-medium text-blue-800 underline focus-visible:outline-2 focus-visible:outline-blue-700" href={detailHref(r)}>{cells[c.key]?.(r) ?? String(r[c.key] ?? '—')}</Link>
                      : (cells[c.key]?.(r) ?? String(r[c.key] ?? '—'))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav aria-label="Pagination" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <p>{total === 0 ? 'No results' : `Showing ${first}–${last} of ${total}`}</p>
        <div className="flex items-center gap-2">
          {query.page > 1 ? <Link prefetch={false} className="rounded border border-gray-400 px-3 py-1.5" href={hrefWith(base, params, { [keys.page]: query.page - 1 })}>Previous</Link> : <span className="rounded border border-gray-200 px-3 py-1.5 text-gray-400" aria-disabled="true">Previous</span>}
          <span>Page {query.page} of {pages}</span>
          {query.page < pages ? <Link prefetch={false} className="rounded border border-gray-400 px-3 py-1.5" href={hrefWith(base, params, { [keys.page]: query.page + 1 })}>Next</Link> : <span className="rounded border border-gray-200 px-3 py-1.5 text-gray-400" aria-disabled="true">Next</span>}
        </div>
      </nav>
    </div>
  );
}
