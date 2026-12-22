import 'server-only';
import { NextResponse } from 'next/server';
import { adminRpc } from '@/lib/supabase/admin';
import { buildExport, CONTENT_TYPES, MAX_EXPORT_ROWS, type ExportColumn, type ExportRow } from '@/lib/export/build';
import { jsonError } from './api-auth';

export const EXPORT_PAGE = 1000;
export type Fetcher = (page: number) => Promise<{ rows: Record<string, unknown>[]; total: number; error: boolean }>;

/** Several lists exported as one, in order (e.g. delivered orders: pending section then confirmed section). Works for any page size and boundary. */
export function concatFetchers(fs: Fetcher[], size = EXPORT_PAGE): Fetcher {
  const cache = new Map<string, Awaited<ReturnType<Fetcher>>>();
  const get = async (i: number, p: number) => { const k = `${i}:${p}`; let r = cache.get(k); if (!r) { r = await fs[i](p); cache.set(k, r); } return r; };
  return async (page) => {
    const firsts = await Promise.all(fs.map((_, i) => get(i, 1)));
    if (firsts.some((x) => x.error)) return { rows: [], total: 0, error: true };
    const totals = firsts.map((x) => x.total); const total = totals.reduce((a, b) => a + b, 0);
    const from = (page - 1) * size, to = Math.min(total, page * size); const out: Record<string, unknown>[] = []; let offset = 0;
    for (let i = 0; i < fs.length; i++) {
      const lo = Math.max(from, offset), hi = Math.min(to, offset + totals[i]);
      if (lo < hi) {
        const a = lo - offset, b = hi - offset;
        for (let p = Math.floor(a / size) + 1; p <= Math.floor((b - 1) / size) + 1; p++) {
          const r = await get(i, p); if (r.error) return { rows: [], total, error: true };
          const base = (p - 1) * size; out.push(...r.rows.slice(Math.max(0, a - base), Math.min(r.rows.length, b - base)));
        }
      }
      offset += totals[i];
    }
    return { rows: out, total, error: false };
  };
}

const stamp = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).replace(/[: ]/g, (m) => (m === ' ' ? '-' : '')).replace(/-/g, '');

/** Exports EVERY row the caller is authorised to see for the given filters, across pagination, in a stable order. Rows are read through the role-scoped
 *  *_api views with the caller's own session, so scope and field masks apply exactly as on screen; the export permission is checked and audited first. */
export async function exportRows(o: { actorId: string; resource: 'orders'; format: 'csv' | 'xlsx'; filters: Record<string, unknown>; columns: ExportColumn[]; fetchPage: Fetcher;
  mapRow?: (r: Record<string, unknown>, page: number) => ExportRow; fileBase: string; sheet?: string }): Promise<NextResponse> {
  const first = await o.fetchPage(1);
  if (first.error) return jsonError(500, 'failed', 'The data could not be loaded. Nothing was exported.');
  if (first.total > MAX_EXPORT_ROWS) return jsonError(413, 'too_many_rows', `This selection has ${first.total} rows; exports are limited to ${MAX_EXPORT_ROWS}. Narrow the filters.`);
  const { data, error } = await adminRpc().rpc('authorize_export', { p_actor: o.actorId, p_resource: o.resource, p_format: o.format, p_filters: o.filters, p_row_count: first.total });
  if (error) return jsonError(500, 'failed', 'The export could not be authorised.');
  if (!(data as { allowed?: boolean })?.allowed) return jsonError(403, 'forbidden', 'Your role may not export this data.');
  const all = [...first.rows]; const pages = Math.ceil(first.total / EXPORT_PAGE);
  for (let p = 2; p <= pages; p++) { const next = await o.fetchPage(p); if (next.error) return jsonError(500, 'failed', 'The data could not be loaded. Nothing was exported.'); all.push(...next.rows); }
  const rows = all.map((r) => (o.mapRow ? o.mapRow(r, 0) : r));
  const body = await buildExport(o.format, o.columns, rows, o.sheet);
  return new NextResponse(new Uint8Array(body), { headers: {
    'Content-Type': CONTENT_TYPES[o.format], 'Content-Disposition': `attachment; filename="${o.fileBase}-${stamp()}.${o.format}"`, 'Cache-Control': 'no-store',
    'X-Export-Count': String(rows.length), 'X-Export-Expected': String(first.total) } });
}

import { toXlsxMulti, toCsv } from '@/lib/export/build';
export interface ExportTable { name: string; columns: ExportColumn[]; rows: ExportRow[] }
/** Exports one or more already-built tables. The role's export permission is checked and audited first (denied attempts are logged too). CSV carries one table (`csvTable`); XLSX carries every table as a sheet. */
export async function exportTables(o: { actorId: string; resource: 'history' | 'analytics' | 'finance'; format: 'csv' | 'xlsx'; filters: Record<string, unknown>; tables: ExportTable[]; csvTable: string; fileBase: string; rowCount: number }): Promise<NextResponse> {
  const { data, error } = await adminRpc().rpc('authorize_export', { p_actor: o.actorId, p_resource: o.resource, p_format: o.format, p_filters: o.filters, p_row_count: o.rowCount });
  if (error) return jsonError(500, 'failed', 'The export could not be authorised.');
  if (!(data as { allowed?: boolean })?.allowed) return jsonError(403, 'forbidden', 'Your role may not export this data.');
  const pick = o.tables.find((t) => t.name === o.csvTable) ?? o.tables[0];
  const body = o.format === 'csv' ? Buffer.from(toCsv(pick.columns, pick.rows), 'utf8') : await toXlsxMulti(o.tables);
  return new NextResponse(new Uint8Array(body), { headers: { 'Content-Type': CONTENT_TYPES[o.format], 'Content-Disposition': `attachment; filename="${o.fileBase}${o.format === 'csv' ? `-${pick.name.toLowerCase()}` : ''}-${stamp()}.${o.format}"`, 'Cache-Control': 'no-store',
    'X-Export-Count': String(o.format === 'csv' ? pick.rows.length : o.tables.reduce((a, t) => a + t.rows.length, 0)), 'X-Export-Tables': o.tables.map((t) => `${t.name}:${t.rows.length}`).join(',') } });
}
