import { NextResponse, type NextRequest } from 'next/server';
import { authorizeApi, jsonError } from '@/server/api-auth';
import { exportTables } from '@/server/export-service';
import { familyTables } from '@/server/reports';
import { FAMILIES, FAMILY_IDS, SUMMARY_COLUMNS, ORDER_PART_COLUMNS, type FamilyId } from '@/lib/reports/families';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { rpcFilters } from '@/lib/kpi/filters';
import { MAX_EXPORT_ROWS } from '@/lib/export/build';
import type { Role } from '@/domain/status';

const ANALYTICS_ROLES: Role[] = ['administrator', 'sales_operations']; const FINANCE_ROLES: Role[] = ['administrator', 'finance'];
/** GET /api/export/report?family=…&format=csv|xlsx&part=summary|orders — plus the dashboard's period and filter parameters. */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams; const family = sp.get('family') as FamilyId | null;
  if (!family || !FAMILY_IDS.includes(family)) return jsonError(400, 'bad_request', 'Unknown report family.');
  const def = FAMILIES[family]; const me = await authorizeApi(request, def.resource === 'finance' ? FINANCE_ROLES : ANALYTICS_ROLES); if (me instanceof NextResponse) return me;
  const format = sp.get('format') === 'xlsx' ? 'xlsx' : 'csv'; const part = sp.get('part') === 'orders' ? 'orders' : 'summary';
  const q = parseKpiQuery(Object.fromEntries(sp.entries()), new Date()); if (q.errors.length) return jsonError(400, 'bad_request', q.errors[0]);
  const t = await familyTables(me.id, def, q);
  if (t.error) return jsonError(500, 'failed', 'The report could not be calculated. Nothing was exported.');
  if (t.truncated) return jsonError(413, 'too_many_rows', `This selection lists ${t.total} orders; exports are limited to ${MAX_EXPORT_ROWS}. Narrow the period or filters.`);
  return exportTables({ actorId: me.id, resource: def.resource, format, csvTable: part === 'orders' ? 'Orders' : 'Summary', fileBase: `report-${family}`, rowCount: t.summary.length + t.orders.length,
    filters: { family, part, from: q.period.from.toISOString(), to: q.period.to.toISOString(), mode: q.mode, ...rpcFilters(q.filters) }, tables: [{ name: 'Summary', columns: SUMMARY_COLUMNS, rows: t.summary as unknown as Record<string, unknown>[] }, { name: 'Orders', columns: ORDER_PART_COLUMNS, rows: t.orders as unknown as Record<string, unknown>[] }] });
}
