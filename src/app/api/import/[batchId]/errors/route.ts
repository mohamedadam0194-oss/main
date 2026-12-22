import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authorizeApi, jsonError } from '@/server/api-auth';
import { createClient } from '@/lib/supabase/server';
import { buildExport, CONTENT_TYPES, type ExportColumn } from '@/lib/export/build';
import { fieldLabel } from '@/lib/import/fields';

const COLS: ExportColumn[] = [{ key: 'row', header: 'row', type: 'integer' }, { key: 'column', header: 'column', type: 'text' }, { key: 'code', header: 'reason_code', type: 'text' }, { key: 'message', header: 'reason', type: 'text', width: 80 }, { key: 'value', header: 'value_in_file', type: 'text', width: 30 }];

export async function GET(request: NextRequest, ctx: { params: Promise<{ batchId: string }> }) {
  const me = await authorizeApi(request, ['administrator', 'sales_operations']);
  if (me instanceof NextResponse) return me;
  const { batchId } = await ctx.params;
  if (!z.string().uuid().safeParse(batchId).success) return jsonError(404, 'not_found', 'Unknown import.');
  const format = request.nextUrl.searchParams.get('format') === 'xlsx' ? 'xlsx' : 'csv';
  const db = await createClient();
  const [b, e] = await Promise.all([db.from('import_history_api').select('id, file_name').eq('id', batchId).maybeSingle(), db.from('import_errors_api').select('row_number, column_name, error_code, message, raw_value').eq('batch_id', batchId).order('row_number').order('error_code').limit(20000)]);
  if (b.error || e.error) return jsonError(500, 'failed', 'The report could not be loaded.');
  if (!b.data) return jsonError(404, 'not_found', 'Unknown import.');
  const rows = (e.data ?? []).map((r) => ({ row: r.row_number, column: r.column_name ? fieldLabel(r.column_name) : '', code: r.error_code, message: r.message, value: r.raw_value }));
  const body = await buildExport(format, COLS, rows, 'Errors');
  const name = (b.data.file_name ?? 'import').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80);
  return new NextResponse(new Uint8Array(body), { headers: { 'Content-Type': CONTENT_TYPES[format], 'Content-Disposition': `attachment; filename="${name}-errors.${format}"`, 'Cache-Control': 'no-store' } });
}
