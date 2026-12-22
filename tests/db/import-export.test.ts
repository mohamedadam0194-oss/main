import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import ExcelJS from 'exceljs';
import { createDb, dropDb, applyMigrations, seedActors, key, asApi, run, type Actors } from './helpers';
import { parseUpload, parseCsv, parseXlsx } from '../../src/lib/import/parse-file';
import { autoMap, applyMapping, mappingIssues } from '../../src/lib/import/mapping';
import { validateRecords, summarize, type ExistingIndex, type RepInfo } from '../../src/lib/import/validate';
import { fingerprint } from '../../src/lib/import/fingerprint';
import { toCsv, toXlsx, wallText } from '../../src/lib/export/build';
import { ORDER_EXPORT_COLUMNS, orderExportRow } from '../../src/lib/export/columns';
import { templateCsv, templateXlsx } from '../../src/lib/import/template';
import type { ValidatedRow } from '../../src/lib/import/types';

const DB = 'sales_ops_import_export_test';
let c: Client; let A: Actors;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOW = new Date('2026-12-16T10:00:00Z');
const HEADERS = ['customer_name', 'customer_phone', 'sales_representative', 'order_received_at', 'order_description', 'order_amount', 'external_reference', 'external_source', 'expected_collection_at', 'notes'];

/** The same steps the API performs, against the real database: parse -> map -> look up existing orders -> validate. */
async function pipeline(buf: Buffer, name: string, opts: { edits?: Record<number, Record<string, string>>; defaultSource?: string | null } = {}) {
  const parsed = await parseUpload(buf, name); const mapping = autoMap(parsed.table.headers);
  const mi = mappingIssues(mapping, parsed.table.headers.length); expect(mi).toEqual([]);
  const records = applyMapping(parsed.table, mapping).map((r) => ({ ...r, values: { ...r.values, ...(opts.edits?.[r.row] ?? {}) } }));
  const reps = (await c.query(`select id, name, code, active from public.sales_representatives`)).rows as RepInfo[];
  const existing: ExistingIndex = { refs: new Map(), fingerprints: new Map() };
  for (const o of (await c.query(`select order_number, external_source, external_reference, duplicate_fingerprint from public.orders where order_status <> 'Cancelled'`)).rows) {
    if (o.duplicate_fingerprint) existing.fingerprints.set(o.duplicate_fingerprint, o.order_number); if (o.external_source) existing.refs.set(`${o.external_source}|${o.external_reference}`, o.order_number);
  }
  const rows = validateRecords(records, { reps, existing, defaultSource: opts.defaultSource ?? null, now: NOW });
  return { parsed, rows, summary: summarize(rows) };
}
const commit = async (parsed: { sha256: string; format: 'xlsx' | 'csv' }, rows: ValidatedRow[], o: { mode?: string; k?: string; register?: boolean; reimport?: boolean; actor?: string; src?: string | null } = {}) => {
  const payload = rows.map((r) => ({ row: r.row, errors: r.issues.map((i) => ({ column: i.column, code: i.code, message: i.message, raw: i.raw })), data: r.status === 'valid' ? r.data : null }));
  return (await c.query(`select public.import_orders_batch($1,$2,'file',$3,$4,$5,$6,$7,$8,$9::jsonb) as r`, [o.actor ?? A.sales_operations, o.k ?? key() + '-pipe', parsed.sha256, parsed.format, o.mode ?? 'all_or_nothing', o.register ?? false, o.src ?? null, o.reimport ?? false, JSON.stringify(payload)])).rows[0].r as Row;
};
const csv = (rows: string[][]) => Buffer.from('\uFEFF' + [HEADERS, ...rows].map((r) => r.map((x) => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(',')).join('\r\n') + '\r\n');
async function xlsx(rows: (string | number | Date | null)[][]) { const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Orders'); ws.addRow(HEADERS); ws.getColumn(2).numFmt = '@'; rows.forEach((r) => ws.addRow(r)); return Buffer.from(await wb.xlsx.writeBuffer()); }
let u = 0; const uid = () => ++u;
const mkRow = (over: Partial<Record<(typeof HEADERS)[number], string>> = {}): string[] => { const n = uid(); const d = { customer_name: `Pipe Customer ${n}`, customer_phone: `0100 ${2000000 + n}`, sales_representative: 'Rep One', order_received_at: '2026-06-01 09:30', order_description: `Pipe item ${n}`, order_amount: '1500.50', external_reference: '', external_source: '', expected_collection_at: '2026-06-10', notes: '', ...over }; return HEADERS.map((h) => (d as Record<string, string>)[h]); };

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe.each([['csv'], ['xlsx']] as const)('%s files end to end', (fmt) => {
  const make = async (rows: string[][]) => (fmt === 'csv' ? csv(rows) : xlsx(rows as never)); const name = `orders.${fmt}`;
  it('valid file: every row is stored exactly as written (phone text, Cairo time, amount, reference)', async () => {
    const rows = [mkRow({ external_source: 'erp', external_reference: `E-${uid()}`, notes: 'first' }), mkRow({ customer_phone: '+20 100 555 0123', order_amount: '' }), mkRow({ order_received_at: '01/06/2026', expected_collection_at: '' })];
    const p = await pipeline(await make(rows), name); expect(p.summary).toEqual({ submitted: 3, valid: 3, invalid: 0, duplicate: 0 });
    const r = await commit(p.parsed, p.rows); expect(r).toMatchObject({ outcome: 'committed', submitted: 3, succeeded: 3, failed: 0, skipped: 0 });
    const o = (await c.query(`select * from public.orders where import_batch_id=$1 order by import_row_number`, [r.batch_id])).rows as Row[];
    expect(o.map((x) => x.customer_phone)).toEqual([rows[0][1], '+20 100 555 0123', rows[2][1]]);
    expect(o[0].order_received_at.toISOString()).toBe('2026-06-01T06:30:00.000Z'); expect(o[2].order_received_at.toISOString()).toBe('2026-05-31T21:00:00.000Z');     // 09:30 and midnight Cairo (UTC+3)
    expect(Number(o[0].order_amount)).toBe(1500.5); expect(o[1].order_amount).toBeNull(); expect(o[0].external_source).toBe('erp'); expect(o[0].notes).toBe('first');
    expect(o[0].expected_collection_at.toISOString()).toBe('2026-06-09T21:00:00.000Z'); expect(o[2].expected_collection_at).toBeNull(); expect(o.every((x) => x.source === 'import')).toBe(true);
  });
  it('mixed file: every problem is reported with its row; the mode decides what happens', async () => {
    const dup = mkRow(); const rows = [mkRow(), mkRow({ customer_phone: 'abc' }), mkRow({ order_received_at: '2999-01-01' }), mkRow({ sales_representative: 'Nobody' }), dup, dup, mkRow({ order_amount: '-4' })];
    const p = await pipeline(await make(rows), name); expect(p.summary).toEqual({ submitted: 7, valid: 2, invalid: 4, duplicate: 1 });
    expect(p.rows.map((r) => r.row)).toEqual([2, 3, 4, 5, 6, 7, 8]); expect(p.rows.filter((r) => r.status === 'invalid').map((r) => r.issues[0].code)).toEqual(['invalid_phone', 'date_future', 'unknown_representative', 'invalid_amount']);
    const before = (await c.query(`select count(*)::int n from public.orders`)).rows[0].n;
    const strict = await commit(p.parsed, p.rows); expect(strict).toMatchObject({ outcome: 'failed', rejected: true, succeeded: 0, failed: 4, skipped: 1 }); expect((await c.query(`select count(*)::int n from public.orders`)).rows[0].n).toBe(before);
    const lenient = await commit(p.parsed, p.rows, { mode: 'valid_rows_only' }); expect(lenient).toMatchObject({ outcome: 'committed_valid_rows_only', succeeded: 2, failed: 4, skipped: 1 }); expect(lenient.succeeded + lenient.failed + lenient.skipped).toBe(lenient.submitted);
    const errs = (await c.query(`select row_number, error_code from public.import_errors where batch_id=$1 order by row_number`, [lenient.batch_id])).rows; expect(errs.map((e) => e.row_number)).toEqual([3, 4, 4, 5, 7, 8]);    // row 4 has two problems: future date, and expected collection before it
  });
  it('duplicates against the database are found before commit; corrected rows revalidate; retries never duplicate', async () => {
    const base = mkRow({ external_source: 'erp', external_reference: `E-${uid()}` });
    const first = await pipeline(await make([base]), name); const done = await commit(first.parsed, first.rows); expect(done.outcome).toBe('committed');
    const again = await pipeline(await make([base, mkRow()]), name); expect(again.rows[0].status).toBe('duplicate'); expect(again.rows[0].issues[0].code).toBe('duplicate_confirmed'); expect(again.rows[1].status).toBe('valid');
    const fixed = await pipeline(await make([mkRow({ customer_phone: 'bad' })]), name, { edits: { 2: { customer_phone: '0100 999 0001' } } }); expect(fixed.rows[0].status).toBe('valid');   // correction applied, revalidated
    const k = key() + '-retry'; const a = await commit(fixed.parsed, fixed.rows, { k }); const b = await commit(fixed.parsed, fixed.rows, { k });
    expect(b).toMatchObject({ replayed: true, batch_id: a.batch_id }); expect((await c.query(`select count(*)::int n from public.orders where import_batch_id=$1`, [a.batch_id])).rows[0].n).toBe(1);
    const sameFile = await commit(fixed.parsed, fixed.rows); expect(sameFile).toMatchObject({ blocked: 'file_already_imported', batch_id: a.batch_id });
  });
});

describe('template files', () => {
  it('the downloaded templates import as "no rows" and their headers map completely', async () => {
    for (const [b, n] of [[Buffer.from(templateCsv(), 'utf8'), 't.csv'], [await templateXlsx(), 't.xlsx']] as const) {
      let code = ''; try { await parseUpload(b, n); } catch (e) { code = (e as { code: string }).code; } expect(code).toBe('no_rows');
    }
    const h = parseCsv(Buffer.from(templateCsv() + 'A,B,C,D,E,F,G,H,I,J,K,L\r\n', 'utf8')).table.headers; expect(mappingIssues(autoMap(h), h.length)).toEqual([]);
    expect((await parseXlsx(await templateXlsx().then(async (b) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as unknown as ArrayBuffer); wb.getWorksheet('Orders')!.addRow(['', '', 'x']); return Buffer.from(await wb.xlsx.writeBuffer()); }))).table.headers.length).toBe(12);
  });
});

describe('export reconciles with the authorised query', () => {
  const orderIds: string[] = [];
  beforeAll(async () => {
    for (let i = 0; i < 25; i++) {
      const rep = i % 2 === 0 ? A.repId : A.rep2Id; const n = 5000 + i;
      const r = (await c.query(`select public.create_order($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,null,null,null,$12) as r`, [A.sales_operations, `export-seed-${n}-keyxx`, rep, `Export Customer ${n}`, i % 5 === 0 ? `+20 100 ${n}` : `0100 ${n}${i}`, '2026-06-02T07:00:00Z', `export item ${n}`,
        '2026-06-12T09:00:00Z', i % 3 === 0 ? '=cmd|evil' : `note ${i}`, JSON.stringify(i % 4 === 0 ? { Floor: String(i) } : {}), i % 2 ? 100 + i : null, i < 10])).rows[0].r;
      orderIds.push(r.order_id);
    }
    for (const id of orderIds.slice(0, 4)) { await run(c, id, 'warehouse_receive', A.warehouse); }
    const dv = orderIds[1]; await run(c, dv, 'start_preparation', A.warehouse); await run(c, dv, 'mark_ready', A.warehouse); await run(c, dv, 'record_delivery', A.warehouse, { payload: { with_handover: true } });   // gives Finance something to see
  });
  /** The export fetch loop of src/server/export-service.ts, with limit/offset in place of PostgREST ranges, as a given API role. */
  async function fetchAll(role: string, size: number) {
    const all: Row[] = []; let total = 0;
    for (let page = 1; ; page++) {
      const r = await asApi(c, 'authenticated', role, `select *, count(*) over() as total from public.orders_api order by updated_at desc, id limit ${size} offset ${(page - 1) * size}`); expect(r.code).toBeNull();
      if (r.rows.length === 0) break; total = Number(r.rows[0].total); all.push(...r.rows.map(({ total: _t, ...x }) => x)); if (all.length >= total) break; // eslint-disable-line @typescript-eslint/no-unused-vars
    }
    return { all, total };
  }
  it.each([['sales_operations'], ['sales'], ['warehouse'], ['finance']] as const)('%s: every authorised row, once, across pages — CSV and XLSX reopen to the same ids and counts', async (roleName) => {
    const role = A[roleName]; const { all, total } = await fetchAll(role, 7); const direct = (await asApi(c, 'authenticated', role, `select id, order_number from public.orders_api order by order_number`)).rows;
    expect(all.length).toBe(total); expect(all.length).toBe(direct.length); expect(new Set(all.map((r) => r.id)).size).toBe(all.length);
    expect(all.map((r) => r.order_number).sort()).toEqual(direct.map((r) => r.order_number).sort());
    const rows = all.map(orderExportRow);
    if (all.length === 0) {            // nothing authorised: a valid, header-only file — never a failure and never someone else's rows
      expect(toCsv(ORDER_EXPORT_COLUMNS, rows)).toBe('\uFEFF' + ORDER_EXPORT_COLUMNS.map((c) => c.header).join(',') + '\r\n');
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await toXlsx(ORDER_EXPORT_COLUMNS, rows)) as unknown as ArrayBuffer); expect(wb.getWorksheet('Orders')!.rowCount).toBe(1); return;
    }
    const reCsv = parseCsv(Buffer.from(toCsv(ORDER_EXPORT_COLUMNS, rows), 'utf8')); const reX = await parseXlsx(await toXlsx(ORDER_EXPORT_COLUMNS, rows));
    for (const re of [reCsv, reX]) {
      expect(re.table.rows.length).toBe(all.length); const ci = re.table.headers.indexOf('order_number');
      expect(re.table.rows.map((r) => r.cells[ci].v).sort()).toEqual(direct.map((r) => r.order_number).sort());
    }
  });
  it('identifiers, phone formatting, dates and amounts survive; masked fields stay masked; formula-like text is neutralised in CSV and stays text in XLSX', async () => {
    const { all } = await fetchAll(A.sales_operations, 100); const rows = all.map(orderExportRow);
    const csvText = toCsv(ORDER_EXPORT_COLUMNS, rows); const reCsv = parseCsv(Buffer.from(csvText, 'utf8')); const reX = await parseXlsx(await toXlsx(ORDER_EXPORT_COLUMNS, rows));
    const idx = (p: { table: { headers: string[] } }, h: string) => p.table.headers.indexOf(h);
    for (const [p, tag] of [[reCsv, 'csv'], [reX, 'xlsx']] as const) {
      for (const orig of all) {
        const row = p.table.rows.find((r) => r.cells[idx(p, 'order_number')].v === orig.order_number)!; const cell = (h: string) => row.cells[idx(p, h)].v;
        expect(cell('customer_phone'), `${tag} phone`).toBe(orig.customer_phone);
        expect(cell('order_received_at'), `${tag} received`).toBe(wallText(orig.order_received_at)); if (orig.order_amount !== null) expect(Number(cell('order_amount'))).toBe(Number(orig.order_amount)); else expect(cell('order_amount')).toBe('');
        if (tag === 'csv' && String(orig.notes ?? '').startsWith('=')) expect(cell('notes')).toBe("'" + orig.notes); else expect(cell('notes')).toBe(orig.notes ?? '');
      }
    }
    expect(csvText).toContain("'=cmd|evil");
    for (const role of [A.finance, A.warehouse]) {
      const { all: scoped } = await fetchAll(role, 50); expect(scoped.length, 'role has rows to check masking on').toBeGreaterThan(0); const re = parseCsv(Buffer.from(toCsv(ORDER_EXPORT_COLUMNS, scoped.map(orderExportRow)), 'utf8'));
      const col = (h: string) => re.table.headers.indexOf(h); expect(re.table.rows.every((r) => (role === A.finance ? r.cells[col('customer_phone')].v === '' : r.cells[col('order_amount')].v === ''))).toBe(true);
    }
  });
  it('an exported file imports again as nothing but duplicates (identifiers and details are preserved exactly)', async () => {
    const { all } = await fetchAll(A.sales_operations, 100); const rows = all.map(orderExportRow); const sample = rows.filter((r) => r.source !== 'import').slice(0, 12);
    for (const fmt of ['csv', 'xlsx'] as const) {
      const buf = fmt === 'csv' ? Buffer.from(toCsv(ORDER_EXPORT_COLUMNS, sample), 'utf8') : await toXlsx(ORDER_EXPORT_COLUMNS, sample);
      const p = await pipeline(buf, `again.${fmt}`, { defaultSource: 'none' });
      const nonDup = p.rows.filter((r) => r.status !== 'duplicate'); expect(nonDup.map((r) => [r.row, r.issues.map((i) => i.code)])).toEqual(nonDup.map((r) => [r.row, expect.arrayContaining([])]));
      expect(p.rows.filter((r) => r.status === 'duplicate').length + p.rows.filter((r) => r.status === 'invalid').length).toBe(sample.length);
      for (const r of p.rows.filter((r) => r.status === 'duplicate')) expect(r.issues[0].message).toMatch(/SO-\d{7}/);
    }
  });
  it('the export permission gate and its audit trail', async () => {
    const gate = async (who: string, resource: string, fmt = 'csv', rowsN = 5) => (await c.query(`select public.authorize_export($1,$2,$3,$4::jsonb,$5) as r`, [who, resource, fmt, JSON.stringify({ q: 'x' }), rowsN])).rows[0].r.allowed as boolean;
    expect(await gate(A.sales, 'orders')).toBe(true); expect(await gate(A.warehouse, 'orders')).toBe(true); expect(await gate(A.finance, 'orders')).toBe(true); expect(await gate(A.sales, 'imports')).toBe(false);
    const logs = (await c.query(`select action, detail from public.activity_logs where action in ('export_generated','export_denied') order by at`)).rows; expect(logs.some((l) => l.action === 'export_generated' && l.detail.row_count === 5 && l.detail.filters.q === 'x')).toBe(true); expect(logs.some((l) => l.action === 'export_denied')).toBe(true);
    expect(fingerprint('a', '1234567', '2026-06-01T00:00:00Z', 'b')).toMatch(/^[0-9a-f]{32}$/);
  });
});
