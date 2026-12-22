import { NextResponse, type NextRequest } from 'next/server';
import { authorizeApi, jsonError } from '@/server/api-auth';
import { parseUpload, ImportFileError } from '@/lib/import/parse-file';
import { autoMap, mappingIssues } from '@/lib/import/mapping';
import { validateBody } from '@/server/import-service';
import { LIMITS } from '@/lib/import/fields';


export async function POST(request: NextRequest) {
  const me = await authorizeApi(request, ['administrator', 'sales_operations'], { mutating: true });
  if (me instanceof NextResponse) return me;
  let form: FormData;
  try { form = await request.formData(); } catch { return jsonError(400, 'bad_request', 'Send the file as multipart form data.'); }
  const file = form.get('file');
  if (!(file instanceof File)) return jsonError(400, 'no_file', 'Choose a file to import.');
  if (file.size > LIMITS.maxBytes) return jsonError(413, 'too_large', `The file is larger than ${LIMITS.maxBytes / 1024 / 1024} MB.`);
  try {
    const parsed = await parseUpload(Buffer.from(await file.arrayBuffer()), file.name);
    const mapping = autoMap(parsed.table.headers); const defaultSource = String(form.get('defaultSource') ?? '').trim() || null;
    const v = await validateBody({ table: parsed.table, mapping: mapping as Record<string, number | null>, edits: {}, overrides: {}, defaultSource });
    return NextResponse.json({ file: { name: file.name, format: parsed.format, sha256: parsed.sha256, sheetName: parsed.sheetName ?? null, warnings: parsed.warnings }, table: parsed.table, mapping,
      mappingIssues: mappingIssues(mapping, parsed.table.headers.length), rows: v.rows, summary: v.summary });
  } catch (e) {
    if (e instanceof ImportFileError) return jsonError(422, e.code, e.message);
    return jsonError(500, 'failed', 'The file could not be processed. Nothing was imported.');
  }
}
