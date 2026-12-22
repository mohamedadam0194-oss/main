import type { Metadata } from 'next';
import { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader, EmptyState, ErrorState, TableSkeleton } from '@/components/ui/states';
import { StatusBadge } from '@/components/ui/status-badge';
import { getSessionProfile } from '@/server/session';
import { loadDrill } from '@/server/dashboard';
import { createClient } from '@/lib/supabase/server';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { drillLabel } from '@/lib/dashboard/config';
import { bucketWindow, dashboardHref, analyticsHref, validDrill } from '@/lib/dashboard/links';
import { hrefWith, type RawParams } from '@/lib/list-query';
import { formatDateTime, formatDuration, formatNumber } from '@/lib/format';
import { describePeriod } from '@/lib/kpi/periods';

export const metadata: Metadata = { title: 'Dashboard detail' };
const SIZE = 25; const clock = () => new Date();
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const raw = await searchParams; const me = await getSessionProfile(); if (!me) redirect('/login');
  const metric = one(raw.metric) ?? '', segment = one(raw.segment) ?? ''; const query = parseKpiQuery(raw, clock());
  const page = Math.max(1, Number.parseInt(one(raw.page) ?? '1', 10) || 1);
  const win = one(raw.b) && one(raw.bg) ? bucketWindow(one(raw.b)!, one(raw.bg) as never) : null;
  const fromAnalytics = one(raw.src) === 'analytics';
  const back = fromAnalytics ? analyticsHref(raw) : dashboardHref(raw, { metric: null, segment: null, b: null, bg: null, page: null } as never);
  if (!validDrill(metric, segment)) return <EmptyState title="Unknown figure">Open a number on the dashboard to see its orders. <Link href={back} className="underline">Back to the dashboard</Link></EmptyState>;
  const vf = one(raw.vf) !== undefined ? Number(one(raw.vf)) : null, vt = one(raw.vt) !== undefined ? Number(one(raw.vt)) : null;
  const vwin = vf !== null && Number.isFinite(vf) && vf >= 0 && (vt === null || (Number.isFinite(vt) && vt > vf)) ? { from: vf, to: vt } : null;
  const { data: deptRows } = await (await createClient()).from('departments').select('code, name'); const deptNames = Object.fromEntries((deptRows ?? []).filter((d) => d.code).map((d) => [d.code as string, d.name]));
  const res = await loadDrill(me.id, query, metric, segment, page, SIZE, win ?? undefined, vwin ?? undefined);
  if (res.error) return <ErrorState title="These orders could not be loaded" retryHref={hrefWith('/dashboard/drill', raw, {})} />;
  // customer and status come from the role-scoped view, so masking still applies; the drill-down itself only returns ids
  const db = await createClient(); const ids = res.rows.map((r) => r.order_id);
  const { data: info } = ids.length ? await db.from('orders_api').select('id, customer_name, sales_representative_name, order_status, expected_collection_at').in('id', ids) : { data: [] };
  const byId = new Map((info ?? []).map((o) => [o.id, o])); const pages = Math.max(1, Math.ceil(res.total / SIZE));
  const isAmount = ['order_value', 'fin_value', 'fin_receipt', 'fin_balance'].includes(metric); const showValue = res.rows.some((r) => r.value_seconds !== null);
  return (
    <>
      <p className="mb-1 text-sm"><Link href={back} className="text-blue-800 underline">← Back to {fromAnalytics ? 'analytics' : 'the dashboard'}</Link></p>
      <h2 className="text-lg font-semibold">{drillLabel(metric, segment, deptNames)}</h2>
      <p className="mb-3 text-sm text-gray-700" data-testid="drill-summary"><b data-testid="drill-total">{res.total}</b> order{res.total === 1 ? '' : 's'} · {query.period.label}{win ? <> · bucket {describePeriod(win.from, win.to)}</> : null}{vwin ? <> · duration {formatDuration(vwin.from)}{vwin.to === null ? ' or more' : ` to under ${formatDuration(vwin.to)}`}</> : null} · {query.mode === 'asof' ? 'as of the end of the period' : 'current state'}. The same orders are counted in the figure you opened.</p>
      {res.total === 0 ? <EmptyState title="No orders match">The figure is zero for these dates and filters.</EmptyState> : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white"><table className="w-full min-w-[34rem] text-left text-sm" data-testid="drill-table">
          <thead><tr className="border-b border-gray-300 text-xs"><th scope="col" className="p-2">Order</th><th scope="col" className="p-2">Customer</th><th scope="col" className="p-2">Representative</th><th scope="col" className="p-2">Status</th><th scope="col" className="p-2">Event time</th>{showValue && <th scope="col" className="p-2 text-right">{isAmount ? 'Recorded amount (in the order’s own currency)' : 'Duration'}</th>}</tr></thead>
          <tbody>{res.rows.map((r) => { const o = byId.get(r.order_id); return (
            <tr key={r.order_id} className="border-b border-gray-100"><th scope="row" className="p-2 font-medium"><Link href={`/orders/${r.order_id}`} prefetch={false} className="text-blue-800 underline">{r.order_number}</Link></th>
              <td className="p-2">{o?.customer_name ?? '—'}</td><td className="p-2">{o?.sales_representative_name ?? '—'}</td><td className="p-2"><StatusBadge status={o?.order_status} /></td><td className="p-2 whitespace-nowrap">{formatDateTime(r.at)}</td>{showValue && <td className="p-2 text-right tabular-nums">{r.value_seconds === null ? '—' : isAmount ? formatNumber(r.value_seconds) : formatDuration(r.value_seconds)}</td>}</tr>); })}</tbody></table></div>)}
      <nav aria-label="Pagination" className="mt-3 flex items-center justify-between gap-2 text-sm"><span>Page {page} of {pages}</span><span className="flex gap-3">{page > 1 && <Link href={hrefWith('/dashboard/drill', raw, { page: page - 1 })} prefetch={false} className="underline text-blue-800">Previous</Link>}{page < pages && <Link href={hrefWith('/dashboard/drill', raw, { page: page + 1 })} prefetch={false} className="underline text-blue-800">Next</Link>}</span></nav>
    </>
  );
}
export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (<><PageHeader title="Dashboard detail" /><Suspense fallback={<TableSkeleton />}><Content searchParams={searchParams} /></Suspense></>);
}
