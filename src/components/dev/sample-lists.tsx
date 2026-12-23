import { DataTable, type Cell } from '@/components/table/data-table';
import { Toolbar } from '@/components/table/toolbar';
import { StatusBadge } from '@/components/ui/status-badge';
import { LinkTabs } from '@/components/ui/link-tabs';
import { PendingBoard } from '@/components/orders/pending-board';
import { EmptyState, PageHeader } from '@/components/ui/states';
import { parseListQuery, type RawParams } from '@/lib/list-query';
import { PENDING_COLUMNS } from '@/server/pending-list';
import { QUEUES } from '@/domain/queues';
import { formatDateTime, formatDuration } from '@/lib/format';
import { ORDER_COLUMNS } from '@/server/orders-list';

/** Invented rows for the /dev/ui list screens. Never real data. */
const ROWS = [
  { id: 'a1', order_number: 'SO-10482', customer_name: 'Nile Trading Co.', sales_representative_name: 'Mona Hassan', order_received_at: '2026-03-10T08:30:00Z', order_status: 'Ready for collection', expected_collection_at: '2026-03-12T09:00:00Z', waiting_seconds: 190000, delay_seconds: 86000, q_ready: true, q_delayed: true, collection_overdue: true, responsible_department_name: 'Warehouse', updated_at: '2026-03-14T08:00:00Z' },
  { id: 'a2', order_number: 'SO-10477', customer_name: 'شركة النور للتجارة', sales_representative_name: 'Karim Adel', order_received_at: '2026-03-11T10:00:00Z', order_status: 'Preparing', expected_collection_at: '2026-03-15T09:00:00Z', waiting_seconds: 21600, delay_seconds: null, q_preparing: true, responsible_department_name: 'Warehouse', updated_at: '2026-03-14T07:00:00Z' },
  { id: 'a3', order_number: 'SO-10471', customer_name: 'Delta Foods', sales_representative_name: 'Mona Hassan', order_received_at: '2026-03-11T12:00:00Z', order_status: 'Pending warehouse receipt', expected_collection_at: '2026-03-16T09:00:00Z', waiting_seconds: 9000, delay_seconds: null, q_new: true, responsible_department_name: 'Warehouse', updated_at: '2026-03-14T06:00:00Z' },
  { id: 'a4', order_number: 'SO-10466', customer_name: 'Cairo Pharma', sales_representative_name: 'Karim Adel', order_received_at: '2026-03-12T09:00:00Z', order_status: 'Pending preparation', expected_collection_at: '2026-03-17T09:00:00Z', waiting_seconds: 3000, delay_seconds: null, q_pending_preparation: true, responsible_department_name: 'Warehouse', updated_at: '2026-03-14T05:00:00Z' },
  { id: 'a5', order_number: 'SO-10459', customer_name: 'Alex Tools', sales_representative_name: 'Mona Hassan', order_received_at: '2026-03-12T11:00:00Z', order_status: 'Completed', expected_collection_at: '2026-03-13T09:00:00Z', waiting_seconds: 0, delay_seconds: null, responsible_department_name: 'Warehouse', updated_at: '2026-03-13T15:00:00Z' },
];
const cells: Record<string, Cell> = {
  order_status: (r) => <StatusBadge status={r.order_status as string} overdue={r.collection_overdue === true} />, order_received_at: (r) => formatDateTime(r.order_received_at as string),
  expected_collection_at: (r) => formatDateTime(r.expected_collection_at as string), waiting_seconds: (r) => formatDuration(r.waiting_seconds as number), delay_seconds: (r) => formatDuration(r.delay_seconds as number | null), updated_at: (r) => formatDateTime(r.updated_at as string),
};
const detail = () => '/dev/ui/orders';

export function SampleOrders({ params = { q: 'nile', status: 'Preparing' } as RawParams }) {
  const columns = ORDER_COLUMNS; const query = parseListQuery(params, columns, { defaultSort: 'updated_at' });
  return (<><PageHeader title="Add & Manage Orders" />
    <Toolbar base="/dev/ui/orders" params={params} query={query} columns={columns} statusLabel="Order status" statusValues={['Preparing', 'Completed', 'Cancelled']} reps={[{ id: 'r1', name: 'Mona Hassan' }]} />
    <DataTable base="/dev/ui/orders" params={params} columns={columns} query={query} rows={ROWS} total={48} cells={cells} detailHref={detail} /></>);
}
export function SamplePending({ view = 'table' as 'table' | 'board' }) {
  const params: RawParams = {}; const query = parseListQuery(params, PENDING_COLUMNS, { defaultSort: 'waiting_seconds' });
  return (<><PageHeader title="Pending Orders" />
    <LinkTabs label="Queues" active="all" tabs={[{ key: 'all', label: 'All unfinished', count: 18, href: '#' }, ...QUEUES.map((q, i) => ({ key: q.key, label: q.label, count: [3, 4, 2, 5, 2, 1, 1][i], href: `#${q.key}` }))]} />
    <Toolbar base="/dev/ui/pending" params={params} query={query} columns={[]} reps={[{ id: 'r1', name: 'Mona Hassan' }]} />
    {view === 'board' ? <PendingBoard rows={ROWS} params={params} detailHref={detail} /> : <DataTable base="/dev/ui/pending" params={params} columns={PENDING_COLUMNS.filter((c) => !c.virtual)} query={query} rows={ROWS} total={18} cells={cells} detailHref={detail} />}</>);
}
export function SampleDelivered() {
  const params: RawParams = {}; const columns = ORDER_COLUMNS.filter((c) => ['order_number', 'customer_name', 'sales_representative_name', 'order_status', 'expected_collection_at'].includes(c.key));
  const query = parseListQuery(params, columns, { defaultSort: 'order_number' });
  return (<><PageHeader title="Delivered Orders" />
    <LinkTabs label="Delivered orders" active="to-verify" tabs={[{ key: 'to-verify', label: 'To verify', count: 4, href: '/dev/ui/delivered' }, { key: 'verified', label: 'Verified', count: 93, href: '#v' }]} />
    <Toolbar base="/dev/ui/delivered" params={params} query={query} columns={columns} />
    <DataTable base="/dev/ui/delivered" params={params} columns={columns} query={query} rows={ROWS.slice(0, 4)} total={4} cells={cells} detailHref={detail} /></>);
}
export function SampleEmpty() { return (<><PageHeader title="Delivered Orders" /><EmptyState title="No delivered orders are waiting for verification." /></>); }
