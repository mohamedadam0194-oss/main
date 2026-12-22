import Link from 'next/link';
import { DATE_PRESETS, PRESET_LABELS } from '@/lib/date-presets';
import { GRAINS, GRAIN_LABELS, type Grain } from '@/lib/dashboard/config';
import { WAREHOUSE_VALUES, type KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';
import { SLA_CLASSES } from '@/domain/sla';

export const field = 'rounded border border-gray-400 bg-white px-2 py-1.5 text-sm';
export interface FilterBarProps { action: string; query: KpiQuery; raw: RawParams; grain: Grain; repOptions: { id: string; name: string }[]; deptOptions: { id: string; name: string }[]; extra?: React.ReactNode; hideRepFilter?: boolean }

/** The period and filter controls shared by the Overview Dashboard and Analytics: period, custom dates, chart grain, comparison (none / previous / custom second period) and every Part 12 filter. Plain GET form: works without JavaScript. */
export function FilterBar({ action, query, raw, grain, repOptions, deptOptions, extra, hideRepFilter }: FilterBarProps) {
  const f = query.filters; const val = (k: string) => { const v = raw[k]; return (Array.isArray(v) ? v[0] : v) ?? ''; };
  const dates = ['from', 'to', 'grain', 'compare'].some((k) => val(k) && val(k) !== 'none');
  const advanced = ['rep', 'dept', 'warehouse', 'delivery', 'verification', 'payment', 'sla', 'basis', 'include_cancelled', 'mode'].some((k) => val(k));
  return (
    <form method="get" action={action} className="mb-4 rounded-lg border border-gray-200 bg-white p-3" aria-label="Period and filters">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium">Period
          <select name="range" defaultValue={query.period.preset ?? 'this_month'} className={field}>{DATE_PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}</select></label>
        <button type="submit" className="rounded bg-blue-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-900">Apply</button>
        <Link href={action} prefetch={false} className="py-1.5 text-sm text-blue-800 underline">Reset</Link>
      </div>
      <details className="mt-3" open={dates}><summary className="cursor-pointer text-sm font-medium text-blue-800">Custom dates, chart grain and comparison</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium">From (custom)<input name="from" type="date" defaultValue={val('from')} className={field} /></label>
          <label className="flex flex-col gap-1 text-xs font-medium">To (custom)<input name="to" type="date" defaultValue={val('to')} className={field} /></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Chart grain
            <select name="grain" defaultValue={grain} className={field}>{GRAINS.map((g) => <option key={g} value={g}>{GRAIN_LABELS[g]}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Compare
            <select name="compare" defaultValue={val('compare') || 'none'} className={field}><option value="none">No comparison</option><option value="previous">Previous period</option><option value="custom">A second period I choose</option></select></label>
        </div>
        <div className="mt-2 flex flex-wrap items-end gap-3" aria-label="Second period for a custom comparison">
          <label className="flex flex-col gap-1 text-xs font-medium">Second period
            <select name="range2" defaultValue={val('range2')} className={field}><option value="">Choose…</option>{DATE_PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">From (second, custom)<input name="from2" type="date" defaultValue={val('from2')} className={field} /></label>
          <label className="flex flex-col gap-1 text-xs font-medium">To (second, custom)<input name="to2" type="date" defaultValue={val('to2')} className={field} /></label>
          <p className="max-w-xs pb-1.5 text-xs text-gray-600">Only used when “A second period I choose” is selected.</p>
        </div></details>
      <details className="mt-2" open={advanced}><summary className="cursor-pointer text-sm font-medium text-blue-800">More filters</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          {!hideRepFilter && <label className="flex flex-col gap-1 text-xs font-medium">Representative<select name="rep" defaultValue={f.rep ?? ''} className={field}><option value="">All</option>{repOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
          <label className="flex flex-col gap-1 text-xs font-medium">Department<select name="dept" defaultValue={f.dept ?? ''} className={field}><option value="">All</option>{deptOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Warehouse status<select name="warehouse" defaultValue={f.warehouse ?? ''} className={field}><option value="">All</option>{WAREHOUSE_VALUES.map((v) => <option key={v}>{v}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Delivery<select name="delivery" defaultValue={f.delivery ?? ''} className={field}><option value="">All</option><option value="delivered">Delivered</option><option value="not_delivered">Not delivered</option></select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Verification<select name="verification" defaultValue={f.verification ?? ''} className={field}><option value="">All</option><option value="confirmed">Confirmed</option><option value="pending">Pending</option></select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Payment<select name="payment" defaultValue={f.payment ?? ''} className={field}><option value="">All</option><option value="confirmed">Confirmed</option><option value="pending">Pending</option></select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">SLA status<select name="sla" defaultValue={f.sla ?? ''} className={field}><option value="">All</option>{SLA_CLASSES.map((v) => <option key={v} value={v}>{v.replace(/_/g, ' ')}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Date basis<select name="basis" defaultValue={f.basis ?? 'received_at'} className={field}><option value="received_at">Order received date</option><option value="created_at">Entered in system</option></select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">State reading<select name="mode" defaultValue={query.mode} className={field}><option value="asof">As of end of period</option><option value="current">Current state</option></select></label>
          <label className="flex items-center gap-2 pb-2 text-xs font-medium"><input type="checkbox" name="include_cancelled" value="1" defaultChecked={!!f.include_cancelled} className="h-6 w-6" />Count cancelled in Received</label>
        </div></details>
      {extra}
    </form>
  );
}
