import { Suspense } from 'react';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/server/session';
import { parseListQuery, hrefWith, type RawParams } from '@/lib/list-query';
import { listOrders, columnsFor, OPEN_STATES, type Scope } from '@/server/orders-list';
import { ORDER_STATUSES } from '@/domain/status';
import { DataTable, type Cell } from '@/components/table/data-table';
import { Toolbar } from '@/components/table/toolbar';
import { StatusBadge } from '@/components/ui/status-badge';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/ui/states';
import { formatDateTime, formatMoney } from '@/lib/format';
import { OrderSheet } from './order-sheet';
import { redirect } from 'next/navigation';

function badge(k: string): Cell {
  function BadgeCell(r: Record<string, unknown>) { return <StatusBadge status={r[k] as string | null} />; }
  return BadgeCell;
}
const CELLS: Record<string, Cell> = {
  order_status: badge('order_status'), warehouse_status: badge('warehouse_status'), delivery_status: badge('delivery_status'),
  delivery_confirmation_status: badge('delivery_confirmation_status'), payment_status: badge('payment_status'),
  order_received_at: (r) => formatDateTime(r.order_received_at as string), expected_collection_at: (r) => formatDateTime(r.expected_collection_at as string),
  updated_at: (r) => formatDateTime(r.updated_at as string), order_amount: (r) => formatMoney(r.order_amount as string),
};

async function Content({ base, scope, searchParams, emptyText, extra }: { base: string; scope: Scope; searchParams: Promise<RawParams>; emptyText: string; extra?: React.ReactNode }) {
  const params = await searchParams;
  const me = await getSessionProfile();
  if (!me) redirect('/login');
  const columns = columnsFor(me.role);
  const query = parseListQuery(params, columns, { defaultSort: 'updated_at', statusValues: ORDER_STATUSES });
  const retry = hrefWith(base, params, {});
  const db = await createClient();
  const [res, repsRes, deptsRes] = await Promise.all([
    listOrders(db, query, scope, 'order_status'),
    db.from('sales_representatives').select('id, name').order('name'),
    db.from('departments').select('id, name').order('name'),
  ]);
  const peek = Array.isArray(params.peek) ? params.peek[0] : params.peek;
  const filtered = Boolean(query.q || query.status || query.rep || query.dept || query.dateRange);
  const statusValues = scope === 'pending' ? OPEN_STATES : ORDER_STATUSES;
  return (
    <>
      {extra}
      <Toolbar base={base} params={params} layoutKey={base.replace('/', '') || 'orders'} query={query} columns={columns} statusLabel="Order status" statusValues={statusValues} reps={repsRes.data ?? []} depts={deptsRes.data ?? []} />
      {res.error ? <ErrorState title="Orders could not be loaded" retryHref={retry} />
        : res.rows.length === 0 ? <EmptyState title={filtered ? 'No orders match these filters' : emptyText}>{filtered ? 'Try widening the date range or clearing the search.' : undefined}</EmptyState>
        : <DataTable base={base} params={params} columns={columns} query={query} rows={res.rows} total={res.total} cells={CELLS}
            detailHref={(r) => hrefWith(`/orders/${String(r.id)}`, { back: hrefWith(base, params, {}) }, {})} />}
      {peek && <Suspense fallback={null}><OrderSheet id={peek} /></Suspense>}
    </>
  );
}

export function OrdersListPage(props: { title: string; base: string; scope: Scope; searchParams: Promise<RawParams>; emptyText: string; extra?: React.ReactNode }) {
  return (
    <>
      <PageHeader title={props.title} />
      <Suspense fallback={<TableSkeleton />}><Content {...props} /></Suspense>
    </>
  );
}
