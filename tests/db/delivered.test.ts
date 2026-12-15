import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, errCode, asApi, connect, key, type Actors } from './helpers';

const DB = 'sales_ops_delivered_test';
let c: Client; let A: Actors;
beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

const deliver = async (rep: 'repId' | 'rep2Id' = 'repId') => {
  const id = await newOrder(c, A, rep);
  for (const [cmd, who] of [['register', A.sales_operations], ['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) await run(c, id, cmd, who);
  await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
  return id;
};
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const dq = async (id: string, who: string = A.sales_operations): Promise<Row | undefined> => {
  const r = await asApi(c, 'authenticated', who, `select * from public.delivered_queue_api where id=$1`, [id]); if (r.code) throw new Error(r.msg); return r.rows[0];
};
const section = (r: Row | undefined) => (!r ? 'none' : r.section_pending ? 'pending' : r.section_confirmed ? 'confirmed' : '?');
const evs = async (id: string, type?: string) => (await c.query(`select event_type, actor_id, reason, effective_at, recorded_at from public.order_stage_events where order_id=$1 ${type ? `and event_type='${type}'` : ''} order by seq`, [id])).rows;
const order = async (id: string) => (await c.query(`select order_status, delivery_confirmation_status, payment_status, row_version from public.orders where id=$1`, [id])).rows[0];

describe('page 3 sections', () => {
  it('a newly delivered order enters Pending Confirmation with its actual delivery time, payment pending, nobody confirmed', async () => {
    const id = await newOrder(c, A); const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    for (const [cmd, who, h] of [['register', A.sales_operations, 5], ['warehouse_receive', A.warehouse, 4.5], ['start_preparation', A.warehouse, 4], ['mark_ready', A.warehouse, 3.5]] as const) await run(c, id, cmd, who, { eff: ago(h) });
    expect(await dq(id)).toBeUndefined();                                         // not delivered yet: not on page 3
    const at = ago(3);
    await run(c, id, 'record_delivery', A.warehouse, { eff: at, payload: { with_handover: true } });
    const r = (await dq(id))!;
    expect(section(r)).toBe('pending'); expect(r).toMatchObject({ payment_status: 'Pending', confirmed_at: null, confirmed_by: null, sales_representative_name: 'Rep One', order_status: 'Delivered' });
    expect(new Date(r.delivered_at).toISOString()).toBe(at);                     // actual delivery date, not the recording time
  });
  it('verification uses the server clock and the verifier’s identity, moves the order to Confirmed and appends history', async () => {
    const id = await deliver();
    expect(await errCode(run(c, id, 'verify_delivery', A.sales_operations, { eff: '2026-01-01T00:00:00Z' }))).toBe('SO004');   // a client timestamp is refused
    const before = Date.now();
    await run(c, id, 'verify_delivery', A.sales_operations);
    const r = (await dq(id))!; expect(section(r)).toBe('confirmed'); expect(r.confirmed_by).toBe(A.sales_operations);
    expect(new Date(r.confirmed_at).getTime()).toBeGreaterThanOrEqual(before - 2000); expect(new Date(r.confirmed_at).getTime()).toBeLessThanOrEqual(Date.now() + 2000);
    const e = await evs(id, 'delivery_verified'); expect(e).toHaveLength(1); expect(e[0].actor_id).toBe(A.sales_operations);
    expect((await c.query(`select action, actor_id from public.delivery_confirmations where order_id=$1`, [id])).rows).toEqual([{ action: 'confirmed', actor_id: A.sales_operations }]);
    expect((await c.query(`select count(*)::int n from public.order_status_history where order_id=$1 and domain='delivery_confirmation_status'`, [id])).rows[0].n).toBe(1);
  });
  it('unchecking needs authorization and a reason; it returns the order to pending, records who and when, and keeps the past', async () => {
    const id = await deliver(); await run(c, id, 'verify_delivery', A.sales_operations);
    expect(await errCode(run(c, id, 'reverse_verification', A.sales_operations))).toBe('SO004');                // no reason
    for (const who of [A.warehouse, A.finance, A.sales]) expect(await errCode(run(c, id, 'reverse_verification', who, { reason: 'x' }))).toBe('SO003');
    expect(section((await dq(id))!)).toBe('confirmed');
    await run(c, id, 'reverse_verification', A.sales_operations, { reason: 'Customer says item was not received' });
    const r = (await dq(id))!; expect(section(r)).toBe('pending'); expect(r).toMatchObject({ last_reversal_by: A.sales_operations, last_reversal_reason: 'Customer says item was not received', confirmed_at: null });
    expect(r.last_reversal_at).not.toBeNull();
    expect((await evs(id)).map((e) => e.event_type).filter((t) => t.startsWith('delivery_'))).toEqual(['delivery_recorded', 'delivery_verified', 'delivery_verification_reversed']);   // past events preserved
    expect((await c.query(`select action from public.delivery_confirmations where order_id=$1 order by at, id`, [id])).rows.map((x) => x.action)).toEqual(['confirmed', 'reversed']);
    await run(c, id, 'verify_delivery', A.administrator);                                                        // can be verified again by an authorized user
    expect(section((await dq(id))!)).toBe('confirmed'); expect((await dq(id))!.confirmed_by).toBe(A.administrator);
    expect((await evs(id, 'delivery_verified')).length).toBe(2);
  });
});

describe('both confirmations are independent; completion recalculated atomically', () => {
  it('verification first, then payment: completes; reversing PAYMENT leaves verification untouched', async () => {
    const id = await deliver();
    await run(c, id, 'verify_delivery', A.sales_operations);
    expect(await order(id)).toMatchObject({ order_status: 'Delivered', payment_status: 'Pending', delivery_confirmation_status: 'Confirmed' });
    await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 1500.5, method: 'bank transfer', evidence_ref: 'TRX-9981' } });
    expect(await order(id)).toMatchObject({ order_status: 'Completed', payment_status: 'Confirmed', delivery_confirmation_status: 'Confirmed' });
    expect((await evs(id, 'order_completed')).length).toBe(1);
    await run(c, id, 'reverse_payment', A.finance, { reason: 'Bank transfer bounced' });
    expect(await order(id)).toMatchObject({ order_status: 'Delivered', payment_status: 'Pending', delivery_confirmation_status: 'Confirmed' });   // opposite field unchanged
    const r = (await dq(id))!; expect(section(r)).toBe('confirmed'); expect(r.payment_status).toBe('Pending'); expect(r.confirmed_by).toBe(A.sales_operations);
    const t = (await evs(id)).map((e) => e.event_type);
    for (const need of ['delivery_verified', 'payment_confirmed', 'order_completed', 'payment_reversed', 'order_reopened']) expect(t).toContain(need);   // old history present
    expect((await c.query(`select action, amount from public.payment_confirmations where order_id=$1 order by at, id`, [id])).rows.map((x) => x.action)).toEqual(['confirmed', 'reversed']);
    await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 1500.5, evidence_ref: 'TRX-9990' } });          // recompletion
    expect(await order(id)).toMatchObject({ order_status: 'Completed' }); expect((await evs(id, 'order_completed')).length).toBe(2);
  });
  it('payment first, then verification: completes; reversing VERIFICATION leaves payment untouched', async () => {
    const id = await deliver();
    await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 200 } });
    expect(await order(id)).toMatchObject({ order_status: 'Delivered', payment_status: 'Confirmed', delivery_confirmation_status: 'Pending Confirmation' });
    expect(section((await dq(id))!)).toBe('pending');                                 // paid but not yet verified: still in the first section
    await run(c, id, 'verify_delivery', A.sales_operations);
    expect(await order(id)).toMatchObject({ order_status: 'Completed' });
    await run(c, id, 'reverse_verification', A.sales_operations, { reason: 'Wrong address on proof' });
    expect(await order(id)).toMatchObject({ order_status: 'Delivered', payment_status: 'Confirmed', delivery_confirmation_status: 'Pending Confirmation' });   // payment unchanged
    const r = (await dq(id))!; expect(section(r)).toBe('pending'); expect(r.payment_status).toBe('Confirmed'); expect(r.payment_amount).toBeNull();   // sales_operations never sees amounts
  });
  it('reversing both returns the order to both pending queues', async () => {
    const id = await deliver(); await run(c, id, 'verify_delivery', A.sales_operations); await run(c, id, 'confirm_payment', A.finance, { payload: {} });
    await run(c, id, 'reverse_verification', A.sales_operations, { reason: 'r1' }); await run(c, id, 'reverse_payment', A.finance, { reason: 'r2' });
    expect(await order(id)).toMatchObject({ order_status: 'Delivered', payment_status: 'Pending', delivery_confirmation_status: 'Pending Confirmation' });
    const q = (await asApi(c, 'authenticated', A.administrator, `select q_pending_delivery_confirmation a, q_pending_payment b from public.pending_queue_api where id=$1`, [id])).rows[0];
    expect(q).toEqual({ a: true, b: true });
    expect(section((await dq(id))!)).toBe('pending');
  });
  it('completed delivered orders stay on page 3 in the Confirmed section; cancelled/undelivered orders never appear', async () => {
    const done = await deliver(); await run(c, done, 'verify_delivery', A.sales_operations); await run(c, done, 'confirm_payment', A.finance, { payload: {} });
    expect(section((await dq(done))!)).toBe('confirmed'); expect((await dq(done))!.order_status).toBe('Completed');
    const x = await newOrder(c, A); await run(c, x, 'register', A.sales_operations); await run(c, x, 'cancel', A.sales_operations, { reason: 'test' });
    expect(await dq(x)).toBeUndefined();
  });
});

describe('repeated clicks and races are safe', () => {
  it('the same key replays; a second click with a new key is refused; nothing is recorded twice', async () => {
    const id = await deliver(); const k = key();
    const a = await run(c, id, 'verify_delivery', A.sales_operations, { key: k }); const b = await run(c, id, 'verify_delivery', A.sales_operations, { key: k });
    expect(a.replayed).toBe(false); expect(b.replayed).toBe(true);
    expect(await errCode(run(c, id, 'verify_delivery', A.sales_operations))).toBe('SO001');
    expect((await evs(id, 'delivery_verified')).length).toBe(1);
    const k2 = key(); await run(c, id, 'confirm_payment', A.finance, { key: k2, payload: { amount: 5 } }); const again = await run(c, id, 'confirm_payment', A.finance, { key: k2, payload: { amount: 5 } });
    expect(again.replayed).toBe(true); expect((await c.query(`select count(*)::int n from public.payment_confirmations where order_id=$1`, [id])).rows[0].n).toBe(1);
  });
  it('two people confirming payment at the same moment: exactly one succeeds (5 rounds)', async () => {
    const c2 = await connect(DB);
    try {
      for (let i = 0; i < 5; i++) {
        const id = await deliver();
        const results = await Promise.allSettled([run(c, id, 'confirm_payment', A.finance, { payload: { amount: 1 } }), run(c2, id, 'confirm_payment', A.administrator, { payload: { amount: 1 } })]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect((await c.query(`select count(*)::int n from public.payment_confirmations where order_id=$1 and action='confirmed'`, [id])).rows[0].n).toBe(1);
      }
    } finally { await c2.end(); }
  });
});

describe('payment evidence: real data only, visible only to Finance and administrators', () => {
  it('stores amount, method and evidence as given; shows them to finance/admin, hides them from everyone else', async () => {
    const id = await deliver(); await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 1234.56, method: 'cash', evidence_ref: 'RCPT-77' } });
    for (const who of [A.finance, A.administrator]) { const r = (await dq(id, who))!; expect([Number(r.payment_amount), r.payment_currency, r.payment_method, r.payment_evidence]).toEqual([1234.56, 'EGP', 'cash', 'RCPT-77']); expect(r.payment_confirmed_by).toBe(A.finance); }
    for (const who of [A.sales_operations, A.warehouse]) { const r = (await dq(id, who))!; expect([r.payment_amount, r.payment_method, r.payment_evidence]).toEqual([null, null, null]); expect(r.payment_status).toBe('Confirmed'); }
    expect((await dq(id, A.sales_operations))!.payment_confirmed_by).toBe(A.finance);          // who/when is visible, money details are not
  });
  it('no amount given means NULL, never 0', async () => {
    const id = await deliver(); await run(c, id, 'confirm_payment', A.finance, { payload: {} });
    const r = (await c.query(`select amount, currency, method, evidence_ref from public.payment_confirmations where order_id=$1`, [id])).rows[0];
    expect(r).toEqual({ amount: null, currency: null, method: null, evidence_ref: null });
  });
  it('invalid or absurd amounts are refused and change nothing', async () => {
    const id = await deliver(); const before = await order(id);
    expect(await errCode(run(c, id, 'confirm_payment', A.finance, { payload: { amount: -5 } }))).toBe('SO004');
    expect(await errCode(run(c, id, 'confirm_payment', A.finance, { payload: { amount: 1e15 } }))).not.toBe('NO_ERROR');
    expect(await errCode(run(c, id, 'confirm_payment', A.finance, { payload: { amount: 5, currency: 'egp' } }))).toBe('SO004');
    expect(await order(id)).toEqual(before); expect((await c.query(`select count(*)::int n from public.payment_confirmations where order_id=$1`, [id])).rows[0].n).toBe(0);
  });
  it('payment before delivery is impossible', async () => {
    const id = await newOrder(c, A); await run(c, id, 'register', A.sales_operations);
    expect(await errCode(run(c, id, 'confirm_payment', A.finance, { payload: {} }))).toBe('SO003');   // finance is out of scope before delivery
    expect(await errCode(run(c, id, 'confirm_payment', A.administrator, { payload: {} }))).toBe('SO001');
  });
  it('only Finance and administrators can confirm or reverse payment; reversal needs a reason', async () => {
    const id = await deliver();
    for (const who of [A.sales_operations, A.warehouse, A.sales]) expect(await errCode(run(c, id, 'confirm_payment', who, { payload: {} }))).toBe('SO003');
    await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 9 } });
    for (const who of [A.sales_operations, A.warehouse, A.sales]) expect(await errCode(run(c, id, 'reverse_payment', who, { reason: 'x' }))).toBe('SO003');
    expect(await errCode(run(c, id, 'reverse_payment', A.finance))).toBe('SO004');
    await run(c, id, 'reverse_payment', A.administrator, { reason: 'admin correction' });
    expect((await order(id)).payment_status).toBe('Pending');
  });
});

describe('scope, search and API denial on page 3', () => {
  it('Sales see own deliveries only; Finance sees delivered work; unauthenticated callers are denied', async () => {
    const mine = await deliver('repId'), theirs = await deliver('rep2Id');
    expect(section((await dq(mine, A.sales))!)).toBe('pending'); expect(await dq(theirs, A.sales)).toBeUndefined(); expect(await dq(theirs, A.sales2)).toBeDefined();
    expect(await dq(mine, A.finance)).toBeDefined();
    for (const v of ['delivered_queue_api', 'delivered_queue_counts_api']) expect((await asApi(c, 'anon', null, `select * from public.${v}`)).code).toBe('42501');
    const none = await asApi(c, 'authenticated', '00000000-0000-4000-8000-000000000000', `select * from public.delivered_queue_counts_api`); expect(none.rows).toEqual([]);
  });
  it('counts agree with the rows; every delivered order is searchable by number and customer in either section', async () => {
    const a = await deliver(); await c.query(`update public.orders set customer_name='Findable Fatma' where id=$1`, [a]);
    const b = await deliver(); await c.query(`update public.orders set customer_name='Findable Fouad' where id=$1`, [b]); await run(c, b, 'verify_delivery', A.sales_operations);
    const rows = (await asApi(c, 'authenticated', A.administrator, `select section_pending, section_confirmed from public.delivered_queue_api`)).rows;
    const cnt = (await asApi(c, 'authenticated', A.administrator, `select * from public.delivered_queue_counts_api`)).rows[0];
    expect(cnt).toMatchObject({ total: rows.length, pending_confirmation: rows.filter((r) => r.section_pending).length, confirmed: rows.filter((r) => r.section_confirmed).length });
    expect(cnt.pending_confirmation + cnt.confirmed).toBe(cnt.total);                  // sections never overlap, none is lost
    const f = (await asApi(c, 'authenticated', A.sales_operations, `select id, section_pending from public.delivered_queue_api where customer_name ilike $1 order by customer_name`, ['%findable%'])).rows;
    expect(f.map((r) => [r.id, r.section_pending])).toEqual([[a, true], [b, false]]);
    const no = (await c.query(`select order_number from public.orders where id=$1`, [b])).rows[0].order_number;
    const byNo = (await asApi(c, 'authenticated', A.sales_operations, `select id from public.delivered_queue_api where order_number = $1`, [no])).rows;
    expect(byNo.map((r) => r.id)).toEqual([b]);
  });
});
