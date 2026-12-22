import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, asApi, type Actors } from './helpers';
import { buildWarehouse } from '../../src/lib/analytics/warehouse';
import { buildDelivery } from '../../src/lib/analytics/delivery';
import { WH_STAT_SPECS } from '../../src/lib/analytics/warehouse';
import { DEL_STAT_SPECS, REP_SPECS } from '../../src/lib/analytics/delivery';
import type { SegmentsPayload } from '../../src/lib/kpi/engine';
import type { StatsPayload, RepCount } from '../../src/lib/analytics/stats';

/** Live updates at the database layer: after every real workflow command the warehouse and delivery models change for exactly the users who can see the order,
 *  each of those users has a signal to refresh on, and everyone else sees nothing new. (Browser-side Realtime delivery was built in Part 11 and is not exercised here.) */
const DB = 'sales_ops_wd_refresh_test'; let c: Client; let A: Actors; const R = { from: '2000-01-01T00:00:00Z', to: '2100-01-01T00:00:00Z' };
const WHO = ['sales_operations', 'sales', 'sales2', 'warehouse', 'finance'] as const; type Who = (typeof WHO)[number];
const SPECS = [...WH_STAT_SPECS, ...DEL_STAT_SPECS.filter((d) => !WH_STAT_SPECS.some((w) => w.key === d.key))];
const view = async (who: Who) => {
  const a = [A[who], R.from, R.to]; const seg = (await c.query(`select public.kpi_segments($1,$2,$3,'{}'::jsonb,'asof') as r`, a)).rows[0].r as SegmentsPayload;
  const stats = (await c.query(`select public.kpi_stats($1,$4::jsonb,$2,$3,'{}'::jsonb,'asof') as r`, [...a, JSON.stringify(SPECS)])).rows[0].r as StatsPayload;
  const reps = (await c.query(`select public.kpi_rep_counts($1,$4::jsonb,$2,$3,'{}'::jsonb,'asof') as r`, [...a, JSON.stringify(REP_SPECS)])).rows[0].r as RepCount[];
  const w = buildWarehouse(seg, stats, null), d = buildDelivery(seg, stats, null, reps);
  return { w, d, key: JSON.stringify({ w: w.cards.map((x) => x.display), s: w.stages.map((x) => [x.open, x.delayed]), d: d.cards.map((x) => x.display), r: d.reps.map((x) => [x.name, x.delivered, x.verified, x.unverified]) }) };
};
const all = async () => Object.fromEntries(await Promise.all(WHO.map(async (w) => [w, await view(w)]))) as Record<Who, Awaited<ReturnType<typeof view>>>;
const heard = async (who: Who, after: number, order: string) => { const r = await asApi(c, 'authenticated', A[who], `select order_id from public.sync_events where id > $1`, [after]); if (r.code) throw new Error(r.msg); return r.rows.some((x) => x.order_id === order); };
const maxId = async () => Number((await c.query(`select coalesce(max(id),0) m from public.sync_events`)).rows[0].m);
const sees = async (who: Who, order: string) => (await c.query(`select app_private.order_visible_for($1, o) v from public.orders o where o.id = $2`, [A[who], order])).rows[0].v as boolean;
const card = (v: Awaited<ReturnType<typeof view>>, id: string) => Number(v.w.cards.find((x) => x.id === id)?.display ?? v.d.cards.find((x) => x.id === id)?.display);

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('live updates for warehouse and delivery analytics', () => {
  it('each workflow step moves the order between stages for exactly the users who can see it, and signals each of them', async () => {
    const id = await newOrder(c, A, 'repId');
    const steps: [string, keyof Actors, Record<string, number>][] = [
      ['register', 'sales_operations', {}], ['warehouse_receive', 'warehouse', { received: 1, pending: 1 }], ['start_preparation', 'warehouse', { pending: -1, preparing: 1 }], ['complete_preparation', 'warehouse', {}],
      ['mark_ready', 'warehouse', { preparing: -1, ready: 1 }], ['record_delivery', 'warehouse', { ready: -1, total: 1, unverified: 1 }], ['verify_delivery', 'sales_operations', { unverified: -1, verified: 1 }]];
    let before = await all(); let moved = false;
    for (const [cmd, actor, delta] of steps) {
      const mark = await maxId(); await run(c, id, cmd, A[actor], cmd === 'record_delivery' ? { payload: { with_handover: true } } : {}); const after = await all();
      for (const w of WHO) {
        const visible = await sees(w, id), changed = before[w].key !== after[w].key, told = await heard(w, mark, id);
        if (w === 'sales2') { expect(changed, `${cmd}: sales2 unchanged`).toBe(false); expect(told, `${cmd}: sales2 not signalled`).toBe(false); }
        if (changed) expect(told, `${cmd}: ${w} changed so must be signalled`).toBe(true); if (!visible) { expect(changed, `${cmd}: ${w} cannot see it`).toBe(false); expect(told).toBe(false); }
        if (visible && ['sales_operations', 'sales', 'warehouse'].includes(w)) for (const [k, dv] of Object.entries(delta)) { const d = card(after[w], k) - card(before[w], k); expect(d, `${cmd}: ${w} ${k}`).toBe(dv); moved = true; }
      }
      before = after;
    }
    expect(moved).toBe(true);
    const fin = await all(); expect(card(fin.sales_operations, 'verified')).toBe(1); expect(card(fin.sales2, 'total')).toBe(0); expect(fin.sales.d.reps.map((r) => r.name)).toHaveLength(1);
  });
  it('an order that is delivered and then reversed leaves delivered-late and returns to overdue work', async () => {
    const id = await newOrder(c, A, 'repId'); await c.query(`update public.orders set expected_collection_at = '2026-01-12T00:00:00Z' where id = $1`, [id]);
    for (const [cmd, who] of [['register', 'sales_operations'], ['warehouse_receive', 'warehouse'], ['start_preparation', 'warehouse'], ['mark_ready', 'warehouse']] as const) await run(c, id, cmd, A[who]);
    const base = await view('sales_operations'); await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } }); const delivered = await view('sales_operations');
    expect([card(delivered, 'late') - card(base, 'late'), card(delivered, 'overdue') - card(base, 'overdue')]).toEqual([1, -1]);      // delivered after its date: history +1, open work −1
    await run(c, id, 'reverse_delivery', A.administrator, { reason: 'delivered to the wrong customer' }); const back = await view('sales_operations');
    expect([card(back, 'late') - card(base, 'late'), card(back, 'overdue') - card(base, 'overdue')]).toEqual([0, 0]);                  // reversed: no longer delivered-late, overdue again
  });
});
