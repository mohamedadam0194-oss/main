import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, errCode, asApi, key, type Actors } from './helpers';

const DB = 'sales_ops_sales_reps_test';
let c: Client; let A: Actors;
const add = (actor: string, name: string) => c.query(`select public.admin_add_sales_rep($1,$2) as r`, [actor, name]).then((r) => r.rows[0].r as { id: string; name: string });

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('sales representatives can be added by name only', () => {
  it('an administrator adds one with no login, and it is logged', async () => {
    const r = await add(A.administrator, '  Mahmoud Gamal  ');
    expect(r.name).toBe('Mahmoud Gamal');
    const row = (await c.query(`select name, profile_id, active from public.sales_representatives where id = $1`, [r.id])).rows[0];
    expect(row).toEqual({ name: 'Mahmoud Gamal', profile_id: null, active: true });
    expect((await c.query(`select count(*)::int n from public.activity_logs where action = 'sales_rep_added' and entity_id = $1`, [r.id])).rows[0].n).toBe(1);
  });
  it('every other role is refused, and API roles cannot call the functions', async () => {
    for (const who of [A.sales_operations, A.sales, A.warehouse, A.finance]) expect(await errCode(add(who, 'Someone'))).toBe('SO003');
    const r = await asApi(c, 'authenticated', A.administrator, `select public.admin_add_sales_rep($1,'X')`, [A.administrator]) as { code?: string };
    expect(r.code).toBe('42501');
  });
  it('rejects an empty, over-long or duplicate name (ignoring case and spaces)', async () => {
    expect(await errCode(add(A.administrator, '   '))).toBe('SO004');
    expect(await errCode(add(A.administrator, 'x'.repeat(101)))).toBe('SO004');
    expect(await errCode(add(A.administrator, 'mahmoud gamal'))).toBe('SO004');
  });
  it('an order can be created for a rep with no login, and the rep can be deactivated', async () => {
    const rep = (await c.query(`select id from public.sales_representatives where name = 'Mahmoud Gamal'`)).rows[0].id;
    const res = (await c.query(`select public.create_order($1,$2,$3,'Customer','01012345678', now() - interval '1 hour','Item') as r`, [A.sales_operations, key() + 'abcdefgh', rep])).rows[0].r;
    expect(res.created).toBe(true);
    await c.query(`select public.admin_set_sales_rep_active($1,$2,false)`, [A.administrator, rep]);
    expect((await c.query(`select active from public.sales_representatives where id = $1`, [rep])).rows[0].active).toBe(false);
    expect(await errCode(c.query(`select public.create_order($1,$2,$3,'Customer','01012345678', now() - interval '1 hour','Item') as r`, [A.sales_operations, key() + 'zzzzzzzz', rep]))).toBe('SO004');
    expect(await errCode(c.query(`select public.admin_set_sales_rep_active($1,$2,true)`, [A.sales_operations, rep]))).toBe('SO003');
  });
});
