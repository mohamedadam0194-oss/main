import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, connect, seedActors, newOrder, run, errCode, snap, driveTo, key, expectFail, type Actors } from './helpers';
import { COMMANDS, COMMAND_ROLES } from '../../src/domain/transitions';
import { ROLES } from '../../src/domain/status';

const DB = 'sales_ops_transition_test';
let c: Client; let A: Actors;
beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('valid edges (full happy path)', () => {
  it('walks New → … → Completed with exact state after every step', async () => {
    const id = await newOrder(c, A);
    const want = async (s: Partial<Record<string, string | null>>) => { const { o } = await snap(c, id); for (const [k, v] of Object.entries(s)) expect(o[k], k).toBe(v); };
    await run(c, id, 'register', A.sales_operations);          await want({ order_status: 'New', warehouse_status: null });
    await run(c, id, 'warehouse_receive', A.warehouse);        await want({ order_status: 'Pending Preparation', warehouse_status: 'Pending Preparation' });
    await run(c, id, 'start_preparation', A.warehouse);        await want({ order_status: 'Preparing', warehouse_status: 'Preparing' });
    await run(c, id, 'complete_preparation', A.warehouse);     await want({ order_status: 'Preparing' });
    await run(c, id, 'mark_ready', A.warehouse);               await want({ order_status: 'Ready for Collection', warehouse_status: 'Ready for Collection' });
    await run(c, id, 'record_handover', A.warehouse);          await want({ order_status: 'Ready for Collection' });
    await run(c, id, 'record_delivery', A.warehouse);          await want({ order_status: 'Delivered', delivery_status: 'Delivered', delivery_confirmation_status: 'Pending Confirmation', payment_status: 'Pending' });
    await run(c, id, 'verify_delivery', A.sales_operations);   await want({ order_status: 'Delivered', delivery_confirmation_status: 'Confirmed', payment_status: 'Pending' });
    await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 1500.5, method: 'bank', evidence_ref: 'ref-1' } });
    await want({ order_status: 'Completed', payment_status: 'Confirmed' });
    const { events, total } = await snap(c, id);
    expect(events).toMatchObject({ order_registered: 1, warehouse_received: 1, department_reassigned: 1, preparation_started: 1, preparation_completed: 1, ready_for_collection: 1, customer_handover: 1, delivery_recorded: 1, delivery_verified: 1, payment_confirmed: 1, order_completed: 1 });
    expect(total).toBe(11);
    const pc = (await c.query(`select amount, currency, method, evidence_ref from public.payment_confirmations where order_id=$1`, [id])).rows[0];
    expect(pc).toMatchObject({ amount: '1500.50', currency: 'EGP', method: 'bank', evidence_ref: 'ref-1' });
    const hist = (await c.query(`select domain, to_value from public.order_status_history where order_id=$1 order by recorded_at, id`, [id])).rows;
    expect(hist.filter((h) => h.domain === 'order_status').map((h) => h.to_value)).toEqual(['Pending Preparation','Preparing','Ready for Collection','Delivered','Completed']);
    const open = (await c.query(`select count(*)::int n from public.order_stage_snapshots where order_id=$1 and outcome='open'`, [id])).rows[0].n;
    expect(open).toBe(0);                                                  // every stage interval closed on completion
  });
  it('mark_ready records preparation_completed automatically if not yet recorded; record_delivery can include handover', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    const { events } = await snap(c, id);
    expect(events).toMatchObject({ preparation_completed: 1, ready_for_collection: 1, customer_handover: 1, delivery_recorded: 1 });
  });
});

describe('invalid transitions are rejected clearly and change nothing', () => {
  const cases: [string, (id: string) => Promise<unknown>, string][] = [
    ['warehouse_receive before registration', (id) => run(c, id, 'warehouse_receive', A.warehouse), 'SO001'],
    ['start from New (administrator: state rule)', (id) => run(c, id, 'start_preparation', A.administrator), 'SO001'],
    ['mark_ready from New (administrator: state rule)', (id) => run(c, id, 'mark_ready', A.administrator), 'SO001'],
    ['delivery from New (administrator: state rule)', (id) => run(c, id, 'record_delivery', A.administrator), 'SO001'],
    ['start from New by warehouse (out of scope)', (id) => run(c, id, 'start_preparation', A.warehouse), 'SO003'],
    ['mark_ready from New by warehouse (out of scope)', (id) => run(c, id, 'mark_ready', A.warehouse), 'SO003'],
    ['delivery from New by warehouse (out of scope)', (id) => run(c, id, 'record_delivery', A.warehouse), 'SO003'],
    ['verify before delivery', (id) => run(c, id, 'verify_delivery', A.sales_operations), 'SO001'],
    ['payment before delivery (E01 guard, state rule)', (id) => run(c, id, 'confirm_payment', A.administrator), 'SO001'],
    ['payment before delivery by Finance (out of scope)', (id) => run(c, id, 'confirm_payment', A.finance), 'SO003'],
    ['reverse payment when none confirmed', (id) => run(c, id, 'reverse_payment', A.administrator, { reason: 'x' }), 'SO001'],
    ['reversal without reason', (id) => run(c, id, 'reverse_verification', A.sales_operations), 'SO004'],
    ['unknown command', (id) => run(c, id, 'teleport', A.administrator), 'SO003'],
    ['effective time in the future', (id) => run(c, id, 'register', A.sales_operations, { eff: '2999-01-01T00:00:00Z' }), 'SO004'],
    ['confirmation with client timestamp', (id) => run(c, id, 'verify_delivery', A.sales_operations, { eff: '2026-01-01T00:00:00Z' }), 'SO004'],
  ];
  it.each(cases)('%s', async (_n, fn, code) => {
    const id = await newOrder(c, A); const before = await snap(c, id);
    expect(await errCode(fn(id))).toBe(code);
    expect(await snap(c, id)).toEqual(before);
  });
  it('rejects skips deeper in the chain and double steps', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'preparing');
    expect(await errCode(run(c, id, 'start_preparation', A.warehouse))).toBe('SO001');
    expect(await errCode(run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } }))).toBe('SO001');
    await run(c, id, 'complete_preparation', A.warehouse);
    expect(await errCode(run(c, id, 'complete_preparation', A.warehouse))).toBe('SO001');
    await run(c, id, 'mark_ready', A.warehouse);
    expect(await errCode(run(c, id, 'record_delivery', A.warehouse))).toBe('SO001');       // no handover recorded
    expect(await errCode(run(c, id, 'register', A.sales_operations))).toBe('SO001');
  });
  it('rejects effective times that precede an earlier recorded stage', async () => {
    const id = await newOrder(c, A); await run(c, id, 'register', A.sales_operations);
    expect(await errCode(run(c, id, 'warehouse_receive', A.warehouse, { eff: '2020-01-01T00:00:00Z' }))).toBe('SO004');
  });
});

describe('role authorisation parity (TS matrix == database)', () => {
  it('forbids exactly the roles the matrix forbids', async () => {
    const id = await newOrder(c, A);
    const who: Record<string, string> = { administrator: A.administrator, sales_operations: A.sales_operations, sales: A.sales, warehouse: A.warehouse, finance: A.finance };
    for (const cmd of COMMANDS) for (const role of ROLES) {
      let code = 'NO_ERROR', msg = '';
      try { await run(c, id, cmd, who[role], { reason: 'r', payload: {} }); } catch (e) { code = (e as { code?: string }).code ?? 'NOCODE'; msg = (e as Error).message; }
      const allowed = COMMAND_ROLES[cmd].includes(role);
      // role matrix: a disallowed role is always refused by role; an allowed role may still be refused by row scope or state, never by the role check
      if (!allowed) { expect(code, `${role}/${cmd}`).toBe('SO003'); expect(msg).toMatch(/may not run/); }
      else expect(msg, `${role}/${cmd}`).not.toMatch(/may not run/);
      // note: allowed calls may legitimately change state of this shared order; only authorisation is asserted
    }
  });
  it('rejects unknown and inactive actors', async () => {
    const id = await newOrder(c, A);
    expect(await errCode(run(c, id, 'register', '00000000-0000-0000-0000-000000000000'))).toBe('SO003');
    await c.query(`update public.profiles set active=false where id=$1`, [A.finance]);
    expect(await errCode(run(c, id, 'register', A.finance))).toBe('SO003');
    await c.query(`update public.profiles set active=true where id=$1`, [A.finance]);
  });
});

describe('both confirmation orders and reversals after completion (E01–E04, F08, F09)', () => {
  it('verification first: payment untouched until Finance acts; completion only at the second confirmation', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    const d = await snap(c, id); expect(d.o.payment_status).toBe('Pending');            // delivery did not set payment
    await run(c, id, 'verify_delivery', A.sales_operations);
    let s = await snap(c, id); expect(s.o).toMatchObject({ order_status: 'Delivered', payment_status: 'Pending', delivery_confirmation_status: 'Confirmed' }); expect(s.events.order_completed).toBeUndefined();
    await run(c, id, 'confirm_payment', A.finance);
    s = await snap(c, id); expect(s.o.order_status).toBe('Completed'); expect(s.events.order_completed).toBe(1);
  });
  it('payment first: verification untouched; completion at verification', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    await run(c, id, 'confirm_payment', A.finance);
    let s = await snap(c, id); expect(s.o).toMatchObject({ order_status: 'Delivered', payment_status: 'Confirmed', delivery_confirmation_status: 'Pending Confirmation' }); expect(s.events.order_completed).toBeUndefined();
    await run(c, id, 'verify_delivery', A.sales_operations);
    s = await snap(c, id); expect(s.o.order_status).toBe('Completed'); expect(s.events.order_completed).toBe(1);
  });
  it('E03 reverse verification after completion: reopens, keeps completion + original events, payment unchanged, re-complete adds second completion', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    await run(c, id, 'verify_delivery', A.sales_operations); await run(c, id, 'confirm_payment', A.finance);
    const before = await snap(c, id);
    await run(c, id, 'reverse_verification', A.sales_operations, { reason: 'wrong item delivered' });
    const s = await snap(c, id);
    expect(s.o).toMatchObject({ order_status: 'Delivered', delivery_confirmation_status: 'Pending Confirmation', payment_status: 'Confirmed' });
    expect(s.events).toMatchObject({ order_completed: 1, delivery_verified: 1, delivery_verification_reversed: 1, order_reopened: 1 });
    expect(s.total).toBe(before.total + 2);
    const dc = (await c.query(`select action, reason from public.delivery_confirmations where order_id=$1 order by at, id`, [id])).rows;
    expect(dc.map((x) => x.action)).toEqual(['confirmed', 'reversed']); expect(dc[1].reason).toBe('wrong item delivered');
    await run(c, id, 'verify_delivery', A.sales_operations);
    const s2 = await snap(c, id); expect(s2.o.order_status).toBe('Completed'); expect(s2.events.order_completed).toBe(2);
    const m = (await c.query(`select first_completed_at < latest_completed_at as later from public.v_order_milestones where order_id=$1`, [id])).rows[0];
    expect(m.later).toBe(true);
  });
  it('E04 reverse payment after completion: verification unchanged, order returns to pending-payment queue only', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    await run(c, id, 'confirm_payment', A.finance); await run(c, id, 'verify_delivery', A.sales_operations);
    await run(c, id, 'reverse_payment', A.finance, { reason: 'bank bounce' });
    const s = await snap(c, id);
    expect(s.o).toMatchObject({ order_status: 'Delivered', payment_status: 'Pending', delivery_confirmation_status: 'Confirmed' });
    expect(s.events).toMatchObject({ order_completed: 1, payment_confirmed: 1, payment_reversed: 1, order_reopened: 1 });
    const q = (await c.query(`select pending_delivery_confirmation p1, pending_payment_confirmation p2 from public.v_orders_current where id=$1`, [id])).rows[0];
    expect(q).toEqual({ p1: false, p2: true });
    expect(await errCode(run(c, id, 'reverse_payment', A.finance, { reason: 'again' }))).toBe('SO001');
  });
  it('payment reversal by an unauthorised role is denied and changes nothing (E10); unauthorised verification denied (E09)', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    const b = await snap(c, id);
    expect(await errCode(run(c, id, 'verify_delivery', A.warehouse))).toBe('SO003');
    expect(await errCode(run(c, id, 'verify_delivery', A.sales))).toBe('SO003');
    expect(await errCode(run(c, id, 'confirm_payment', A.sales_operations))).toBe('SO003');
    expect(await errCode(run(c, id, 'confirm_payment', A.warehouse))).toBe('SO003');
    expect(await snap(c, id)).toEqual(b);
  });
  it('delivery reversal (admin only) cascades confirmations, preserves everything, and restores Ready for Collection', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    await run(c, id, 'verify_delivery', A.sales_operations); await run(c, id, 'confirm_payment', A.finance);
    expect(await errCode(run(c, id, 'reverse_delivery', A.sales_operations, { reason: 'mistake' }))).toBe('SO003');
    await run(c, id, 'reverse_delivery', A.administrator, { reason: 'delivery logged on wrong order' });
    const s = await snap(c, id);
    expect(s.o).toMatchObject({ order_status: 'Ready for Collection', delivery_status: 'Not Delivered', delivery_confirmation_status: 'Pending Confirmation', payment_status: 'Pending' });
    expect(s.events).toMatchObject({ delivery_reversed: 1, order_reopened: 1, order_completed: 1, delivery_verified: 1, payment_confirmed: 1 });
    const m = (await c.query(`select delivered_at, verified_at, payment_confirmed_at from public.v_order_milestones where order_id=$1`, [id])).rows[0];
    expect(m).toEqual({ delivered_at: null, verified_at: null, payment_confirmed_at: null });   // no longer valid, history intact
    await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } });      // can be delivered again
    expect((await snap(c, id)).o.order_status).toBe('Delivered');
  });
});

describe('cancellation (E05) and reinstatement', () => {
  it('cancels during preparation, closes open stages, freezes workflow, keeps history', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'preparing');
    const b = await snap(c, id);
    expect(await errCode(run(c, id, 'cancel', A.sales_operations))).toBe('SO004');                  // reason required
    expect(await errCode(run(c, id, 'cancel', A.warehouse, { reason: 'x' }))).toBe('SO003');
    expect(await errCode(run(c, id, 'cancel', A.finance, { reason: 'x' }))).toBe('SO003');
    await run(c, id, 'cancel', A.sales_operations, { reason: 'customer withdrew' });
    const s = await snap(c, id);
    expect(s.o.order_status).toBe('Cancelled'); expect(s.o.warehouse_status).toBe('Preparing');
    expect(s.total).toBe(b.total + 1);
    const st = (await c.query(`select stage, outcome from public.order_stage_snapshots where order_id=$1 and stage='preparation_completion'`, [id])).rows;
    expect(st).toEqual([{ stage: 'preparation_completion', outcome: 'cancelled' }]);
    for (const cmd of ['mark_ready', 'complete_preparation', 'start_preparation', 'record_delivery']) expect(await errCode(run(c, id, cmd, A.administrator))).toBe('SO001');
    expect((await c.query(`select reason from public.order_stage_events where order_id=$1 and event_type='order_cancelled'`, [id])).rows[0].reason).toBe('customer withdrew');
  });
  it('Sales may cancel only own New orders; delivered orders cannot be cancelled', async () => {
    const own = await newOrder(c, A, 'repId'); const other = await newOrder(c, A, 'rep2Id');
    expect(await errCode(run(c, other, 'cancel', A.sales, { reason: 'x' }))).toBe('SO003');
    await run(c, own, 'cancel', A.sales, { reason: 'duplicate entry' });
    expect((await snap(c, own)).o.order_status).toBe('Cancelled');
    const reg = await newOrder(c, A); await driveTo(c, A, reg, 'pending_prep');
    expect(await errCode(run(c, reg, 'cancel', A.sales, { reason: 'x' }))).toBe('SO003');      // no longer New
    const d = await newOrder(c, A); await driveTo(c, A, d, 'delivered');
    expect(await errCode(run(c, d, 'cancel', A.administrator, { reason: 'x' }))).toBe('SO001');
  });
  it('admin can reinstate to the previous status; others cannot', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'preparing');
    await run(c, id, 'cancel', A.administrator, { reason: 'oops' });
    expect(await errCode(run(c, id, 'uncancel', A.sales_operations, { reason: 'x' }))).toBe('SO003');
    await run(c, id, 'uncancel', A.administrator, { reason: 'cancelled by mistake' });
    expect((await snap(c, id)).o).toMatchObject({ order_status: 'Preparing', warehouse_status: 'Preparing' });
    await run(c, id, 'mark_ready', A.warehouse);
    expect((await snap(c, id)).o.order_status).toBe('Ready for Collection');
  });
});

describe('repeated requests, idempotency, stale versions', () => {
  it('replays the same result for the same key without new rows', async () => {
    const id = await newOrder(c, A); const k = key();
    const r1 = await run(c, id, 'register', A.sales_operations, { key: k }); const b = await snap(c, id);
    const r2 = await run(c, id, 'register', A.sales_operations, { key: k });
    expect(r2.replayed).toBe(true); expect(r2.event_id).toBe(r1.event_id); expect(await snap(c, id)).toEqual(b);
    expect((await c.query(`select count(*)::int n from public.command_log where idempotency_key=$1`, [k])).rows[0].n).toBe(1);
  });
  it('rejects key reuse for a different command/order/actor', async () => {
    const id = await newOrder(c, A); const id2 = await newOrder(c, A); const k = key();
    await run(c, id, 'register', A.sales_operations, { key: k });
    expect(await errCode(run(c, id, 'warehouse_receive', A.warehouse, { key: k }))).toBe('SO005');
    expect(await errCode(run(c, id2, 'register', A.sales_operations, { key: k }))).toBe('SO005');
    expect(await errCode(run(c, id, 'register', A.administrator, { key: k }))).toBe('SO005');
  });
  it('a repeated verify with a new key is rejected, not applied twice', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    await run(c, id, 'verify_delivery', A.sales_operations);
    const b = await snap(c, id);
    expect(await errCode(run(c, id, 'verify_delivery', A.sales_operations))).toBe('SO001');
    expect(await snap(c, id)).toEqual(b);
  });
  it('stale expected_version is rejected; correct version succeeds', async () => {
    const id = await newOrder(c, A); const v = (await snap(c, id)).o.row_version;
    expect(await errCode(run(c, id, 'register', A.sales_operations, { version: v + 5 }))).toBe('SO002');
    await run(c, id, 'register', A.sales_operations, { version: v });
    expect(await errCode(run(c, id, 'set_delay_reason', A.sales_operations, { version: v, reason: 'late' }))).toBe('SO002');
  });
  it('requires an idempotency key', async () => {
    const id = await newOrder(c, A);
    expect(await errCode(c.query(`select public.transition_order($1,'register',$2,'')`, [id, A.sales_operations]))).toBe('SO004');
  });
});

describe('direct writes are blocked', () => {
  it('rejects direct lifecycle updates and non-New inserts', async () => {
    const id = await newOrder(c, A);
    await expectFail(c, `update public.orders set order_status='Pending Preparation', warehouse_status='Pending Preparation' where id=$1`, [id], /transition_order/);
    await expectFail(c, `update public.orders set registered_at=now() where id=$1`, [id], /transition_order/);
    await expectFail(c, `update public.orders set delay_reason='x' where id=$1`, [id], /transition_order/);
    await expectFail(c, `insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, order_status, warehouse_status) values ('a','1',$1,now(),'d',$2,'Pending Preparation','Pending Preparation')`, [A.repId, A.administrator], /created in state New/);
    await c.query(`update public.orders set notes='ok' where id=$1`, [id]);                    // non-lifecycle edits still allowed
  });
});

describe('corrections, department and delay reason', () => {
  it('applies an exceptional correction without deleting the original event', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'ready');
    const target = (await c.query(`select id, effective_at from public.order_stage_events where order_id=$1 and event_type='ready_for_collection'`, [id])).rows[0];
    expect(await errCode(run(c, id, 'apply_correction', A.sales_operations, { reason: 'x', eff: '2026-02-01T00:00:00Z', payload: { event_id: target.id } }))).toBe('SO003');
    expect(await errCode(run(c, id, 'apply_correction', A.administrator, { eff: '2026-02-01T00:00:00Z', payload: { event_id: target.id } }))).toBe('SO004');
    await run(c, id, 'apply_correction', A.administrator, { reason: 'ready time typed wrong', eff: '2026-02-01T09:00:00Z', payload: { event_id: target.id } });
    const orig = (await c.query(`select effective_at from public.order_stage_events where id=$1`, [target.id])).rows[0];
    expect(orig.effective_at.toISOString()).toBe(target.effective_at.toISOString());          // original untouched
    const corr = (await c.query(`select previous_values, new_values, reason, actor_id from public.order_stage_events where order_id=$1 and event_type='correction_applied'`, [id])).rows[0];
    expect(corr.previous_values.effective_at).toBeTruthy(); expect(corr.new_values.effective_at).toContain('2026-02-01'); expect(corr.actor_id).toBe(A.administrator);
    const m = (await c.query(`select ready_at from public.v_order_milestones where order_id=$1`, [id])).rows[0];
    expect(m.ready_at.toISOString()).toBe('2026-02-01T09:00:00.000Z');                         // views use the corrected value
  });
  it('reassigns department with history and records delay reasons', async () => {
    const id = await newOrder(c, A); await run(c, id, 'register', A.sales_operations);
    const fin = (await c.query(`select id from public.departments where code='finance'`)).rows[0].id;
    await run(c, id, 'reassign_department', A.sales_operations, { payload: { department_id: fin }, reason: 'handled by finance' });
    expect((await c.query(`select responsible_department_id d from public.orders where id=$1`, [id])).rows[0].d).toBe(fin);
    expect(await errCode(run(c, id, 'reassign_department', A.sales_operations, { payload: { department_id: fin } }))).toBe('SO001');
    expect((await c.query(`select count(*)::int n from public.order_assignments where order_id=$1 and kind='department' and valid_to is null`, [id])).rows[0].n).toBe(1);
    await run(c, id, 'set_delay_reason', A.sales_operations, { reason: 'supplier delay' });
    expect((await c.query(`select delay_reason from public.orders where id=$1`, [id])).rows[0].delay_reason).toBe('supplier delay');
  });
});

describe('concurrency (two real connections)', () => {
  it('Finance and Sales Operations confirming simultaneously yields exactly one completion', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
      const c1 = await connect(DB), c2 = await connect(DB);
      const res = await Promise.allSettled([run(c1, id, 'confirm_payment', A.finance), run(c2, id, 'verify_delivery', A.sales_operations)]);
      await c1.end(); await c2.end();
      expect(res.every((r) => r.status === 'fulfilled')).toBe(true);
      const s = await snap(c, id);
      expect(s.o).toMatchObject({ order_status: 'Completed', payment_status: 'Confirmed', delivery_confirmation_status: 'Confirmed' });
      expect(s.events.order_completed).toBe(1);
    }
  });
  it('two identical verifications with different keys: one wins, one is rejected, one event', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    const c1 = await connect(DB), c2 = await connect(DB);
    const res = await Promise.allSettled([run(c1, id, 'verify_delivery', A.sales_operations), run(c2, id, 'verify_delivery', A.administrator)]);
    await c1.end(); await c2.end();
    expect(res.filter((r) => r.status === 'fulfilled').length).toBe(1);
    const rej = res.find((r) => r.status === 'rejected') as PromiseRejectedResult; expect((rej.reason as { code: string }).code).toBe('SO001');
    expect((await snap(c, id)).events.delivery_verified).toBe(1);
  });
  it('same idempotency key sent twice concurrently: one set of rows, both callers get the result', async () => {
    const id = await newOrder(c, A); const k = key();
    const c1 = await connect(DB), c2 = await connect(DB);
    const res = await Promise.all([run(c1, id, 'register', A.sales_operations, { key: k }), run(c2, id, 'register', A.sales_operations, { key: k })]);
    await c1.end(); await c2.end();
    expect(res[0].event_id).toBe(res[1].event_id); expect(res.filter((r) => r.replayed).length).toBe(1);
    expect((await snap(c, id)).events.order_registered).toBe(1);
  });
  it('lost update prevented: two writers with the same expected version, only one applies', async () => {
    const id = await newOrder(c, A); await run(c, id, 'register', A.sales_operations);
    const v = (await snap(c, id)).o.row_version;
    const c1 = await connect(DB), c2 = await connect(DB);
    const res = await Promise.allSettled([run(c1, id, 'set_delay_reason', A.sales_operations, { version: v, reason: 'A' }), run(c2, id, 'set_delay_reason', A.administrator, { version: v, reason: 'B' })]);
    await c1.end(); await c2.end();
    expect(res.filter((r) => r.status === 'fulfilled').length).toBe(1);
    expect(((res.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason as { code: string }).code).toBe('SO002');
    expect((await snap(c, id)).events.delay_reason_set).toBe(1);
  });
  it('cancel vs mark_ready racing: exactly one outcome, state consistent', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'preparing');
    const c1 = await connect(DB), c2 = await connect(DB);
    const res = await Promise.allSettled([run(c1, id, 'cancel', A.sales_operations, { reason: 'race' }), run(c2, id, 'mark_ready', A.warehouse)]);
    await c1.end(); await c2.end();
    const s = await snap(c, id);
    // cancel is valid from Preparing and from Ready, so it always succeeds; mark_ready succeeds only if it won the lock first.
    expect(res[0].status).toBe('fulfilled');
    expect(s.o.order_status).toBe('Cancelled');
    if (res[1].status === 'rejected') expect(((res[1].reason) as { code: string }).code).toBe('SO001');
    expect(s.events.order_cancelled).toBe(1);
  });
});

describe('atomicity: injected mid-transaction failure (E13)', () => {
  it('rolls back state, events, history, snapshots and command log together', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'delivered');
    const before = await snap(c, id);
    const counts = async () => (await c.query(`select (select count(*) from public.order_status_history where order_id=$1)::int h, (select count(*) from public.delivery_confirmations where order_id=$1)::int d, (select count(*) from public.order_stage_snapshots where order_id=$1)::int s, (select count(*) from public.command_log where order_id=$1)::int l`, [id])).rows[0];
    const cb = await counts();
    await c.query(`create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'injected failure' using errcode='XX999'; end $$`).catch(() => undefined);
    await c.query(`create or replace function public.test_boom() returns trigger language plpgsql as $$ begin raise exception 'injected failure' using errcode='XX999'; end $$`);
    await c.query(`create trigger test_boom before insert on public.order_status_history for each row execute function public.test_boom()`);
    try {
      expect(await errCode(run(c, id, 'verify_delivery', A.sales_operations))).toBe('XX999');
      expect(await snap(c, id)).toEqual(before);
      expect(await counts()).toEqual(cb);
    } finally { await c.query(`drop trigger test_boom on public.order_status_history`); }
    await run(c, id, 'verify_delivery', A.sales_operations);                                  // works again after the fault is removed
    expect((await snap(c, id)).o.delivery_confirmation_status).toBe('Confirmed');
  });
  it('fails after the event insert (second statement) also leaves nothing behind', async () => {
    const id = await newOrder(c, A); await driveTo(c, A, id, 'ready');
    const before = await snap(c, id);
    await c.query(`create trigger test_boom before insert on public.command_log for each row execute function public.test_boom()`);
    try { expect(await errCode(run(c, id, 'record_handover', A.warehouse))).toBe('XX999'); expect(await snap(c, id)).toEqual(before); }
    finally { await c.query(`drop trigger test_boom on public.command_log`); }
  });
});

describe('derived-state consistency', () => {
  it('status history replays to the current state for every order in the database', async () => {
    const r = await c.query(`
      with last as (select distinct on (order_id, domain) order_id, domain, to_value from public.order_status_history order by order_id, domain, recorded_at desc, id desc)
      select o.id from public.orders o
      join last l on l.order_id = o.id and l.domain = 'order_status' where l.to_value is distinct from o.order_status`);
    expect(r.rows).toEqual([]);
  });
  it('no order ever has more completed than reopened+1 completion events, and completed orders are fully satisfied', async () => {
    const r = await c.query(`select o.id from public.orders o
      left join (select order_id, count(*) filter (where event_type='order_completed') comp, count(*) filter (where event_type='order_reopened') reop from public.order_stage_events group by 1) e on e.order_id=o.id
      where coalesce(e.comp,0) <> coalesce(e.reop,0) + (case when o.order_status='Completed' then 1 else 0 end) and e.order_id is not null`);
    expect(r.rows).toEqual([]);
  });
});
