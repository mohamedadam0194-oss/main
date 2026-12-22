import Link from 'next/link';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { ExportLinks } from '@/components/ui/export-links';
import { formatDateTime } from '@/lib/format';
import { EVENT_LABELS } from '@/domain/event-labels';
import { KINDS, ORDER_STATUS_FILTER, SNAPSHOT_STATUSES, type HistoryParams, type SnapshotParams } from '@/lib/reports/history';
import { hrefWith, type RawParams } from '@/lib/list-query';
import type { ActivityRow, DiffRow, HistoryRow, Page, SnapshotRow } from '@/server/reports';
import { field } from '@/components/dashboard/filter-bar';

export const PAGE = 25;
interface Opt { id: string; name: string }
const th = 'px-2 py-2 text-left text-xs font-semibold text-gray-700';
const td = 'px-2 py-1.5 align-top text-sm';
const lbl = 'flex flex-col gap-1 text-xs font-medium';
const pagerLinks = (raw: RawParams, key: string, page: number, total: number, anchor: string) => {
  const last = Math.max(1, Math.ceil(total / PAGE)); const to = (p: number) => `${hrefWith('/reports', raw, { [key]: String(p) })}#${anchor}`;
  return <nav aria-label="Pages" className="mt-2 flex items-center gap-3 text-sm"><span>Page {page} of {last} · {total} rows</span>{page > 1 && <Link prefetch={false} className="inline-block py-1 text-blue-800 underline" href={to(page - 1)}>Previous</Link>}{page < last && <Link prefetch={false} className="inline-block py-1 text-blue-800 underline" href={to(page + 1)}>Next</Link>}</nav>;
};
const Hidden = ({ raw, skip }: { raw: RawParams; skip: string }) => <>{Object.entries(raw).filter(([k]) => !k.startsWith(skip) && k !== 'page').map(([k, v]) => <input key={k} type="hidden" name={k} value={Array.isArray(v) ? v[0] : (v ?? '')} />)}</>;
const val = (raw: RawParams, k: string) => { const v = raw[k]; return (Array.isArray(v) ? v[0] : v) ?? ''; };

export function EventFeed({ h, raw, data, reps, depts }: { h: HistoryParams; raw: RawParams; data: Page<HistoryRow> | null; reps: Opt[]; depts: { code: string; name: string }[] }) {
  return (
    <div>
      <form method="get" action="/reports#events" className="mb-3 rounded border border-gray-200 bg-white p-3" aria-label="Filter the order history">
        <Hidden raw={raw} skip="h_" />
        <div className="flex flex-wrap items-end gap-3">
          <label className={lbl}>From<input type="date" name="h_from" defaultValue={val(raw, 'h_from')} className={field} /></label>
          <label className={lbl}>To<input type="date" name="h_to" defaultValue={val(raw, 'h_to')} className={field} /></label>
          <label className={lbl}>Order number<input name="h_order" defaultValue={val(raw, 'h_order')} className={field} /></label>
          <label className={lbl}>Customer<input name="h_customer" defaultValue={val(raw, 'h_customer')} className={field} /></label>
          <label className={lbl}>Representative<select name="h_rep" defaultValue={val(raw, 'h_rep')} className={field}><option value="">Any</option>{reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className={lbl}>Department at the time<select name="h_dept" defaultValue={val(raw, 'h_dept')} className={field}><option value="">Any</option>{depts.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}</select></label>
          <label className={lbl}>Order status now<select name="h_status" defaultValue={val(raw, 'h_status')} className={field}><option value="">Any</option>{ORDER_STATUS_FILTER.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label className={lbl}>Verification now<select name="h_verification" defaultValue={val(raw, 'h_verification')} className={field}><option value="">Any</option><option value="Confirmed">Confirmed</option><option value="Pending Confirmation">Pending confirmation</option></select></label>
          <label className={lbl}>Payment now<select name="h_payment" defaultValue={val(raw, 'h_payment')} className={field}><option value="">Any</option><option value="Confirmed">Confirmed</option><option value="Pending">Pending</option></select></label>
          <label className={lbl}>Done by (name)<input name="h_user" defaultValue={val(raw, 'h_user')} className={field} /></label>
          <label className={lbl}>Kind of event<select name="h_kind" defaultValue={val(raw, 'h_kind')} className={field}>{KINDS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <button type="submit" className="rounded bg-blue-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-900">Search history</button>
          <Link prefetch={false} href="/reports#events" className="py-1.5 text-sm text-blue-800 underline">Reset</Link>
        </div>
        <p className="mt-2 text-xs text-gray-600">Dates use Cairo time (From and To are both included). “Now” filters follow each order’s current state, so an order stays findable by number, customer and user however far it has moved on.</p>
      </form>
      {h.errors.length > 0 && <ul role="alert" className="mb-2 list-disc rounded border border-yellow-400 bg-yellow-50 p-3 pl-7 text-sm text-yellow-900">{h.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      {data === null ? <ErrorState title="The history could not be loaded" retryHref="/reports#events" /> : data.rows.length === 0 ? <EmptyState title="No events match these filters" /> : (
        <>
          <div className="overflow-x-auto rounded border border-gray-200 bg-white"><table className="min-w-full divide-y divide-gray-200"><caption className="sr-only">Order events, newest first</caption>
            <thead className="bg-gray-50"><tr><th className={th}>Happened</th><th className={th}>Order</th><th className={th}>Event</th><th className={th}>By</th><th className={th}>Department</th><th className={th}>Reason</th><th className={th}>Order now</th></tr></thead>
            <tbody className="divide-y divide-gray-100">{data.rows.map((e) => (
              <tr key={e.id}><td className={td}>{formatDateTime(e.effective_at)}{e.recorded_at !== e.effective_at && <span className="block text-xs text-gray-600">recorded {formatDateTime(e.recorded_at)}</span>}</td>
                <td className={td}><Link prefetch={false} className="inline-block py-1 text-blue-800 underline" href={`/orders/${e.order_id}#tl`}>{e.order_number}</Link><span className="block text-xs text-gray-600">{e.customer_name}</span></td>
                <td className={td}>{EVENT_LABELS[e.event_type] ?? e.event_type.replace(/_/g, ' ')}{e.corrects_event_id && <span className="block text-xs text-gray-600">corrects an earlier event</span>}</td>
                <td className={td}>{e.actor_name ?? '—'}{e.actor_role && <span className="block text-xs text-gray-600">{e.actor_role.replace('_', ' ')}</span>}</td><td className={td}>{e.dept_name ?? '—'}</td><td className={td}>{e.reason && e.reason !== 'fixture' ? e.reason : '—'}</td>
                <td className={td}>{e.current_status}<span className="block text-xs text-gray-600">{e.current_verification} · {e.current_payment}</span></td></tr>))}</tbody></table></div>
          {pagerLinks(raw, 'h_page', h.page, data.total, 'events')}
        </>)}
      <div className="mt-3"><ExportLinks endpoint="/api/export/history" params={raw} extra={{ view: 'events' }} /></div>
    </div>
  );
}

export function SnapshotView({ s, raw, snap, diff, reps, depts }: { s: SnapshotParams; raw: RawParams; snap: (Page<SnapshotRow>) | null; diff: Page<DiffRow> | null; reps: Opt[]; depts: { code: string; name: string }[] }) {
  return (
    <div>
      <form method="get" action="/reports#snapshots" className="mb-3 rounded border border-gray-200 bg-white p-3" aria-label="Reconstruct a past state">
        <Hidden raw={raw} skip="s_" />
        <div className="flex flex-wrap items-end gap-3">
          <label className={lbl}>State at the end of<input type="date" name="s_at" defaultValue={val(raw, 's_at')} required className={field} /></label>
          <label className={lbl}>Compare with the end of (optional)<input type="date" name="s_cmp" defaultValue={val(raw, 's_cmp')} className={field} /></label>
          <label className={lbl}>Basis<select name="s_basis" defaultValue={s.basis} className={field}><option value="recorded">As it was known then</option><option value="corrected">As corrected today</option></select></label>
          <label className={lbl}>Order number<input name="s_order" defaultValue={val(raw, 's_order')} className={field} /></label>
          <label className={lbl}>Customer<input name="s_customer" defaultValue={val(raw, 's_customer')} className={field} /></label>
          <label className={lbl}>Representative<select name="s_rep" defaultValue={val(raw, 's_rep')} className={field}><option value="">Any</option>{reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className={lbl}>Department then<select name="s_dept" defaultValue={val(raw, 's_dept')} className={field}><option value="">Any</option>{depts.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}</select></label>
          <label className={lbl}>Status then<select name="s_status" defaultValue={val(raw, 's_status')} className={field}><option value="">Any</option>{SNAPSHOT_STATUSES.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className={lbl}>Verification then<select name="s_verification" defaultValue={val(raw, 's_verification')} className={field}><option value="">Any</option><option value="Confirmed">Confirmed</option><option value="Pending Confirmation">Pending confirmation</option></select></label>
          <label className={lbl}>Payment then<select name="s_payment" defaultValue={val(raw, 's_payment')} className={field}><option value="">Any</option><option value="Confirmed">Confirmed</option><option value="Pending">Pending</option></select></label>
          <button type="submit" className="rounded bg-blue-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-900">Reconstruct</button>
        </div>
        <p className="mt-2 text-xs text-gray-600">“As it was known then” uses only what had been recorded by that moment; “as corrected today” also applies later authorised corrections to the past. Nothing is changed or stored; the events are replayed.</p>
      </form>
      {s.errors.length > 0 && <ul role="alert" className="mb-2 list-disc rounded border border-yellow-400 bg-yellow-50 p-3 pl-7 text-sm text-yellow-900">{s.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      {!s.asOf ? <p className="text-sm text-gray-700">Choose a date to see every order as it stood at the end of that day.</p> : snap === null ? <ErrorState title="The snapshot could not be loaded" retryHref="/reports#snapshots" /> : snap.rows.length === 0 ? <EmptyState title="No orders match at that moment" /> : (
        <>
          <div className="overflow-x-auto rounded border border-gray-200 bg-white"><table className="min-w-full divide-y divide-gray-200"><caption className="sr-only">Orders as they stood at the chosen moment</caption>
            <thead className="bg-gray-50"><tr><th className={th}>Order</th><th className={th}>Status then</th><th className={th}>Verification then</th><th className={th}>Payment then</th><th className={th}>Department then</th><th className={th}>Status now</th></tr></thead>
            <tbody className="divide-y divide-gray-100">{snap.rows.map((r) => <tr key={r.order_id}><td className={td}><Link prefetch={false} className="inline-block py-1 text-blue-800 underline" href={`/orders/${r.order_id}#tl`}>{r.order_number}</Link><span className="block text-xs text-gray-600">{r.customer_name}</span></td><td className={td}>{r.status_at}</td><td className={td}>{r.verification_at}</td><td className={td}>{r.payment_at}</td><td className={td}>{r.dept_code ?? '—'}</td><td className={td}>{r.current_status}</td></tr>)}</tbody></table></div>
          {pagerLinks(raw, 's_page', s.page, snap.total, 'snapshots')}
          <div className="mt-3"><ExportLinks endpoint="/api/export/history" params={raw} extra={{ view: 'snapshot' }} /></div>
        </>)}
      {s.asOf && s.compareTo && (
        <section aria-labelledby="diff-h" className="mt-4"><h3 id="diff-h" className="mb-2 font-semibold">What changed between the two moments</h3>
          {diff === null ? <ErrorState title="The comparison could not be loaded" retryHref="/reports#snapshots" /> : diff.rows.length === 0 ? <EmptyState title="Nothing changed between these two moments" /> : (
            <><div className="overflow-x-auto rounded border border-gray-200 bg-white"><table className="min-w-full divide-y divide-gray-200"><caption className="sr-only">Orders whose state differs between the two moments</caption>
              <thead className="bg-gray-50"><tr><th className={th}>Order</th><th className={th}>Status</th><th className={th}>Verification</th><th className={th}>Payment</th></tr></thead>
              <tbody className="divide-y divide-gray-100">{diff.rows.map((r) => <tr key={r.order_id}><td className={td}><Link prefetch={false} className="inline-block py-1 text-blue-800 underline" href={`/orders/${r.order_id}#tl`}>{r.order_number}</Link></td><td className={td}>{r.status_before ?? 'did not exist'} → {r.status_after}</td><td className={td}>{r.verification_before ?? '—'} → {r.verification_after}</td><td className={td}>{r.payment_before ?? '—'} → {r.payment_after}</td></tr>)}</tbody></table></div>
              <div className="mt-3"><ExportLinks endpoint="/api/export/history" params={raw} extra={{ view: 'diff' }} /></div></>)}
        </section>)}
    </div>
  );
}

export function ActivityLog({ raw, data }: { raw: RawParams; data: (Page<ActivityRow> & { visible: boolean }) | null }) {
  if (data === null) return <ErrorState title="User activity could not be loaded" retryHref="/reports#activity" />;
  if (!data.visible) return <p className="text-sm text-gray-700">User activity is visible to administrators only.</p>;
  return data.rows.length === 0 ? <EmptyState title="No activity recorded yet" /> : (
    <><div className="overflow-x-auto rounded border border-gray-200 bg-white"><table className="min-w-full divide-y divide-gray-200"><caption className="sr-only">Recent user activity</caption><thead className="bg-gray-50"><tr><th className={th}>When</th><th className={th}>User</th><th className={th}>Action</th><th className={th}>Target</th></tr></thead>
      <tbody className="divide-y divide-gray-100">{data.rows.map((a) => <tr key={a.id}><td className={td}>{formatDateTime(a.at)}</td><td className={td}>{a.actor_name ?? '—'}</td><td className={td}>{a.action.replace(/_/g, ' ')}</td><td className={td}>{a.entity ?? '—'}</td></tr>)}</tbody></table></div>
      {pagerLinks(raw, 'a_page', 1, data.total, 'activity')}<div className="mt-3"><ExportLinks endpoint="/api/export/history" params={raw} extra={{ view: 'activity' }} /></div></>
  );
}
