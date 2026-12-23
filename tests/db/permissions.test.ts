import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, errCode, asApi, type Actors } from './helpers';

const DB = 'sales_ops_permissions_test';
let c: Client; let A: Actors; let O: Record<'o1' | 'o2' | 'o3' | 'o4' | 'o5', string>;
const API_VIEWS = ['import_history_api','sla_stage_status_api','sla_performance_api','delivered_queue_api','delivered_queue_counts_api','pending_queue_api','pending_queue_counts_api','order_milestones_api','orders_api','order_events_api','order_status_history_api','order_stage_snapshots_api','delivery_confirmations_api','payment_confirmations_api','payments_api','order_assignments_api','operational_notes_api','profiles_api','activity_logs_api','import_batches_api','import_errors_api'];
const BASE = ['orders','order_stage_events','order_status_history','order_stage_snapshots','delivery_confirmations','payment_confirmations','payments','order_assignments','operational_notes','activity_logs','profiles','import_batches','import_errors','command_log'];
const ROLE_KEYS = ['administrator','sales_operations','sales','warehouse','finance'] as const;

beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  // o1: rep1, New. o2: rep2, ready (warehouse). o3: rep1, delivered. o4: rep2, completed w/ payment amount. o5: rep1 registered, reassigned to finance.
  O = { o1: await newOrder(c, A, 'repId'), o2: await newOrder(c, A, 'rep2Id'), o3: await newOrder(c, A, 'repId'), o4: await newOrder(c, A, 'rep2Id'), o5: await newOrder(c, A, 'repId') };
  const adv = async (id: string, to: 'ready' | 'delivered') => {
    await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse);
    await run(c, id, 'mark_ready', A.warehouse); if (to === 'delivered') await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
  };
  await adv(O.o2, 'ready'); await adv(O.o3, 'delivered'); await adv(O.o4, 'delivered');
  await run(c, O.o4, 'verify_delivery', A.sales_operations); await run(c, O.o4, 'confirm_payment', A.finance, { payload: { amount: 999.5, method: 'bank', evidence_ref: 'EV-1' } });
  await run(c, O.o5, 'register', A.sales_operations);
  const fin = (await c.query(`select id from public.departments where code='finance'`)).rows[0].id;
  await run(c, O.o5, 'reassign_department', A.sales_operations, { payload: { department_id: fin }, reason: 'finance handles' });
  for (const [k, amt] of [['o1', 100], ['o2', 200], ['o3', 300], ['o4', 400], ['o5', 500]] as const)
    await c.query(`update public.orders set order_amount=$2, notes='internal-note-'||$3, external_source='erp', external_reference='EXT-'||$3, additional_info='{"secret":1}' where id=$1`, [O[k], amt, k]);
});
afterAll(async () => { await dropDb(c, DB); });

const ids = (rows: Record<string, unknown>[]) => rows.map((r) => r.id as string).sort();
const idsOf = (...k: (keyof typeof O)[]) => k.map((x) => O[x]).sort();

describe('unauthenticated / anonymous access', () => {
  it.each([...API_VIEWS, ...BASE])('anon is denied on %s', async (t) => {
    const r = await asApi(c, 'anon', null, `select * from public.${t} limit 1`);
    expect(r.code).toBe('42501');
  });
  it('anon cannot call any service function', async () => {
    for (const f of ['transition_order(null,null,null,null)', 'admin_upsert_profile(null,null,null,null,null)', 'authorize_export(null,null,null,null,null)']) {
      expect((await asApi(c, 'anon', null, `select public.${f}`)).code).toBe('42501');
    }
  });
  it('a signed-in session without a user id (or with an unknown/inactive user) sees zero rows everywhere', async () => {
    for (const v of API_VIEWS) expect((await asApi(c, 'authenticated', null, `select * from public.${v}`)).rows, v).toEqual([]);
    expect((await asApi(c, 'authenticated', '00000000-0000-0000-0000-000000000000', `select * from public.orders_api`)).rows).toEqual([]);
    await c.query(`update public.profiles set active=false where id=$1`, [A.sales]);
    expect((await asApi(c, 'authenticated', A.sales, `select * from public.orders_api`)).rows).toEqual([]);
    await c.query(`update public.profiles set active=true where id=$1`, [A.sales]);
  });
});

describe('row scope per role (orders_api)', () => {
  const seen = async (u: string) => ids((await asApi(c, 'authenticated', u, `select id from public.orders_api`)).rows);
  it('administrator and sales operations see every order', async () => {
    expect(await seen(A.administrator)).toEqual(idsOf('o1','o2','o3','o4','o5'));
    expect(await seen(A.sales_operations)).toEqual(idsOf('o1','o2','o3','o4','o5'));
  });
  it('sales sees only orders of their own representative (cross-owner reads denied)', async () => {
    expect(await seen(A.sales)).toEqual(idsOf('o1','o3','o5'));
    expect(await seen(A.sales2)).toEqual(idsOf('o2','o4'));
    expect((await asApi(c, 'authenticated', A.sales, `select id from public.orders_api where id=$1`, [O.o2])).rows).toEqual([]);
  });
  it('warehouse sees its department’s work plus registered orders waiting for receipt, never unregistered submissions', async () => {
    // o5 is registered and still New (reassigned to finance before receipt): warehouse must be able to see it in order to receive it. o1 is unregistered: invisible.
    expect(await seen(A.warehouse)).toEqual(idsOf('o2','o3','o4','o5'));
  });
  it('warehouse gains visibility through an explicit user assignment, and loses it when closed', async () => {
    await c.query(`insert into public.order_assignments (order_id, kind, user_id, actor_id) values ($1,'user',$2,$3)`, [O.o1, A.warehouse, A.administrator]);
    expect(await seen(A.warehouse)).toEqual(idsOf('o1','o2','o3','o4','o5'));
    await c.query(`update public.order_assignments set valid_to=now() where order_id=$1 and kind='user'`, [O.o1]);
    expect(await seen(A.warehouse)).toEqual(idsOf('o2','o3','o4','o5'));
  });
  it('finance sees only delivered / payment-related orders', async () => {
    expect(await seen(A.finance)).toEqual(idsOf('o3','o4'));
  });
  it('child tables follow the same scope (events, history, snapshots, confirmations)', async () => {
    for (const t of ['order_events_api','order_status_history_api','order_stage_snapshots_api','delivery_confirmations_api']) {
      const rows = (await asApi(c, 'authenticated', A.sales, `select distinct order_id from public.${t}`)).rows.map((r) => r.order_id);
      for (const id of rows) expect([O.o1, O.o3, O.o5], t).toContain(id);
      const wrong = (await asApi(c, 'authenticated', A.sales, `select 1 from public.${t} where order_id = any($1)`, [[O.o2, O.o4]])).rows;
      expect(wrong, t).toEqual([]);
    }
  });
});

describe('field-level masking', () => {
  const row = async (u: string, id: string) => (await asApi(c, 'authenticated', u, `select * from public.orders_api where id=$1`, [id])).rows[0];
  it('administrator / sales operations see all fields', async () => {
    for (const u of [A.administrator, A.sales_operations]) {
      const r = await row(u, O.o3);
      expect(r.customer_phone).toBe('0100 000 0001'); expect(r.order_amount).toBe('300.00'); expect(r.notes).toBe('internal-note-o3'); expect(r.external_reference).toBe('EXT-o3'); expect(r.additional_info).toEqual({ secret: 1 });
    }
  });
  it('sales sees own phone/amount/notes but not external references', async () => {
    const r = await row(A.sales, O.o3);
    expect(r.customer_phone).toBe('0100 000 0001'); expect(r.order_amount).toBe('300.00'); expect(r.notes).toBe('internal-note-o3'); expect(r.external_reference).toBeNull();
  });
  it('warehouse sees phone (needed for handover) but no amounts, notes, additional info or external refs', async () => {
    const r = await row(A.warehouse, O.o3);
    expect(r.customer_phone).toBe('0100 000 0001'); expect(r.order_amount).toBeNull(); expect(r.notes).toBeNull(); expect(r.additional_info).toBeNull(); expect(r.external_reference).toBeNull();
    expect(r.order_description).toBe('item');
  });
  it('finance sees amounts but not phone, notes or external refs', async () => {
    const r = await row(A.finance, O.o3);
    expect(r.order_amount).toBe('300.00'); expect(r.customer_phone).toBeNull(); expect(r.notes).toBeNull(); expect(r.external_reference).toBeNull();
  });
  it('event payloads (which can contain amounts) are hidden from warehouse but visible to finance', async () => {
    const q = `select new_values from public.order_events_api where order_id=$1 and event_type='payment_confirmed'`;
    expect((await asApi(c, 'authenticated', A.warehouse, q, [O.o4])).rows[0].new_values).toBeNull();
    expect((await asApi(c, 'authenticated', A.finance, q, [O.o4])).rows[0].new_values.amount).toBe(999.5);
  });
  it('payment records: only finance/admin see amounts; sales operations see rows without amounts; others none', async () => {
    const q = `select * from public.payment_confirmations_api where order_id=$1`;
    const f = (await asApi(c, 'authenticated', A.finance, q, [O.o4])).rows[0];
    expect(f.amount).toBe('999.50'); expect(f.evidence_ref).toBe('EV-1');
    const so = (await asApi(c, 'authenticated', A.sales_operations, q, [O.o4])).rows[0];
    expect(so.action).toBe('confirmed'); expect(so.amount).toBeNull(); expect(so.evidence_ref).toBeNull();
    for (const u of [A.sales2, A.warehouse]) expect((await asApi(c, 'authenticated', u, q, [O.o4])).rows).toEqual([]);
    expect((await asApi(c, 'authenticated', A.sales2, `select * from public.payments_api`)).rows).toEqual([]);
  });
});

describe('direct table access and writes are impossible for API roles', () => {
  it.each(ROLE_KEYS.map((k) => [k]))('%s cannot read any base table directly', async (k) => {
    for (const t of BASE) expect((await asApi(c, 'authenticated', A[k], `select * from public.${t} limit 1`)).code, `${k}/${t}`).toBe('42501');
  });
  it.each(ROLE_KEYS.map((k) => [k]))('%s cannot insert, update or delete anything', async (k) => {
    const stmts = [
      `update public.orders set order_status='Delivered' where id='${O.o1}'`, `update public.orders set notes='x' where id='${O.o1}'`, `delete from public.orders where id='${O.o1}'`,
      `insert into public.operational_notes (order_id, author_id, body) values ('${O.o1}','${A[k]}','x')`,
      `update public.profiles set role='administrator' where id='${A[k]}'`, `insert into public.activity_logs (action) values ('x')`,
      `delete from public.order_stage_events`, `truncate public.orders cascade`, `update public.departments set name='x'`, `update public.sla_settings set active=false`,
    ];
    for (const s of stmts) expect((await asApi(c, 'authenticated', A[k], s)).code, `${k}: ${s}`).toBe('42501');
  });
  it('API roles cannot call the transition service or any write function', async () => {
    for (const k of ROLE_KEYS) {
      const f = [`public.transition_order('${O.o1}','register','${A[k]}','k-x')`, `public.admin_upsert_profile('${A[k]}','${A[k]}','n','administrator',null)`,
        `public.add_operational_note('${O.o1}','${A[k]}','b','internal','k')`, `public.authorize_export('${A[k]}','orders','csv','{}',1)`];
      for (const x of f) expect((await asApi(c, 'authenticated', A[k], `select ${x}`)).code, `${k}: ${x}`).toBe('42501');
    }
  });
  it('privilege inventory: authenticated holds only SELECT on whitelisted relations; anon holds nothing; only the view helper functions are executable', async () => {
    const g = (await c.query(`select grantee, table_name, privilege_type from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated')`)).rows;
    expect(g.filter((x) => x.grantee === 'anon')).toEqual([]);
    expect(g.filter((x) => x.privilege_type !== 'SELECT')).toEqual([]);
    expect(g.filter((x) => x.grantee === 'authenticated').map((x) => x.table_name).sort()).toEqual([...API_VIEWS, 'departments','sales_representatives','sla_settings','business_calendars','calendar_hours','calendar_holidays','app_settings','sync_events','notifications'].sort());
    const fn = (await c.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prorettype <> 'trigger'::regtype
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)).rows;
    // only the view helpers in the non-exposed app_private schema may be executable (Postgres checks view functions as the caller): the five access helpers plus the Part 09 SLA clock helpers
    expect(fn.map((x) => x.proname).sort()).toEqual(['add_working_seconds','app_role','can_see_amount','can_see_internal','can_see_phone','order_visible','setting_number','sla_classify','sla_deadline','sla_elapsed','sync_visible','working_seconds'].sort());
    const seq = await c.query(`select has_sequence_privilege('authenticated','public.order_number_seq','USAGE') u`); expect(seq.rows[0].u).toBe(false);
  });
  it('every base table keeps RLS enabled and forced; only the signal table is published to Realtime', async () => {
    const r = await c.query(`select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not (c.relrowsecurity and c.relforcerowsecurity)`);
    expect(r.rows).toEqual([]);
    // Realtime publishes ONLY the data-free signal table (Part 11); no business table is ever published
    const pub = await c.query(`select tablename from pg_publication_tables where schemaname='public' order by 1`);
    expect(pub.rows.map((x) => x.tablename)).toEqual(['sync_events']);
  });
});

describe('forged roles and escalation', () => {
  it('JWT role claims are ignored: scope comes from public.profiles', async () => {
    const forged = { role: 'service_role', app_metadata: { role: 'administrator' }, user_metadata: { role: 'administrator', roles: ['administrator'] } };
    const r = await asApi(c, 'authenticated', A.sales, `select id from public.orders_api`, [], forged);
    expect(ids(r.rows)).toEqual(idsOf('o1','o3','o5'));
    expect((await asApi(c, 'authenticated', A.sales, `select * from public.activity_logs_api`, [], forged)).rows).toEqual([]);
  });
  it('end-user sessions cannot change their own role even with elevated DB access (trigger guard)', async () => {
    await c.query('begin');
    await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [A.sales]);
    await expect(c.query(`update public.profiles set role='administrator' where id=$1`, [A.sales])).rejects.toMatchObject({ code: 'SO003' });
    await c.query('rollback');
    expect((await c.query(`select role from public.profiles where id=$1`, [A.sales])).rows[0].role).toBe('sales');
  });
  it('admin_upsert_profile: administrators only, validates, protects the last administrator, and audits', async () => {
    const newUser = (await c.query(`insert into auth.users (email) values ('new@example.test') returning id`)).rows[0].id;
    for (const k of ['sales_operations','sales','warehouse','finance'] as const) expect(await errCode(c.query(`select public.admin_upsert_profile($1,$2,'X','administrator',null)`, [A[k], newUser]))).toBe('SO003');
    expect(await errCode(c.query(`select public.admin_upsert_profile($1,$2,'X','superuser',null)`, [A.administrator, newUser]))).toBe('SO004');
    expect(await errCode(c.query(`select public.admin_upsert_profile($1,gen_random_uuid(),'X','sales',null)`, [A.administrator]))).toBe('SO004');
    await c.query(`select public.admin_upsert_profile($1,$2,'New Warehouse','warehouse',null)`, [A.administrator, newUser]);
    await c.query(`select public.admin_upsert_profile($1,$2,'New Warehouse','finance',null)`, [A.administrator, newUser]);
    const logs = (await c.query(`select action from public.activity_logs where entity_id=$1 order by at`, [newUser])).rows.map((x) => x.action);
    expect(logs).toEqual(['profile_created', 'role_changed']);
    expect(await errCode(c.query(`select public.admin_upsert_profile($1,$1,'Admin','sales',null)`, [A.administrator]))).toBe('SO004');   // last admin cannot demote self
    expect(await errCode(c.query(`select public.admin_upsert_profile($1,$1,'Admin','administrator',null,false)`, [A.administrator]))).toBe('SO004');
    expect((await c.query(`select role from public.profiles where id=$1`, [A.administrator])).rows[0].role).toBe('administrator');
  });
});

describe('unassigned and unauthorised updates', () => {
  it('warehouse cannot act on orders outside its department/assignment', async () => {
    expect(await errCode(run(c, O.o5, 'set_delay_reason', A.warehouse, { reason: 'x' }))).toBe('SO003');
    expect(await errCode(run(c, O.o1, 'start_preparation', A.warehouse))).toBe('SO003');
  });
  it('after an explicit user assignment the warehouse user is in scope', async () => {
    await c.query(`insert into public.order_assignments (order_id, kind, user_id, actor_id) values ($1,'user',$2,$3)`, [O.o5, A.warehouse, A.administrator]);
    expect(await errCode(run(c, O.o5, 'set_delay_reason', A.warehouse, { reason: 'late supplier' }))).toBe('NO_ERROR');
    await c.query(`update public.order_assignments set valid_to=now() where order_id=$1 and kind='user'`, [O.o5]);
  });
  it('unauthorised confirmation / reversal are denied and change nothing', async () => {
    const before = (await c.query(`select count(*)::int n from public.order_stage_events`)).rows[0].n;
    expect(await errCode(run(c, O.o3, 'verify_delivery', A.finance))).toBe('SO003');
    expect(await errCode(run(c, O.o3, 'verify_delivery', A.sales))).toBe('SO003');
    expect(await errCode(run(c, O.o3, 'confirm_payment', A.sales_operations))).toBe('SO003');
    expect(await errCode(run(c, O.o4, 'reverse_payment', A.warehouse, { reason: 'x' }))).toBe('SO003');
    expect(await errCode(run(c, O.o4, 'reverse_verification', A.finance, { reason: 'x' }))).toBe('SO003');
    expect(await errCode(run(c, O.o2, 'confirm_payment', A.finance))).toBe('SO003');          // finance, undelivered order
    expect((await c.query(`select count(*)::int n from public.order_stage_events`)).rows[0].n).toBe(before);
  });
});

describe('notes visibility, exports and audit', () => {
  it('notes: scope, role-limited visibility, and per-role read filtering', async () => {
    const add = (o: string, who: string, vis: string, k: string) => c.query(`select public.add_operational_note($1,$2,'text-'||$3,$4,$3)`, [o, who, k, vis]);
    expect(await errCode(add(O.o2, A.sales, 'sales', 'n1'))).toBe('SO003');            // sales, order not theirs
    expect(await errCode(add(O.o1, A.sales, 'internal', 'n2'))).toBe('SO003');         // sales may not write internal notes
    await add(O.o1, A.sales, 'sales', 'n3'); await add(O.o1, A.administrator, 'internal', 'n4');
    expect(await errCode(add(O.o1, A.administrator, 'internal', 'n4'))).toBe('SO005'); // retry with same key is rejected, not duplicated
    const seen = async (u: string) => (await asApi(c, 'authenticated', u, `select body from public.operational_notes_api where order_id=$1 order by body`, [O.o1])).rows.map((r) => r.body);
    expect(await seen(A.sales)).toEqual(['text-n3']);
    expect(await seen(A.administrator)).toEqual(['text-n3', 'text-n4']);
    expect(await seen(A.warehouse)).toEqual([]);
    expect(await seen(A.sales2)).toEqual([]);
  });
  it('sensitive exports: permission matrix enforced and every attempt audited', async () => {
    const ex = async (who: string, res: string, fmt = 'csv') => (await c.query(`select public.authorize_export($1,$2,$3,'{"range":"x"}',42) as r`, [who, res, fmt])).rows[0].r.allowed as boolean;
    expect(await ex(A.warehouse, 'finance')).toBe(false);
    expect(await ex(A.sales, 'history')).toBe(false);
    expect(await ex(A.finance, 'users')).toBe(false);
    expect(await ex(A.finance, 'analytics')).toBe(false);
    expect(await errCode(ex(A.finance, 'finance', 'pdf'))).toBe('SO004');
    expect(await ex(A.finance, 'finance')).toBe(true);
    expect(await ex(A.administrator, 'users', 'xlsx')).toBe(true);
    const logs = (await c.query(`select action, detail->>'row_count' rc from public.activity_logs where action like 'export_%' order by at`)).rows;
    expect(logs.filter((l) => l.action === 'export_denied').length).toBe(4);
    expect(logs.filter((l) => l.action === 'export_generated').map((l) => l.rc)).toEqual(['42', '42']);
  });
  it('only administrators can read the activity log', async () => {
    expect((await asApi(c, 'authenticated', A.administrator, `select count(*)::int n from public.activity_logs_api`)).rows[0].n).toBeGreaterThan(0);
    for (const k of ['sales_operations','sales','warehouse','finance'] as const) expect((await asApi(c, 'authenticated', A[k], `select * from public.activity_logs_api`)).rows, k).toEqual([]);
  });
  it('profiles_api exposes no email or secrets, only id/name/role/department/active', async () => {
    const r = (await asApi(c, 'authenticated', A.warehouse, `select * from public.profiles_api limit 1`)).rows[0];
    expect(Object.keys(r).sort()).toEqual(['active','department_id','full_name','id','role']);
  });
});

describe('completed orders and history are preserved', () => {
  it('no role (including service writes via SQL) can delete orders or history rows', async () => {
    await expect(c.query(`delete from public.orders where id=$1`, [O.o4])).rejects.toMatchObject({ code: '23001' });
    await expect(c.query(`delete from public.order_stage_events where order_id=$1`, [O.o4])).rejects.toMatchObject({ code: '23001' });
    expect((await c.query(`select order_status from public.orders where id=$1`, [O.o4])).rows[0].order_status).toBe('Completed');
  });
});
