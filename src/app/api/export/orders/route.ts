import { NextResponse, type NextRequest } from 'next/server';
import { authorizeApi } from '@/server/api-auth';
import { createClient } from '@/lib/supabase/server';
import { parseListQuery } from '@/lib/list-query';
import { listOrders, ORDER_COLUMNS, type Scope } from '@/server/orders-list';
import { exportRows, EXPORT_PAGE } from '@/server/export-service';
import { ORDER_EXPORT_COLUMNS, orderExportRow } from '@/lib/export/columns';
import { ORDER_STATUSES, ROLES } from '@/domain/status';


export async function GET(request: NextRequest) {
  const me = await authorizeApi(request, ROLES);
  if (me instanceof NextResponse) return me;
  const sp = request.nextUrl.searchParams; const params = Object.fromEntries(sp.entries());
  const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv'; const scope = (['all', 'delivered', 'pending'].includes(sp.get('scope') ?? '') ? sp.get('scope') : 'all') as Scope;
  const q = parseListQuery(params, ORDER_COLUMNS, { defaultSort: 'updated_at', statusValues: ORDER_STATUSES });
  const selectKeys = ORDER_EXPORT_COLUMNS.map((c) => c.key).filter((k) => k !== 'order_number' || true);
  const db = await createClient();
  return exportRows({ actorId: me.id, resource: 'orders', format, columns: ORDER_EXPORT_COLUMNS, fileBase: 'orders', sheet: 'Orders', mapRow: orderExportRow,
    filters: { scope, q: q.q, status: q.status, rep: q.rep, dept: q.dept, range: q.range, from: q.from, to: q.to, sort: q.sort, dir: q.dir },
    fetchPage: (page) => listOrders(db, { ...q, page, size: EXPORT_PAGE, columns: selectKeys }, scope, 'order_status') });
}
