import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { canEditOrder } from '../../src/domain/edit-rules';
import { createDb, dropDb, applyMigrations, seedActors, run, errCode, asApi, connect, key, type Actors } from './helpers';

const DB = 'sales_ops_orders_test';
let c: Client; let A: Actors;
const PAST = '2026-06-01T09:00:00Z';
type Args = Record<string, unknown>;

/** Calls public.create_order with named arguments so tests read like the form. */
async function create(client: Client, actor: string, over: Args = {}) {
  const a: Args = { actor, idempotency_key: key() + '-pad', rep: A.repId, customer_name: 'Mona Ali', customer_phone: '0100 123 4567', received_at: PAST, description: 'Kitchen unit', ...over };
  const keys = Object.keys(a); const r = await client.query(`select public.create_order(${keys.map((k, i) => `p_${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => (k === 'additional_info' ? JSON.stringify(a[k]) : a[k])) as never[]);
  return r.rows[0].r as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
async function update(client: Client, id: string, actor: string, version: number | null, changes: object, extra: Args = {}) {
  const r = await client.query(`select public.update_order($1,$2,$3,$4::jsonb,$5,$6,$7) as r`, [id, actor, version, JSON.stringify(changes), extra.reason ?? null, extra.override ?? false, extra.override_reason ?? null]);
  return r.rows[0].r as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const count = async () => (await c.query(`select count(*)::int n from public.orders`)).rows[0].n as number;
const events = async (id: string) => (await c.query(`select event_type, previous_values, new_values, reason, actor_id from public.order_stage_events where order_id=$1 order by seq`, [id])).rows;
const get = async (id: string) => (await c.query(`select * from public.orders where id=$1`, [id])).rows[0];

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('Sales submission and Sales Operations registration', () => {
  it('Sales submits an order for their own rep: automatic id, creator, time, state New, nothing registered', async () => {
    const r = await create(c, A.sales);
    expect(r).toMatchObject({ created: true, replayed: false, registered: false, duplicate: null });
    expect(r.order_number).toMatch(/^SO-\d{7}$/);
    const o = await get(r.order_id);
    expect(o).toMatchObject({ order_status: 'New', warehouse_status: null, delivery_status: 'Not Delivered', delivery_confirmation_status: 'Pending Confirmation', payment_status: 'Pending', source: 'sales_submission', created_by: A.sales, registered_at: null, responsible_department_id: null });
    expect(Math.abs(Date.now() - new Date(o.created_at).getTime())).toBeLessThan(60_000);
    expect((await events(r.order_id)).map((e) => e.event_type)).toEqual(['order_submitted']);
  });
  it('order numbers are unique and increasing', async () => {
    const n: string[] = [];
    for (let i = 0; i < 4; i++) n.push((await create(c, A.sales_operations, { customer_name: `Seq ${i}`, description: `seq item ${i}` })).order_number);
    expect(new Set(n).size).toBe(4); expect([...n].sort()).toEqual(n);
  });
  it('Sales Operations creates and registers in one step', async () => {
    const r = await create(c, A.sales_operations, { customer_name: 'Reg Customer', register: true });
    expect(r).toMatchObject({ created: true, registered: true });
    expect((await events(r.order_id)).map((e) => e.event_type)).toEqual(['order_created', 'order_registered']);
    expect((await get(r.order_id)).source).toBe('manual');
  });
  it('registration of a Sales submission later goes through the state machine', async () => {
    const r = await create(c, A.sales, { customer_name: 'Later Reg', description: 'later reg' });
    expect((await run(c, r.order_id, 'register', A.sales_operations)).command).toBe('register');
    expect((await get(r.order_id)).registered_at).not.toBeNull();
  });
  it('Sales may not register, may not submit for another rep, warehouse/finance/unknown actors may not create', async () => {
    const before = await count();
    expect(await errCode(create(c, A.sales, { register: true, customer_name: 'X1' }))).toBe('SO003');
    expect(await errCode(create(c, A.sales, { rep: A.rep2Id, customer_name: 'X2' }))).toBe('SO003');
    expect(await errCode(create(c, A.warehouse, { customer_name: 'X3' }))).toBe('SO003');
    expect(await errCode(create(c, A.finance, { customer_name: 'X4' }))).toBe('SO003');
    expect(await errCode(create(c, '00000000-0000-4000-8000-000000000000', { customer_name: 'X5' }))).toBe('SO003');
    expect(await count()).toBe(before);
  });
  it('amount is optional: unknown stays NULL (never 0), zero is allowed and kept', async () => {
    const a = await create(c, A.sales_operations, { customer_name: 'Amt A', description: 'amt a' });
    const b = await create(c, A.sales_operations, { customer_name: 'Amt B', description: 'amt b', amount: 0 });
    expect((await get(a.order_id)).order_amount).toBeNull(); expect(Number((await get(b.order_id)).order_amount)).toBe(0);
  });
});

describe('server-side validation rejects bad input and creates nothing', () => {
  const bad: [string, Args][] = [
    ['blank customer name', { customer_name: '   ' }], ['phone with letters', { customer_phone: 'call me' }], ['phone too short', { customer_phone: '123' }],
    ['blank description', { description: ' ' }], ['received date in the future', { received_at: new Date(Date.now() + 864e5).toISOString() }],
    ['received date before 2000', { received_at: '1999-12-31T00:00:00Z' }], ['expected before received', { expected_collection_at: '2026-05-31T00:00:00Z' }],
    ['negative amount', { amount: -1 }], ['external source without reference', { external_source: 'erp' }], ['unknown representative', { rep: '00000000-0000-4000-8000-000000000001' }],
    ['additional info is not an object', { additional_info: [1, 2] }], ['missing idempotency key', { idempotency_key: '' }],
  ];
  it.each(bad)('%s', async (_n, over) => {
    const before = await count();
    expect(await errCode(create(c, A.sales_operations, { customer_name: 'Valid Name', description: 'valid ' + _n, ...over }))).toBe('SO004');
    expect(await count()).toBe(before);
  });
});

describe('protected fields cannot be set', () => {
  it('create_order has no status parameters', async () => {
    expect(await errCode(c.query(`select public.create_order(p_actor => $1, p_idempotency_key => 'abcdefgh1', p_rep => $2, p_customer_name => 'a', p_customer_phone => '0100 000 0001', p_received_at => now(), p_description => 'x', p_order_status => 'Completed')`, [A.sales, A.repId]))).toBe('42883');
  });
  it.each(['order_status', 'warehouse_status', 'delivery_status', 'delivery_confirmation_status', 'payment_status', 'registered_at', 'created_by', 'row_version', 'order_number', 'external_reference'])('update_order rejects %s', async (f) => {
    const r = await create(c, A.sales_operations, { customer_name: 'Prot ' + f, description: 'prot ' + f });
    const before = await get(r.order_id);
    expect(await errCode(update(c, r.order_id, A.administrator, before.row_version, { [f]: 'x' }))).toBe('SO004');
    expect(await get(r.order_id)).toEqual(before);
  });
});

describe('duplicates: confirmed vs suspected', () => {
  it('confirmed: same external reference is never created, even with override; unique index also holds', async () => {
    const first = await create(c, A.sales_operations, { customer_name: 'Ext One', description: 'ext one', external_source: 'erp', external_reference: 'E-1' });
    const before = await count();
    const dup = await create(c, A.sales_operations, { customer_name: 'Someone Else', description: 'other', external_source: 'erp', external_reference: 'E-1', override_duplicate: true, override_reason: 'try' });
    expect(dup).toMatchObject({ created: false, duplicate: 'confirmed' }); expect(dup.matches[0].order_number).toBe(first.order_number);
    expect(await count()).toBe(before);
    expect(await errCode(c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, external_source, external_reference)
      values ('d','0100 999 9999',$1,'2026-01-01','d',$2,'erp','E-1')`, [A.repId, A.administrator]))).toBe('23505');
  });
  it('suspected: same phone/name/day/description (case, spacing and phone format ignored) is blocked and names the match', async () => {
    const first = await create(c, A.sales_operations, { customer_name: 'Dina Hassan', customer_phone: '+20 100 555 0101', description: 'Oak table 120cm' });
    const before = await count();
    const dup = await create(c, A.sales_operations, { customer_name: '  dina   HASSAN ', customer_phone: '201005550101', description: 'oak TABLE  120cm', received_at: '2026-06-01T18:30:00Z' });
    expect(dup).toMatchObject({ created: false, duplicate: 'suspected', visible_matches: 1, total_matches: 1 }); expect(dup.matches[0].order_number).toBe(first.order_number);
    expect(await count()).toBe(before);
  });
  it('different day or description is not a duplicate; a cancelled original does not block', async () => {
    await create(c, A.sales_operations, { customer_name: 'Omar Said', customer_phone: '0100 777 0001', description: 'Sofa' });
    expect((await create(c, A.sales_operations, { customer_name: 'Omar Said', customer_phone: '0100 777 0001', description: 'Sofa', received_at: '2026-06-02T09:00:00Z' })).created).toBe(true);
    expect((await create(c, A.sales_operations, { customer_name: 'Omar Said', customer_phone: '0100 777 0001', description: 'Sofa and chair' })).created).toBe(true);
    const x = await create(c, A.sales_operations, { customer_name: 'Cancel Me', description: 'cancelled item' });
    await run(c, x.order_id, 'cancel', A.administrator, { reason: 'test' });
    expect((await create(c, A.sales_operations, { customer_name: 'Cancel Me', description: 'cancelled item' })).created).toBe(true);
  });
  it('override needs a reason, then creates and records the match', async () => {
    const first = await create(c, A.sales_operations, { customer_name: 'Layla Nour', description: 'Wardrobe' });
    expect(await errCode(create(c, A.sales_operations, { customer_name: 'Layla Nour', description: 'Wardrobe', override_duplicate: true }))).toBe('SO004');
    const r = await create(c, A.sales_operations, { customer_name: 'Layla Nour', description: 'Wardrobe', override_duplicate: true, override_reason: 'Second identical wardrobe confirmed by phone' });
    expect(r).toMatchObject({ created: true, duplicate: 'overridden' });
    const ev = (await events(r.order_id)).find((e) => e.event_type === 'duplicate_overridden')!;
    expect(ev.reason).toMatch(/confirmed by phone/); expect(JSON.stringify(ev.new_values)).toContain(first.order_number);
  });
  it('cross-owner: a Sales user is told a match exists but is not given another owner’s order number', async () => {
    const mine = await create(c, A.sales, { customer_name: 'Shared Customer', customer_phone: '0100 888 0001', description: 'Shared item' });
    const r = await create(c, A.sales2, { rep: A.rep2Id, customer_name: 'Shared Customer', customer_phone: '0100 888 0001', description: 'Shared item' });
    expect(r).toMatchObject({ created: false, duplicate: 'suspected', visible_matches: 0, total_matches: 1, matches: [] });
    expect(JSON.stringify(r)).not.toContain(mine.order_number);
  });
  it('blocked attempts are audited', async () => {
    const n = (await c.query(`select count(*)::int n from public.activity_logs where action in ('duplicate_suspected_blocked','duplicate_confirmed_blocked')`)).rows[0].n;
    expect(n).toBeGreaterThanOrEqual(3);
  });
});

describe('idempotency and concurrent submissions', () => {
  it('the same key twice returns the same order, creates one row and one creation event', async () => {
    const k = key() + '-same'; const before = await count();
    const a = await create(c, A.sales, { idempotency_key: k, customer_name: 'Idem', description: 'idem' });
    const b = await create(c, A.sales, { idempotency_key: k, customer_name: 'Idem', description: 'idem' });
    expect(b).toMatchObject({ created: true, replayed: true, order_id: a.order_id });
    expect(await count()).toBe(before + 1); expect((await events(a.order_id)).length).toBe(1);
    expect(await errCode(create(c, A.sales_operations, { idempotency_key: k }))).toBe('SO005');
  });
  it('two connections, same key at the same time: exactly one order (5 rounds)', async () => {
    const c2 = await connect(DB);
    try {
      for (let i = 0; i < 5; i++) {
        const k = key() + '-race'; const over = { idempotency_key: k, customer_name: `Race Key ${i}`, description: `race key ${i}` };
        const [x, y] = await Promise.all([create(c, A.sales, over), create(c2, A.sales, over)]);
        expect(x.order_id).toBe(y.order_id);
        expect((await c.query(`select count(*)::int n from public.orders where customer_name=$1`, [over.customer_name])).rows[0].n).toBe(1);
      }
    } finally { await c2.end(); }
  });
  it('two connections, different keys, same customer/day/description: exactly one created, the other flagged suspected (5 rounds)', async () => {
    const c2 = await connect(DB);
    try {
      for (let i = 0; i < 5; i++) {
        const over = { customer_name: `Race Fp ${i}`, description: `race fp ${i}`, customer_phone: `0100 66${i} 0000` };
        const [x, y] = await Promise.all([create(c, A.sales_operations, over), create(c2, A.sales_operations, over)]);
        expect([x.created, y.created].sort()).toEqual([false, true]);
        expect([x.duplicate, y.duplicate].filter(Boolean)).toEqual(['suspected']);
        expect((await c.query(`select count(*)::int n from public.orders where customer_name=$1`, [over.customer_name])).rows[0].n).toBe(1);
      }
    } finally { await c2.end(); }
  });
  it('two connections, same external reference, different customers: one created, one confirmed duplicate, never a raw error (5 rounds)', async () => {
    const c2 = await connect(DB);
    try {
      for (let i = 0; i < 5; i++) {
        const ref = { external_source: 'erp', external_reference: `RACE-${i}` };
        const [x, y] = await Promise.all([create(c, A.sales_operations, { ...ref, customer_name: `Ref A ${i}`, description: 'a' }), create(c2, A.sales_operations, { ...ref, customer_name: `Ref B ${i}`, description: 'b' })]);
        expect([x.created, y.created].sort()).toEqual([false, true]); expect([x.duplicate, y.duplicate].filter(Boolean)).toEqual(['confirmed']);
      }
    } finally { await c2.end(); }
  });
});

describe('editing', () => {
  it('records previous/new values of only what changed, bumps the version, and a no-op writes nothing', async () => {
    const r = await create(c, A.sales_operations, { customer_name: 'Edit Me', description: 'edit me', notes: 'first' });
    const o1 = await get(r.order_id);
    const e = await update(c, r.order_id, A.sales_operations, o1.row_version, { customer_name: 'Edit Me Too', notes: 'first', expected_collection_at: '2026-07-01T10:00:00Z' }, { reason: 'customer called' });
    expect(e).toMatchObject({ changed: true, row_version: o1.row_version + 1 });
    const ev = (await events(r.order_id)).at(-1)!;
    expect(ev.event_type).toBe('order_edited'); expect(Object.keys(ev.new_values).sort()).toEqual(['customer_name', 'expected_collection_at']); expect(ev.previous_values.customer_name).toBe('Edit Me'); expect(ev.reason).toBe('customer called');
    const o2 = await get(r.order_id); const total = (await events(r.order_id)).length;
    const noop = await update(c, r.order_id, A.sales_operations, o2.row_version, { customer_name: 'Edit Me Too' });
    expect(noop.changed).toBe(false); expect((await get(r.order_id)).row_version).toBe(o2.row_version); expect((await events(r.order_id)).length).toBe(total);
  });
  it('stale version is rejected (lost update prevented)', async () => {
    const r = await create(c, A.sales_operations, { customer_name: 'Stale', description: 'stale' });
    const v = (await get(r.order_id)).row_version;
    await update(c, r.order_id, A.sales_operations, v, { notes: 'writer one' });
    expect(await errCode(update(c, r.order_id, A.administrator, v, { notes: 'writer two' }))).toBe('SO002');
    expect((await get(r.order_id)).notes).toBe('writer one');
  });
  it('invalid dates and amounts in an edit are rejected and change nothing', async () => {
    const r = await create(c, A.sales_operations, { customer_name: 'Date Edit', description: 'date edit' }); const o = await get(r.order_id);
    for (const ch of [{ order_received_at: new Date(Date.now() + 864e5).toISOString() }, { expected_collection_at: '2026-05-01T00:00:00Z' }, { order_amount: -5 }, { customer_name: '' }])
      expect(await errCode(update(c, r.order_id, A.administrator, o.row_version, ch))).toBe('SO004');
    expect(await get(r.order_id)).toEqual(o);
  });
  it('Sales: own unregistered order only; not another rep’s; not after registration; cannot reassign the rep', async () => {
    const mine = await create(c, A.sales, { customer_name: 'Sales Own', description: 'sales own' });
    const theirs = await create(c, A.sales2, { rep: A.rep2Id, customer_name: 'Sales Other', description: 'sales other' });
    const v = (await get(mine.order_id)).row_version;
    expect((await update(c, mine.order_id, A.sales, v, { notes: 'mine' })).changed).toBe(true);
    expect(await errCode(update(c, theirs.order_id, A.sales, 1, { notes: 'not mine' }))).toBe('SO003');
    expect(await errCode(update(c, mine.order_id, A.sales, v + 1, { sales_representative_id: A.rep2Id }))).toBe('SO003');
    await run(c, mine.order_id, 'register', A.sales_operations);
    expect(await errCode(update(c, mine.order_id, A.sales, (await get(mine.order_id)).row_version, { notes: 'after registration' }))).toBe('SO003');
  });
  it('warehouse and finance cannot edit', async () => {
    const r = await create(c, A.sales_operations, { customer_name: 'No Edit', description: 'no edit' });
    for (const who of [A.warehouse, A.finance]) expect(await errCode(update(c, r.order_id, who, 1, { notes: 'x' }))).toBe('SO003');
  });
  it('representative reassignment by Sales Operations is its own event', async () => {
    const r = await create(c, A.sales_operations, { customer_name: 'Reassign', description: 'reassign' });
    const v = (await get(r.order_id)).row_version;
    expect(await errCode(update(c, r.order_id, A.sales_operations, v, { sales_representative_id: A.rep2Id }))).toBe('SO004');   // reason required
    await update(c, r.order_id, A.sales_operations, v, { sales_representative_id: A.rep2Id }, { reason: 'account moved to Rep Two' });
    const last = (await events(r.order_id)).at(-1)!;
    expect(last.event_type).toBe('rep_reassigned'); expect(last.reason).toBe('account moved to Rep Two');
  });
  it('completed orders are preserved: only an administrator with a reason may change them', async () => {
    const r = await create(c, A.sales_operations, { customer_name: 'Done Order', description: 'done order', register: true });
    await run(c, r.order_id, 'warehouse_receive', A.warehouse); await run(c, r.order_id, 'start_preparation', A.warehouse); await run(c, r.order_id, 'mark_ready', A.warehouse);
    await run(c, r.order_id, 'record_delivery', A.warehouse, { payload: { with_handover: true } }); await run(c, r.order_id, 'verify_delivery', A.sales_operations); await run(c, r.order_id, 'confirm_payment', A.finance, { payload: { amount: 10 } });
    const v = (await get(r.order_id)).row_version; expect((await get(r.order_id)).order_status).toBe('Completed');
    expect(await errCode(update(c, r.order_id, A.sales_operations, v, { notes: 'x' }))).toBe('SO003');
    expect(await errCode(update(c, r.order_id, A.administrator, v, { notes: 'x' }))).toBe('SO004');
    expect((await update(c, r.order_id, A.administrator, v, { notes: 'typo fix' }, { reason: 'typo' })).changed).toBe(true);
    const o = await get(r.order_id); expect(o.order_status).toBe('Completed');
  });
  it('an edit that would create a suspected duplicate is blocked unless overridden with a reason', async () => {
    await create(c, A.sales_operations, { customer_name: 'Twin A', customer_phone: '0100 444 0001', description: 'twin item' });
    const b = await create(c, A.sales_operations, { customer_name: 'Twin B', customer_phone: '0100 444 0001', description: 'twin item' });
    const v = (await get(b.order_id)).row_version;
    expect(await update(c, b.order_id, A.sales_operations, v, { customer_name: 'Twin A' })).toMatchObject({ changed: false, duplicate: 'suspected' });
    expect((await get(b.order_id)).customer_name).toBe('Twin B');
    expect(await errCode(update(c, b.order_id, A.sales_operations, v, { customer_name: 'Twin A' }, { override: true }))).toBe('SO004');
    expect((await update(c, b.order_id, A.sales_operations, v, { customer_name: 'Twin A' }, { override: true, override_reason: 'genuine repeat' })).changed).toBe(true);
  });
});

describe('UI edit rule parity with update_order', () => {
  const roles = ['administrator', 'sales_operations', 'sales', 'warehouse', 'finance'] as const;
  for (const scenario of ['new', 'registered', 'completed', 'cancelled'] as const) {
    it(`${scenario}: Edit control is offered exactly when the database would accept the edit`, async () => {
      for (const role of roles) {
        const r = await create(c, A.sales, { customer_name: `Parity ${scenario} ${role}`, description: `parity ${scenario} ${role}` });
        const id = r.order_id as string;
        if (scenario !== 'new') await run(c, id, 'register', A.sales_operations);
        if (scenario === 'cancelled') await run(c, id, 'cancel', A.administrator, { reason: 'parity' });
        if (scenario === 'completed') {
          await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse); await run(c, id, 'mark_ready', A.warehouse);
          await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } }); await run(c, id, 'verify_delivery', A.sales_operations); await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 1 } });
        }
        const o = await get(id);
        const accepted = (await errCode(update(c, id, A[role], o.row_version, { notes: 'parity' }, { reason: 'parity' }))) === 'NO_ERROR';
        expect(accepted, `${scenario}/${role}`).toBe(canEditOrder(role, o));
      }
    });
  }
});

describe('search, scoped results, reopen in a new session, matching history', () => {
  it('created data is found by number and customer and reopens identically from a new connection', async () => {
    const r = await create(c, A.sales_operations, { customer_name: 'Searchable Zeinab', description: 'search target', register: true });
    const c2 = await connect(DB);                       // a brand-new session
    try {
      const byNo = await asApi(c2, 'authenticated', A.sales_operations, `select id, customer_name, order_status from public.orders_api where order_number = $1`, [r.order_number]);
      expect(byNo.rows).toHaveLength(1); expect(byNo.rows[0]).toMatchObject({ id: r.order_id, customer_name: 'Searchable Zeinab' });
      const byName = await asApi(c2, 'authenticated', A.sales_operations, `select id from public.orders_api where customer_name ilike $1`, ['%zeinab%']);
      expect(byName.rows.map((x) => x.id)).toContain(r.order_id);
      const full = await asApi(c2, 'authenticated', A.sales_operations, `select * from public.orders_api where id = $1`, [r.order_id]);
      expect(full.rows[0]).toMatchObject({ order_status: 'New', customer_phone: '0100 123 4567', sales_representative_name: 'Rep One' }); expect(full.rows[0].registered_at).not.toBeNull();
    } finally { await c2.end(); }
  });
  it('scoped: Sales sees only own submissions; the other Sales user and unauthenticated callers see nothing of them', async () => {
    const r = await create(c, A.sales, { customer_name: 'Scoped Sara', description: 'scoped item' });
    const own = await asApi(c, 'authenticated', A.sales, `select id from public.orders_api where id=$1`, [r.order_id]);
    const other = await asApi(c, 'authenticated', A.sales2, `select id from public.orders_api where id=$1`, [r.order_id]);
    const anon = await asApi(c, 'anon', null, `select id from public.orders_api where id=$1`, [r.order_id]);
    expect(own.rows).toHaveLength(1); expect(other.rows).toHaveLength(0); expect(anon.code).toBe('42501');
    const all = await asApi(c, 'authenticated', A.sales, `select distinct sales_representative_id from public.orders_api`);
    expect(all.rows.map((x) => x.sales_representative_id)).toEqual([A.repId]);
  });
  it('history matches what happened, in order', async () => {
    const r = await create(c, A.sales, { customer_name: 'History Hana', description: 'history item' });
    await update(c, r.order_id, A.sales, (await get(r.order_id)).row_version, { notes: 'a' });
    await run(c, r.order_id, 'register', A.sales_operations);
    await update(c, r.order_id, A.sales_operations, (await get(r.order_id)).row_version, { notes: 'b' }, { reason: 'follow-up' });
    const ev = await events(r.order_id);
    expect(ev.map((e) => e.event_type)).toEqual(['order_submitted', 'order_edited', 'order_registered', 'order_edited']);
    expect(ev.map((e) => e.actor_id)).toEqual([A.sales, A.sales, A.sales_operations, A.sales_operations]);
    expect((await get(r.order_id)).row_version).toBe(4);
  });
});

describe('function privileges', () => {
  it('only the service role can execute the order write functions', async () => {
    for (const fn of ['public.create_order(uuid,text,uuid,text,text,timestamptz,text,timestamptz,text,jsonb,numeric,text,text,text,boolean,boolean,text,uuid,integer)', 'public.update_order(uuid,uuid,integer,jsonb,text,boolean,text)', 'public._so_validate_order(text,text,timestamptz,timestamptz,text,numeric,text,text,text)'])
      for (const [role, want] of [['anon', false], ['authenticated', false], ['service_role', fn.includes('_so_') ? false : true]] as const)
        expect((await c.query(`select has_function_privilege($1,$2,'execute') x`, [role, fn])).rows[0].x).toBe(want);
  });
  it('an authenticated API caller cannot call create_order directly', async () => {
    const r = await asApi(c, 'authenticated', A.sales, `select public.create_order($1,'abcdefgh1',$2,'x','0100 000 0001',now(),'x')`, [A.sales, A.repId]);
    expect(r.code).toBe('42501');
  });
});
