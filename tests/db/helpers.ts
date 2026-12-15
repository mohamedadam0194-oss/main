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
