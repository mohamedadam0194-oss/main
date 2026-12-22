import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { authorizeApi, jsonError } from '@/server/api-auth';
import { commitBodySchema } from '@/lib/import/api-schemas';
import { commitImport } from '@/server/import-service';


export async function POST(request: NextRequest) {
  const me = await authorizeApi(request, ['administrator', 'sales_operations'], { mutating: true });
  if (me instanceof NextResponse) return me;
  const parsed = commitBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, 'bad_request', 'The request was not valid. Reload the page and try again.');
  try {
    const out = await commitImport(me.id, parsed.data);
    if (out.ok) { revalidatePath('/orders'); revalidatePath('/pending'); revalidatePath('/orders/import/history'); }
    return NextResponse.json(out.body, { status: out.status });
  } catch { return jsonError(500, 'failed', 'The import could not be completed. Nothing was imported; you can safely try again.'); }
}
