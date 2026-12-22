import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, asApi, type Actors } from './helpers';

const DB = 'sales_ops_history_test'; let c: Client; let A: Actors; const deptId = new Map<string, string>();
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const Y = 2024; const t = (d: string, hm: string) => `${Y}-03-${d}T${hm}:00Z`;
interface Ev { type: string; eff: string; rec?: string; dept?: string | null; actor?: string; reason?: string; corrects?: number }
const snap = async (as: string, basis = 'recorded', filters: Row = {}, who = A.administrator, limit = 500) => (await c.query(`select public.history_snapshot($1,$2,$3,$4::jsonb,$5,0) as r`, [who, as, basis, JSON.stringify(filters), limit])).rows[0].r as { total: number; rows: Row[] };
const feed = async (filters: Row = {}, who = A.administrator, limit = 500, offset = 0) => (await c.query(`select public.history_events($1,$2::jsonb,$3,$4) as r`, [who, JSON.stringify(filters), limit, offset])).rows[0].r as { total: number; rows: Row[] };
const num = new Map<string, string>(); const ids = new Map<string, string>();
async function mk(key: string, o: { customer?: string; rep?: 'a' | 'b'; events: Ev[]; created?: string }) {
  const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at) values ($1,'0100 000 0001',$2,$3,'fixture',$4,$5,$5) returning id, order_number`,
    [o.customer ?? `Customer ${key}`, o.rep === 'b' ? A.rep2Id : A.repId, o.created ?? t('01', '08:00'), A.administrator, o.created ?? t('01', '08:00')]); const oid = r.rows[0].id as string; ids.set(key, oid); num.set(key, r.rows[0].order_number); const evIds: string[] = [];
  for (const e of o.events) { const x = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, department_id, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator',$6,$7,$8) returning id`,
    [oid, e.type, e.eff, e.rec ?? e.eff, e.actor ?? A.administrator, e.dept ? deptId.get(e.dept) : null, e.reason ?? 'fixture', e.corrects !== undefined ? evIds[e.corrects] : null]); evIds.push(x.rows[0].id); }
  return oid;
}
beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); for (const x of (await c.query(`select id, code from public.departments`)).rows) deptId.set(x.code, x.id); });
afterAll(async () => { await dropDb(c, DB); });

describe('reconstructing past states from events', () => {
  beforeAll(async () => {
    await mk('rev', { events: [{ type: 'order_registered', eff: t('02', '08:30'), dept: 'sales_operations' }, { type: 'warehouse_received', eff: t('02', '09:00'), dept: 'warehouse' }, { type: 'preparation_started', eff: t('02', '09:30'), dept: 'warehouse' }, { type: 'ready_for_collection', eff: t('02', '09:50'), dept: 'warehouse' },
      { type: 'delivery_recorded', eff: t('02', '10:00'), dept: 'warehouse' }, { type: 'delivery_verified', eff: t('02', '12:00') }, { type: 'payment_confirmed', eff: t('02', '13:00'), actor: A.finance }, { type: 'delivery_verification_reversed', eff: t('02', '15:00'), reason: 'wrong delivery note' }] });
    await mk('corr', { events: [{ type: 'order_registered', eff: t('03', '08:30') }, { type: 'delivery_recorded', eff: t('03', '10:00') }, { type: 'correction_applied', eff: t('03', '20:00'), corrects: 1 }, { type: 'delivery_recorded', eff: t('03', '09:00'), rec: t('03', '20:00') }] });
    await mk('cancel', { events: [{ type: 'order_registered', eff: t('04', '08:30') }, { type: 'order_cancelled', eff: t('04', '11:00') }, { type: 'order_uncancelled', eff: t('04', '14:00') }] });
  });
  const by = (rows: Row[], k: string) => rows.find((x) => x.order_id === ids.get(k))!;
  it('before and after a reversal: the earlier snapshot still shows the confirmed state, the later one the reopened state, and the diff names exactly what changed', async () => {
    const before = by((await snap(t('02', '14:00'))).rows, 'rev'), after = by((await snap(t('02', '16:00'))).rows, 'rev');
    expect([before.status_at, before.verification_at, before.payment_at]).toEqual(['Completed', 'Confirmed', 'Confirmed']); expect([after.status_at, after.verification_at, after.payment_at]).toEqual(['Delivered', 'Pending Confirmation', 'Confirmed']);
    expect(by((await snap(t('02', '14:00'))).rows, 'rev').status_at).toBe('Completed');                                         // asking again later gives the same answer: history does not move
    const d = (await c.query(`select public.history_diff($1,$2,$3,'recorded','{}'::jsonb,50,0) as r`, [A.administrator, t('02', '14:00'), t('02', '16:00')])).rows[0].r as { rows: Row[] }; const row = d.rows.find((x) => x.order_id === ids.get('rev'))!;
    expect([row.status_before, row.status_after, row.verification_before, row.verification_after, row.payment_before, row.payment_after]).toEqual(['Completed', 'Delivered', 'Confirmed', 'Pending Confirmation', 'Confirmed', 'Confirmed']);
  });
  it('each step of the chain is visible in the snapshot taken just after it, with its own timestamp', async () => {
    for (const [at, status] of [[t('02', '08:45'), 'Registered'], [t('02', '09:10'), 'Pending Preparation'], [t('02', '09:40'), 'Preparing'], [t('02', '09:55'), 'Ready for Collection'], [t('02', '10:30'), 'Delivered'], [t('02', '12:30'), 'Delivered'], [t('02', '13:30'), 'Completed']] as const) expect(by((await snap(at)).rows, 'rev').status_at, at).toBe(status);
    const s = by((await snap(t('02', '13:30'))).rows, 'rev'); expect([s.registered_at, s.wh_received_at, s.prep_start_at, s.ready_at, s.delivered_at, s.verified_at, s.paid_at].map((x: string) => new Date(x).toISOString())).toEqual(['08:30', '09:00', '09:30', '09:50', '10:00', '12:00', '13:00'].map((h) => `${Y}-03-02T${h}:00.000Z`));
    expect(by((await snap(t('02', '08:00'))).rows, 'rev').status_at).toBe('New');   // created on 1 March, nothing registered yet
  });
  it('an order does not exist in a snapshot taken before it was created', async () => { expect((await snap(t('01', '07:00'))).rows.find((x) => x.order_id === ids.get('rev'))).toBeUndefined(); expect((await snap(t('01', '09:00'))).rows.find((x) => x.order_id === ids.get('rev'))?.status_at).toBe('New'); });
  it('corrections: “as known then” keeps the original until the correction was recorded; “as corrected” applies it to the past', async () => {
    const rec = async (at: string) => by((await snap(at, 'recorded')).rows, 'corr').delivered_at, cor = async (at: string) => by((await snap(at, 'corrected')).rows, 'corr').delivered_at; const iso = (x: string | null) => (x ? new Date(x).toISOString() : null);
    expect(iso(await rec(t('03', '12:00')))).toBe(`${Y}-03-03T10:00:00.000Z`);        // before the correction was recorded: the original delivery time
    expect(iso(await cor(t('03', '12:00')))).toBe(`${Y}-03-03T09:00:00.000Z`);        // today's understanding of the same moment: the corrected time
    expect(iso(await rec(t('03', '21:00')))).toBe(`${Y}-03-03T09:00:00.000Z`); expect(iso(await cor(t('03', '21:00')))).toBe(`${Y}-03-03T09:00:00.000Z`);   // once recorded, both agree
    expect(by((await snap(t('03', '09:30'), 'recorded')).rows, 'corr').status_at).toBe('Registered'); expect(by((await snap(t('03', '09:30'), 'corrected')).rows, 'corr').status_at).toBe('Delivered');   // delivered at 09:00 per the correction: known only later
  });
  it('cancellation and un-cancellation are reconstructed', async () => { for (const [at, s] of [[t('04', '10:00'), 'Registered'], [t('04', '12:00'), 'Cancelled'], [t('04', '15:00'), 'Registered']] as const) expect(by((await snap(at)).rows, 'cancel').status_at, at).toBe(s); });
  it('the original events are never altered: the log still holds the original, the correction and the replacement', async () => {
    expect((await c.query(`select event_type, count(*)::int n from public.order_stage_events where order_id = $1 group by 1 order by 1`, [ids.get('corr')])).rows).toEqual([{ event_type: 'correction_applied', n: 1 }, { event_type: 'delivery_recorded', n: 2 }, { event_type: 'order_registered', n: 1 }]);
  });
  it('filters on the snapshot: status, verification, payment, order id, customer, department at that moment', async () => {
    const s = await snap(t('02', '16:00'), 'recorded', { status: 'Delivered' }); expect(s.rows.map((x) => x.order_id)).toContain(ids.get('rev')); expect(s.rows.every((x) => x.status_at === 'Delivered')).toBe(true);
    expect((await snap(t('02', '16:00'), 'recorded', { verification: 'Pending Confirmation', payment: 'Confirmed' })).rows.map((x) => x.order_id)).toEqual([ids.get('rev')]);
    expect((await snap(t('02', '16:00'), 'recorded', { order: num.get('rev')!.slice(-4) })).rows.map((x) => x.order_id)).toContain(ids.get('rev')); expect((await snap(t('02', '16:00'), 'recorded', { customer: 'customer rev' })).rows.map((x) => x.order_id)).toEqual([ids.get('rev')]);
    expect(by((await snap(t('02', '10:30'))).rows, 'rev').dept_code).toBe('warehouse'); expect(by((await snap(t('02', '08:45'))).rows, 'rev').dept_code).toBe('sales_operations');       // the department AT that moment
  });
  it('invalid input is rejected', async () => {
    await expect(c.query(`select public.history_snapshot($1,$2,'nonsense')`, [A.administrator, t('02', '10:00')])).rejects.toMatchObject({ code: 'SO004' }); await expect(c.query(`select public.history_diff($1,$2,$3)`, [A.administrator, t('02', '16:00'), t('02', '14:00')])).rejects.toMatchObject({ code: 'SO004' });
    await expect(c.query(`select public.history_snapshot($1,$2,'recorded','{}'::jsonb,0,0)`, [A.administrator, t('02', '10:00')])).rejects.toMatchObject({ code: 'SO004' });
  });
});

describe('the event feed and its filters', () => {
  beforeAll(async () => {
    await mk('f1', { customer: 'Zeta Trading', rep: 'a', created: t('10', '08:00'), events: [{ type: 'order_registered', eff: t('10', '08:30'), dept: 'sales_operations', actor: A.sales_operations }, { type: 'warehouse_received', eff: t('10', '09:00'), dept: 'warehouse', actor: A.warehouse }, { type: 'delivery_recorded', eff: t('10', '12:00'), dept: 'warehouse', actor: A.warehouse }, { type: 'payment_confirmed', eff: t('10', '15:00'), dept: 'finance', actor: A.finance }] });
    await mk('f2', { customer: 'Omega Stores', rep: 'b', created: t('11', '08:00'), events: [{ type: 'order_registered', eff: t('11', '08:30'), dept: 'sales_operations', actor: A.sales_operations }, { type: 'order_cancelled', eff: t('11', '10:00'), dept: 'sales_operations', actor: A.sales_operations, reason: 'customer withdrew' }] });
  });
  const ofKeys = (rows: Row[]) => [...new Set(rows.map((r) => r.order_number))];
  it('every filter narrows to exactly the matching events', async () => {
    const mine = (rows: Row[]) => rows.filter((r) => [num.get('f1'), num.get('f2')].includes(r.order_number)); const types = (rows: Row[]) => mine(rows).map((r) => r.event_type).sort();
    expect((await feed({ order: 'ZZZ' })).total).toBe(0); expect(ofKeys((await feed({ customer: 'zeta' })).rows)).toEqual([num.get('f1')]); expect((await feed({ customer: 'zeta' })).total).toBe(4); expect(ofKeys((await feed({ rep: A.rep2Id })).rows)).toEqual([num.get('f2')]);
    const wh = await feed({ dept: 'warehouse' }); expect(wh.rows.every((r) => r.dept_code === 'warehouse')).toBe(true); expect(types(wh.rows)).toEqual(['delivery_recorded', 'warehouse_received']);
    const fin = await feed({ user: A.finance }); expect(fin.rows.every((r) => r.actor_id === A.finance)).toBe(true); expect(types(fin.rows)).toEqual(['payment_confirmed']);
    expect((await feed({ from: t('10', '00:00'), to: t('11', '00:00') })).total).toBe(4); expect((await feed({ from: t('10', '09:00'), to: t('10', '12:00') })).rows.map((r) => r.event_type)).toEqual(['warehouse_received']);   // [from, to): the 12:00 event is excluded
    expect(types((await feed({ kind: 'payment' })).rows)).toEqual(['payment_confirmed']); expect((await feed({ kind: 'payment' })).rows.every((r) => ['payment_confirmed', 'payment_reversed'].includes(r.event_type))).toBe(true);
    expect((await feed({ kind: 'cancellations', customer: 'omega' })).rows.map((r) => r.event_type)).toEqual(['order_cancelled']); expect([...new Set((await feed({ kind: 'verification' })).rows.map((r) => r.event_type))].sort()).toEqual(['delivery_verification_reversed', 'delivery_verified']);
    expect((await feed({ kind: 'corrections' })).rows.every((r) => r.event_type === 'correction_applied')).toBe(true); expect((await feed({ kind: 'corrections' })).total).toBe(1);
    const named = await feed({ user: 'finance' }); expect(named.rows.every((r) => /finance/i.test(r.actor_name ?? ''))).toBe(true); expect(named.total).toBeGreaterThan(0);
    expect(ofKeys((await feed({ order: num.get('f2')!.slice(-3) })).rows)).toContain(num.get('f2'));                                    // partial order number
  });
  it('rows carry who and when, in newest-first order with stable paging that never repeats or skips', async () => {
    const all = await feed({}, A.administrator, 500); const seen = new Set<string>(); const paged: Row[] = []; for (let off = 0; off < all.total; off += 7) paged.push(...(await feed({}, A.administrator, 7, off)).rows);
    expect(paged.map((r) => r.id)).toEqual(all.rows.map((r) => r.id)); expect(new Set(paged.map((r) => r.id)).size).toBe(all.total); void seen;
    const times = all.rows.map((r) => Date.parse(r.effective_at)); expect(times).toEqual([...times].sort((a, b) => b - a)); const pay = all.rows.find((r) => r.event_type === 'payment_confirmed' && r.order_number === num.get('f1'))!; expect([pay.actor_name, pay.actor_role, pay.dept_name].every(Boolean)).toBe(true); expect(pay.recorded_at).toBeTruthy();
  });
  it('scope and masks: Sales sees only its own representative’s events; warehouse never receives old/new values; reasons stay visible', async () => {
    const s1 = await feed({}, A.sales), s2 = await feed({}, A.sales2), staff = await feed({}); expect(s1.total + s2.total).toBe(staff.total); expect(ofKeys(s2.rows)).toEqual([num.get('f2')]);
    await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, previous_values, new_values, reason) values ($1,'order_edited',$2,$2,$3,'administrator','{"customer_name":"Old"}'::jsonb,'{"customer_name":"Zeta Trading"}'::jsonb,'typo')`, [ids.get('f1'), t('12', '09:00'), A.administrator]);
    const wh = await feed({}, A.warehouse); for (const r of wh.rows) { expect(r.previous_values).toBeNull(); expect(r.new_values).toBeNull(); }
    expect((await feed({ customer: 'omega' }, A.sales2)).rows.find((r) => r.event_type === 'order_cancelled')!.reason).toBe('customer withdrew'); expect((await feed({}, A.administrator)).rows.some((r) => r.new_values !== null)).toBe(true);
  });
  it('user activity is administrator-only; unknown users and API roles are refused', async () => {
    await c.query(`insert into public.activity_logs (actor_id, action, entity, detail) values ($1,'export_generated','orders','{}'::jsonb)`, [A.sales_operations]);
    const adm = (await c.query(`select public.history_activity($1,'{}'::jsonb,50,0) as r`, [A.administrator])).rows[0].r; expect(adm.visible).toBe(true); expect(adm.rows.some((r: Row) => r.action === 'export_generated' && r.actor_name)).toBe(true);
    for (const who of [A.sales_operations, A.sales, A.warehouse, A.finance]) { const x = (await c.query(`select public.history_activity($1,'{}'::jsonb,50,0) as r`, [who])).rows[0].r; expect(x).toEqual({ visible: false, total: 0, rows: [] }); }
    await expect(c.query(`select public.history_events('00000000-0000-4000-8000-000000000000','{}'::jsonb)`)).rejects.toMatchObject({ code: 'SO003' });
    for (const fn of [`public.history_events('${A.administrator}')`, `public.history_snapshot('${A.administrator}', now())`, `public.history_activity('${A.administrator}')`, `public.kpi_export_orders('${A.administrator}', now(), now() + interval '1 day', '{}'::jsonb, 'asof', '[]'::jsonb)`]) { expect((await asApi(c, 'authenticated', A.administrator, `select ${fn}`)).code).toBe('42501'); expect((await asApi(c, 'anon', null, `select ${fn}`)).code).toBe('42501'); }
  });
});

describe('historical search persists as an order moves through its life (real workflow)', () => {
  it('found by order number and customer at every stage; the current-status filter follows the order; every new event appears', async () => {
    const id = await newOrder(c, A, 'repId'); const number = (await c.query(`select order_number from public.orders where id=$1`, [id])).rows[0].order_number as string; await c.query(`update public.orders set customer_name = 'Persist Co' where id = $1`, [id]);
    const found = async (f: Row) => (await feed({ order: number, ...f })).rows.length; expect(await found({})).toBe(0); expect((await snap(new Date(Date.now() + 86400000).toISOString(), 'recorded', { order: number })).rows.length).toBe(1);    // no event yet, but the order exists in every snapshot after it was created
    let prev = 0; for (const [cmd, who] of [['register', A.sales_operations], ['warehouse_receive', A.warehouse], ['start_preparation', A.warehouse], ['mark_ready', A.warehouse]] as const) { await run(c, id, cmd, who); const n = await found({}); expect(n, cmd).toBeGreaterThan(prev); prev = n; expect((await feed({ customer: 'persist co' })).rows.length, `${cmd} by customer`).toBe(n); }
    await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } }); const st = (await c.query(`select order_status from public.orders where id=$1`, [id])).rows[0].order_status as string; prev = await found({}); expect((await feed({ customer: 'persist co', status: st })).rows.length).toBe(prev);
    expect(await found({ status: 'New' })).toBe(0);                                                                                     // the status filter reflects the CURRENT state, so it no longer matches…
    expect(await found({})).toBeGreaterThanOrEqual(prev);                                                                               // …but the order is still found by number, with all its events
    await run(c, id, 'verify_delivery', A.sales_operations); await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 10, currency: 'EGP' } }); await run(c, id, 'reverse_verification', A.sales_operations, { reason: 'check again' });
    const types = (await feed({ order: number })).rows.map((r) => r.event_type); for (const t2 of ['delivery_verified', 'payment_confirmed', 'delivery_verification_reversed']) expect(types, t2).toContain(t2);
    expect((await feed({ order: number, kind: 'verification' })).rows.map((r) => r.event_type).sort()).toEqual(['delivery_verification_reversed', 'delivery_verified']);
    expect((await feed({ order: number, payment: 'Confirmed', verification: 'Pending Confirmation' })).rows.length).toBe(types.length);   // payment confirmed and verification reopened: both current-state filters match the whole history of this order
  });
});

describe('report order listings', () => {
  it('list the contributing orders per section, once each, gated like the figures, with a truncation flag', async () => {
    const R = { from: t('01', '00:00'), to: `${Y}-04-01T00:00:00Z` }; const specs = JSON.stringify([{ section: 'registered_any', metric: 'ops', segment: 'in_warehouse' }, { section: 'dlv', metric: 'delivered', segment: 'orders' }, { section: 'money', metric: 'fin_receipt', segment: 'recorded' }]);
    const x = (await c.query(`select public.kpi_export_orders($1,$2,$3,'{}'::jsonb,'asof',$4::jsonb,50000) as r`, [A.administrator, R.from, R.to, specs])).rows[0].r as { total: number; truncated: boolean; rows: Row[] };
    const dl = (await c.query(`select public.kpi_drilldown($1,'delivered','orders',$2,$3,'{}'::jsonb,'asof',500,0) as r`, [A.administrator, R.from, R.to])).rows[0].r; expect(x.rows.filter((r) => r.section === 'dlv').map((r) => r.order_id).sort()).toEqual(dl.rows.map((r: Row) => r.order_id).sort());
    for (const sec of ['dlv', 'registered_any']) { const idsS = x.rows.filter((r) => r.section === sec).map((r) => r.order_id); expect(new Set(idsS).size).toBe(idsS.length); }
    const small = (await c.query(`select public.kpi_export_orders($1,$2,$3,'{}'::jsonb,'asof',$4::jsonb,1) as r`, [A.administrator, R.from, R.to, specs])).rows[0].r; expect(small.truncated).toBe(x.total > 1); expect(small.rows.length).toBe(1);
    const sales = (await c.query(`select public.kpi_export_orders($1,$2,$3,'{}'::jsonb,'asof',$4::jsonb,50000) as r`, [A.sales, R.from, R.to, specs])).rows[0].r; expect(sales.rows.filter((r: Row) => r.section === 'money')).toEqual([]);
    await expect(c.query(`select public.kpi_export_orders($1,$2,$3,'{}'::jsonb,'asof','[]'::jsonb)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
  });
});
