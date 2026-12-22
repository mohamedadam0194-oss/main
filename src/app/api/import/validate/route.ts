import { NextResponse, type NextRequest } from 'next/server';
import { authorizeApi, jsonError } from '@/server/api-auth';
import { validateBodySchema } from '@/lib/import/api-schemas';
import { validateBody } from '@/server/import-service';


export async function POST(request: NextRequest) {
  const me = await authorizeApi(request, ['administrator', 'sales_operations'], { mutating: true });
  if (me instanceof NextResponse) return me;
  const parsed = validateBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, 'bad_request', 'The request was not valid. Reload the page and try again.');
  try { return NextResponse.json(await validateBody(parsed.data)); } catch { return jsonError(500, 'failed', 'Validation could not be completed. Nothing was changed.'); }
}
