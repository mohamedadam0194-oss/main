import { Client } from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tester:tester@localhost:5432/postgres';
const root = join(__dirname, '..', '..');
export const migrationFiles = () => readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();

export async function createDb(name: string): Promise<Client> {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();
  const u = new URL(ADMIN_URL); u.pathname = '/' + name;
  const c = new Client({ connectionString: u.toString() });
  await c.connect();
  await c.query(readFileSync(join(__dirname, 'stub_supabase.sql'), 'utf8'));
  return c;
}
export async function dropDb(c: Client, name: string) {
  await c.end();
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect(); await admin.query(`drop database if exists ${name} with (force)`); await admin.end();
}
export async function applyMigrations(c: Client, files = migrationFiles()) {
  for (const f of files) await c.query(readFileSync(join(root, 'supabase/migrations', f), 'utf8'));
}
export async function expectFail(c: Client, sql: string, params: unknown[] = [], codeOrMsg?: RegExp): Promise<string> {
  await c.query('begin');
  try { await c.query(sql, params as never[]); } catch (e) {
    await c.query('rollback');
    const msg = String((e as Error).message);
    if (codeOrMsg && !codeOrMsg.test(msg)) throw new Error(`failed with unexpected error: ${msg}`);
    return msg;
  }
  await c.query('rollback');
  throw new Error('statement unexpectedly succeeded: ' + sql);
}
// minimal fixtures (isolated: each test DB is created/dropped; nothing touches shared data)
export async function seed(c: Client) {
  const u = await c.query(`insert into auth.users (email) values ('fixture-admin@example.test') returning id`);
  const uid = u.rows[0].id as string;
  await c.query(`insert into public.profiles (id, full_name, role) values ($1,'Fixture Admin','administrator')`, [uid]);
  const r = await c.query(`insert into public.sales_representatives (name) values ('Fixture Rep') returning id`);
  return { uid, repId: r.rows[0].id as string };
}
export const insertOrder = (c: Client, f: { uid: string; repId: string }, extra = '') =>
  c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by ${extra ? ',' + extra.split('=')[0] : ''})
           values ('Cust', '0100 000 0001', $1, '2026-01-10T08:00:00Z', 'item', $2 ${extra ? ',' + extra.split('=')[1] : ''}) returning *`, [f.repId, f.uid]);

export async function connect(name: string): Promise<Client> {
  const u = new URL(ADMIN_URL); u.pathname = '/' + name;
  const c = new Client({ connectionString: u.toString() }); await c.connect(); return c;
}
export type Actors = Record<'administrator' | 'sales_operations' | 'sales' | 'warehouse' | 'finance' | 'sales2', string> & { repId: string; rep2Id: string };
/** One profile per role plus two sales users each linked to their own representative. */
export async function seedActors(c: Client): Promise<Actors> {
  const a: Record<string, string> = {};
  for (const [k, role] of [['administrator','administrator'],['sales_operations','sales_operations'],['sales','sales'],['warehouse','warehouse'],['finance','finance'],['sales2','sales']] as const) {
    const u = await c.query(`insert into auth.users (email) values ($1) returning id`, [`fixture-${k}@example.test`]);
    a[k] = u.rows[0].id;
    await c.query(`insert into public.profiles (id, full_name, role) values ($1,$2,$3)`, [a[k], `Fixture ${k}`, role]);
  }
  a.repId = (await c.query(`insert into public.sales_representatives (name, profile_id) values ('Rep One',$1) returning id`, [a.sales])).rows[0].id;
  a.rep2Id = (await c.query(`insert into public.sales_representatives (name, profile_id) values ('Rep Two',$1) returning id`, [a.sales2])).rows[0].id;
  return a as unknown as Actors;
}
export async function newOrder(c: Client, a: Actors, rep: 'repId' | 'rep2Id' = 'repId'): Promise<string> {
  const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, submitted_at)
    values ('Cust','0100 000 0001',$1,'2026-01-10T08:00:00Z','item',$2,'2026-01-10T08:00:00Z') returning id`, [a[rep], a.administrator]);
  return r.rows[0].id;
}
let keyN = 0;
export const key = () => `k-${Date.now()}-${++keyN}`;
export async function run(c: Client, orderId: string, command: string, actor: string, o: { key?: string; version?: number | null; eff?: string | null; reason?: string | null; payload?: object } = {}) {
  const r = await c.query(`select public.transition_order($1,$2,$3,$4,$5,$6,$7,$8::jsonb) as r`,
    [orderId, command, actor, o.key ?? key(), o.version ?? null, o.eff ?? null, o.reason ?? null, JSON.stringify(o.payload ?? {})]);
  return r.rows[0].r as TransitionResult;
}
export async function errCode(p: Promise<unknown>): Promise<string> {
  try { await p; } catch (e) { return (e as { code?: string }).code ?? 'NOCODE'; }
  return 'NO_ERROR';
}
export async function snap(c: Client, id: string) {
  const o = (await c.query(`select order_status, warehouse_status, delivery_status, delivery_confirmation_status, payment_status, row_version from public.orders where id=$1`, [id])).rows[0];
  const ev = (await c.query(`select event_type, count(*)::int n from public.order_stage_events where order_id=$1 group by 1`, [id])).rows;
  const events = Object.fromEntries(ev.map((x) => [x.event_type, x.n])) as Record<string, number>;
  const total = (await c.query(`select count(*)::int n from public.order_stage_events where order_id=$1`, [id])).rows[0].n as number;
  return { o, events, total };
}
export async function driveTo(c: Client, a: Actors, id: string, target: 'registered' | 'pending_prep' | 'preparing' | 'ready' | 'delivered') {
  const steps: [string, keyof Actors][] = [['register','sales_operations'],['warehouse_receive','warehouse'],['start_preparation','warehouse'],['mark_ready','warehouse']];
  const stop = { registered: 1, pending_prep: 2, preparing: 3, ready: 4, delivered: 4 }[target];
  for (const [cmd, who] of steps.slice(0, stop)) await run(c, id, cmd, a[who]);
  if (target === 'delivered') await run(c, id, 'record_delivery', a.warehouse, { payload: { with_handover: true } });
}
export interface TransitionResult {
  order_id: string; command: string; order_status: string; warehouse_status: string | null; delivery_status: string;
  delivery_confirmation_status: string; payment_status: string; row_version: number; event_id: string; extra_event_ids: string[]; replayed: boolean;
}

/** Run one statement exactly as an API caller would: DB role anon/authenticated with a given auth.uid() and optional forged JWT claims. */
export async function asApi(c: Client, dbRole: 'anon' | 'authenticated', uid: string | null, sql: string, params: unknown[] = [], claims?: object) {
  await c.query('begin');
  try {
    await c.query(`set local role ${dbRole}`);
    if (uid) await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
    if (claims) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const r = await c.query(sql, params as never[]);
    return { rows: r.rows as Record<string, any>[], code: null as string | null, msg: '' }; // eslint-disable-line @typescript-eslint/no-explicit-any
  } catch (e) {
    const err = e as { code?: string; message: string };
    return { rows: [] as Record<string, any>[], code: err.code ?? 'ERR', msg: err.message }; // eslint-disable-line @typescript-eslint/no-explicit-any
  } finally { await c.query('rollback'); }
}
