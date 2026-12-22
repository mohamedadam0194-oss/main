import { localInputToIso } from '../date-presets';
import { parseAdditionalInfo } from '../order-input';
import { fingerprint } from './fingerprint';
import { FIELD_KEYS, REQUIRED_KEYS, fieldLabel, type FieldKey } from './fields';
import type { MappedRecord } from './mapping';
import { DUPLICATE_CODES, type ImportRowData, type Issue, type ValidatedRow } from './types';

export interface RepInfo { id: string; name: string; code: string | null; active: boolean }
export interface ExistingIndex { refs: Map<string, string>; fingerprints: Map<string, string> }   // key -> order number
export interface ValidationContext { reps: RepInfo[]; existing: ExistingIndex; defaultSource: string | null; now: Date; overrides?: Record<number, boolean>; overrideReason?: string | null }

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const MAX: Partial<Record<FieldKey, number>> = { customer_name: 200, order_description: 4000, notes: 4000, order_type: 100, external_source: 100, external_reference: 200 };

/** Accepts ISO (YYYY-MM-DD[ T]HH:mm[:ss], optional Z/offset) and day-first dd/mm/yyyy[ HH:mm]. Date-only means 00:00 business time. Returns an ISO instant or null. */
export function parseDateTime(raw: string): string | null {
  const s = raw.trim(); let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s))) return localInputToIso(`${m[1]}-${m[2]}-${m[3]}T${(m[4] ?? '0').padStart(2, '0')}:${m[5] ?? '00'}`);
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(s))) return localInputToIso(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${(m[4] ?? '0').padStart(2, '0')}:${m[5] ?? '00'}`);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) { const d = new Date(s.replace(' ', 'T')); return Number.isNaN(d.getTime()) ? null : d.toISOString(); }
  return null;
}
export function parseAmount(raw: string): number | null | undefined {
  const s = raw.trim().replace(/\s/g, ''); if (s === '') return undefined;
  const t = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s;
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}
function additionalInfo(text: string) {
  const lines = text.split(/\n|;/).map((x) => x.trim()).filter(Boolean).join('\n');
  return parseAdditionalInfo(lines);
}

export function validateRecords(records: MappedRecord[], ctx: ValidationContext): ValidatedRow[] {
  const refsSeen = new Map<string, number>(); const fpSeen = new Map<string, number>();
  return records.map((rec) => {
    const issues: Issue[] = []; const v = rec.values; const kinds = rec.kinds;
    const add = (column: FieldKey | null, code: string, message: string, raw?: string) => issues.push({ column, code, message, raw: raw?.slice(0, 80) });
    const val = (k: FieldKey) => (v[k] ?? '').trim();
    // formulas and spreadsheet-injection prefixes are never accepted as data
    for (const k of FIELD_KEYS) {
      const s = v[k] ?? ''; if (!s) continue;
      if (kinds[k] === 'formula') { add(k, 'unsafe_formula', `${fieldLabel(k)}: formulas are not accepted. Paste the value instead.`); continue; }
      if (kinds[k] === 'error' || kinds[k] === 'boolean') { add(k, 'invalid_type', `${fieldLabel(k)}: the cell holds an ${kinds[k] === 'error' ? 'error value' : 'TRUE/FALSE value'}, not text.`); continue; }
      const phoneLike = k === 'customer_phone' && /^\+[\d\s().-]+$/.test(s.trim());
      if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !phoneLike && k !== 'order_amount')) add(k, 'unsafe_formula', `${fieldLabel(k)}: values may not start with “${s[0] === '\t' ? 'a tab' : s[0]}” (spreadsheet formula risk). Remove the leading character.`);
    }
    for (const k of REQUIRED_KEYS) if (val(k) === '') add(k, 'required', `${fieldLabel(k)} is required.`);
    for (const [k, max] of Object.entries(MAX) as [FieldKey, number][]) if (val(k).length > max) add(k, 'too_long', `${fieldLabel(k)} is longer than ${max} characters.`);

    const name = val('customer_name'), phone = val('customer_phone'), desc = val('order_description');
    if (phone) {
      if (kinds.customer_phone === 'number') add('customer_phone', 'phone_numeric', 'The phone cell is numeric, so leading zeros and “+” may be lost. Format the column as Text, or retype the phone here.', phone);
      else if (!/^[0-9+()\-\s]+$/.test(phone) || phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15) add('customer_phone', 'invalid_phone', 'Phone must contain 7 to 15 digits (spaces, +, ( ) and - are allowed).', phone);
    }
    let received: string | null = null, expected: string | null = null;
    const rv = val('order_received_at');
    if (rv) {
      received = parseDateTime(rv);
      if (!received) add('order_received_at', 'invalid_date', 'Received date must look like 2026-06-01, 2026-06-01 14:30 or 01/06/2026 (day first).', rv);
      else if (new Date(received).getTime() > ctx.now.getTime() + 5 * 60_000) add('order_received_at', 'date_future', 'Received date cannot be in the future.', rv);
      else if (new Date(received).getUTCFullYear() < 2000) add('order_received_at', 'date_range', 'Received date is implausibly old.', rv);
    }
    const ev = val('expected_collection_at');
    if (ev) {
      expected = parseDateTime(ev);
      if (!expected) add('expected_collection_at', 'invalid_date', 'Expected collection date must look like 2026-06-01, 2026-06-01 14:30 or 01/06/2026 (day first).', ev);
      else if (received && new Date(expected) < new Date(received)) add('expected_collection_at', 'expected_before_received', 'Expected collection must not be before the received date.', ev);
      else if (new Date(expected).getUTCFullYear() > 2100) add('expected_collection_at', 'date_range', 'Expected collection date is implausibly far away.', ev);
    }
    let amount: number | null = null;
    const am = parseAmount(v.order_amount ?? '');
    if (am === null) add('order_amount', 'invalid_amount', 'Amount must be a number of 0 or more with up to 2 decimals (no currency symbols).', v.order_amount);
    else if (am !== undefined) amount = am;

    let repId: string | null = null;
    const repRaw = val('sales_representative');
    if (repRaw) {
      const byCode = ctx.reps.filter((r) => r.code && norm(r.code) === norm(repRaw)); const byName = ctx.reps.filter((r) => norm(r.name) === norm(repRaw));
      const found = byCode.length ? byCode : byName;
      if (found.length === 0) add('sales_representative', 'unknown_representative', `No sales representative matches “${repRaw}”. Use the representative’s code or exact name.`, repRaw);
      else if (found.length > 1) add('sales_representative', 'ambiguous_representative', `“${repRaw}” matches more than one representative; use the code.`, repRaw);
      else if (!found[0].active) add('sales_representative', 'inactive_representative', `${found[0].name} is not an active representative.`, repRaw);
      else repId = found[0].id;
    }
    let extSource = val('external_source') || null; const extRef = val('external_reference') || null;
    if (extRef && !extSource) extSource = ctx.defaultSource;
    if (extRef && !extSource) add('external_source', 'external_pair', 'An external reference needs an external source. Fill the source column or set a default source for this import.');
    if (extSource && !extRef && val('external_source')) add('external_reference', 'external_pair', 'An external source was given without an external reference.');
    let info: Record<string, string> = {};
    if (val('additional_info')) { const p = additionalInfo(val('additional_info')); if (!p.ok) add('additional_info', 'invalid_additional_info', p.error); else info = p.value; }

    const base = issues.length === 0;
    // duplicates: only checked for otherwise valid rows
    let dupOverrideOk = false; const override = Boolean(ctx.overrides?.[rec.row]);
    if (base && extRef && extSource) {
      const key = `${extSource}|${extRef}`; const first = refsSeen.get(key);
      if (first !== undefined) add('external_reference', 'duplicate_in_file', `Same external reference as row ${first}.`, extRef);
      else { refsSeen.set(key, rec.row); const ex = ctx.existing.refs.get(key); if (ex) add('external_reference', 'duplicate_confirmed', `An order with this external reference already exists (${ex}). It cannot be imported again.`, extRef); }
    }
    if (base && !issues.some((i) => i.code.startsWith('duplicate')) && received) {
      const fp = fingerprint(name, phone, received, desc); const first = fpSeen.get(fp);
      const ex = ctx.existing.fingerprints.get(fp);
      if (first !== undefined || ex) {
        if (override && ctx.overrideReason?.trim()) dupOverrideOk = true;
        else add(null, first !== undefined ? 'duplicate_in_file' : 'duplicate_suspected',
          first !== undefined ? `Possible duplicate of row ${first} (same customer phone, name, date and details).` : `Possible duplicate of existing order ${ex} (same customer phone, name, date and details). Tick “import anyway” and give a reason to override.`);
      }
      if (first === undefined) fpSeen.set(fp, rec.row);
    }
    const status = issues.length === 0 ? 'valid' : issues.every((i) => (DUPLICATE_CODES as readonly string[]).includes(i.code)) ? 'duplicate' : 'invalid';
    const data: ImportRowData | null = issues.length === 0 && repId && received ? {
      rep_id: repId, customer_name: name, customer_phone: phone, received_at: received, description: desc, expected_collection_at: expected, notes: val('notes') || null,
      additional_info: info, amount, order_type: val('order_type') || null, external_source: extSource, external_reference: extRef,
      ...(dupOverrideOk ? { override_duplicate: true, override_reason: ctx.overrideReason!.trim() } : {}),
    } : null;
    return { row: rec.row, values: v, issues, status, data, override };
  });
}

export function summarize(rows: ValidatedRow[]) {
  return { submitted: rows.length, valid: rows.filter((r) => r.status === 'valid').length, invalid: rows.filter((r) => r.status === 'invalid').length, duplicate: rows.filter((r) => r.status === 'duplicate').length };
}
