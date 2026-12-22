import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, type Actors } from '../db/helpers';
import { parseListQuery } from '../../src/lib/list-query';

const DB = 'sales_ops_injection_test'; let c: Client; let A: Actors;
beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); await newOrder(c, A, 'repId'); }, 120000);
afterAll(async () => { await dropDb(c, DB); });
const EVIL = ["'; drop table public.orders; --", "' or '1'='1", '%\' || (select pg_sleep(5)) || \'', '\\', '"; delete from public.order_stage_events; --', '<script>alert(1)</script>', '\u0000x', 'x'.repeat(5000)];
const count = async (t: string) => (await c.query(`select count(*)::int n from public.${t}`)).rows[0].n as number;

describe('injection-shaped input', () => {
  it('history, snapshot and activity filters treat hostile text as data: no error, no leak, no change, no delay', async () => {
    const before = [await count('orders'), await count('order_stage_events')]; const t0 = Date.now();
    for (const e of EVIL) for (const key of ['order', 'customer', 'user', 'dept', 'status', 'kind']) {
      const f = JSON.stringify({ [key]: e.replace('\u0000', '') });
      for (const sql of [`select public.history_events($1,$2::jsonb,5,0)`, `select public.history_snapshot($1,now(),'recorded',$2::jsonb,5,0)`, `select public.history_activity($1,$2::jsonb,5,0)`]) { const r = await c.query(sql, [A.administrator, f]); expect(r.rows[0]).toBeTruthy(); }
    }
    expect(Date.now() - t0).toBeLessThan(40000); expect([await count('orders'), await count('order_stage_events')]).toEqual(before);
  });
  it('malformed identifiers and dates are rejected or ignored, never executed', async () => {
    for (const f of [{ rep: "x'; drop table public.orders;--" }, { from: 'not a date' }, { user: "00000000-0000-0000-0000-000000000000' or true" }]) await c.query(`select public.history_events($1,$2::jsonb,5,0)`, [A.administrator, JSON.stringify(f)]).catch((e) => expect(String((e as Error).message)).toMatch(/invalid|syntax|timestamp|uuid/i));
    expect(await count('orders')).toBeGreaterThan(0);
  });
  it('the KPI engine and drill-downs refuse unknown metrics and hostile segments safely', async () => {
    for (const e of EVIL.slice(0, 5)) { const r = await c.query(`select public.kpi_drilldown($1,$2,$3,now() - interval '30 days',now(),'{}'::jsonb,'asof',5,0) as r`, [A.administrator, e, e]).catch(() => null); if (r) expect(JSON.stringify(r.rows[0].r)).not.toMatch(/drop table/); }
    expect(await count('orders')).toBeGreaterThan(0);
  });
  it('list queries only sort and filter by allow-listed columns', () => {
    const cols = [{ key: 'order_number', label: 'Order', sortable: true }, { key: 'customer_name', label: 'Customer', sortable: true }, { key: 'notes', label: 'Notes' }];
    const q = parseListQuery({ sort: 'customer_name; drop table orders', dir: 'sideways', q: "' or 1=1 --", size: '99999999', page: '-3' }, cols as never, { defaultSort: 'order_number' });
    expect(q.sort).toBe('order_number'); expect(q.page).toBeGreaterThanOrEqual(1); expect(q.size).toBeLessThanOrEqual(200); expect(JSON.stringify(q)).not.toMatch(/drop table/);
  });
});
