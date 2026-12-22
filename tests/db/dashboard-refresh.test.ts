import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, asApi, type Actors } from './helpers';
import { buildCards, buildOps } from '../../src/lib/dashboard/build';
import type { SegmentsPayload } from '../../src/lib/kpi/engine';

/** "Immediate, permission-safe updates" at the database layer: after every real workflow command, each user's dashboard figures change exactly when the order is in their scope,
 *  every user whose figures changed has a signal to refresh on, and users who may not see the order neither see different figures nor receive a signal about it.
 *  The browser half (Realtime delivery -> router.refresh) was built and tested in Part 11 and is NOT exercised here. */
const DB = 'sales_ops_dashboard_refresh_test'; let c: Client; let A: Actors;
const R = { from: '2000-01-01T00:00:00Z', to: '2100-01-01T00:00:00Z' };
const WHO = ['sales_operations', 'sales', 'sales2', 'warehouse', 'finance'] as const; type Who = (typeof WHO)[number];
const view = async (who: Who) => {
  const p = (await c.query(`select public.kpi_segments($1,$2,$3,'{}'::jsonb,'asof') as r`, [A[who], R.from, R.to])).rows[0].r as SegmentsPayload;
  return JSON.stringify({ cards: buildCards(p, null).map((x) => [x.id, x.display]), ops: buildOps(p).map((x) => [x.id, x.n]) });
};
const all = async () => Object.fromEntries(await Promise.all(WHO.map(async (w) => [w, await view(w)]))) as Record<Who, string>;
const heard = async (who: Who, after: number, order: string) => { const r = await asApi(c, 'authenticated', A[who], `select order_id from public.sync_events where id > $1`, [after]); if (r.code) throw new Error(r.msg); return r.rows.some((x) => x.order_id === order); };
const maxId = async () => Number((await c.query(`select coalesce(max(id),0) m from public.sync_events`)).rows[0].m);
const sees = async (who: Who, order: string) => (await c.query(`select app_private.order_visible_for($1, o) v from public.orders o where o.id = $2`, [A[who], order])).rows[0].v as boolean;

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('two-user refresh', () => {
  it('through the whole workflow every affected user sees new figures and gets a signal; nobody else does', async () => {
    const id = await newOrder(c, A, 'repId');      // belongs to representative A (user "sales"); user "sales2" owns another representative
    const steps: [string, keyof Actors][] = [['register', 'sales_operations'], ['warehouse_receive', 'warehouse'], ['start_preparation', 'warehouse'], ['complete_preparation', 'warehouse'], ['mark_ready', 'warehouse'], ['record_delivery', 'warehouse'], ['verify_delivery', 'sales_operations'], ['confirm_payment', 'finance']];
    let before = await all(); const log: string[] = [];
    for (const [cmd, actor] of steps) {
      const mark = await maxId(); const r = await run(c, id, cmd, A[actor], cmd === 'record_delivery' ? { payload: { with_handover: true } } : {}); expect(r.replayed).toBe(false);
      const after = await all();
      for (const w of WHO) {
        const visible = await sees(w, id), changed = before[w] !== after[w], told = await heard(w, mark, id);
        if (w === 'sales2') { expect(changed, `${cmd}: sales2 figures must not change`).toBe(false); expect(told, `${cmd}: sales2 must not be signalled`).toBe(false); }
        if (changed) expect(told, `${cmd}: ${w}'s figures changed, so ${w} must receive a signal`).toBe(true);
        if (!visible) { expect(changed, `${cmd}: ${w} cannot see the order, so nothing may change`).toBe(false); expect(told, `${cmd}: ${w} cannot see the order, so no signal`).toBe(false); }
        log.push(`${cmd}:${w}:${visible ? (changed ? 'changed' : 'same') : 'hidden'}`);
      }
      before = after;
    }
    // the staff user, the owning rep and finance (once delivered) end on the same final figures; the other rep never moved
    const final = await all(); const cards = (who: Who) => JSON.parse(final[who]).cards as [string, string][]; const val = (who: Who, k: string) => cards(who).find((x) => x[0] === k)![1];
    for (const who of ['sales_operations', 'sales'] as const) expect([val(who, 'received'), val(who, 'delivered'), val(who, 'completed'), val(who, 'payment_confirmed')]).toEqual(['1', '1', '1', '1']);
    expect([val('sales2', 'received'), val('sales2', 'completed')]).toEqual(['0', '0']); expect(val('finance', 'payment_confirmed')).toBe('1');
    expect(log.some((l) => l.endsWith(':hidden'))).toBe(true);    // the test did exercise users who may not see the order
  });
  it('cancelling moves the order out of Received/Pending and into Cancelled for exactly the users who can see it', async () => {
    const id = await newOrder(c, A, 'rep2Id'); await run(c, id, 'register', A.sales_operations); const before = await all(); const mark = await maxId();
    await run(c, id, 'cancel', A.sales_operations, { reason: 'customer withdrew' }); const after = await all();
    const card = (s: string, k: string) => (JSON.parse(s).cards as [string, string][]).find((x) => x[0] === k)![1];
    for (const w of ['sales_operations', 'sales2'] as const) { expect(Number(card(after[w], 'cancelled')) - Number(card(before[w], 'cancelled'))).toBe(1); expect(Number(card(before[w], 'received')) - Number(card(after[w], 'received'))).toBe(1); expect(await heard(w, mark, id)).toBe(true); }
    expect(card(after.sales, 'cancelled')).toBe(card(before.sales, 'cancelled')); expect(await heard('sales', mark, id)).toBe(false);
  });
});
