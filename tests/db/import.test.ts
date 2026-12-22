import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, errCode, asApi, connect, key, type Actors } from './helpers';
import { createHash } from 'node:crypto';
import { fingerprint } from '../../src/lib/import/fingerprint';

const DB = 'sales_ops_import_test';
let c: Client; let A: Actors;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let seq = 0; let uniq = 0;
const sha = () => createHash('sha256').update('file-' + ++seq + Math.random()).digest('hex');
const data = (n: number, over: Row = {}): Row => { const u = ++uniq; return { rep_id: A.repId, customer_name: `Import Customer ${u}`, customer_phone: `0100 ${String(1000000 + u)}`, received_at: '2026-06-01T09:00:00Z', description: `Import item ${u}`, ...over }; };
const row = (n: number, over: Row = {}, errors: Row[] = []): Row => ({ row: n, errors, data: errors.length ? null : data(n, over) });
const imp = async (rows: Row[], o: { actor?: string; key?: string; mode?: string; register?: boolean; sha?: string; reimport?: boolean; src?: string | null; client?: Client } = {}) => {
  const r = await (o.client ?? c).query(`select public.import_orders_batch($1,$2,'orders.xlsx',$3,'xlsx',$4,$5,$6,$7,$8::jsonb) as r`,
    [o.actor ?? A.sales_operations, o.key ?? key() + '-impkey', o.sha ?? sha(), o.mode ?? 'all_or_nothing', o.register ?? false, o.src ?? null, o.reimport ?? false, JSON.stringify(rows)]);
  return r.rows[0].r as Row;
};
const inBatch = async (id: string) => (await c.query(`select * from public.orders where import_batch_id=$1 order by import_row_number`, [id])).rows as Row[];
const errs = async (id: string) => (await c.query(`select row_number, column_name, error_code, message from public.import_errors where batch_id=$1 order by row_number, error_code`, [id])).rows as Row[];
const orderCount = async () => (await c.query(`select count(*)::int n from public.orders`)).rows[0].n as number;

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('valid imports', () => {
  it('creates every row with provenance (batch id, row number, operator), automatic order numbers and an explicit outcome', async () => {
    const r = await imp([row(2), row(3), row(5)]);          // file row numbers need not be contiguous
    expect(r).toMatchObject({ outcome: 'committed', submitted: 3, succeeded: 3, failed: 0, skipped: 0, rejected: false, replayed: false });
    const o = await inBatch(r.batch_id);
    expect(o.map((x) => x.import_row_number)).toEqual([2, 3, 5]); expect(o.every((x) => x.source === 'import' && x.created_by === A.sales_operations && x.order_status === 'New')).toBe(true);
    expect(new Set(o.map((x) => x.order_number)).size).toBe(3); expect(r.created).toHaveLength(3);
    const ev = (await c.query(`select event_type, new_values from public.order_stage_events where order_id=$1`, [o[0].id])).rows; expect(ev.map((e) => e.event_type)).toEqual(['order_created']); expect(ev[0].new_values.import_batch_id).toBe(r.batch_id);
    const h = (await asApi(c, 'authenticated', A.sales_operations, `select * from public.import_history_api where id=$1`, [r.batch_id])).rows[0];
    expect(h).toMatchObject({ outcome: 'committed', operator_name: 'Fixture sales_operations', rows_submitted: 3, rows_succeeded: 3, rows_failed: 0, rows_skipped: 0, format: 'xlsx', mode: 'all_or_nothing' });
    const api = (await asApi(c, 'authenticated', A.sales_operations, `select import_batch_id, import_row_number from public.orders_api where id=$1`, [o[1].id])).rows[0]; expect(api).toEqual({ import_batch_id: r.batch_id, import_row_number: 3 });
  });
  it('can register the imported orders in the same transaction', async () => {
    const r = await imp([row(2), row(3)], { register: true }); const o = await inBatch(r.batch_id);
    expect(o.every((x) => x.registered_at !== null)).toBe(true);
  });
  it('external references are stored with the default source when the file gives only a reference', async () => {
    const r = await imp([row(2, { external_reference: 'ERP-1001' }), row(3, { external_source: 'shopify', external_reference: 'S-77' })], { src: 'erp' });
    const o = await inBatch(r.batch_id); expect([o[0].external_source, o[0].external_reference, o[1].external_source, o[1].external_reference]).toEqual(['erp', 'ERP-1001', 'shopify', 'S-77']);
  });
  it('a 500-row batch imports completely and quickly', async () => {
    const t = Date.now(); const r = await imp(Array.from({ length: 500 }, (_, i) => row(i + 2)));
    expect(r).toMatchObject({ outcome: 'committed', succeeded: 500 }); expect((await inBatch(r.batch_id)).length).toBe(500); expect(Date.now() - t).toBeLessThan(30_000);
  });
});

describe('mixed files: the mode decides, and the outcome is explicit', () => {
  const mixed = () => [row(2), row(3, {}, [{ column: 'customer_phone', code: 'invalid_phone', message: 'Phone must have 7 to 15 digits' }]), row(4),
    row(5, {}, [{ column: 'external_reference', code: 'duplicate_in_file', message: 'Same external reference as row 2' }]), row(6)];
  it('all_or_nothing: one bad or duplicate row rejects the whole batch — nothing is imported, reasons are kept', async () => {
    const before = await orderCount(); const r = await imp(mixed());
    expect(r).toMatchObject({ outcome: 'failed', rejected: true, submitted: 5, succeeded: 0, failed: 1, skipped: 1 }); expect(await orderCount()).toBe(before);
    expect((await errs(r.batch_id)).map((e) => [e.row_number, e.error_code])).toEqual([[3, 'invalid_phone'], [5, 'duplicate_in_file']]);
    expect((await c.query(`select outcome, rows_succeeded from public.import_batches where id=$1`, [r.batch_id])).rows[0]).toEqual({ outcome: 'failed', rows_succeeded: 0 });
  });
  it('valid_rows_only: valid rows are imported, the rest are listed as failed/skipped with reasons; the counts add up', async () => {
    const r = await imp(mixed(), { mode: 'valid_rows_only' });
    expect(r).toMatchObject({ outcome: 'committed_valid_rows_only', rejected: false, submitted: 5, succeeded: 3, failed: 1, skipped: 1 }); expect(r.succeeded + r.failed + r.skipped).toBe(r.submitted);
    expect((await inBatch(r.batch_id)).map((o) => o.import_row_number)).toEqual([2, 4, 6]); expect((await errs(r.batch_id)).map((e) => e.row_number)).toEqual([3, 5]);
  });
  it('a file whose rows are all invalid imports nothing even in valid_rows_only mode (outcome failed)', async () => {
    const bad = [3, 4].map((n) => row(n, {}, [{ column: 'customer_name', code: 'required', message: 'Customer name is required' }]));
    const r = await imp(bad, { mode: 'valid_rows_only' }); expect(r).toMatchObject({ outcome: 'failed', succeeded: 0, failed: 2 });
  });
});

describe('the database validates again — a tampered or buggy client cannot bypass the rules', () => {
  const cases: [string, Row, string][] = [
    ['phone with letters', { customer_phone: 'call me' }, 'phone'], ['received date in the future', { received_at: '2999-01-01T00:00:00Z' }, 'future'], ['negative amount', { amount: -5 }, 'amount'],
    ['expected before received', { expected_collection_at: '2026-05-01T00:00:00Z' }, 'expected'], ['unknown representative', { rep_id: '00000000-0000-4000-8000-000000000009' }, 'representative'], ['blank customer', { customer_name: '  ' }, 'name'],
    ['reference without any source', { external_reference: 'ORPHAN-1' }, 'external'],
  ];
  it.each(cases)('%s is rejected row by row (valid_rows_only) and rejects an all_or_nothing batch', async (_n, over) => {
    const good = row(2); const bad = row(3, over);
    const r = await imp([good, bad], { mode: 'valid_rows_only' });
    expect(r).toMatchObject({ outcome: 'committed_valid_rows_only', succeeded: 1, failed: 1 }); expect((await errs(r.batch_id))[0]).toMatchObject({ row_number: 3, error_code: 'invalid' });
    const before = await orderCount(); const r2 = await imp([row(2), row(3, over)]); expect(r2).toMatchObject({ outcome: 'failed', rejected: true, succeeded: 0 }); expect(await orderCount()).toBe(before);
  });
  it('duplicates the client did not notice are caught: against existing orders and inside the batch', async () => {
    const first = await imp([row(2, { external_source: 'erp', external_reference: 'EX-9' })]); expect(first.outcome).toBe('committed');
    const same = await imp([row(2, { external_source: 'erp', external_reference: 'EX-9', customer_name: 'Someone Else' })], { mode: 'valid_rows_only' });
    expect(same).toMatchObject({ outcome: 'failed', skipped: 1 }); expect((await errs(same.batch_id))[0].error_code).toBe('duplicate_confirmed');
    const existing = data(1, { customer_name: 'Twin Customer', customer_phone: '0100 998 8776', description: 'twin item' });
    await imp([{ row: 2, errors: [], data: existing }]);
    const twin = await imp([{ row: 2, errors: [], data: { ...existing, customer_name: ' TWIN  customer ' } }, row(3)], { mode: 'valid_rows_only' });
    expect(twin).toMatchObject({ succeeded: 1, skipped: 1 }); expect((await errs(twin.batch_id))[0]).toMatchObject({ row_number: 2, error_code: 'duplicate_suspected' });
    const dup = data(1, { customer_name: 'Pair', customer_phone: '0100 112 2334', description: 'pair item' });
    const inBatchDup = await imp([{ row: 2, errors: [], data: dup }, { row: 3, errors: [], data: dup }], { mode: 'valid_rows_only' });
    expect(inBatchDup).toMatchObject({ succeeded: 1, skipped: 1 }); expect((await errs(inBatchDup.batch_id))[0].row_number).toBe(3);
  });
  it('an acknowledged suspected duplicate is imported with its reason recorded; without a reason it is refused', async () => {
    const base = data(1, { customer_name: 'Override Olive', customer_phone: '0100 445 5667', description: 'override item' });
    await imp([{ row: 2, errors: [], data: base }]);
    const noReason = await imp([{ row: 2, errors: [], data: { ...base, override_duplicate: true } }], { mode: 'valid_rows_only' }); expect(noReason).toMatchObject({ succeeded: 0, failed: 1 });
    const ok = await imp([{ row: 2, errors: [], data: { ...base, override_duplicate: true, override_reason: 'Second identical order confirmed by phone' } }]); expect(ok).toMatchObject({ outcome: 'committed', succeeded: 1 });
    const o = (await inBatch(ok.batch_id))[0]; const ev = (await c.query(`select reason from public.order_stage_events where order_id=$1 and event_type='duplicate_overridden'`, [o.id])).rows; expect(ev[0].reason).toMatch(/confirmed by phone/);
  });
});

describe('permissions and input limits', () => {
  it('only administrators and Sales Operations may import', async () => {
    for (const who of [A.sales, A.warehouse, A.finance]) expect(await errCode(imp([row(2)], { actor: who }))).toBe('SO003');
    expect(await errCode(imp([row(2)], { actor: '00000000-0000-4000-8000-000000000000' }))).toBe('SO003');
    expect((await imp([row(2)], { actor: A.administrator })).outcome).toBe('committed');
  });
  it('API roles cannot call the function; history and error reports are visible to administrators and Sales Operations only', async () => {
    expect((await asApi(c, 'authenticated', A.sales_operations, `select public.import_orders_batch($1,'abcdefgh1','f','${'a'.repeat(64)}','csv','valid_rows_only',false,null,false,'[]'::jsonb)`, [A.sales_operations])).code).toBe('42501');
    const r = await imp([row(2), row(3, {}, [{ column: 'x', code: 'invalid', message: 'bad' }])], { mode: 'valid_rows_only' });
    for (const [who, rows] of [[A.administrator, 1], [A.sales_operations, 1], [A.sales, 0], [A.warehouse, 0], [A.finance, 0]] as const) {
      expect((await asApi(c, 'authenticated', who, `select id from public.import_history_api where id=$1`, [r.batch_id])).rows.length, `history ${who}`).toBe(rows);
      expect((await asApi(c, 'authenticated', who, `select id from public.import_errors_api where batch_id=$1`, [r.batch_id])).rows.length, `errors ${who}`).toBe(rows);
    }
    expect((await asApi(c, 'anon', null, `select * from public.import_history_api`)).code).toBe('42501');
  });
  it.each([['no rows', [], 'SO004'], ['not a list', { a: 1 }, 'SO004']])('%s is refused', async (_n, rows, code) => { expect(await errCode(imp(rows as never, {}))).toBe(code); });
  it('more than 5000 rows, a bad checksum, an unknown mode and a short key are refused and write nothing', async () => {
    const before = await orderCount();
    expect(await errCode(imp(Array.from({ length: 5001 }, (_, i) => row(i + 2))))).toBe('SO004');
    expect(await errCode(imp([row(2)], { sha: 'nothex' }))).toBe('SO004'); expect(await errCode(imp([row(2)], { mode: 'whatever' }))).toBe('SO004'); expect(await errCode(imp([row(2)], { key: 'short' }))).toBe('SO004');
    expect(await orderCount()).toBe(before);
  });
});

describe('retries are protected from duplication', () => {
  it('the same key replays the stored result; a different operator with that key is refused', async () => {
    const k = key() + '-retry'; const rows = [row(2), row(3)]; const before = await orderCount();
    const a = await imp(rows, { key: k }); const b = await imp(rows, { key: k });
    expect(b).toMatchObject({ replayed: true, batch_id: a.batch_id, outcome: 'committed', succeeded: 2 }); expect(await orderCount()).toBe(before + 2);
    expect(await errCode(imp(rows, { key: k, actor: A.administrator }))).toBe('SO005');
  });
  it('re-uploading the same file under a new key is blocked unless explicitly allowed — and then every row is a skipped duplicate', async () => {
    const f = sha(); const rows = [row(2), row(3)];
    const first = await imp(rows, { sha: f }); expect(first.outcome).toBe('committed'); const before = await orderCount();
    const again = await imp(rows, { sha: f }); expect(again).toMatchObject({ blocked: 'file_already_imported', batch_id: first.batch_id }); expect(await orderCount()).toBe(before);
    const forced = await imp(rows, { sha: f, reimport: true, mode: 'valid_rows_only' }); expect(forced).toMatchObject({ outcome: 'failed', succeeded: 0, skipped: 2 }); expect(await orderCount()).toBe(before);
  });
  it('a rejected batch does not block a corrected re-upload of the same file name or contents hash', async () => {
    const f = sha(); const bad = await imp([row(2), row(3, {}, [{ column: 'a', code: 'invalid', message: 'x' }])], { sha: f }); expect(bad.outcome).toBe('failed');
    const fixed = await imp([row(2), row(3)], { sha: f }); expect(fixed.outcome).toBe('committed');
  });
  it('two operators submitting the same key at once produce one batch; the same rows under different keys import once (3 rounds)', async () => {
    const c2 = await connect(DB);
    try {
      for (let i = 0; i < 3; i++) {
        const k = key() + '-race'; const rows = [row(2), row(3)];
        const [x, y] = await Promise.all([imp(rows, { key: k }), imp(rows, { key: k, client: c2 })]);
        expect(x.batch_id).toBe(y.batch_id); expect([x.replayed, y.replayed].sort()).toEqual([false, true]);
        const shared = [row(2), row(3)];
        const [p, q] = await Promise.all([imp(shared, { mode: 'valid_rows_only' }), imp(shared, { mode: 'valid_rows_only', client: c2 })]);
        expect(p.succeeded + q.succeeded).toBe(2); expect(p.skipped + q.skipped).toBe(2);
      }
    } finally { await c2.end(); }
  });
});

describe('failed transactions leave nothing behind', () => {
  it('an unexpected failure while recording the outcome aborts the whole import: no orders, no batch row; the retry with the same key then succeeds', async () => {
    await c.query(`create or replace function public.tg_test_boom() returns trigger language plpgsql as $$ begin raise exception 'simulated storage failure'; end $$`);
    await c.query(`create trigger boom before insert on public.import_errors for each row execute function public.tg_test_boom()`);
    const k = key() + '-boom'; const f = sha(); const rows = [row(2), row(3, {}, [{ column: 'a', code: 'invalid', message: 'x' }]), row(4)];
    const before = { o: await orderCount(), b: (await c.query(`select count(*)::int n from public.import_batches`)).rows[0].n };
    await expect(imp(rows, { key: k, sha: f, mode: 'valid_rows_only' })).rejects.toThrow(/simulated storage failure/);
    expect({ o: await orderCount(), b: (await c.query(`select count(*)::int n from public.import_batches`)).rows[0].n }).toEqual(before);
    await c.query(`drop trigger boom on public.import_errors`);
    const retry = await imp(rows, { key: k, sha: f, mode: 'valid_rows_only' }); expect(retry).toMatchObject({ outcome: 'committed_valid_rows_only', succeeded: 2, failed: 1, replayed: false });
    expect(await orderCount()).toBe(before.o + 2);
  });
  it('a database failure on one row is reported generically (no internals) and, in all_or_nothing, rejects the batch', async () => {
    await c.query(`create or replace function public.tg_test_row_boom() returns trigger language plpgsql as $$ begin if new.customer_name = 'EXPLODE' then raise exception 'relation secret_table broke'; end if; return new; end $$`);
    await c.query(`create trigger row_boom before insert on public.orders for each row execute function public.tg_test_row_boom()`);
    try {
      const rows = [row(2), row(3, { customer_name: 'EXPLODE' }), row(4)];
      const part = await imp(rows, { mode: 'valid_rows_only' }); expect(part).toMatchObject({ succeeded: 2, failed: 1 }); const e = (await errs(part.batch_id))[0];
      expect(e).toMatchObject({ row_number: 3, error_code: 'database_error' }); expect(e.message).not.toMatch(/secret_table|relation/);
      const before = await orderCount(); const all = await imp(rows); expect(all).toMatchObject({ outcome: 'failed', rejected: true, succeeded: 0 }); expect(await orderCount()).toBe(before);
    } finally { await c.query(`drop trigger row_boom on public.orders`); }
  });
});

describe('the TypeScript duplicate fingerprint equals the database one', () => {
  it.each([
    ['Mona Ali', '+20 100 123 4567', '2026-06-01T06:00:00Z', 'Kitchen unit'], ['  mona   ALI ', '(02) 2345-6789', '2026-12-31T22:30:00Z', 'Oak  table\n120cm'],
    ['Zoë Ünal', '0100 000 0001', '2026-01-01T21:59:59Z', 'مطبخ'], ['A', '1234567', '2026-06-30T21:00:00Z', 'x'],
  ])('%s', async (name, phone, iso, desc) => {
    const db = (await c.query(`select public._so_fingerprint($1,$2,$3::timestamptz,$4) as f`, [name, phone, iso, desc])).rows[0].f;
    expect(fingerprint(name, phone, iso, desc)).toBe(db);
  });
});
