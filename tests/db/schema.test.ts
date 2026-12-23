import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, expectFail, seed, insertOrder, migrationFiles } from './helpers';
import * as S from '../../src/domain/status';

const DB = 'sales_ops_schema_test';
let c: Client; let f: { uid: string; repId: string };

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); f = await seed(c); });
afterAll(async () => { await dropDb(c, DB); });

const checkValues = async (table: string, col: string) => {
  const r = await c.query(`select pg_get_constraintdef(oid) d from pg_constraint where conrelid = $1::regclass and contype='c' and pg_get_constraintdef(oid) like $2`, [`public.${table}`, `%${col}%ANY%`]);
  const defs = r.rows.map((x) => x.d as string).join(' ');
  return [...defs.matchAll(/'([^']+)'::text/g)].map((m) => m[1]);
};

describe('fresh migration', () => {
  it('applies all migrations in order', () => { expect(migrationFiles().length).toBe(27); });
  it('creates every required table', async () => {
    const need = ['orders','sales_representatives','profiles','delivery_confirmations','payment_confirmations','order_status_history','order_stage_events','operational_notes','activity_logs','departments','sla_settings','import_batches','import_errors','order_assignments','payments','order_stage_snapshots','app_settings','business_calendars'];
    const r = await c.query(`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE'`);
    const have = r.rows.map((x) => x.table_name);
    for (const t of need) expect(have, t).toContain(t);
  });
  it('seeds exactly the five departments', async () => {
    const r = await c.query(`select code from public.departments order by code`);
    expect(r.rows.map((x) => x.code)).toEqual(['administration','finance','sales','sales_operations','warehouse']);
  });
});

describe('status vocabularies match TypeScript source of truth', () => {
  it.each([
    ['orders','order_status',S.ORDER_STATUSES],['orders','warehouse_status',S.WAREHOUSE_STATUSES],['orders','delivery_status',S.DELIVERY_STATUSES],
    ['orders','delivery_confirmation_status',S.DELIVERY_CONFIRMATION_STATUSES],['orders','payment_status',S.PAYMENT_STATUSES],
    ['profiles','role',S.ROLES],['order_stage_events','event_type',S.EVENT_TYPES],
  ])('%s.%s', async (t, col, vals) => {
    const got = (await checkValues(t as string, col as string)).filter((v) => (vals as readonly string[]).includes(v) || true);
    expect([...new Set(got)].sort()).toEqual([...(vals as readonly string[])].sort());
  });
});

describe('orders constraints', () => {
  it('generates unique sequential order_number and keeps phone as text', async () => {
    const a = (await insertOrder(c, f)).rows[0]; const b = (await insertOrder(c, f)).rows[0];
    expect(a.order_number).toMatch(/^SO-\d{7}$/); expect(a.order_number).not.toBe(b.order_number);
    expect(a.customer_phone).toBe('0100 000 0001'); expect(a.order_status).toBe('New'); expect(a.warehouse_status).toBeNull();
    expect(a.order_amount).toBeNull();
  });
  it('rejects duplicate order_number', async () => {
    const a = (await insertOrder(c, f)).rows[0];
    await expectFail(c, `insert into public.orders (order_number, customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by) values ($1,'x','1',$2,now(),'d',$3)`, [a.order_number, f.repId, f.uid], /unique|duplicate/i);
  });
  it('enforces unique (external_source, external_reference) and the pair rule', async () => {
    await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, external_source, external_reference) values ('a','1',$1,now(),'d',$2,'erp','R-1')`, [f.repId, f.uid]);
    await expectFail(c, `insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, external_source, external_reference) values ('b','2',$1,now(),'d',$2,'erp','R-1')`, [f.repId, f.uid], /unique|duplicate/i);
    await expectFail(c, `insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, external_source) values ('b','2',$1,now(),'d',$2,'erp')`, [f.repId, f.uid], /orders_external_ref_pair/);
  });
  it('rejects invalid relationships', async () => {
    await expectFail(c, `insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by) values ('a','1',gen_random_uuid(),now(),'d',$1)`, [f.uid], /foreign key/i);
    await expectFail(c, `insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by) values ('a','1',$1,now(),'d',gen_random_uuid())`, [f.repId], /foreign key/i);
    await expectFail(c, `delete from public.sales_representatives where id = $1`, [f.repId], /foreign key|violates/i);
    await expectFail(c, `delete from public.profiles where id = $1`, [f.uid], /foreign key|violates/i);
  });
  it('rejects contradictory status combinations (CHECK is the second line of defence behind the lifecycle guard)', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    await c.query(`select set_config('app.transition_fn','on',false)`);   // bypass guard to exercise the CHECK itself
    await expectFail(c, `update public.orders set payment_status='Confirmed' where id=$1`, [o.id], /orders_status_combination/);
    await expectFail(c, `update public.orders set delivery_status='Delivered' where id=$1`, [o.id], /orders_status_combination/);
    await expectFail(c, `update public.orders set order_status='Completed' where id=$1`, [o.id], /orders_status_combination/);
    await expectFail(c, `update public.orders set order_status='Preparing' where id=$1`, [o.id], /orders_status_combination/);
    await c.query(`select set_config('app.transition_fn','off',false)`);
  });
  it('accepts every valid combination, including both confirmation orders', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    await c.query(`select set_config('app.transition_fn','on',false)`);
    const set = (s: string) => c.query(`update public.orders set ${s} where id=$1`, [o.id]);
    await set(`order_status='Pending Preparation', warehouse_status='Pending Preparation'`);
    await set(`order_status='Preparing', warehouse_status='Preparing'`);
    await set(`order_status='Ready for Collection', warehouse_status='Ready for Collection'`);
    await set(`order_status='Delivered', delivery_status='Delivered'`);
    await set(`payment_status='Confirmed'`);                                         // payment first
    await set(`order_status='Completed', delivery_confirmation_status='Confirmed'`);
    await set(`order_status='Delivered', delivery_confirmation_status='Pending Confirmation'`);  // reopen after verification reversal
    const p = (await c.query(`select * from public.orders where id=$1`, [o.id])).rows[0];
    expect(p.payment_status).toBe('Confirmed'); expect(p.delivery_confirmation_status).toBe('Pending Confirmation');
    await expectFail(c, `update public.orders set delivery_confirmation_status='Confirmed' where id=$1`, [o.id], /orders_status_combination/); // Delivered + both confirmed needs Completed
    await c.query(`select set_config('app.transition_fn','off',false)`);
  });
  it('blocks delete, immutable columns and bumps row_version', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    await expectFail(c, `delete from public.orders where id=$1`, [o.id], /never deleted/);
    await expectFail(c, `update public.orders set order_number='SO-9999999' where id=$1`, [o.id], /immutable/);
    await expectFail(c, `update public.orders set created_at=now()-interval '1 day' where id=$1`, [o.id], /immutable/);
    const u = (await c.query(`update public.orders set notes='n' where id=$1 returning row_version, updated_at`, [o.id])).rows[0];
    expect(u.row_version).toBe(2);
  });
  it('rejects negative amount; keeps NULL distinct from 0', async () => {
    await expectFail(c, `insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, order_amount) values ('a','1',$1,now(),'d',$2,-1)`, [f.repId, f.uid], /order_amount/);
    const z = (await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, order_amount) values ('a','1',$1,now(),'d',$2,0) returning order_amount`, [f.repId, f.uid])).rows[0];
    expect(z.order_amount).toBe('0.00');
  });
});

describe('events: immutability and timestamp preservation', () => {
  it('preserves effective_at distinct from recorded_at and blocks update/delete/truncate', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    const e = (await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, actor_id, actor_role, new_values) values ($1,'order_submitted','2026-01-10T07:55:00Z',$2,'administrator','{"a":1}') returning *`, [o.id, f.uid])).rows[0];
    expect(new Date(e.effective_at).toISOString()).toBe('2026-01-10T07:55:00.000Z');
    expect(new Date(e.recorded_at).getTime()).toBeGreaterThan(new Date(e.effective_at).getTime());
    await expectFail(c, `update public.order_stage_events set notes='x' where id=$1`, [e.id], /append-only/);
    await expectFail(c, `delete from public.order_stage_events where id=$1`, [e.id], /append-only/);
    await expectFail(c, `truncate public.order_stage_events`, [], /append-only|foreign key/);
    await expectFail(c, `truncate public.activity_logs`, [], /append-only/);
    await expectFail(c, `truncate public.payments`, [], /append-only|foreign key/);
    const again = (await c.query(`select effective_at from public.order_stage_events where id=$1`, [e.id])).rows[0];
    expect(new Date(again.effective_at).toISOString()).toBe('2026-01-10T07:55:00.000Z');
  });
  it('requires reasons for reversals/cancellations and an actor for non-system events', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    await expectFail(c, `insert into public.order_stage_events (order_id, event_type, effective_at, actor_id, actor_role) values ($1,'order_cancelled',now(),$2,'administrator')`, [o.id, f.uid], /events_reason_required/);
    await expectFail(c, `insert into public.order_stage_events (order_id, event_type, effective_at, actor_role) values ($1,'order_submitted',now(),'administrator')`, [o.id], /events_actor_present/);
    await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, actor_role) values ($1,'order_completed',now(),'system')`, [o.id]);
  });
  it('enforces idempotency key uniqueness', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    const q = `insert into public.order_stage_events (order_id, event_type, effective_at, actor_id, actor_role, idempotency_key) values ($1,'order_submitted',now(),$2,'administrator','k-1')`;
    await c.query(q, [o.id, f.uid]);
    await expectFail(c, q, [o.id, f.uid], /unique|duplicate/i);
  });
  it('keeps reversal events and excludes reversed confirmations from the valid-events view', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    const ins = (t: string, reason?: string) => c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, actor_id, actor_role, reason) values ($1,$2,now(),$3,'administrator',$4)`, [o.id, t, f.uid, reason ?? null]);
    await ins('delivery_recorded'); await ins('delivery_verified'); await ins('payment_confirmed'); await ins('order_completed');
    await ins('delivery_verification_reversed', 'wrong item'); await ins('order_reopened');
    const valid = (await c.query(`select event_type from public.v_current_valid_events where order_id=$1 order by seq`, [o.id])).rows.map((x) => x.event_type);
    expect(valid).toContain('payment_confirmed'); expect(valid).not.toContain('delivery_verified');
    const all = (await c.query(`select count(*)::int n from public.order_stage_events where order_id=$1`, [o.id])).rows[0].n;
    expect(all).toBe(6);                                                                      // history fully preserved
    const m = (await c.query(`select * from public.v_order_milestones where order_id=$1`, [o.id])).rows[0];
    expect(m.verified_at).toBeNull(); expect(m.payment_confirmed_at).not.toBeNull(); expect(m.first_completed_at).not.toBeNull();
  });
});

describe('other tables', () => {
  it('payments/confirmations are append-only and require reasons for reversals', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    const ev = (await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, actor_id, actor_role) values ($1,'payment_confirmed',now(),$2,'administrator') returning id`, [o.id, f.uid])).rows[0];
    await expectFail(c, `insert into public.payment_confirmations (order_id, action, actor_id, event_id) values ($1,'reversed',$2,$3)`, [o.id, f.uid, ev.id], /check/i);
    const pc = (await c.query(`insert into public.payment_confirmations (order_id, action, actor_id, event_id) values ($1,'confirmed',$2,$3) returning id, amount`, [o.id, f.uid, ev.id])).rows[0];
    expect(pc.amount).toBeNull();
    await expectFail(c, `update public.payment_confirmations set amount=5 where id=$1`, [pc.id], /append-only/);
    await expectFail(c, `insert into public.payments (order_id, amount, currency, received_at, recorded_by) values ($1,0,'EGP',now(),$2)`, [o.id, f.uid], /check/i);
  });
  it('stage snapshots: one open per order+stage, entry data immutable, never deleted', async () => {
    const o = (await insertOrder(c, f)).rows[0];
    const ev = (await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, actor_id, actor_role) values ($1,'warehouse_received',now(),$2,'administrator') returning id`, [o.id, f.uid])).rows[0];
    const q = `insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at) values ($1,'preparation_start',$2,now()) returning id`;
    const s = (await c.query(q, [o.id, ev.id])).rows[0];
    await expectFail(c, q, [o.id, ev.id], /unique|duplicate/i);
    await expectFail(c, `update public.order_stage_snapshots set entered_at=now()-interval '1 day' where id=$1`, [s.id], /immutable/);
    await expectFail(c, `delete from public.order_stage_snapshots where id=$1`, [s.id], /never deleted/);
  });
  it('SLA versions are immutable except active; versions unique', async () => {
    const d = (await c.query(`select id from public.departments where code='warehouse'`)).rows[0].id;
    const q = `insert into public.sla_settings (department_id, stage, target_value, unit, effective_from, responsible_department_id) values ($1,'preparation_start',2,'hours','2026-01-01',$1) returning id`;
    const s = (await c.query(q, [d])).rows[0];
    await expectFail(c, q, [d], /unique|duplicate/i);
    await expectFail(c, `update public.sla_settings set target_value=3 where id=$1`, [s.id], /immutable/);
    await c.query(`update public.sla_settings set active=false where id=$1`, [s.id]);
  });
  it('import batches: unique idempotency key; errors reference batch; orders carry provenance', async () => {
    const q = `insert into public.import_batches (operator_id, file_name, file_sha256, format, mode, idempotency_key) values ($1,'a.csv',repeat('a',64),'csv','all_or_nothing','imp-1') returning id`;
    const b = (await c.query(q, [f.uid])).rows[0];
    await expectFail(c, q, [f.uid], /unique|duplicate/i);
    await c.query(`insert into public.import_errors (batch_id, row_number, error_code, message) values ($1,3,'bad_date','x')`, [b.id]);
    await expectFail(c, `insert into public.import_errors (batch_id, row_number, error_code, message) values (gen_random_uuid(),3,'x','x')`, [], /foreign key/i);
    await expectFail(c, `insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, source) values ('a','1',$1,now(),'d',$2,'import')`, [f.repId, f.uid], /orders_import_provenance/);
  });
});

describe('secure by default', () => {
  it('has RLS enabled and forced on every public table', async () => {
    const r = await c.query(`select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not (c.relrowsecurity and c.relforcerowsecurity)`);
    expect(r.rows).toEqual([]);
  });
  it('grants nothing to anon/authenticated on tables, views or sequences', async () => {
    // Part 04: anon gets nothing; authenticated may only SELECT the *_api views and non-sensitive reference tables.
    const r = await c.query(`select grantee, table_name, privilege_type from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated')`);
    expect(r.rows.filter((x) => x.grantee === 'anon')).toEqual([]);
    const auth = r.rows.filter((x) => x.grantee === 'authenticated');
    expect(auth.every((x) => x.privilege_type === 'SELECT')).toBe(true);
    const refs = ['departments','sales_representatives','sla_settings','business_calendars','calendar_hours','calendar_holidays','app_settings','sync_events','notifications'];   // notifications: own rows only (RLS), no sensitive columns
    for (const x of auth) expect(x.table_name.endsWith('_api') || refs.includes(x.table_name)).toBe(true);
    const s = await c.query(`select has_sequence_privilege('authenticated','public.order_number_seq','USAGE') u`);
    expect(s.rows[0].u).toBe(false);
  });
  it('views run with security_invoker', async () => {
    const r = await c.query(`select relname, reloptions from pg_class where relname in ('v_orders_current','v_order_milestones','v_current_valid_events')`);
    for (const row of r.rows) expect(row.reloptions).toContain('security_invoker=on');
  });
});
