import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, asApi, connect, type Actors } from './helpers';

const DB = 'sales_ops_realtime_test';
let c: Client; let A: Actors;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

/** Everything that exists (as the table owner) / what one user would be sent by Realtime (the table's RLS policy decides). */
const all = async (after = 0) => (await c.query(`select id, scope, scope_id, entity, order_id from public.sync_events where id > $1 order by id`, [after])).rows as Row[];
const seenBy = async (who: string, after = 0) => { const r = await asApi(c, 'authenticated', who, `select id, scope, scope_id, entity, order_id from public.sync_events where id > $1 order by id`, [after]); if (r.code) throw new Error(r.msg); return r.rows; };
const maxId = async () => Number((await c.query(`select coalesce(max(id),0) m from public.sync_events`)).rows[0].m);
const mk = async (rep: 'repId' | 'rep2Id' = 'repId') => { const id = await newOrder(c, A, rep); return id; };
const ents = (rows: Row[], order?: string) => [...new Set(rows.filter((r) => !order || r.order_id === order).map((r) => r.entity))].sort();
const scopes = (rows: Row[], order?: string) => [...new Set(rows.filter((r) => !order || r.order_id === order).map((r) => r.scope + (r.scope_id ? ':' + r.scope_id : '')))].sort();

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('signals carry no business data and nobody can forge them', () => {
  it('the table has exactly the columns of a signal — no customer, phone, amount, note or status value', async () => {
    const cols = (await c.query(`select column_name from information_schema.columns where table_schema='public' and table_name='sync_events' order by 1`)).rows.map((r) => r.column_name);
    expect(cols).toEqual(['at', 'entity', 'id', 'order_id', 'scope', 'scope_id', 'tx']);
  });
  it('API roles can read their own scopes but never write, update or delete; anonymous callers get nothing; unknown users see nothing', async () => {
    const id = await mk(); await run(c, id, 'register', A.sales_operations);
    for (const sql of [`insert into public.sync_events (scope, entity) values ('staff','orders')`, `update public.sync_events set entity='orders'`, `delete from public.sync_events`]) {
      expect((await asApi(c, 'authenticated', A.administrator, sql)).code, sql).toBe('42501');
    }
    expect((await asApi(c, 'anon', null, `select * from public.sync_events`)).code).toBe('42501');
    expect(await seenBy(UNKNOWN)).toEqual([]);
    const forged = await asApi(c, 'authenticated', A.sales, `select id from public.sync_events where scope='staff'`, [], { role: 'service_role', app_metadata: { role: 'administrator' } });
    expect(forged.rows).toEqual([]);                               // JWT claims are ignored; the profile decides
  });
});

describe('who is told about what', () => {
  it('a new Sales submission: staff and the owning rep hear about it; other Sales, warehouse and finance do not', async () => {
    const before = await maxId();
    const r = (await c.query(`select public.create_order($1,'rt-create-key-1',$2,'RT Customer','0100 777 8881','2026-06-01T09:00:00Z','rt item') as r`, [A.sales, A.repId])).rows[0].r; const id = r.order_id as string;
    const news = await all(before); expect(ents(news, id)).toEqual(['orders', 'timeline']);
    expect(scopes(news, id)).toEqual(['staff', `user:${A.sales}`].sort());
    expect((await seenBy(A.sales_operations, before)).filter((x) => x.order_id === id).length).toBeGreaterThan(0);
    expect((await seenBy(A.administrator, before)).filter((x) => x.order_id === id).length).toBeGreaterThan(0);
    expect((await seenBy(A.sales, before)).filter((x) => x.order_id === id).length).toBeGreaterThan(0);
    for (const who of [A.sales2, A.warehouse, A.finance]) expect((await seenBy(who, before)).filter((x) => x.order_id === id), `role ${who}`).toEqual([]);
  });
  it('through the whole workflow each role starts and stops hearing exactly when the order enters and leaves its scope', async () => {
    const id = await mk(); const hear = async (who: string, after: number) => (await seenBy(who, after)).some((x) => x.order_id === id);
    let m = await maxId(); await run(c, id, 'register', A.sales_operations);
    expect(await hear(A.warehouse, m)).toBe(true);                                   // registered New: warehouse must be able to receive it
    m = await maxId(); expect(await hear(A.finance, m)).toBe(false);
    for (const [cmd, who] of [['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) { m = await maxId(); await run(c, id, cmd, who); expect(await hear(A.warehouse, m), cmd).toBe(true); expect(await hear(A.finance, m), cmd).toBe(false); }
    m = await maxId(); await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } }); expect(await hear(A.finance, m)).toBe(true);   // delivered: Finance's scope
    m = await maxId(); await run(c, id, 'verify_delivery', A.sales_operations); expect(await hear(A.finance, m)).toBe(true);
    m = await maxId(); await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 5 } }); expect(await hear(A.finance, m)).toBe(true); expect(await hear(A.sales, m)).toBe(true);
    m = await maxId(); await run(c, id, 'reverse_payment', A.finance, { reason: 'bounced' }); expect(await hear(A.finance, m)).toBe(true); expect(await hear(A.sales_operations, m)).toBe(true);
    m = await maxId(); await run(c, id, 'reverse_delivery', A.administrator, { reason: 'not delivered' });
    expect(await hear(A.finance, m)).toBe(true);                                      // a payment record exists, so the order stays in Finance's scope (same rule as the views)
    // an order that never had a payment leaves Finance's scope completely when its delivery is reversed
    const o2 = await mk(); for (const [cmd, who] of [['register', A.sales_operations], ['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) await run(c, o2, cmd, who);
    await run(c, o2, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
    const hear2 = async (who: string, after: number) => (await seenBy(who, after)).some((x) => x.order_id === o2);
    m = await maxId(); await run(c, o2, 'reverse_delivery', A.administrator, { reason: 'not delivered' });
    expect(await hear2(A.finance, m)).toBe(true);                                     // it just LEFT Finance's scope: Finance must learn that it disappeared
    m = await maxId(); await run(c, o2, 'set_delay_reason', A.warehouse, { reason: 'waiting' }); expect(await hear2(A.finance, m)).toBe(false);   // …and no longer hears about it
  });
  it('notes, assignments, department changes, cancellation and rep reassignment reach the right people', async () => {
    const id = await mk(); await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse);
    let m = await maxId(); await c.query(`select public.add_operational_note($1,$2,'internal text','internal','rt-note-key-1')`, [id, A.sales_operations]);
    expect(ents(await all(m), id)).toContain('notes'); expect((await seenBy(A.sales_operations, m)).some((x) => x.entity === 'notes' && x.order_id === id)).toBe(true);
    m = await maxId(); await c.query(`insert into public.order_assignments (order_id, kind, user_id, actor_id) values ($1,'user',$2,$3)`, [id, A.finance, A.administrator]);
    expect((await seenBy(A.finance, m)).some((x) => x.order_id === id && x.scope === 'user')).toBe(true);           // the assigned user hears about it
    m = await maxId(); await c.query(`update public.order_assignments set valid_to=now() where order_id=$1 and kind='user'`, [id]);
    expect((await seenBy(A.finance, m)).some((x) => x.order_id === id)).toBe(true);                                  // …and about losing it
    const FIN = (await c.query(`select id from public.departments where code='finance'`)).rows[0].id;
    m = await maxId(); await run(c, id, 'reassign_department', A.sales_operations, { payload: { department_id: FIN }, reason: 'finance handles' });
    expect((await seenBy(A.warehouse, m)).some((x) => x.order_id === id)).toBe(true);                               // left the warehouse scope: warehouse is told
    const o2 = await mk('repId'); await run(c, o2, 'register', A.sales_operations);
    m = await maxId(); await c.query(`select public.update_order($1,$2,(select row_version from public.orders where id=$1),$3::jsonb,'account moved')`, [o2, A.sales_operations, JSON.stringify({ sales_representative_id: A.rep2Id })]);
    expect((await seenBy(A.sales, m)).some((x) => x.order_id === o2)).toBe(true); expect((await seenBy(A.sales2, m)).some((x) => x.order_id === o2)).toBe(true);   // old and new owner
    m = await maxId(); await run(c, o2, 'cancel', A.sales_operations, { reason: 'x' }); expect((await seenBy(A.sales2, m)).some((x) => x.order_id === o2)).toBe(true);
  });
  it('configuration changes reach every active user; import progress reaches staff only; role changes reach the affected user', async () => {
    let m = await maxId(); await c.query(`select public.admin_set_setting($1,'long_wait_hours',48,'rt test')`, [A.administrator]);
    for (const who of [A.administrator, A.sales, A.warehouse, A.finance, A.sales_operations]) expect((await seenBy(who, m)).some((x) => x.scope === 'config' && x.entity === 'config'), who).toBe(true);
    expect(await seenBy(UNKNOWN, m)).toEqual([]);
    m = await maxId(); const rows = [{ row: 2, errors: [], data: { rep_id: A.repId, customer_name: 'RT Import', customer_phone: '0100 123 9999', received_at: '2026-06-01T09:00:00Z', description: 'rt import' } }];
    await c.query(`select public.import_orders_batch($1,'rt-import-key-1','f.csv',$2,'csv','valid_rows_only',false,null,false,$3::jsonb)`, [A.sales_operations, 'c'.repeat(64), JSON.stringify(rows)]);
    expect((await seenBy(A.sales_operations, m)).some((x) => x.entity === 'imports')).toBe(true); for (const who of [A.warehouse, A.finance, A.sales]) expect((await seenBy(who, m)).some((x) => x.entity === 'imports'), who).toBe(false);
    m = await maxId(); await c.query(`update public.profiles set role='finance' where id=$1`, [A.warehouse]);                  // as owner; changes the warehouse user's role
    expect((await seenBy(A.warehouse, m)).some((x) => x.entity === 'session')).toBe(true); expect((await seenBy(A.sales, m)).some((x) => x.entity === 'session')).toBe(false);
    await c.query(`update public.profiles set role='warehouse' where id=$1`, [A.warehouse]);
  });
});

describe('ordering, de-duplication, replay and retention', () => {
  it('ids strictly increase; one transition writes one signal per scope/entity/order even though it writes several events', async () => {
    const id = await mk(); await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse);
    const m = await maxId(); await run(c, id, 'mark_ready', A.warehouse);                         // writes preparation_completed + ready_for_collection + orders update
    const rows = await all(m); const ids = rows.map((r) => Number(r.id)); expect(ids).toEqual([...ids].sort((a, b) => a - b)); expect(new Set(ids).size).toBe(ids.length);
    const keys = rows.map((r) => `${r.scope}|${r.scope_id}|${r.entity}|${r.order_id}`); expect(new Set(keys).size).toBe(keys.length);
    expect(rows.filter((r) => r.scope === 'staff' && r.entity === 'timeline' && r.order_id === id)).toHaveLength(1);
  });
  it('concurrent writers: every change yields its signals, ids are unique, nothing is lost (5 rounds)', async () => {
    const c2 = await connect(DB);
    try {
      for (let i = 0; i < 5; i++) {
        const a = await mk(), b = await mk('rep2Id'); await run(c, a, 'register', A.sales_operations); await run(c, b, 'register', A.sales_operations); const m = await maxId();
        await Promise.all([run(c, a, 'warehouse_receive', A.warehouse), run(c2, b, 'warehouse_receive', A.warehouse)]);
        const rows = await all(m); expect(new Set(rows.map((r) => String(r.id))).size).toBe(rows.length);
        for (const id of [a, b]) expect(rows.some((r) => r.order_id === id && r.scope === 'staff' && r.entity === 'orders'), `order ${id}`).toBe(true);
      }
    } finally { await c2.end(); }
  });
  it('replay after missing events: "everything since id N" returns exactly the signals a reconnecting client missed, scoped to its role', async () => {
    const m = await maxId(); const o1 = await mk('repId'), o2 = await mk('rep2Id');
    await run(c, o1, 'register', A.sales_operations); await run(c, o2, 'register', A.sales_operations);
    const staff = await seenBy(A.sales_operations, m), sales = await seenBy(A.sales, m), sales2 = await seenBy(A.sales2, m);
    expect(new Set(staff.map((x) => x.order_id).filter(Boolean))).toEqual(new Set([o1, o2]));
    expect([...new Set(sales.map((x) => x.order_id))]).toEqual([o1]); expect([...new Set(sales2.map((x) => x.order_id))]).toEqual([o2]);
    expect((await seenBy(A.sales_operations, Number(staff.at(-1)!.id))).length).toBe(0);        // nothing newer than the last one seen
  });
  it('retention: old signals are pruned opportunistically and recent ones are kept', async () => {
    await c.query(`insert into public.sync_events (scope, entity, at, tx) select 'config','config', now() - interval '3 days', -g from generate_series(1,10) g`);
    await c.query(`select setval(pg_get_serial_sequence('public.sync_events','id'), (select (max(id)/200+1)*200 - 1 from public.sync_events))`);   // next id is a multiple of 200
    const id = await mk(); await run(c, id, 'register', A.sales_operations);
    expect((await c.query(`select count(*)::int n from public.sync_events where at < now() - interval '2 days'`)).rows[0].n).toBe(0);
    expect((await c.query(`select count(*)::int n from public.sync_events where at > now() - interval '1 hour'`)).rows[0].n).toBeGreaterThan(0);
  });
  it('a 200-row import creates a bounded number of signals (no per-column or per-scope explosion)', async () => {
    const m = await maxId(); const rows = Array.from({ length: 200 }, (_, i) => ({ row: i + 2, errors: [], data: { rep_id: A.repId, customer_name: `Bulk ${i}`, customer_phone: `0100 55${String(1000 + i)}`, received_at: '2026-06-01T09:00:00Z', description: `bulk item ${i}` } }));
    const r = (await c.query(`select public.import_orders_batch($1,'rt-bulk-key-001',$2,$3,'csv','all_or_nothing',false,null,false,$4::jsonb) as r`, [A.sales_operations, 'bulk.csv', 'd'.repeat(64), JSON.stringify(rows)])).rows[0].r;
    expect(r.succeeded).toBe(200); const n = (await all(m)).length; expect(n).toBeLessThanOrEqual(200 * 5); expect(n).toBeGreaterThan(200);   // about four per order: orders+timeline for staff and for the owning rep
  });
});

describe('several clients: disconnect, change, reconnect, compare', () => {
  /** A client as the browser core sees it: receives signals only while connected, and resyncs by reading through the permission-aware views. */
  class Client_ { last = 0; async start() { this.last = await maxId(); return this; } received: Row[] = []; connected = true; constructor(public role: string, public uid: string) {}
    async pump() { if (!this.connected) return 0; const t = performance.now(); const rows = await seenBy(this.uid, this.last); if (rows.length) { this.received.push(...rows); this.last = Number(rows.at(-1)!.id); } return performance.now() - t; }
    async reconnect() { this.connected = true; const missed = await seenBy(this.uid, this.last); this.received.push(...missed); if (missed.length) this.last = Number(missed.at(-1)!.id); return missed; }
    async read() { return (await asApi(c, 'authenticated', this.uid, `select id, order_number, order_amount, customer_phone, payment_status from public.orders_api order by order_number`)).rows; } }
  it('three roles stay consistent; a client that was offline catches up exactly and sees the same ids, counts and financial visibility as a client that never left', async () => {
    const ops = await new Client_('sales_operations', A.sales_operations).start(), fin = await new Client_('finance', A.finance).start(), sales = await new Client_('sales', A.sales).start();
    const idA = await mk('repId'), idB = await mk('repId'), idC = await mk('rep2Id'); for (const id of [idA, idB, idC]) await run(c, id, 'register', A.sales_operations);
    const lat: number[] = []; for (const cl of [ops, fin, sales]) await cl.pump();
    fin.connected = false;                                                   // Finance's tab loses its connection
    for (const id of [idA, idB, idC]) for (const [cmd, who] of [['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) await run(c, id, cmd, who);
    for (const id of [idA, idB]) await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
    await run(c, idA, 'confirm_payment', A.finance, { payload: { amount: 750.25, method: 'bank' } });
    for (const cl of [ops, fin, sales]) lat.push(await cl.pump());
    expect(fin.received).toEqual([]);                                        // offline: nothing arrived
    expect(ops.received.length).toBeGreaterThan(0); expect(new Set(sales.received.map((x) => x.order_id).filter(Boolean))).toEqual(new Set([idA, idB]));   // sales sees only own rep's orders
    const missed = await fin.reconnect();
    expect(new Set(missed.map((x) => x.order_id).filter(Boolean))).toEqual(new Set([idA, idB]));   // Finance scope: only the two delivered orders (C was never delivered)
    const mine = new Set([idA, idB, idC]); const finRows = await fin.read(), opsRows = await ops.read(), salesRows = await sales.read();
    expect(finRows.filter((r) => mine.has(r.id)).map((r) => r.id).sort()).toEqual([idA, idB].sort());        // Finance: only the delivered ones
    expect(salesRows.filter((r) => mine.has(r.id)).map((r) => r.id).sort()).toEqual([idA, idB].sort());      // Sales: only their own rep's orders
    expect(opsRows.filter((r) => mine.has(r.id))).toHaveLength(3);
    const delivered = (await c.query(`select id from public.orders where delivery_status='Delivered' or exists (select 1 from public.payment_confirmations p where p.order_id=orders.id)`)).rows.map((r) => r.id);
    expect(finRows.map((r) => r.id).sort()).toEqual([...delivered].sort());                                     // after resync Finance's list equals the authorised set exactly
    const paid = (rows: Row[]) => rows.find((r) => r.id === idA)!;
    expect(Number(paid(finRows).order_amount ?? 0)).toBe(0);                  // order_amount is the ORDER amount (unset); payment amounts are separate…
    const payFin = (await asApi(c, 'authenticated', A.finance, `select amount from public.payment_confirmations_api where order_id=$1`, [idA])).rows[0];
    const payOps = (await asApi(c, 'authenticated', A.sales_operations, `select amount from public.payment_confirmations_api where order_id=$1`, [idA])).rows[0];
    expect(Number(payFin.amount)).toBe(750.25); expect(payOps.amount).toBeNull();                   // financial visibility follows the role after resync, too
    expect(finRows.every((r) => r.customer_phone === null)).toBe(true);                             // Finance still never sees phones
    expect(paid(opsRows).payment_status).toBe('Confirmed');
    const direct = (await c.query(`select id from public.orders order by order_number`)).rows.map((r) => r.id);
    expect(opsRows.map((r) => r.id).sort()).toEqual([...direct].sort());                           // staff view == every order
    expect(lat.every((x) => x < 500)).toBe(true);                                                   // DB-side visibility latency of a poll (not network Realtime latency)
  });
});
