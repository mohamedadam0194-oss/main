import { NextResponse, type NextRequest } from 'next/server';
import { authorizeApi, jsonError } from '@/server/api-auth';
import { exportTables } from '@/server/export-service';
import { historyEvents, historySnapshot, historyDiff, historyActivity } from '@/server/reports';
import { parseHistory, parseSnapshot, EVENT_EXPORT_COLUMNS, SNAPSHOT_EXPORT_COLUMNS, ACTIVITY_EXPORT_COLUMNS } from '@/lib/reports/history';
import { MAX_EXPORT_ROWS, type ExportColumn } from '@/lib/export/build';
import type { Role } from '@/domain/status';

const ROLES: Role[] = ['administrator', 'sales_operations'];
const DIFF_COLUMNS: ExportColumn[] = [{ key: 'order_number', header: 'order_number', type: 'text' }, { key: 'customer_name', header: 'customer_name', type: 'text', width: 24 }, { key: 'rep_name', header: 'sales_representative', type: 'text', width: 20 },
  { key: 'status_before', header: 'status_before', type: 'text' }, { key: 'status_after', header: 'status_after', type: 'text' }, { key: 'verification_before', header: 'verification_before', type: 'text' }, { key: 'verification_after', header: 'verification_after', type: 'text' }, { key: 'payment_before', header: 'payment_before', type: 'text' }, { key: 'payment_after', header: 'payment_after', type: 'text' }];
/** GET /api/export/history?view=events|snapshot|diff|activity&format=csv|xlsx — with the page's h_… / s_… filters. Every matching row, never one page. */
export async function GET(request: NextRequest) {
  const me = await authorizeApi(request, ROLES); if (me instanceof NextResponse) return me;
  const sp = request.nextUrl.searchParams; const params = Object.fromEntries(sp.entries()); const view = sp.get('view') ?? 'events'; const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv'; const N = MAX_EXPORT_ROWS + 1;
  const done = (name: string, columns: ExportColumn[], rows: Record<string, unknown>[], total: number, filters: Record<string, unknown>) => total > MAX_EXPORT_ROWS
    ? jsonError(413, 'too_many_rows', `This selection has ${total} rows; exports are limited to ${MAX_EXPORT_ROWS}. Narrow the filters.`)
    : exportTables({ actorId: me.id, resource: 'history', format, csvTable: name, fileBase: `history-${view}`, rowCount: rows.length, filters: { view, ...filters }, tables: [{ name, columns, rows }] });
  const fail = () => jsonError(500, 'failed', 'The data could not be loaded. Nothing was exported.');
  if (view === 'events') { const h = parseHistory(params); if (h.errors.length) return jsonError(400, 'bad_request', h.errors[0]); const r = await historyEvents(me.id, h.filters, N, 0); return r ? done('Events', EVENT_EXPORT_COLUMNS, r.rows as never, r.total, h.filters) : fail(); }
  if (view === 'activity') { if (me.role !== 'administrator') return jsonError(403, 'forbidden', 'Only administrators may export user activity.'); const h = parseHistory(params); const r = await historyActivity(me.id, h.filters, N, 0); return r ? done('Activity', ACTIVITY_EXPORT_COLUMNS, r.rows as never, r.total, h.filters) : fail(); }
  const s = parseSnapshot(params); if (s.errors.length) return jsonError(400, 'bad_request', s.errors[0]); if (!s.asOf) return jsonError(400, 'bad_request', 'Choose a date for the snapshot.');
  if (view === 'snapshot') { const r = await historySnapshot(me.id, s.asOf, s.basis, s.filters, N, 0); return r ? done('Snapshot', SNAPSHOT_EXPORT_COLUMNS, r.rows as never, r.total, { as_of: s.asOf.toISOString(), basis: s.basis, ...s.filters }) : fail(); }
  if (view === 'diff') { if (!s.compareTo) return jsonError(400, 'bad_request', 'Choose a second, later date to compare.'); const r = await historyDiff(me.id, s.asOf, s.compareTo, s.basis, s.filters, N, 0); return r ? done('Changes', DIFF_COLUMNS, r.rows as never, r.total, { t1: s.asOf.toISOString(), t2: s.compareTo.toISOString(), basis: s.basis, ...s.filters }) : fail(); }
  return jsonError(400, 'bad_request', 'Unknown history view.');
}
