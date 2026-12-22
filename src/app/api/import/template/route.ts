import { NextResponse, type NextRequest } from 'next/server';
import { authorizeApi } from '@/server/api-auth';
import { templateCsv, templateXlsx } from '@/lib/import/template';
import { CONTENT_TYPES } from '@/lib/export/build';


export async function GET(request: NextRequest) {
  const me = await authorizeApi(request, ['administrator', 'sales_operations']);
  if (me instanceof NextResponse) return me;
  const format = request.nextUrl.searchParams.get('format') === 'csv' ? 'csv' : 'xlsx';
  const body = format === 'csv' ? Buffer.from(templateCsv(), 'utf8') : await templateXlsx();
  return new NextResponse(new Uint8Array(body), { headers: { 'Content-Type': CONTENT_TYPES[format], 'Content-Disposition': `attachment; filename="orders-import-template.${format}"`, 'Cache-Control': 'no-store' } });
}
