import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, asApi, type Actors } from './helpers';

const DB = 'sales_ops_notifications_test';
let c: Client; let A: Actors;
const mine = (uid: string) => c.query(`select title, href, read_at from public.notifications where user_id = $1 order by created_at, id`, [uid]).then((r) => r.rows);

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('in-app notifications follow the hand-offs', () => {
  it('walks an order through and tells the next role each time, never the actor', async () => {
    const id = await newOrder(c, A);                                    // created by Sales Operations or Sales: Sales Ops is told unless they did it themselves
    await run(c, id, 'register', A.sales_operations);
    expect((await mine(A.warehouse)).map((n) => n.title)).toContain('Order ready for the warehouse');
    expect((await mine(A.warehouse)).find((n) => n.title === 'Order ready for the warehouse')?.href).toBe('/pending');
    for (const cmd of ['warehouse_receive', 'start_preparation', 'mark_ready']) await run(c, id, cmd, A.warehouse);
    await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } });
    expect((await mine(A.sales_operations)).map((n) => n.title)).toContain('Delivery to verify');
    await run(c, id, 'verify_delivery', A.sales_operations);
    expect((await mine(A.finance)).map((n) => n.title)).toContain('Payment to confirm');
    expect((await mine(A.finance)).every((n) => n.href.startsWith('/orders/') || n.href === '/pending')).toBe(true);
    expect((await mine(A.sales_operations)).map((n) => n.title)).not.toContain('Payment to confirm');
  });
  it('a user reads only their own, and marking read touches only their own', async () => {
    const own = await asApi(c, 'authenticated', A.finance, `select count(*)::int n from public.notifications`);
    const all = (await c.query(`select count(*)::int n from public.notifications`)).rows[0].n;
    const finN = (await mine(A.finance)).length;
    expect(own.rows[0].n).toBe(finN); expect(all).toBeGreaterThan(finN);
    const n = (await c.query(`select public.mark_notifications_read($1) as n`, [A.finance])).rows[0].n;
    expect(n).toBe(finN); expect((await mine(A.finance)).every((x) => x.read_at)).toBe(true);
    expect((await mine(A.warehouse)).some((x) => !x.read_at)).toBe(true);
    const denied = await asApi(c, 'authenticated', A.finance, `select public.mark_notifications_read($1)`, [A.finance]);
    expect(denied.code).toBe('42501');
  });
});
