import Link from 'next/link';
import { X } from 'lucide-react';
import { DATE_PRESETS, PRESET_LABELS } from '@/lib/date-presets';
import { PAGE_SIZES, hrefWith, type ColumnDef, type ListQuery, type RawParams } from '@/lib/list-query';
import { InstantSelect } from '@/components/ui/instant-select';
import { INPUT, BTN_PRIMARY } from '@/components/ui/styles';
import { SavedLayout } from './saved-layout';

/** Plain GET form: filters live in the URL (shareable, survives drill-down and Back). Selects apply at once; the search box applies on Enter or Apply. Submitting resets to page 1. */
export interface Option { id: string; name: string }
export interface ExtraSelect { name: string; label: string; value: string | undefined; options: { value: string; label: string }[] }
const SEL = `${INPUT} w-auto min-w-36`;
export function Toolbar({ base, query, columns, statusLabel, statusValues, reps, depts, extraSelects, dateLabel = 'Received date', params = {}, layoutKey, keep = {} }: {
  base: string; query: ListQuery; columns: ColumnDef[]; statusLabel?: string; statusValues?: readonly string[]; reps?: Option[]; depts?: Option[]; extraSelects?: ExtraSelect[]; dateLabel?: string; params?: RawParams; layoutKey?: string; keep?: Record<string, string | undefined>;
}) {
  const chips: { key: string; label: string }[] = [];
  if (query.q) chips.push({ key: 'q', label: `Search: ${query.q}` });
  if (query.status && statusLabel) chips.push({ key: 'status', label: `${statusLabel}: ${query.status}` });
  for (const x of extraSelects ?? []) if (x.value) chips.push({ key: x.name, label: `${x.label}: ${x.options.find((o) => o.value === x.value)?.label ?? x.value}` });
  if (query.rep) chips.push({ key: 'rep', label: `Sales rep: ${reps?.find((r) => r.id === query.rep)?.name ?? 'selected'}` });
  if (query.dept) chips.push({ key: 'dept', label: `Department: ${depts?.find((r) => r.id === query.dept)?.name ?? 'selected'}` });
  if (query.range) chips.push({ key: 'range', label: `${dateLabel}: ${PRESET_LABELS[query.range as keyof typeof PRESET_LABELS] ?? query.range}` });
  const moreOpen = Boolean(query.rep || query.dept || query.from || query.to);
  return (
    <form method="get" action={base} className="mb-4 space-y-3 rounded-group border border-line bg-surface p-3" aria-label="Filters">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-note font-medium">Search
          <input name="q" type="search" defaultValue={query.q ?? ''} placeholder="Order, customer or description" className={INPUT} />
        </label>
        {statusLabel && statusValues && (
          <label className="flex flex-col gap-1 text-note font-medium">{statusLabel}
            <InstantSelect name="status" defaultValue={query.status ?? ''} className={SEL}><option value="">All</option>{statusValues.map((s) => <option key={s} value={s}>{s}</option>)}</InstantSelect>
          </label>)}
        {(extraSelects ?? []).map((x) => (
          <label key={x.name} className="flex flex-col gap-1 text-note font-medium">{x.label}
            <InstantSelect name={x.name} defaultValue={x.value ?? ''} className={SEL}><option value="">All</option>{x.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</InstantSelect>
          </label>))}
        <label className="flex flex-col gap-1 text-note font-medium">{dateLabel}
          <InstantSelect name="range" defaultValue={query.range ?? ''} className={SEL}><option value="">Any time</option>{DATE_PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}</InstantSelect>
        </label>
        <button type="submit" className={BTN_PRIMARY}>Apply</button>
        {Object.entries(keep).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}<input type="hidden" name="sort" value={query.sort} /><input type="hidden" name="dir" value={query.dir} />
      </div>
      {(
        <details open={moreOpen}><summary className="list-item cursor-pointer py-2 text-body font-medium text-brand">More filters and page size</summary>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            {reps && reps.length > 0 && <label className="flex flex-col gap-1 text-note font-medium">Sales rep
              <InstantSelect name="rep" defaultValue={query.rep ?? ''} className={SEL}><option value="">All</option>{reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</InstantSelect></label>}
            {depts && depts.length > 0 && <label className="flex flex-col gap-1 text-note font-medium">Department
              <InstantSelect name="dept" defaultValue={query.dept ?? ''} className={SEL}><option value="">All</option>{depts.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</InstantSelect></label>}
            <label className="flex flex-col gap-1 text-note font-medium">From <span className="font-normal text-muted">(custom range)</span><input name="from" type="date" defaultValue={query.from ?? ''} className={`${INPUT} w-auto`} /></label>
            <label className="flex flex-col gap-1 text-note font-medium">To <span className="font-normal text-muted">(custom range)</span><input name="to" type="date" defaultValue={query.to ?? ''} className={`${INPUT} w-auto`} /></label>
            <label className="flex flex-col gap-1 text-note font-medium">Rows per page
              <InstantSelect name="size" defaultValue={String(query.size)} className={`${INPUT} w-auto`}>{PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}</InstantSelect></label>
          </div>
        </details>)}
      {query.rangeError && <p role="alert" className="text-body text-late-text">{query.rangeError}</p>}
      {chips.length > 0 && (
        <ul className="flex flex-wrap items-center gap-2" aria-label="Active filters">
          {chips.map((c) => <li key={c.key}><Link prefetch={false} href={hrefWith(base, params, { [c.key]: null, page: 1 })} aria-label={`Remove filter ${c.label}`} className="inline-flex min-h-8 items-center gap-1 rounded-badge bg-brand-soft px-2.5 text-note font-medium text-brand hover:brightness-95 focus-visible:outline-2 focus-visible:outline-brand"><bdi>{c.label}</bdi><X size={14} aria-hidden /></Link></li>)}
          <li><Link href={base} prefetch={false} className="inline-flex min-h-8 items-center px-2 text-note text-muted underline">Clear all</Link></li>
        </ul>)}
      {columns.length > 0 && <details>
        <summary className="list-item cursor-pointer py-2 text-body font-medium text-brand">Columns</summary>
        <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-2"><legend className="sr-only">Visible columns</legend>
          {columns.map((c) => <label key={c.key} className="flex min-h-8 items-center gap-2 text-body"><input type="checkbox" name="cols" value={c.key} defaultChecked={query.columns.includes(c.key)} className="size-5" />{c.label}</label>)}
        </fieldset>
        <p className="mt-2 text-note text-muted">Apply to use these columns. The layout is remembered on this device.</p>
      </details>}
      {layoutKey && columns.length > 0 && <SavedLayout storageKey={layoutKey} hasCols={Array.isArray(params.cols) ? params.cols.length > 0 : Boolean(params.cols)} />}
    </form>
  );
}
