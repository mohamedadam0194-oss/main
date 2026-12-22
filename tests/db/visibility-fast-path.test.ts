import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, driveTo, asApi, type Actors } from './helpers';

/** Migration 24 resolves the caller's role once per statement and skips the per-row visibility call for administrator, Sales Operations and Sales.
 *  This compares, for EVERY role, the rows the API views and kpi_facts return with the original rule (app_private.order_visible_for) on orders spread across reps, statuses and payments. */
const DB = 'sales_ops_vis_fast'; let c: Client; let A: Actors; const ids: string[] = [];
beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  for (let i = 0; i < 12; i++) ids.push(await newOrder(c, A, i % 3 === 0 ? 'rep2Id' : 'repId'));
  for (const id of ids.slice(0, 4)) await driveTo(c, A, id, 'registered');            // registered work waiting for the warehouse
  for (const id of ids.slice(4, 6)) await driveTo(c, A, id, 'preparing');
  for (const id of ids.slice(6, 8)) await driveTo(c, A, id, 'delivered');             // delivered: visible to Finance
  await c.query(`insert into public.order_assignments (order_id, kind, user_id, valid_from) values ($1,'user',$2,now())`, [ids[10], A.warehouse]).catch(() => null);
}, 120000);
afterAll(async () => { await dropDb(c, DB); });

const original = async (actor: string) => (await c.query(`select o.id from public.orders o where app_private.order_visible_for($1, o) order by 1`, [actor])).rows.map((r) => r.id as string);
const viaView = async (actor: string, view: string) => (await asApi(c, 'authenticated', actor, `select ${view === 'orders_api' ? 'id' : 'order_id as id'} from public.${view} order by 1`)).rows.map((r) => r.id as string);
const viaFacts = async (actor: string) => (await c.query(`select order_id as id from app_private.kpi_facts($1,'infinity') order by 1`, [actor])).rows.map((r) => r.id as string);

describe('fast-path row scope equals the original rule', () => {
  for (const role of ['administrator', 'sales_operations', 'sales', 'sales2', 'warehouse', 'finance'] as const) {
    it(`${role}: orders_api, order_milestones_api, order_events_api and kpi_facts expose exactly the orders order_visible_for allows`, async () => {
      const want = await original(A[role]);
      expect(await viaView(A[role], 'orders_api')).toEqual(want);
      expect(await viaView(A[role], 'order_milestones_api')).toEqual(want);
      expect(await viaFacts(A[role])).toEqual(want);
      const ev = await asApi(c, 'authenticated', A[role], `select distinct order_id from public.order_events_api`); for (const r of ev.rows) expect(want).toContain(r.order_id);
    });
  }
  it('the data really separates the roles (not a vacuous comparison)', async () => {
    const n = async (r: keyof Actors) => (await original(A[r] as string)).length;
    expect(await n('administrator')).toBe(12); expect(await n('sales_operations')).toBe(12);
    expect(await n('sales')).toBeGreaterThan(0); expect(await n('sales')).toBeLessThan(12); expect(await n('sales2')).toBeGreaterThan(0); expect(await n('sales')! + (await n('sales2'))).toBe(12);
    expect(await n('finance')).toBeGreaterThan(0); expect(await n('finance')).toBeLessThan(12); expect(await n('warehouse')).toBeGreaterThan(0); expect(await n('warehouse')).toBeLessThan(12);
  });
  it('an inactive user and an unknown user see nothing, in views and in kpi_facts', async () => {
    await c.query(`update public.profiles set active = false where id = $1`, [A.sales]);
    expect(await viaView(A.sales, 'orders_api')).toEqual([]); expect(await viaFacts(A.sales)).toEqual([]);
    await c.query(`update public.profiles set active = true where id = $1`, [A.sales]);
    const ghost = '00000000-0000-0000-0000-000000000099';
    expect(await viaView(ghost, 'orders_api')).toEqual([]); expect(await viaFacts(ghost)).toEqual([]);
    const anon = await asApi(c, 'anon', null, `select 1 from public.orders_api`); expect(anon.code).not.toBeNull();
  });
  it('a Sales user never sees another representative\'s orders even by id', async () => {
    const others = await c.query(`select id from public.orders where sales_representative_id = $1 limit 1`, [A.rep2Id]); expect(others.rows.length).toBe(1);
    const r = await asApi(c, 'authenticated', A.sales, `select id from public.orders_api where id = $1`, [others.rows[0].id]); expect(r.rows).toEqual([]);
  });
});
