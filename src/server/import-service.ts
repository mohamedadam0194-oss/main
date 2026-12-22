import 'server-only';
import { createAdminClient, adminRpc } from '@/lib/supabase/admin';
import { applyMapping, mappingIssues } from '@/lib/import/mapping';
import { validateRecords, parseDateTime, summarize, type ExistingIndex, type RepInfo } from '@/lib/import/validate';
import { fingerprint } from '@/lib/import/fingerprint';
import type { ValidateBody, CommitBody } from '@/lib/import/api-schemas';
import type { FieldKey } from '@/lib/import/fields';
import type { Mapping, ValidatedRow } from '@/lib/import/types';
import { friendlyError } from './order-service';

const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Applies mapping and the user's cell edits, then looks up existing orders for duplicate detection (service role: duplicate checks must see every order). */
export async function validateBody(body: ValidateBody) {
  const mapping = body.mapping as Mapping;
  const issues = mappingIssues(mapping, body.table.headers.length);
  if (issues.length) return { mappingIssues: issues, rows: [] as ValidatedRow[], summary: summarize([]) };
  const records = applyMapping(body.table, mapping).map((r) => {
    const e = body.edits[String(r.row)]; if (!e) return r;
    const values = { ...r.values }; const kinds = { ...r.kinds };
    for (const [k, v] of Object.entries(e)) { values[k as FieldKey] = v; kinds[k as FieldKey] = 'text'; }      // an edited cell is plain text typed by the operator
    return { ...r, values, kinds };
  });
  const db = createAdminClient();
  const { data: reps } = await db.from('sales_representatives').select('id, name, code, active');
  const refs = new Set<string>(); const fps = new Set<string>();
  const defaultSource = body.defaultSource?.trim() || null;
  for (const r of records) {
    const v = r.values; const ref = (v.external_reference ?? '').trim(); const src = (v.external_source ?? '').trim() || defaultSource;
    if (ref && src) refs.add(`${src}|${ref}`);
    const rec = parseDateTime(v.order_received_at ?? ''); const name = (v.customer_name ?? '').trim(), phone = (v.customer_phone ?? '').trim(), desc = (v.order_description ?? '').trim();
    if (rec && name && phone && desc) fps.add(fingerprint(name, phone, rec, desc));
  }
  const existing: ExistingIndex = { refs: new Map(), fingerprints: new Map() };
  for (const part of chunks([...fps], 200)) {
    const { data } = await db.from('orders').select('order_number, duplicate_fingerprint').in('duplicate_fingerprint', part).neq('order_status', 'Cancelled');
    for (const o of data ?? []) if (o.duplicate_fingerprint && !existing.fingerprints.has(o.duplicate_fingerprint)) existing.fingerprints.set(o.duplicate_fingerprint, o.order_number);
  }
  for (const part of chunks([...refs].map((x) => x.split('|').slice(1).join('|')), 200)) {
    const { data } = await db.from('orders').select('order_number, external_source, external_reference').in('external_reference', part);
    for (const o of data ?? []) if (o.external_source && o.external_reference) existing.refs.set(`${o.external_source}|${o.external_reference}`, o.order_number);
  }
  const rows = validateRecords(records, {
    reps: (reps ?? []) as RepInfo[], existing, defaultSource, now: new Date(),
    overrides: Object.fromEntries(Object.entries(body.overrides).map(([k, v]) => [Number(k), v])), overrideReason: body.overrideReason ?? null,
  });
  return { mappingIssues: [] as string[], rows, summary: summarize(rows) };
}

export interface CommitOutcome { ok: boolean; status: number; body: Record<string, unknown> }

/** Server-side re-validation of exactly what the operator is about to commit, then the transactional database import. */
export async function commitImport(actorId: string, body: CommitBody): Promise<CommitOutcome> {
  const v = await validateBody(body);
  if (v.mappingIssues.length) return { ok: false, status: 422, body: { error: { code: 'mapping', message: v.mappingIssues.join(' ') } } };
  const rows = v.rows.map((r) => ({ row: r.row, errors: r.issues.map((i) => ({ column: i.column, code: i.code, message: i.message, raw: i.raw })), data: r.status === 'valid' ? r.data : null }));
  const { data, error } = await adminRpc().rpc('import_orders_batch', {
    p_actor: actorId, p_key: `ui:${body.key}`, p_file_name: body.fileName, p_sha256: body.sha256, p_format: body.format, p_mode: body.mode, p_register: body.register,
    p_default_source: body.defaultSource?.trim() || null, p_allow_reimport: body.allowReimport, p_rows: rows,
  });
  if (error) return { ok: false, status: error.code === 'SO003' ? 403 : error.code === 'SO005' ? 409 : 422, body: { error: { code: error.code ?? 'failed', message: friendlyError(error) + ' Nothing was imported.' } } };
  return { ok: true, status: 200, body: data as Record<string, unknown> };
}
