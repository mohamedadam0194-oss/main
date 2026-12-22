import { NextResponse, type NextRequest } from 'next/server';
import { authorizeApi } from '@/server/api-auth';
import { createClient } from '@/lib/supabase/server';
import { parseListQuery } from '@/lib/list-query';
import { listPending, PENDING_COLUMNS } from '@/server/pending-list';
import { exportRows, EXPORT_PAGE } from '@/server/export-service';
import { PENDING_EXPORT_COLUMNS } from '@/lib/export/columns';
import { ROLES } from '@/domain/status';

const SELECT = ['order_number', 'customer_name', 'sales_representative_name', 'order_received_at', 'order_status', 'warehouse_status', 'delivery_confirmation_status', 'payment_status', 'responsible_department_name',
  'expected_collection_at', 'waiting_seconds', 'delay_seconds', 'delay_reason', 'q_new', 'q_pending_preparation', 'q_preparing', 'q_ready', 'q_delayed', 'q_pending_delivery_confirmation', 'q_pending_payment'];

export async function GET(request: NextRequest) {
  const me = await authorizeApi(request, ROLES);
  if (me instanceof NextResponse) return me;
  const sp = request.nextUrl.searchParams; const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv';
  const q = parseListQuery(Object.fromEntries(sp.entries()), PENDING_COLUMNS, { defaultSort: 'waiting_seconds' });
  const db = await createClient();
  return exportRows({ actorId: me.id, resource: 'orders', format, columns: PENDING_EXPORT_COLUMNS, fileBase: 'pending-orders', sheet: 'Pending',
    filters: { page: 'pending', q: q.q, queue: q.queue, warn: q.warn, rep: q.rep, dept: q.dept, range: q.range, from: q.from, to: q.to, sort: q.sort, dir: q.dir },
    fetchPage: (page) => listPending(db, { ...q, page, size: EXPORT_PAGE }, SELECT) });
}
