import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { parseCsv, parseXlsx, parseUpload, ImportFileError } from '@/lib/import/parse-file';
import { autoMap, mappingIssues, applyMapping } from '@/lib/import/mapping';
import { validateRecords, parseDateTime, parseAmount, summarize, type ValidationContext } from '@/lib/import/validate';
import { fingerprint } from '@/lib/import/fingerprint';
import { TARGET_FIELDS, FIELD_KEYS, LIMITS } from '@/lib/import/fields';
import { templateCsv, templateXlsx } from '@/lib/import/template';
import { toCsv, toXlsx, csvSafe, wallText, type ExportColumn } from '@/lib/export/build';
import { ORDER_EXPORT_COLUMNS, orderExportRow } from '@/lib/export/columns';

const buf = (s: string | Uint8Array) => Buffer.from(s as never);
const code = async (p: Promise<unknown> | (() => unknown)) => { try { await (typeof p === 'function' ? p() : p); } catch (e) { return (e as ImportFileError).code ?? 'other'; } return 'NO_ERROR'; };
const HEAD = 'customer_name,customer_phone,sales_representative,order_received_at,order_description';
const NOW = new Date('2026-12-16T10:00:00Z');
const REPS = [{ id: 'r1', name: 'Rep One', code: 'R1', active: true }, { id: 'r2', name: 'Rep Two', code: null, active: true }, { id: 'r3', name: 'Old Rep', code: 'R3', active: false }, { id: 'r4', name: 'Twin', code: null, active: true }, { id: 'r5', name: 'twin', code: null, active: true }];
const ctx = (over: Partial<ValidationContext> = {}): ValidationContext => ({ reps: REPS, existing: { refs: new Map(), fingerprints: new Map() }, defaultSource: null, now: NOW, ...over });
const rec = (row: number, values: Record<string, string>, kinds: Record<string, string> = {}) => ({ row, values, kinds } as never);
const good = { customer_name: 'Mona Ali', customer_phone: '0100 123 4567', sales_representative: 'R1', order_received_at: '2026-06-01 09:00', order_description: 'Kitchen unit' };

describe('CSV parsing', () => {
  it('handles BOM, CRLF, quoted commas and newlines, blank lines, and keeps leading zeros', () => {
    const f = parseCsv(buf('\uFEFF' + HEAD + '\r\n"Ali, Mona","0100 123 4567",R1,2026-06-01,"two\nlines"\r\n\r\nOmar,0111,R2,2026-06-02,x\r\n'));
    expect(f.table.headers).toEqual(HEAD.split(',')); expect(f.table.rows.map((r) => r.row)).toEqual([2, 3]);
    expect(f.table.rows[0].cells.map((c) => c.v)).toEqual(['Ali, Mona', '0100 123 4567', 'R1', '2026-06-01', 'two\nlines']); expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('detects semicolon and tab delimiters', () => {
    expect(parseCsv(buf(HEAD.replace(/,/g, ';') + '\nA;B;C;D;E')).table.headers).toHaveLength(5);
    expect(parseCsv(buf(HEAD.replace(/,/g, '\t') + '\nA\tB\tC\tD\tE')).table.headers).toHaveLength(5);
  });
  it('warns about ragged rows instead of guessing silently', () => { expect(parseCsv(buf(HEAD + '\nA,B\nA,B,C,D,E')).warnings.join(' ')).toMatch(/different number of columns/); });
  it.each([
    ['latin-1 bytes', Buffer.from([0x6e, 0x61, 0x6d, 0x65, 0x0a, 0xe9, 0x0a]), 'bad_encoding'], ['binary data', Buffer.from([0x61, 0x2c, 0x00, 0x62, 0x0a, 0x31]), 'bad_csv'],
    ['empty', Buffer.from(''), 'empty_file'], ['headers only', buf(HEAD + '\n'), 'no_rows'], ['duplicate headers', buf('a,b,A\n1,2,3'), 'duplicate_header'], ['unterminated quote', buf(HEAD + '\n"oops,1,2,3,4'), 'bad_csv'],
  ])('rejects %s', async (_n, b, c) => { expect(await code(parseUpload(b as Buffer, 'f.csv'))).toBe(c); });
  it('enforces row, column and cell limits', async () => {
    const rows = Array.from({ length: LIMITS.maxRows + 1 }, (_, i) => `n${i},p,R1,2026-06-01,d`).join('\n');
    expect(await code(parseUpload(buf(HEAD + '\n' + rows), 'f.csv'))).toBe('too_many_rows');
    expect(await code(parseUpload(buf(Array.from({ length: 41 }, (_, i) => 'c' + i).join(',') + '\n' + Array(41).fill('x').join(',')), 'f.csv'))).toBe('too_many_columns');
    expect(await code(parseUpload(buf(HEAD + '\n' + 'x'.repeat(LIMITS.maxCellChars + 1) + ',b,c,d,e'), 'f.csv'))).toBe('cell_too_long');
  });
  it('trusts content over file name', async () => {
    expect(await code(parseUpload(buf(HEAD + '\nA,B,C,D,E'), 'orders.txt'))).toBe('wrong_extension'); expect(await code(parseUpload(buf('PK\x03\x04junk'), 'orders.csv'))).toBe('wrong_extension');
    expect(await code(parseUpload(buf('not a workbook'), 'orders.xlsx'))).toBe('bad_xlsx'); expect(await code(parseUpload(buf('x'.repeat(LIMITS.maxBytes + 1)), 'f.csv'))).toBe('too_large');
  });
});

describe('XLSX parsing', () => {
  async function book(build: (wb: ExcelJS.Workbook) => void) { const wb = new ExcelJS.Workbook(); build(wb); return Buffer.from(await wb.xlsx.writeBuffer()); }
  it('reads text, numbers and dates with their wall-clock meaning; formulas are tagged; row numbers are real sheet rows', async () => {
    const b = await book((wb) => {
      wb.addWorksheet('Notes').addRow(['ignore me']);
      const ws = wb.addWorksheet('Orders'); ws.addRow([]); ws.addRow([]);                                                  // header on row 3
      ws.addRow([...HEAD.split(','), 'order_amount', 'notes']);
      ws.addRow(['Mona', '0100 123 4567', 'R1', new Date(Date.UTC(2026, 5, 1, 14, 30)), 'Kitchen', 1500.5, { formula: '1+1', result: 2 } as never]);
      ws.addRow(['Omar', 1001234567, 'R2', new Date(Date.UTC(2026, 5, 2)), { richText: [{ text: 'Rich ' }, { text: 'text' }] } as never, '', '']);
    });
    const f = await parseXlsx(b);
    expect(f.sheetName).toBe('Orders'); expect(f.table.rows.map((r) => r.row)).toEqual([4, 5]);
    const [a, o] = f.table.rows;
    expect(a.cells[1]).toEqual({ v: '0100 123 4567', k: 'text' }); expect(a.cells[3]).toEqual({ v: '2026-06-01 14:30', k: 'date' }); expect(a.cells[5]).toEqual({ v: '1500.5', k: 'number' }); expect(a.cells[6].k).toBe('formula');
    expect(o.cells[1]).toEqual({ v: '1001234567', k: 'number' }); expect(o.cells[3]).toEqual({ v: '2026-06-02', k: 'date' }); expect(o.cells[4]).toEqual({ v: 'Rich text', k: 'text' });
  });
  it('picks the first visible sheet when none is called Orders (and says so); ignores hidden sheets', async () => {
    const b = await book((wb) => { const h = wb.addWorksheet('Hidden'); h.state = 'hidden'; h.addRow(['x']); const s = wb.addWorksheet('Sheet1'); s.addRow(HEAD.split(',')); s.addRow(['A', 'B', 'C', 'D', 'E']); wb.addWorksheet('Extra').addRow(['other']); });
    const f = await parseXlsx(b); expect(f.sheetName).toBe('Sheet1'); expect(f.warnings.join(' ')).toMatch(/first one/); expect(f.table.rows).toHaveLength(1);
  });
  it.each([['no sheet content', async () => book((wb) => { wb.addWorksheet('Orders'); }), 'no_headers'], ['headers only', async () => book((wb) => { wb.addWorksheet('Orders').addRow(HEAD.split(',')); }), 'no_rows'],
    ['duplicate headers', async () => book((wb) => { const s = wb.addWorksheet('Orders'); s.addRow(['a', 'a']); s.addRow([1, 2]); }), 'duplicate_header']])('rejects %s', async (_n, mk, c) => { expect(await code(parseUpload(await mk(), 'f.xlsx'))).toBe(c); });
  it('a damaged workbook is rejected with a clear code, not a crash', async () => { const b = await book((wb) => { wb.addWorksheet('Orders').addRow(HEAD.split(',')); }); expect(await code(parseUpload(b.subarray(0, 200), 'f.xlsx'))).toBe('bad_xlsx'); });
});

describe('column mapping', () => {
  it('maps by key, label and synonyms, each column once, and reports what is missing', () => {
    const m = autoMap(['Customer', 'Mobile', 'Sales Rep', 'Order Date', 'Details', 'Amount', 'Reference', 'Source']);
    expect(m).toMatchObject({ customer_name: 0, customer_phone: 1, sales_representative: 2, order_received_at: 3, order_description: 4, order_amount: 5, external_reference: 6, external_source: 7, notes: null });
    expect(mappingIssues(m, 8)).toEqual([]);
    expect(mappingIssues(autoMap(['Customer']), 1).join(' ')).toMatch(/Customer phone.*not mapped/);
  });
  it('the template headers map to themselves', () => { const m = autoMap(TARGET_FIELDS.map((f) => f.key)); FIELD_KEYS.forEach((k, i) => expect(m[k]).toBe(i)); });
  it('rejects a column used twice or out of range', () => {
    const base = autoMap(TARGET_FIELDS.map((f) => f.key)); expect(mappingIssues({ ...base, notes: base.customer_name }, 12).join(' ')).toMatch(/cannot fill both/);
    expect(mappingIssues({ ...base, notes: 99 }, 12).join(' ')).toMatch(/does not exist/);
  });
  it('applyMapping keeps kinds and tolerates short rows', () => {
    const recs = applyMapping({ headers: ['a', 'b'], rows: [{ row: 2, cells: [{ v: 'x', k: 'text' }] }] }, { customer_name: 0, customer_phone: 1 });
    expect(recs[0]).toMatchObject({ row: 2, values: { customer_name: 'x', customer_phone: '' }, kinds: { customer_name: 'text', customer_phone: 'empty' } });
  });
});

describe('typed parsing helpers', () => {
  it.each([['2026-06-01', '2026-05-31T21:00:00.000Z'], ['2026-06-01 14:30', '2026-06-01T11:30:00.000Z'], ['2026-12-01T09:05', '2026-12-01T07:05:00.000Z'], ['01/06/2026', '2026-05-31T21:00:00.000Z'], ['1.6.2026 8:00', '2026-06-01T05:00:00.000Z'],
    ['2026-06-01T10:00:00Z', '2026-06-01T10:00:00.000Z'], ['2026-06-01 10:00:00+03:00', '2026-06-01T07:00:00.000Z']])('date %s', (s, iso) => { expect(parseDateTime(s)).toBe(iso); });
  it.each(['', 'tomorrow', '2026-13-01', '31/02/2026', '2026-06-01 25:00', '06/01/26', '2026-6-1x'])('rejects date %j', (s) => { expect(parseDateTime(s)).toBeNull(); });
  it.each([['1500', 1500], ['1,500.50', 1500.5], ['0', 0], ['12.5', 12.5], [' 7 ', 7]])('amount %s', (s, n) => { expect(parseAmount(s)).toBe(n); });
  it.each(['-5', '1.234', 'EGP 5', '1e3', '1,5', '12345678901234'])('rejects amount %j', (s) => { expect(parseAmount(s)).toBeNull(); });
  it('empty amount is "not given", never zero', () => { expect(parseAmount('')).toBeUndefined(); expect(parseAmount('  ')).toBeUndefined(); });
});

describe('row validation', () => {
  const v = (values: Record<string, string>, c = ctx(), kinds = {}) => validateRecords([rec(2, { ...good, ...values }, kinds)], c)[0];
  const codes = (r: { issues: { code: string }[] }) => r.issues.map((i) => i.code);
  it('accepts a clean row and produces typed data', () => {
    const r = v({ order_amount: '1,500.50', expected_collection_at: '2026-06-10', additional_info: 'Floor: 3; Gate: B', external_reference: 'E-1', external_source: 'erp', order_type: 'Kitchen' });
    expect(r.status).toBe('valid'); expect(r.data).toMatchObject({ rep_id: 'r1', customer_phone: '0100 123 4567', received_at: '2026-06-01T06:00:00.000Z', amount: 1500.5, additional_info: { Floor: '3', Gate: 'B' }, external_source: 'erp', external_reference: 'E-1', order_type: 'Kitchen' });
  });
  it('required fields, phone, dates, amount, representative', () => {
    expect(codes(v({ customer_name: ' ', customer_phone: '', order_description: '' }))).toEqual(['required', 'required', 'required']);
    expect(codes(v({ customer_phone: 'call me' }))).toEqual(['invalid_phone']); expect(codes(v({ customer_phone: '12345' }))).toEqual(['invalid_phone']);
    expect(codes(v({ order_received_at: '2999-01-01' }))).toEqual(['date_future']); expect(codes(v({ order_received_at: '1999-01-01' }))).toEqual(['date_range']); expect(codes(v({ order_received_at: 'soon' }))).toEqual(['invalid_date']);
    expect(codes(v({ expected_collection_at: '2026-05-01' }))).toEqual(['expected_before_received']); expect(codes(v({ order_amount: '-3' }))).toEqual(['invalid_amount']);
    expect(codes(v({ sales_representative: 'Nobody' }))).toEqual(['unknown_representative']); expect(codes(v({ sales_representative: 'R3' }))).toEqual(['inactive_representative']);
    expect(codes(v({ sales_representative: 'twin' }))).toEqual(['ambiguous_representative']); expect(v({ sales_representative: ' rep   TWO ' }).data?.rep_id).toBe('r2');
  });
  it('every problem of a row is reported together, with the column it belongs to', () => {
    const r = v({ customer_phone: 'x', order_received_at: 'nope', order_amount: 'abc', sales_representative: 'zzz' });
    expect(r.issues.map((i) => i.column).sort()).toEqual(['customer_phone', 'order_amount', 'order_received_at', 'sales_representative']); expect(r.status).toBe('invalid'); expect(r.data).toBeNull();
  });
  it('phone preservation: a numeric phone cell is an error (leading zeros are already gone); a +prefixed text phone is fine', () => {
    expect(codes(v({ customer_phone: '1001234567' }, ctx(), { customer_phone: 'number' }))).toEqual(['phone_numeric']);
    expect(v({ customer_phone: '+20 100 123 4567' }).status).toBe('valid'); expect(v({ customer_phone: '(02) 2345-6789' }).status).toBe('valid');
  });
  it('unsafe spreadsheet content is rejected: formulas and leading = @ tab, and +/- unless a phone', () => {
    expect(codes(v({}, ctx(), { customer_name: 'formula' }))).toEqual(['unsafe_formula']);
    for (const bad of ['=HYPERLINK("http://evil","x")', '@SUM(A1)', '\t=cmd', '-2+3', '+cmd|calc']) expect(codes(v({ order_description: bad })), bad).toEqual(['unsafe_formula']);
    expect(codes(v({}, ctx(), { order_amount: 'error' }))).toEqual([]);   // empty amount value with error kind has no text to report
    expect(codes(v({ notes: 'ok' }))).toEqual([]);
  });
  it('external references: pair rule and default source', () => {
    expect(codes(v({ external_reference: 'E-1' }))).toEqual(['external_pair']); expect(v({ external_reference: 'E-1' }, ctx({ defaultSource: 'erp' })).data?.external_source).toBe('erp');
    expect(codes(v({ external_source: 'erp' }))).toEqual(['external_pair']);
  });
  it('duplicates inside the file: same reference, and same customer/day/details (case, spacing, phone format ignored)', () => {
    const rows = validateRecords([rec(2, { ...good, external_source: 'erp', external_reference: 'E-1' }), rec(3, { ...good, customer_name: 'Other', external_source: 'erp', external_reference: 'E-1' }),
      rec(4, { ...good, customer_name: 'Dina', customer_phone: '+20 100 5', order_description: 'Oak table' }), rec(5, { ...good, customer_name: ' dina ', customer_phone: '20 1005', order_description: 'OAK  table' })], ctx());
    expect(rows.map((r) => r.status)).toEqual(['valid', 'duplicate', 'invalid', 'invalid']);               // rows 4-5: phone too short -> invalid, not a duplicate
    const ok = validateRecords([rec(2, { ...good, customer_phone: '+20 100 555 0101' }), rec(3, { ...good, customer_name: 'MONA  ali', customer_phone: '201005550101', order_received_at: '2026-06-01 18:30' })], ctx());
    expect(ok.map((r) => r.status)).toEqual(['valid', 'duplicate']); expect(ok[1].issues[0].code).toBe('duplicate_in_file'); expect(ok[1].issues[0].message).toMatch(/row 2/);
  });
  it('duplicates against existing orders: confirmed (reference) cannot be overridden; suspected can, with a reason', () => {
    const fp = fingerprint('Mona Ali', '0100 123 4567', '2026-06-01T06:00:00.000Z', 'Kitchen unit');
    const existing = { refs: new Map([['erp|E-9', 'SO-0000042']]), fingerprints: new Map([[fp, 'SO-0000007']]) };
    const conf = validateRecords([rec(2, { ...good, customer_name: 'Zed', external_source: 'erp', external_reference: 'E-9' })], ctx({ existing, overrides: { 2: true }, overrideReason: 'x' }))[0];
    expect(conf.status).toBe('duplicate'); expect(conf.issues[0]).toMatchObject({ code: 'duplicate_confirmed' }); expect(conf.issues[0].message).toMatch(/SO-0000042/);
    const sus = validateRecords([rec(2, good)], ctx({ existing }))[0]; expect(sus.status).toBe('duplicate'); expect(sus.issues[0].code).toBe('duplicate_suspected');
    const noReason = validateRecords([rec(2, good)], ctx({ existing, overrides: { 2: true } }))[0]; expect(noReason.status).toBe('duplicate');
    const ov = validateRecords([rec(2, good)], ctx({ existing, overrides: { 2: true }, overrideReason: 'Repeat order confirmed' }))[0];
    expect(ov.status).toBe('valid'); expect(ov.data).toMatchObject({ override_duplicate: true, override_reason: 'Repeat order confirmed' });
  });
  it('summary counts add up', () => {
    const rows = validateRecords([rec(2, good), rec(3, { ...good, customer_phone: 'x' }), rec(4, good)], ctx()); const s = summarize(rows);
    expect(s).toEqual({ submitted: 3, valid: 1, invalid: 1, duplicate: 1 });
  });
});

describe('fingerprint', () => {
  it('ignores case, spaces and phone punctuation; changes with the Cairo day, name or details', () => {
    const base = fingerprint('Mona Ali', '+20 100 123 4567', '2026-06-01T06:00:00Z', 'Kitchen unit');
    expect(fingerprint('  mona   ALI ', '201001234567', '2026-06-01T18:00:00Z', 'kitchen  UNIT')).toBe(base);
    expect(fingerprint('Mona Ali', '+20 100 123 4567', '2026-06-01T21:30:00Z', 'Kitchen unit')).not.toBe(base);       // 00:30 next day in Cairo (UTC+3)
    expect(fingerprint('Mona', '+20 100 123 4567', '2026-06-01T06:00:00Z', 'Kitchen unit')).not.toBe(base); expect(base).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('export files', () => {
  it('CSV is spreadsheet-safe, quoted correctly, UTF-8 with BOM and CRLF', () => {
    for (const [i, o] of [['=SUM(A1)', "'=SUM(A1)"], ['@cmd', "'@cmd"], ['\t=x', "'\t=x"], ['-2+3', "'-2+3"], ['+cmd|x', "'+cmd|x"], ['+20 100 123 4567', '+20 100 123 4567'], ['-5', '-5'], ['plain', 'plain'], ['=', "'="]] as const) expect(csvSafe(i), i).toBe(o);
    const cols: ExportColumn[] = [{ key: 'a', header: 'a', type: 'text' }, { key: 'n', header: 'n', type: 'number' }, { key: 't', header: 't', type: 'datetime' }];
    const out = toCsv(cols, [{ a: 'say "hi", ok\nnext', n: 12.5, t: '2026-06-01T11:30:00Z' }, { a: '=1+1', n: null, t: null }]);
    expect(out.startsWith('\uFEFFa,n,t\r\n')).toBe(true); expect(out).toContain('"say ""hi"", ok\nnext",12.5,2026-06-01 14:30\r\n'); expect(out).toContain("'=1+1,,\r\n");
  });
  it('dates are exported in business time (summer UTC+3, winter UTC+2)', () => { expect(wallText('2026-06-01T11:30:00Z')).toBe('2026-06-01 14:30'); expect(wallText('2026-12-01T11:30:00Z')).toBe('2026-12-01 13:30'); expect(wallText(null)).toBe(''); expect(wallText('garbage')).toBe(''); });
  const sample = [
    { order_number: 'SO-0000001', external_source: 'erp', external_reference: 'E-1', customer_name: '=cmd|evil', customer_phone: '0100 123 4567', sales_representative_name: 'Rep One', order_received_at: '2026-06-01T06:00:00Z',
      expected_collection_at: '2026-06-10T09:30:00Z', order_description: 'Kitchen, "L" shape', order_amount: '1500.50', order_type: null, notes: '+note', additional_info: { Floor: '3', Gate: 'B' }, order_status: 'New', warehouse_status: null },
    { order_number: 'SO-0000002', customer_name: 'Omar', customer_phone: '+20 111 000 2222', sales_representative_name: 'Rep Two', order_received_at: '2026-12-01T11:00:00Z', order_description: 'Sofa', order_amount: null, order_status: 'Delivered' },
  ].map(orderExportRow);
  it('XLSX round trip: identifiers and phone text are exact, dates keep their wall-clock, amounts are numbers, text that looks like a formula stays text', async () => {
    const b = await toXlsx(ORDER_EXPORT_COLUMNS, sample);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as unknown as ArrayBuffer); const ws = wb.getWorksheet('Orders')!;
    const h = (ws.getRow(1).values as string[]).slice(1); const col = (k: string) => h.indexOf(k) + 1;
    expect(h).toEqual(ORDER_EXPORT_COLUMNS.map((c) => c.header)); expect(ws.rowCount).toBe(3);
    expect(ws.getCell(2, col('order_number')).value).toBe('SO-0000001'); expect(ws.getCell(2, col('customer_phone')).value).toBe('0100 123 4567'); expect(ws.getCell(3, col('customer_phone')).value).toBe('+20 111 000 2222');
    expect(ws.getCell(2, col('customer_name')).value).toBe('=cmd|evil'); expect(ws.getCell(2, col('customer_name')).type).toBe(ExcelJS.ValueType.String);   // data, not a formula
    expect((ws.getCell(2, col('order_received_at')).value as Date).toISOString()).toBe('2026-06-01T09:00:00.000Z');   // 09:00 wall-clock Cairo stored as UTC fields (= 06:00Z in Cairo summer)
    expect(ws.getCell(2, col('order_amount')).value).toBe(1500.5); expect(ws.getCell(3, col('order_amount')).value).toBeNull(); expect(ws.getCell(2, col('additional_info')).value).toBe('Floor: 3\nGate: B');
    const parsed = await parseXlsx(b); expect(parsed.table.rows).toHaveLength(2); expect(parsed.table.rows[0].cells[parsed.table.headers.indexOf('order_received_at')]).toEqual({ v: '2026-06-01 09:00', k: 'date' });
  });
  it('export → import round trip: the exported file validates cleanly and reproduces the same instants, phones and references', async () => {
    for (const fmt of ['csv', 'xlsx'] as const) {
      const parsed = fmt === 'csv' ? parseCsv(Buffer.from(toCsv(ORDER_EXPORT_COLUMNS, sample.slice(0, 1).map((r) => ({ ...r, customer_name: 'Mona Ali', notes: 'n' }))), 'utf8'))
        : await parseXlsx(await toXlsx(ORDER_EXPORT_COLUMNS, sample.slice(0, 1).map((r) => ({ ...r, customer_name: 'Mona Ali', notes: 'n' }))));
      const m = autoMap(parsed.table.headers); expect(mappingIssues(m, parsed.table.headers.length)).toEqual([]);
      const r = validateRecords(applyMapping(parsed.table, m), ctx({ reps: [{ id: 'r1', name: 'Rep One', code: null, active: true }] }))[0];
      expect(r.issues, fmt).toEqual([]); expect(r.data).toMatchObject({ customer_phone: '0100 123 4567', received_at: '2026-06-01T06:00:00.000Z', expected_collection_at: '2026-06-10T09:30:00.000Z', amount: 1500.5, external_source: 'erp', external_reference: 'E-1', additional_info: { Floor: '3', Gate: 'B' } });
    }
  });
});

describe('templates', () => {
  it('CSV template is the header row only, UTF-8 with BOM, one column per import field', () => { expect(templateCsv()).toBe('\uFEFF' + TARGET_FIELDS.map((f) => f.key).join(',') + '\r\n'); });
  it('XLSX template has an Orders sheet with the same headers and an Instructions sheet; it is a valid empty import', async () => {
    const b = await templateXlsx(); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as unknown as ArrayBuffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Orders', 'Instructions']); expect((wb.getWorksheet('Orders')!.getRow(1).values as string[]).slice(1)).toEqual(TARGET_FIELDS.map((f) => f.key));
    expect(wb.getWorksheet('Instructions')!.getColumn(1).values.join(' ')).toContain('customer_phone'); expect(await code(parseUpload(b, 'orders.xlsx'))).toBe('no_rows');
  });
});
