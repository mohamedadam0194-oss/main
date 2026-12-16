import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, errCode, asApi, key, type Actors } from './helpers';
import { availableActions, type OrderState } from '../../src/domain/available-commands';

const DB = 'sales_ops_queues_test';
let c: Client; let A: Actors; let WH: string; let FIN: string;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const QUEUES = ['q_new', 'q_pending_preparation', 'q_preparing', 'q_ready', 'q_delayed', 'q_pending_delivery_confirmation', 'q_pending_payment'] as const;

beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  // Part 09: warning windows are configuration, not code. Without these two settings the approaching / long-wait warnings are simply off.
  await c.query(`select public.admin_set_setting($1,'collection_approaching_hours',24,'test configuration')`, [A.administrator]);
  await c.query(`select public.admin_set_setting($1,'long_wait_hours',48,'test configuration')`, [A.administrator]);
  WH = (await c.query(`select id from public.departments where code='warehouse'`)).rows[0].id; FIN = (await c.query(`select id from public.departments where code='finance'`)).rows[0].id;
});
afterAll(async () => { await dropDb(c, DB); });

/** The queue row of one order as seen by a role, or undefined when it is in no queue / not visible. */
async function row(id: string, who: string = A.sales_operations) {
  const r = await asApi(c, 'authenticated', who, `select * from public.pending_queue_api where id=$1`, [id]);
  if (r.code) throw new Error(r.msg);
  return r.rows[0] as Record<string, any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const flags = (r: Record<string, any> | undefined) => (r ? QUEUES.filter((q) => r[q]) : []); // eslint-disable-line @typescript-eslint/no-explicit-any
const mk = async (rep: 'repId' | 'rep2Id' = 'repId') => newOrder(c, A, rep);

describe('one order followed through every queue', () => {
  it('moves New → received → preparing → ready → delivered (both checks) → one check → completed, in the right queues at each step', async () => {
    const id = await mk(); const seen: [string, string[]][] = [];
    const step = async (label: string) => { seen.push([label, flags(await row(id))]); };
    await step('submitted');                                          // unregistered New
    expect((await row(id))!.newly_registered).toBe(false);
    await run(c, id, 'register', A.sales_operations); await step('registered');
    expect((await row(id))!.newly_registered).toBe(true);             // newly registered, not yet received by the warehouse
    await run(c, id, 'warehouse_receive', A.warehouse); await step('received');
    expect((await row(id))!.newly_registered).toBe(false);
    await run(c, id, 'start_preparation', A.warehouse); await step('preparing');
    await run(c, id, 'complete_preparation', A.warehouse); await step('prep complete');
    await run(c, id, 'mark_ready', A.warehouse); await step('ready');
    await run(c, id, 'record_handover', A.warehouse); await step('handed over');
    await run(c, id, 'record_delivery', A.warehouse); await step('delivered');
    await run(c, id, 'verify_delivery', A.sales_operations); await step('verified');
    await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 10 } }); await step('completed');
    expect(seen).toEqual([
      ['submitted', ['q_new']], ['registered', ['q_new']], ['received', ['q_pending_preparation']], ['preparing', ['q_preparing']], ['prep complete', ['q_preparing']],
      ['ready', ['q_ready']], ['handed over', ['q_ready']],
      ['delivered', ['q_pending_delivery_confirmation', 'q_pending_payment']],      // both independent checks pending
      ['verified', ['q_pending_payment']], ['completed', []],                        // leaves every queue
    ]);
  });
  it('payment-first order of the checks gives the mirror result', async () => {
    const id = await mk(); for (const [cmd, who] of [['register', A.sales_operations], ['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) await run(c, id, cmd, who);
    await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
    await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 5 } });
    expect(flags(await row(id))).toEqual(['q_pending_delivery_confirmation']);
    await run(c, id, 'reverse_payment', A.finance, { reason: 'wrong amount' });
    expect(flags(await row(id))).toEqual(['q_pending_delivery_confirmation', 'q_pending_payment']);
  });
  it('cancellation during preparation removes the order from every queue and from the counts', async () => {
    const id = await mk(); for (const [cmd, who] of [['register', A.sales_operations], ['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse]] as const) await run(c, id, cmd, who);
    expect(flags(await row(id))).toEqual(['q_preparing']);
    const before = (await asApi(c, 'authenticated', A.administrator, `select total_unique, preparing from public.pending_queue_counts_api`)).rows[0];
    await run(c, id, 'cancel', A.sales_operations, { reason: 'customer withdrew' });
    expect(await row(id)).toBeUndefined();
    const after = (await asApi(c, 'authenticated', A.administrator, `select total_unique, preparing from public.pending_queue_counts_api`)).rows[0];
    expect([after.total_unique, after.preparing]).toEqual([before.total_unique - 1, before.preparing - 1]);
    await run(c, id, 'uncancel', A.administrator, { reason: 'mistake' });
    expect(flags(await row(id))).toEqual(['q_preparing']);          // restored to where it was
  });
  it('a reversed delivery returns the order to Ready for Collection', async () => {
    const id = await mk(); for (const [cmd, who] of [['register', A.sales_operations], ['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) await run(c, id, cmd, who);
    await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
    await run(c, id, 'reverse_delivery', A.administrator, { reason: 'not actually delivered' });
    expect(flags(await row(id))).toEqual(['q_ready']);
  });
});

describe('counts: overall unique total vs overlapping queues', () => {
  it('each order is one row; overlaps are visible and the total is distinct', async () => {
    const both = await mk(); for (const [cmd, who] of [['register', A.sales_operations], ['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) await run(c, both, cmd, who);
    await run(c, both, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
    await run(c, both, 'set_delay_reason', A.sales_operations, { reason: 'customer unreachable' });
    const dup = await c.query(`select count(*)::int n from (select id from public.pending_queue_api group by id having count(*) > 1) x`);
    expect(dup.rows[0].n).toBe(0);                                  // (as owner) no row appears twice
    const cnt = (await asApi(c, 'authenticated', A.administrator, `select * from public.pending_queue_counts_api`)).rows[0];
    const rows = (await asApi(c, 'authenticated', A.administrator, `select * from public.pending_queue_api`)).rows;
    expect(cnt.total_unique).toBe(rows.length);
    expect(cnt.both_checks_pending).toBe(rows.filter((r) => r.q_pending_delivery_confirmation && r.q_pending_payment).length);
    const sum = cnt.new_orders + cnt.pending_preparation + cnt.preparing + cnt.ready_for_collection + cnt.pending_delivery_confirmation + cnt.pending_payment;
    expect(sum).toBeGreaterThan(cnt.total_unique);                  // overlap exists, so a sum of queues would over-count
    expect(flags(await row(both))).toEqual(['q_delayed', 'q_pending_delivery_confirmation', 'q_pending_payment']);   // delayed AND both checks, still one row
    expect(rows.every((r) => !['Completed', 'Cancelled'].includes(r.order_status))).toBe(true);
  });
});

describe('waiting time, delay, warnings', () => {
  it('waiting time counts from the current stage; long waits are flagged after 48 h', async () => {
    const a = await mk(); await run(c, a, 'register', A.sales_operations, { eff: hoursAgo(80) }); await run(c, a, 'warehouse_receive', A.warehouse, { eff: hoursAgo(72) });
    const b = await mk(); await run(c, b, 'register', A.sales_operations, { eff: hoursAgo(3) }); await run(c, b, 'warehouse_receive', A.warehouse, { eff: hoursAgo(2) });
    const ra = (await row(a))!, rb = (await row(b))!;
    expect(Math.abs(Number(ra.waiting_seconds) - 72 * 3600)).toBeLessThan(120); expect(ra.long_wait).toBe(true);
    expect(Math.abs(Number(rb.waiting_seconds) - 2 * 3600)).toBeLessThan(120); expect(rb.long_wait).toBe(false);
    const ordered = (await asApi(c, 'authenticated', A.administrator, `select id from public.pending_queue_api where id = any($1) order by waiting_seconds desc`, [[a, b]])).rows.map((r) => r.id);
    expect(ordered).toEqual([a, b]);                                // waiting-time sorting
  });
  it('the stage clock restarts at each stage', async () => {
    const id = await mk(); await run(c, id, 'register', A.sales_operations, { eff: hoursAgo(100) }); await run(c, id, 'warehouse_receive', A.warehouse, { eff: hoursAgo(90) });
    await run(c, id, 'start_preparation', A.warehouse, { eff: hoursAgo(1) });
    const r = (await row(id))!; expect(Math.abs(Number(r.waiting_seconds) - 3600)).toBeLessThan(120); expect(r.long_wait).toBe(false);
  });
  it('expected collection: overdue and approaching are separate warnings; delivered orders are not overdue', async () => {
    const mkExp = async (exp: string) => { const id = await mk(); await c.query(`update public.orders set expected_collection_at=$2 where id=$1`, [id, exp]); await run(c, id, 'register', A.sales_operations); return id; };
    const od = await mkExp(hoursAgo(5)), ap = await mkExp(new Date(Date.now() + 5 * 3600_000).toISOString()), far = await mkExp(new Date(Date.now() + 100 * 3600_000).toISOString());
    const ro = (await row(od))!, rp = (await row(ap))!, rf = (await row(far))!;
    expect([ro.collection_overdue, ro.collection_approaching, ro.q_delayed]).toEqual([true, false, true]); expect(Math.abs(Number(ro.delay_seconds) - 5 * 3600)).toBeLessThan(120);
    expect([rp.collection_overdue, rp.collection_approaching, rp.q_delayed]).toEqual([false, true, false]); expect(rp.delay_seconds).toBeNull();
    expect([rf.collection_overdue, rf.collection_approaching, rf.q_delayed]).toEqual([false, false, false]);
    for (const [cmd, who] of [['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) await run(c, od, cmd, who);
    await run(c, od, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
    const rd = (await row(od))!; expect([rd.collection_overdue, rd.q_delayed]).toEqual([false, false]);
  });
  it('a recorded delay reason puts the order in Delayed while it stays in its stage queue; delay duration runs from the reason or the due date, whichever is earlier', async () => {
    const id = await mk(); await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse);
    expect(flags(await row(id))).toEqual(['q_pending_preparation']);
    await run(c, id, 'set_delay_reason', A.warehouse, { reason: 'waiting for supplier delivery' });
    const r = (await row(id))!; expect(flags(r)).toEqual(['q_pending_preparation', 'q_delayed']); expect(r.delay_reason).toBe('waiting for supplier delivery'); expect(Number(r.delay_seconds)).toBeLessThan(60);
  });
  it('actual-time entries: stage timestamps and users are logged separately from the recording time', async () => {
    const id = await mk(); await run(c, id, 'register', A.sales_operations, { eff: hoursAgo(10) });
    await run(c, id, 'warehouse_receive', A.warehouse, { eff: hoursAgo(9) });
    const ev = (await c.query(`select event_type, actor_id, effective_at, recorded_at from public.order_stage_events where order_id=$1 and event_type in ('order_registered','warehouse_received') order by seq`, [id])).rows;
    expect(ev.map((e) => e.actor_id)).toEqual([A.sales_operations, A.warehouse]);
    expect(new Date(ev[1].recorded_at).getTime() - new Date(ev[1].effective_at).getTime()).toBeGreaterThan(8.9 * 3600_000);
    const stale = await errCode(run(c, id, 'start_preparation', A.warehouse, { eff: hoursAgo(20) }));
    expect(stale).toBe('SO004');                                   // cannot precede an earlier stage
  });
});

describe('who sees which queue rows', () => {
  it('warehouse sees registered work to receive and its own department, not unregistered submissions; scope differs by role', async () => {
    const unreg = await mk(), reg = await mk(), recv = await mk('rep2Id');
    await run(c, reg, 'register', A.sales_operations); await run(c, recv, 'register', A.sales_operations); await run(c, recv, 'warehouse_receive', A.warehouse);
    expect(await row(unreg, A.warehouse)).toBeUndefined();
    expect((await row(reg, A.warehouse))!.newly_registered).toBe(true);
    expect(flags(await row(recv, A.warehouse))).toEqual(['q_pending_preparation']);
    expect((await row(unreg, A.sales))).toBeDefined(); expect(await row(recv, A.sales)).toBeUndefined(); expect(await row(recv, A.sales2)).toBeDefined();   // sales: own reps only
    expect(await row(unreg, A.finance)).toBeUndefined();            // finance: delivered work only
  });
  it('finance sees only delivered orders; unauthenticated callers are denied', async () => {
    const id = await mk(); for (const [cmd, who] of [['register', A.sales_operations], ['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) await run(c, id, cmd, who);
    expect(await row(id, A.finance)).toBeUndefined();
    await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
    expect(flags(await row(id, A.finance))).toEqual(['q_pending_delivery_confirmation', 'q_pending_payment']);
    for (const v of ['pending_queue_api', 'pending_queue_counts_api', 'order_milestones_api']) expect((await asApi(c, 'anon', null, `select * from public.${v}`)).code).toBe('42501');
    const finRows = (await asApi(c, 'authenticated', A.finance, `select order_status from public.pending_queue_api`)).rows;
    expect(finRows.every((r) => r.order_status === 'Delivered')).toBe(true);
  });
  it('queue views expose no phone, amount or notes columns', async () => {
    const cols = (await c.query(`select column_name from information_schema.columns where table_schema='public' and table_name='pending_queue_api'`)).rows.map((r) => r.column_name);
    for (const banned of ['customer_phone', 'order_amount', 'notes', 'additional_info', 'external_reference']) expect(cols).not.toContain(banned);
  });
  it('milestones view is scoped like orders', async () => {
    const mine = await mk('repId'); const theirs = await mk('rep2Id');
    await run(c, mine, 'register', A.sales_operations); await run(c, theirs, 'register', A.sales_operations);
    const r = await asApi(c, 'authenticated', A.sales, `select order_id, registered_at from public.order_milestones_api where order_id = any($1)`, [[mine, theirs]]);
    expect(r.rows.map((x) => x.order_id)).toEqual([mine]);
  });
});

describe('private copies match the Part 02 views', () => {
  it('app_private.order_milestones returns exactly the rows of public.v_order_milestones', async () => {
    const a = (await c.query(`select * from public.v_order_milestones order by order_id`)).rows, b = (await c.query(`select * from app_private.order_milestones order by order_id`)).rows;
    expect(b.length).toBeGreaterThan(10); expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const ea = (await c.query(`select id from public.v_current_valid_events order by id`)).rows, eb = (await c.query(`select id from app_private.valid_events order by id`)).rows;
    expect(eb).toEqual(ea);
  });
});

describe('UI action availability agrees with the state machine', () => {
  const roles = ['administrator', 'sales_operations', 'sales', 'warehouse', 'finance'] as const;
  const CMDS = ['register', 'warehouse_receive', 'start_preparation', 'complete_preparation', 'mark_ready', 'record_handover', 'record_delivery', 'verify_delivery', 'confirm_payment', 'cancel', 'reassign_department', 'set_delay_reason'] as const;
  const stages: [string, (id: string) => Promise<void>][] = [
    ['new', async () => {}],
    ['registered', async (id) => { await run(c, id, 'register', A.sales_operations); }],
    ['received', async (id) => { await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); }],
    ['preparing', async (id) => { await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse); }],
    ['prep complete', async (id) => { await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse); await run(c, id, 'complete_preparation', A.warehouse); }],
    ['ready', async (id) => { await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse); await run(c, id, 'mark_ready', A.warehouse); }],
    ['handed over', async (id) => { await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse); await run(c, id, 'mark_ready', A.warehouse); await run(c, id, 'record_handover', A.warehouse); }],
    ['delivered', async (id) => { await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse); await run(c, id, 'mark_ready', A.warehouse); await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } }); }],
    ['reassigned to finance', async (id) => { await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'reassign_department', A.sales_operations, { payload: { department_id: FIN } }); }],
  ];
  for (const [name, setup] of stages) {
    it(`stage "${name}": every role × command is accepted by the database exactly when the UI offers it`, async () => {
      const id = await mk('repId'); await setup(id);
      const o = (await c.query(`select o.order_status, o.warehouse_status, o.delivery_status, o.delivery_confirmation_status, o.payment_status, o.registered_at, d.code as responsible_department_code
        from public.orders o left join public.departments d on d.id=o.responsible_department_id where o.id=$1`, [id])).rows[0];
      const m = (await c.query(`select preparation_completed_at, handover_at from public.v_order_milestones where order_id=$1`, [id])).rows[0] ?? {};
      const state: OrderState = { ...o, preparation_completed_at: m.preparation_completed_at ? String(m.preparation_completed_at) : null, handover_at: m.handover_at ? String(m.handover_at) : null };
      for (const role of roles) {
        const offered = new Set(availableActions(state, role).map((a) => a.command));
        for (const cmd of CMDS) {
          const payload = cmd === 'reassign_department' ? { department_id: o.responsible_department_code === 'finance' ? WH : FIN } : cmd === 'confirm_payment' ? { amount: 1 } : {};
          const reason = ['cancel', 'set_delay_reason', 'reassign_department'].includes(cmd) ? 'parity' : null;
          await c.query('begin');                                    // never change the order: each attempt is rolled back
          let accepted = true;
          try { await c.query(`select public.transition_order($1,$2,$3,$4,null,null,$5,$6::jsonb)`, [id, cmd, A[role], key(), reason, JSON.stringify(payload)]); }
          catch { accepted = false; } finally { await c.query('rollback'); }
          expect(accepted, `${name} / ${role} / ${cmd}`).toBe(offered.has(cmd));
        }
      }
    });
  }
});
