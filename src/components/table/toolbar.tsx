import Link from 'next/link';
import { DATE_PRESETS, PRESET_LABELS } from '@/lib/date-presets';
import { PAGE_SIZES, type ColumnDef, type ListQuery } from '@/lib/list-query';

/** Plain GET form: filters live in the URL (shareable, survives drill-down and Back). Submitting resets to page 1. */
export interface Option { id: string; name: string }
export interface ExtraSelect { name: string; label: string; value: string | undefined; options: { value: string; label: string }[] }
export function Toolbar({ base, query, columns, statusLabel, statusValues, reps, depts, extraSelects, dateLabel = 'Received date' }: {
  base: string; query: ListQuery; columns: ColumnDef[]; statusLabel?: string; statusValues?: readonly string[]; reps?: Option[]; depts?: Option[]; extraSelects?: ExtraSelect[]; dateLabel?: string;
}) {
  const input = 'rounded border border-gray-400 bg-white px-2 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700';
  return (
    <form method="get" action={base} className="mb-4 space-y-3 rounded-lg border border-gray-200 bg-white p-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium">Search
          <input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Order, customer or description" className={`${input} w-64`} />
        </label>
        {statusLabel && statusValues && (
          <label className="flex flex-col gap-1 text-xs font-medium">{statusLabel}
            <select name="status" defaultValue={query.status ?? ''} className={input}>
              <option value="">All</option>{statusValues.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>)}
        {(extraSelects ?? []).map((x) => (
          <label key={x.name} className="flex flex-col gap-1 text-xs font-medium">{x.label}
            <select name={x.name} defaultValue={x.value ?? ''} className={input}><option value="">All</option>{x.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          </label>))}
        {reps && reps.length > 0 && (
          <label className="flex flex-col gap-1 text-xs font-medium">Sales rep
            <select name="rep" defaultValue={query.rep ?? ''} className={input}><option value="">All</option>{reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          </label>)}
        {depts && depts.length > 0 && (
          <label className="flex flex-col gap-1 text-xs font-medium">Department
            <select name="dept" defaultValue={query.dept ?? ''} className={input}><option value="">All</option>{depts.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          </label>)}
        <label className="flex flex-col gap-1 text-xs font-medium">{dateLabel}
          <select name="range" defaultValue={query.range ?? ''} className={input}>
            <option value="">Any time</option>{DATE_PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">From <span className="font-normal text-gray-600">(custom range)</span>
          <input name="from" type="date" defaultValue={query.from ?? ''} className={input} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">To <span className="font-normal text-gray-600">(custom range)</span>
          <input name="to" type="date" defaultValue={query.to ?? ''} className={input} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">Rows per page
          <select name="size" defaultValue={String(query.size)} className={input}>{PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <input type="hidden" name="sort" value={query.sort} /><input type="hidden" name="dir" value={query.dir} />
      </div>
      {query.rangeError && <p role="alert" className="text-sm text-red-800">{query.rangeError}</p>}
      {columns.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer font-medium focus-visible:outline-2 focus-visible:outline-blue-700">Columns</summary>
        <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-1"><legend className="sr-only">Visible columns</legend>
          {columns.map((c) => <label key={c.key} className="flex items-center gap-1"><input type="checkbox" name="cols" value={c.key} defaultChecked={query.columns.includes(c.key)} />{c.label}</label>)}
        </fieldset>
      </details>}
      <div className="flex gap-2">
        <button type="submit" className="rounded bg-blue-800 px-4 py-1.5 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">Apply</button>
        <Link href={base} prefetch={false} className="rounded border border-gray-400 px-4 py-1.5 text-sm">Reset</Link>
      </div>
    </form>
  );
}
