import { NextResponse, type NextRequest } from 'next/server';
import { authorizeApi } from '@/server/api-auth';
import { createClient } from '@/lib/supabase/server';
import { parseListQuery } from '@/lib/list-query';
import { listDelivered, PENDING_SECTION_COLUMNS, CONFIRMED_SECTION_COLUMNS, type DeliveredList } from '@/server/delivered-list';
import { exportRows, concatFetchers, EXPORT_PAGE, type Fetcher } from '@/server/export-service';
import { DELIVERED_EXPORT_COLUMNS } from '@/lib/export/columns';
import { ROLES } from '@/domain/status';


export async function GET(request: NextRequest) {
  const me = await authorizeApi(request, ROLES);
  if (me instanceof NextResponse) return me;
  const sp = request.nextUrl.searchParams; const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv'; const params = Object.fromEntries(sp.entries());
  const pq = parseListQuery(params, PENDING_SECTION_COLUMNS, { defaultSort: 'delivered_at', defaultDir: 'asc' }); const cq = parseListQuery(params, CONFIRMED_SECTION_COLUMNS, { defaultSort: 'confirmed_at', defaultDir: 'desc' });
  const db = await createClient();
  const section = (name: string, kind: 'pending' | 'confirmed', q: typeof pq, cols: typeof PENDING_SECTION_COLUMNS): Fetcher => async (page) => {
    const l: DeliveredList = await listDelivered(db, { ...q, page, size: EXPORT_PAGE }, kind, cols);
    return { rows: l.rows.map((r) => ({ ...r, section: name, confirmed_by_name: r.confirmed_by ? l.names.get(String(r.confirmed_by)) ?? '' : '', payment_confirmed_by_name: r.payment_confirmed_by ? l.names.get(String(r.payment_confirmed_by)) ?? '' : '' })), total: l.total, error: l.error };
  };
  // Both sections are exported as one list: Pending Confirmation first, then Confirmed.
  const fetchPage = concatFetchers([section('Pending Confirmation', 'pending', pq, PENDING_SECTION_COLUMNS), section('Confirmed', 'confirmed', cq, CONFIRMED_SECTION_COLUMNS)]);
  return exportRows({ actorId: me.id, resource: 'orders', format, columns: DELIVERED_EXPORT_COLUMNS, fileBase: 'delivered-orders', sheet: 'Delivered', fetchPage,
    filters: { page: 'delivered', q: pq.q, rep: pq.rep, payment: pq.payment, range: pq.range, from: pq.from, to: pq.to } });
}
