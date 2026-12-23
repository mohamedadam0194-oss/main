import Link from 'next/link';
import { ArrowDown, ArrowUp, Eye } from 'lucide-react';
import { hrefWith, type ColumnDef, type ListQuery, type RawParams } from '@/lib/list-query';

export interface Cell { (row: Record<string, unknown>): React.ReactNode }

/** Server-rendered table. Sorting and paging are links that keep every active filter in the URL, so drill-down and Back restore the view.
 *  From 720px up it is a table; below that the same rows are cards (title, then label / value pairs). A "Quick view" link opens the order sheet over the list. */
export interface ParamKeys { page: string; sort: string; dir: string }
export function DataTable({ base, params, columns, query, rows, total, cells, detailHref, keys = { page: 'page', sort: 'sort', dir: 'dir' }, caption = 'Orders', quickView = true }: {
  base: string; params: RawParams; columns: ColumnDef[]; query: ListQuery; rows: Record<string, unknown>[]; total: number;
  cells: Record<string, Cell>; detailHref: (row: Record<string, unknown>) => string; keys?: ParamKeys; caption?: string; quickView?: boolean;
}) {
  const shown = columns.filter((c) => query.columns.includes(c.key));
  const pages = Math.max(1, Math.ceil(total / query.size));
  const first = total === 0 ? 0 : (query.page - 1) * query.size + 1;
  const last = Math.min(total, query.page * query.size);
  const show = (c: ColumnDef, r: Record<string, unknown>) => cells[c.key]?.(r) ?? String(r[c.key] ?? '—');
  const peek = (r: Record<string, unknown>) => hrefWith(base, params, { peek: String(r.id) });
  const title = (r: Record<string, unknown>) => String(r[shown[0]?.key] ?? r.id);
  const pageBtn = 'inline-flex min-h-10 items-center rounded-control border px-3 text-body';
  return (
    <div>
      <div className="relative hidden overflow-x-auto rounded-group border border-line bg-surface min-[720px]:block">
        <table className="min-w-full text-start text-body">
          <caption className="sr-only">{caption}, page {query.page} of {pages}</caption>
          <thead className="bg-sunken text-note text-muted">
            <tr>
              {shown.map((c) => {
                const active = query.sort === c.key;
                return (
                  <th key={c.key} scope="col" aria-sort={active ? (query.dir === 'asc' ? 'ascending' : 'descending') : c.sortable ? 'none' : undefined} className="whitespace-nowrap px-3 py-2 text-start font-medium">
                    {c.sortable ? (
                      <Link prefetch={false} className="inline-flex items-center gap-1 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand" href={hrefWith(base, params, { [keys.sort]: c.key, [keys.dir]: active && query.dir === 'asc' ? 'desc' : 'asc', [keys.page]: 1 })}>
                        {c.label}{active && (query.dir === 'asc' ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />)}
                      </Link>
                    ) : c.label}
                  </th>
                );
              })}
              {quickView && <th scope="col" className="w-12 px-3 py-2"><span className="sr-only">Quick view</span></th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={String(r.id)} className="hover:bg-sunken">
                {shown.map((c, i) => (
                  <td key={c.key} className="px-3 py-2.5 align-top">
                    {i === 0 ? <Link prefetch={false} className="font-medium text-brand underline focus-visible:outline-2 focus-visible:outline-brand" href={detailHref(r)}>{show(c, r)}</Link> : show(c, r)}
                  </td>
                ))}
                {quickView && <td className="px-3 py-1 align-top"><Link prefetch={false} scroll={false} href={peek(r)} aria-label={`Quick view of ${title(r)}`} title="Quick view" className="grid size-10 place-items-center rounded-control text-muted hover:bg-line hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"><Eye size={20} aria-hidden /></Link></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 min-[720px]:hidden" aria-label={`${caption}, page ${query.page} of ${pages}`}>
        {rows.map((r) => (
          <li key={String(r.id)} className="rounded-group border border-line bg-surface p-3">
            <div className="flex items-start justify-between gap-2">
              <Link prefetch={false} className="min-h-6 text-section text-brand underline focus-visible:outline-2 focus-visible:outline-brand" href={detailHref(r)}>{shown[0] ? show(shown[0], r) : String(r.id)}</Link>
              {quickView && <Link prefetch={false} scroll={false} href={peek(r)} aria-label={`Quick view of ${title(r)}`} className="-m-2 grid size-11 shrink-0 place-items-center rounded-control text-muted hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand"><Eye size={20} aria-hidden /></Link>}
            </div>
            <dl className="mt-1 divide-y divide-line">
              {shown.slice(1).map((c) => { const v = show(c, r); return v === '—' ? null : <div key={c.key} className="flex items-start justify-between gap-4 py-1.5"><dt className="shrink-0 text-note text-muted">{c.label}</dt><dd className="min-w-0 text-end text-body"><bdi>{v}</bdi></dd></div>; })}
            </dl>
          </li>
        ))}
      </ul>
      <nav aria-label="Pagination" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-body">
        <p>{total === 0 ? 'No results' : `Showing ${first}–${last} of ${total}`}</p>
        <div className="flex items-center gap-2">
          {query.page > 1 ? <Link prefetch={false} className={`${pageBtn} border-control hover:bg-sunken`} href={hrefWith(base, params, { [keys.page]: query.page - 1 })}>Previous</Link> : <span className={`${pageBtn} border-line text-muted`} aria-disabled="true">Previous</span>}
          <span>Page {query.page} of {pages}</span>
          {query.page < pages ? <Link prefetch={false} className={`${pageBtn} border-control hover:bg-sunken`} href={hrefWith(base, params, { [keys.page]: query.page + 1 })}>Next</Link> : <span className={`${pageBtn} border-line text-muted`} aria-disabled="true">Next</span>}
        </div>
      </nav>
    </div>
  );
}
