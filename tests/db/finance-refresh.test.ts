import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, driveTo, asApi, errCode, type Actors } from './helpers';

/** Finance through the REAL workflow (transition_order), reconciled against an independent source: orders.payment_status and the confirmation records themselves, not the event replay the analytics use. */
const DB = 'sales_ops_fin_refresh_test'; let c: Client; let A: Actors; const R = { from: '2000-01-01T00:00:00Z', to: '2100-01-01T00:00:00Z' };
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const money = async (who: string, mode = 'asof') => (await c.query(`select public.kpi_finance_money($1,$2,$3,'{}'::jsonb,$4) as r`, [who, R.from, R.to, mode])).rows[0].r as Row;
const tot = (m: Row, ccy: string, k: string) => { const x = (m.currencies as Row[]).find((y) => y.currency === ccy)?.[k]; return x ? Number(x.total) : null; };
const heard = async (who: string, after: number, order: string) => { const r = await asApi(c, 'authenticated', who, `select order_id from public.sync_events where id > $1`, [after]); if (r.code) throw new Error(r.msg); return r.rows.some((x) => x.order_id === order); };
const maxId = async () => Number((await c.query(`select coalesce(max(id),0) m from public.sync_events`)).rows[0].m);
/** independent: sum of the latest confirmed record of every order whose CURRENT payment_status is Confirmed, per currency */
const independent = async (): Promise<Record<string, { s: number; n: number }>> => Object.fromEntries((await c.query(`select pc.currency, sum(pc.amount) s, count(pc.amount)::int n from public.orders o join lateral (select * from public.payment_confirmations x where x.order_id = o.id and x.action = 'confirmed' order by x.at desc, x.id desc limit 1) pc on true
  where o.payment_status = 'Confirmed' and pc.amount is not null group by pc.currency`)).rows.map((x) => [x.currency, { s: Number(x.s), n: x.n }]));

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

describe('finance through the real workflow', () => {
  it('confirm → reverse → reconfirm: receipts follow the in-force record; totals equal an independent sum; the same facts reach only authorised users', async () => {
    const mk = async (amount: number | null, ccy = 'EGP') => { const id = await newOrder(c, A, 'repId'); await c.query(`update public.orders set order_amount = $2, currency = $3 where id = $1`, [id, amount, ccy]); await driveTo(c, A, id, 'delivered'); return id; };
    const a = await mk(1000), b = await mk(500), d = await mk(null), u = await mk(200, 'USD');
    const before = await money(A.finance); expect(tot(before, 'EGP', 'receipts')).toBeNull(); expect(tot(before, 'EGP', 'balance')).toBe(1500);               // a and b unpaid; d has no amount (not summed)
    const mark = await maxId();
    await run(c, a, 'confirm_payment', A.finance, { payload: { amount: 900, currency: 'EGP', method: 'transfer' } }); await run(c, b, 'confirm_payment', A.finance, { payload: { amount: 500, currency: 'EGP' } });
    await run(c, d, 'confirm_payment', A.finance, {}); await run(c, u, 'confirm_payment', A.finance, { payload: { amount: 200, currency: 'USD' } });                  // d: no amount recorded
    let m = await money(A.finance); expect([tot(m, 'EGP', 'receipts'), tot(m, 'USD', 'receipts')]).toEqual([1400, 200]); expect(tot(m, 'EGP', 'balance')).toBeNull();                       // nothing outstanding once confirmed (a's 100 shortfall is a variance, not a balance)
    expect(Object.fromEntries(Object.entries(await independent()).map(([k, v]) => [k, v.s]))).toEqual({ EGP: 1400, USD: 200 });
    const seg = (await c.query(`select public.kpi_segments($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.finance, R.from, R.to])).rows[0].r.segments as Row[]; const n = (mm: string, s: string) => seg.find((x) => x.metric === mm && x.segment === s)?.n ?? 0;
    expect([n('fin_receipt', 'recorded'), n('fin_receipt', 'missing'), n('fin_receipt', 'variance')]).toEqual([3, 1, 1]);
    // reverse a's payment: its receipt disappears and the order is outstanding again (full order value, no partial receipts)
    await run(c, a, 'reverse_payment', A.finance, { reason: 'bank returned the transfer' }); m = await money(A.finance); expect([tot(m, 'EGP', 'receipts'), tot(m, 'EGP', 'balance')]).toEqual([500, 1000]);
    expect(Object.fromEntries(Object.entries(await independent()).map(([k, v]) => [k, v.s]))).toEqual({ EGP: 500, USD: 200 });
    // reconfirm with the corrected amount: counted once, at the latest record
    await run(c, a, 'confirm_payment', A.finance, { payload: { amount: 1000, currency: 'EGP' } }); m = await money(A.finance); expect([tot(m, 'EGP', 'receipts'), tot(m, 'EGP', 'balance')]).toEqual([1500, null]);
    expect(Object.fromEntries(Object.entries(await independent()).map(([k, v]) => [k, v.s]))).toEqual({ EGP: 1500, USD: 200 });
    // a second confirmation of an already confirmed order is refused and changes nothing (E-case: repeated event)
    expect(await errCode(run(c, a, 'confirm_payment', A.finance, { payload: { amount: 5000, currency: 'EGP' } }))).toBe('SO001'); expect(tot(await money(A.finance), 'EGP', 'receipts')).toBe(1500);
    // permissions: only finance/administrator may confirm payments; Sales and Sales Operations never see receipts
    expect(await errCode(run(c, b, 'confirm_payment', A.sales_operations, { payload: { amount: 1 } }))).not.toBe('NO_ERROR'); expect(await errCode(run(c, b, 'reverse_payment', A.warehouse, { reason: 'x' }))).not.toBe('NO_ERROR');
    for (const who of [A.sales, A.sales_operations]) { const mm = await money(who); expect(mm.receipts_visible).toBe(false); expect(tot(mm, 'EGP', 'receipts')).toBeNull(); expect(tot(mm, 'EGP', 'order_value')).not.toBeNull(); }
    expect((await money(A.warehouse)).currencies).toEqual([]);
    // live updates: every change above was signalled to finance and the administrator, never to the other representative; the signals carry no money
    expect(await heard(A.finance, mark, a)).toBe(true); expect(await heard(A.administrator, mark, a)).toBe(true); expect(await heard(A.sales2, mark, a)).toBe(false);
    const cols = (await c.query(`select column_name from information_schema.columns where table_schema='public' and table_name='sync_events'`)).rows.map((x) => x.column_name); expect(cols.filter((x) => /amount|currency|money|total/i.test(x))).toEqual([]);
    // the stored history is intact: both confirmations, the reversal and the reconfirmation are all still there
    expect((await c.query(`select action, count(*)::int n from public.payment_confirmations where order_id = $1 group by action order by action`, [a])).rows).toEqual([{ action: 'confirmed', n: 2 }, { action: 'reversed', n: 1 }]);
  });
  it('verification pending does not block payment: a delivered, unverified order can be confirmed and is reported as such', async () => {
    const id = await newOrder(c, A, 'repId'); await c.query(`update public.orders set order_amount = 300 where id = $1`, [id]); await driveTo(c, A, id, 'delivered'); await run(c, id, 'confirm_payment', A.finance, { payload: { amount: 300, currency: 'EGP' } });
    const o = (await c.query(`select delivery_confirmation_status, payment_status, order_status from public.orders where id = $1`, [id])).rows[0]; expect(o).toEqual({ delivery_confirmation_status: 'Pending Confirmation', payment_status: 'Confirmed', order_status: 'Delivered' });   // not Completed: verification is still pending
    const s = (await c.query(`select public.kpi_segments($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.finance, R.from, R.to])).rows[0].r.segments as Row[]; expect(s.find((x) => x.metric === 'fin_confirmed' && x.segment === 'verification_pending')!.n).toBeGreaterThan(0);
  });
});
