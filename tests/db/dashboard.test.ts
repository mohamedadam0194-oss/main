import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, asApi, type Actors } from './helpers';
import { presetRange, customRange, DATE_PRESETS, type DatePreset } from '../../src/lib/date-presets';
import { buildCards, buildOps } from '../../src/lib/dashboard/build';
import { CARDS } from '../../src/lib/dashboard/config';
import type { SegmentsPayload } from '../../src/lib/kpi/engine';
import { oracleSets, oracleExtSets, randomFixtures, cairoBucket, milestonesAt, type FxOrder, type Sets } from '../helpers/kpi-oracle';

const DB = 'sales_ops_dashboard_test';
const inserted: FxOrder[] = [];
let c: Client; let A: Actors; let WH: string; let FIN: string; const keyOf = new Map<string, string>(); const ids = new Map<string, string>();
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ev = (type: string, eff: string, rec?: string) => ({ type, eff, rec });
const EXT = new Set(['cancelled', 'verification_events', 'payment_events', 'trend_delivery_rate', 'trend_payment_rate', 'ops']);

async function insertFixture(orders: FxOrder[], amounts: Record<string, { amount: number; currency?: string } | null> = {}) {
  for (const o of orders) {
    inserted.push(o);
    const dept = o.dept === 'wh' ? WH : o.dept === 'fin' ? FIN : null; const amt = amounts[o.key];
    const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at, responsible_department_id, order_amount, currency)
      values ($1,'0100 000 0001',$2,$3,'fixture',$4,$5,$5,$6,$7,$8,$9) returning id, order_number`, [`Fixture ${o.key}`, o.rep === 'a' ? A.repId : A.rep2Id, o.received, A.administrator, o.created ?? o.received, o.expected ?? null, dept, amt?.amount ?? null, amt?.currency ?? 'EGP']);
    const oid = r.rows[0].id as string; ids.set(o.key, oid); keyOf.set(r.rows[0].order_number, o.key); const evIds: string[] = [];
    for (const [i, e] of o.events.entries()) {
      const x = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator','fixture',$6) returning id`, [oid, e.type, e.eff, e.rec ?? e.eff, A.administrator, e.corrects !== undefined ? evIds[e.corrects] : null]);
      evIds[i] = x.rows[0].id;
    }
  }
}
const allSets = async (range: { from: string; to: string }, mode: string, filters: Row = {}, actor = A.administrator): Promise<Sets> => {
  const r = await c.query(`select metric, segment, order_number from app_private.kpi_members_all($1,$2,$3,$4::jsonb,$5)`, [actor, range.from, range.to, JSON.stringify(filters), mode]);
  const m: Sets = new Map(); for (const x of r.rows) { if (!EXT.has(x.metric)) continue; const k = `${x.metric}|${x.segment}`; if (!m.has(k)) m.set(k, new Map()); m.get(k)!.set(keyOf.get(x.order_number) ?? x.order_number, null); } return m;
};
const seg = async (range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator) => {
  const p = (await c.query(`select public.kpi_segments($1,$2,$3,$4::jsonb,$5) as r`, [actor, range.from, range.to, JSON.stringify(filters), mode])).rows[0].r;
  return (m: string, s: string) => (p.segments as Row[]).find((x) => x.metric === m && x.segment === s)?.n ?? 0;
};
const full = (y: number, key: string, over: Partial<FxOrder> = {}): FxOrder => ({ key, received: `${y}-01-05T08:00:00Z`, expected: `${y}-01-10T12:00:00Z`, rep: 'a', dept: 'wh', events: [
  ev('order_registered', `${y}-01-05T08:30:00Z`), ev('warehouse_received', `${y}-01-05T09:00:00Z`), ev('preparation_started', `${y}-01-05T10:00:00Z`), ev('preparation_completed', `${y}-01-05T11:30:00Z`), ev('ready_for_collection', `${y}-01-05T12:00:00Z`),
  ev('customer_handover', `${y}-01-06T07:00:00Z`), ev('delivery_recorded', `${y}-01-06T08:00:00Z`), ev('delivery_verified', `${y}-01-06T10:00:00Z`), ev('payment_confirmed', `${y}-01-06T11:00:00Z`)], ...over });
const yr = (y: number) => ({ from: `${y}-01-01T00:00:00Z`, to: `${y + 1}-01-01T00:00:00Z` });
const series = async (specs: Row[], range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator) =>
  (await c.query(`select public.kpi_series($1,$2::jsonb,$3,$4,$5::jsonb,$6) as r`, [actor, JSON.stringify(specs), range.from, range.to, JSON.stringify(filters), mode])).rows[0].r as { axes: Record<string, string[]>; rows: { key: string; bucket: string; segment: string; n: number }[] };

beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  WH = (await c.query(`select id from public.departments where code='warehouse'`)).rows[0].id; FIN = (await c.query(`select id from public.departments where code='finance'`)).rows[0].id;
});
afterAll(async () => { await dropDb(c, DB); });

describe('hand-calculated dashboard scenarios', () => {
  it('cancelled card: counted by cancellation time, once, and a cancellation undone is not counted', async () => {
    const y = 2051; await insertFixture([
      { key: 'x1', received: `${y}-01-05T08:00:00Z`, rep: 'a', events: [ev('order_cancelled', `${y}-01-06T08:00:00Z`)] },
      { key: 'x2', received: `${y}-01-05T08:00:00Z`, rep: 'a', events: [ev('order_cancelled', `${y}-01-06T08:00:00Z`), ev('order_uncancelled', `${y}-01-07T08:00:00Z`)] },
      { key: 'x3', received: `${y - 1}-12-20T08:00:00Z`, rep: 'a', events: [ev('order_cancelled', `${y}-01-02T08:00:00Z`)] },     // received last year, cancelled this year
      { key: 'x4', received: `${y}-01-05T08:00:00Z`, rep: 'a', events: [ev('order_cancelled', `${y + 1}-02-02T08:00:00Z`)] }]);       // cancelled after the range
    const n = await seg(yr(y)); expect(n('cancelled', 'orders')).toBe(2); expect(n('received', 'orders')).toBe(2);   // cancelled: x1 and x3 (by cancellation time). received: x2 (un-cancelled) and x4 (cancelled only after the cutoff); x1 is cancelled, x3 was received last year
    const cur = await seg(yr(y), 'current'); expect(cur('cancelled', 'orders')).toBe(2);
    const inRange = await seg({ from: `${y}-01-01T00:00:00Z`, to: `${y}-01-06T00:00:00Z` }); expect(inRange('cancelled', 'orders')).toBe(1);   // only x3 before 6 Jan
  });
  it('operational snapshot sets and their documented overlaps', async () => {
    const y = 2052; const e = full(y, 'base').events;
    await insertFixture([
      { ...full(y, 'in-wh'), events: e.slice(0, 3) },                       // received by warehouse, preparing -> in warehouse
      { ...full(y, 'ready'), events: e.slice(0, 5) },                       // ready, not handed over -> ready AND waiting
      { ...full(y, 'handed'), events: e.slice(0, 6) },                      // handed over, delivery not recorded -> ready, NOT waiting
      { ...full(y, 'deliv-unver'), events: e.slice(0, 7) },                 // delivered, nothing confirmed -> unverified AND awaiting payment
      { ...full(y, 'deliv-ver'), events: e.slice(0, 8) },                   // verified, payment pending -> awaiting payment only
      { ...full(y, 'done') }]);                                             // completed -> in no operational list
    const n = await seg(yr(y));
    expect([n('ops', 'in_warehouse'), n('ops', 'ready_for_collection'), n('ops', 'waiting_collection'), n('ops', 'delivered_unverified'), n('ops', 'delivered_awaiting_payment')]).toEqual([1, 2, 1, 1, 2]);
    const sets = await allSets(yr(y), 'asof'); const keys = (s: string) => [...(sets.get(`ops|${s}`)?.keys() ?? [])].sort();
    expect(keys('in_warehouse')).toEqual(['in-wh']); expect(keys('ready_for_collection')).toEqual(['handed', 'ready']); expect(keys('waiting_collection')).toEqual(['ready']);
    expect(keys('delivered_unverified')).toEqual(['deliv-unver']);
    expect(keys('delivered_awaiting_payment')).toEqual(['deliv-unver', 'deliv-ver']);
    expect(sets.get('ops|in_warehouse')?.has('done')).toBeFalsy();
    const delayed = (await allSets(yr(y), 'asof')).get('ops|delayed_dept:warehouse') ?? new Map(); expect([...delayed.keys()].sort()).toEqual(['handed', 'in-wh', 'ready']);   // expected 10 Jan has passed and nothing was delivered; delivered and completed orders are not delayed
  });
  it('delayed by department uses the order’s responsible department and "unassigned" when none', async () => {
    const y = 2053; await insertFixture([{ key: 'd1', received: `${y}-01-02T08:00:00Z`, expected: `${y}-01-03T08:00:00Z`, rep: 'a', dept: 'wh', events: [] }, { key: 'd2', received: `${y}-01-02T08:00:00Z`, expected: `${y}-01-03T08:00:00Z`, rep: 'a', dept: 'fin', events: [] },
      { key: 'd3', received: `${y}-01-02T08:00:00Z`, expected: `${y}-01-03T08:00:00Z`, rep: 'a', dept: null, events: [] }, { key: 'd4', received: `${y}-01-02T08:00:00Z`, expected: `${y + 5}-01-03T08:00:00Z`, rep: 'a', dept: 'wh', events: [] }]);
    const sets = await allSets(yr(y), 'asof'); const k = (m: string) => [...(sets.get(m)?.keys() ?? [])];
    expect(k('ops|delayed_dept:warehouse')).toContain('d1'); expect(k('ops|delayed_dept:warehouse')).not.toContain('d4'); expect(k('ops|delayed_dept:finance')).toContain('d2'); expect(k('ops|delayed_dept:unassigned')).toContain('d3');   // d4's date is in the future; earlier-year backlog is legitimately included too
    const n = await seg(yr(y)); expect(['warehouse', 'finance', 'unassigned'].reduce((a, d) => a + n('ops', `delayed_dept:${d}`), 0)).toBe(n('delayed', 'orders'));   // the department split adds up to the delayed card (no SLA configured: only the deadline test applies)
  });
  it('money: only real records, per currency, orders without an amount are counted not zeroed', async () => {
    const y = 2054; const o = (k: string, over: Partial<FxOrder> = {}) => full(y, k, over); const e = o('t').events;
    await insertFixture([o('m1'), o('m2'), o('m3'), { ...o('m4'), events: e.slice(0, 8) }, { ...o('m5'), events: e.slice(0, 8) }, { ...o('m6'), events: e.slice(0, 8) }],
      { m1: { amount: 1000 }, m2: { amount: 250.5 }, m3: null, m4: { amount: 400 }, m5: { amount: 100, currency: 'USD' }, m6: null });
    for (const k of ['m1', 'm2', 'm3']) {   // payment records: m1 confirmed 900 (differs from order amount: the RECORD wins), m2 confirmed with no amount, m3 confirmed then reversed then confirmed 70 USD
      const evr = (await c.query(`select id from public.order_stage_events where order_id=$1 and event_type='payment_confirmed'`, [ids.get(k)])).rows[0].id;
      const rec = async (action: string, amount: number | null, cur: string | null, at: string) => c.query(`insert into public.payment_confirmations (order_id, action, actor_id, at, reason, amount, currency, event_id) values ($1,$2,$3,$4,'fixture',$5,$6,$7)`, [ids.get(k), action, A.administrator, at, amount, cur, evr]);
      if (k === 'm1') await rec('confirmed', 900, 'EGP', `${y}-01-06T11:00:00Z`); if (k === 'm2') await rec('confirmed', null, null, `${y}-01-06T11:00:00Z`);
      if (k === 'm3') { await rec('confirmed', 55, 'USD', `${y}-01-06T11:00:00Z`); await rec('reversed', null, null, `${y}-01-06T12:00:00Z`); await rec('confirmed', 70, 'USD', `${y}-01-06T13:00:00Z`); }
    }
    const money = (await c.query(`select public.kpi_money($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, yr(y).from, yr(y).to])).rows[0].r;
    const by = Object.fromEntries((money.currencies as Row[]).map((x) => [x.currency, x]));
    expect(money.visible).toBe(true); expect(Number(by.EGP.confirmed_amount)).toBe(900); expect(by.EGP.confirmed_with_amount).toBe(1);                // m2 has no amount recorded
    expect(Number(by.USD.confirmed_amount)).toBe(70); expect(by.USD.confirmed_with_amount).toBe(1);                                                      // only the latest non-reversed record of m3
    expect(Number(by.EGP.pending_amount)).toBe(400); expect(by.EGP.pending_with_amount).toBe(1); expect(Number(by.USD.pending_amount)).toBe(100);       // m4 (EGP) and m5 (USD); m6 has no amount
    expect(money.confirmed_without_amount).toBe(1); expect(money.pending_without_amount).toBe(1);
    const wh = (await c.query(`select public.kpi_money($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.warehouse, yr(y).from, yr(y).to])).rows[0].r; expect(wh).toEqual({ visible: false, receipts_visible: false, currencies: [] });   // amounts are masked from the warehouse
    expect((await c.query(`select public.kpi_money($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, yr(2060).from, yr(2060).to])).rows[0].r.currencies).toEqual([]);     // nothing in range: no invented zeros
  });
  it('series: zero-filled axes, Cairo midnight boundaries, Sunday weeks, months', async () => {
    const y = 2055; await insertFixture([{ key: 's1', received: `${y}-03-01T21:59:59Z`, rep: 'a', events: [] }, { key: 's2', received: `${y}-03-01T22:00:00Z`, rep: 'a', events: [] }, { key: 's3', received: `${y}-03-04T10:00:00Z`, rep: 'a', events: [] }]);
    const R = { from: `${y}-02-28T22:00:00Z`, to: `${y}-03-07T22:00:00Z` };   // 1 Mar 00:00 Cairo (UTC+2) .. 8 Mar 00:00
    const s = await series([{ key: 'in', metric: 'received', segments: ['orders'], bucket: 'day' }, { key: 'wk', metric: 'received', segments: ['orders'], bucket: 'week' }, { key: 'mo', metric: 'received', segments: ['orders'], bucket: 'month' }], R);
    expect(s.axes.day).toEqual(['2055-03-01', '2055-03-02', '2055-03-03', '2055-03-04', '2055-03-05', '2055-03-06', '2055-03-07']);
    const cnt = (key: string) => Object.fromEntries(s.rows.filter((r) => r.key === key).map((r) => [r.bucket, r.n]));
    expect(cnt('in')).toEqual({ '2055-03-01': 1, '2055-03-02': 1, '2055-03-04': 1 });                      // 21:59:59Z = 23:59:59 on 1 Mar in Cairo; 22:00:00Z = 00:00 on 2 Mar
    expect(s.axes.week).toEqual([cairoBucket(Date.parse(R.from), 'week'), cairoBucket(Date.parse(R.to) - 1, 'week')]);   // 7 Mar is a Sunday: a new week begins on the last day
     expect(s.axes.month).toEqual(['2055-03-01']); expect(cnt('mo')).toEqual({ '2055-03-01': 3 });
  });
  it('series refuses absurd or malformed requests', async () => {
    const R = yr(2056);
    await expect(c.query(`select public.kpi_series($1,'[{"key":"a","metric":"received","segments":["orders"],"bucket":"hour"}]'::jsonb,$2,$3)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
    await expect(c.query(`select public.kpi_series($1,'[]'::jsonb,$2,$3)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
    await expect(c.query(`select public.kpi_series($1,'[{"key":"a","metric":"received","segments":["orders"],"bucket":"day"}]'::jsonb,$2,'2062-01-01')`, [A.administrator, R.from])).rejects.toMatchObject({ code: 'SO004' });   // >400 daily buckets
    await expect(c.query(`select public.kpi_series('00000000-0000-4000-8000-000000000000','[{"key":"a","metric":"received","segments":["orders"],"bucket":"day"}]'::jsonb,$1,$2)`, [R.from, R.to])).rejects.toMatchObject({ code: 'SO003' });
  });
});

describe('independent oracle for the dashboard extensions (random fixtures)', () => {
  const orders: FxOrder[] = [];
  const ranges = [{ name: 'Jan Cairo', from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' }, { name: 'one day', from: '2026-01-14T22:00:00Z', to: '2026-01-15T22:00:00Z' }, { name: 'Dec', from: '2025-11-30T22:00:00Z', to: '2025-12-31T22:00:00Z' }, { name: 'long', from: '2025-12-20T00:00:00Z', to: '2026-03-01T00:00:00Z' }];
  beforeAll(async () => { for (const seed of [44, 55, 66]) orders.push(...randomFixtures(seed, 50)); await insertFixture(orders); });
  for (const mode of ['asof', 'current'] as const) it(`${mode}: cancelled, confirmations, trend cohorts and every operational list equal the oracle under several filters`, async () => {
    const fsets: { db: Row; or: Row }[] = [{ db: {}, or: {} }, { db: { rep: A.repId }, or: { rep: 'a' } }, { db: { delivery: 'delivered' }, or: { delivery: 'delivered' } }, { db: { basis: 'created_at' }, or: { basis: 'created_at' } }];
    for (const r of ranges) for (const f of fsets) {
      const sql = await allSets(r, mode, f.db); const oracle = oracleExtSets(orders, r, mode, f.or);
      for (const k of new Set([...sql.keys(), ...oracle.keys()])) expect([...(sql.get(k)?.keys() ?? [])].sort(), `${mode}/${r.name}/${JSON.stringify(f.or)} :: ${k}`).toEqual([...(oracle.get(k)?.keys() ?? [])].sort());
    }
  }, 120000);
  it('daily, weekly and monthly series equal an independent bucketing of the same orders (Intl, not SQL)', async () => {
    const R = ranges[3]; const cutoff = Date.parse(R.to); const inSet = oracleSets(orders, R, 'asof').get('delivered|orders') ?? new Map();
    for (const grain of ['day', 'week', 'month'] as const) {
      const s = await series([{ key: 'd', metric: 'delivered', segments: ['orders'], bucket: grain }], R); const got = Object.fromEntries(s.rows.map((r) => [r.bucket, r.n]));
      const want: Record<string, number> = {}; for (const o of orders) if (inSet.has(o.key)) { const t = milestonesAt(o, cutoff).del!; const b = cairoBucket(t, grain); want[b] = (want[b] ?? 0) + 1; }
      expect(got, grain).toEqual(want); expect(Object.values(got).reduce((a, b) => a + b, 0)).toBe(inSet.size); for (const b of Object.keys(got)) expect(s.axes[grain]).toContain(b);   // every bucket sits on the axis
      expect(new Set(s.axes[grain]).size).toBe(s.axes[grain].length);
    }
  });
  it('per-representative figures add up to the totals and use the same sets', async () => {
    const R = ranges[0]; const rows = (await c.query(`select public.kpi_by_rep($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, R.from, R.to])).rows[0].r as Row[];
    const n = await seg(R); const sum = (k: string) => rows.reduce((a, x) => a + x[k], 0);
    expect([sum('received'), sum('delivered'), sum('completed')]).toEqual([n('received', 'orders'), n('delivered', 'orders'), n('completed', 'orders')]); expect([sum('cohort'), sum('cohort_delivered')]).toEqual([n('delivery_completion', 'denominator'), n('delivery_completion', 'numerator')]);
    const oracle = oracleSets(orders, R, 'asof'); const a = [...(oracle.get('received|orders')?.keys() ?? [])].filter((k) => orders.find((o) => o.key === k)!.rep === 'a').length;
    expect(rows.find((x) => x.rep_id === A.repId)?.received ?? 0).toBe(a);
    for (const x of rows) { const d = (await c.query(`select public.kpi_drilldown($1,'received','orders',$2,$3,$4::jsonb,'asof',500,0) as r`, [A.administrator, R.from, R.to, JSON.stringify({ rep: x.rep_id })])).rows[0].r; expect(d.total, x.name).toBe(x.received); }   // drill by rep = the number on the chart
  });
  it('a Sales user’s dashboard data covers only their representative; operational lists and series are scoped too', async () => {
    const R = ranges[0]; const all = await seg(R), mine = await seg(R, 'asof', {}, A.sales), other = await seg(R, 'asof', {}, A.sales2);
    for (const [m, s] of [['ops', 'ready_for_collection'], ['ops', 'delivered_unverified'], ['cancelled', 'orders'], ['payment_events', 'confirmed']]) expect(mine(m, s) + other(m, s), `${m}/${s}`).toBe(all(m, s));
    const rep = (await c.query(`select public.kpi_by_rep($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.sales, R.from, R.to])).rows[0].r as Row[]; expect(rep.map((x) => x.rep_id)).toEqual([A.repId]);
    const s = await series([{ key: 'r', metric: 'received', segments: ['orders'], bucket: 'month' }], R, 'asof', {}, A.sales); expect(s.rows.reduce((a, x) => a + x.n, 0)).toBe(mine('received', 'orders'));
  });
  it('API roles cannot call the new functions', async () => {
    for (const fn of [`public.kpi_series('${A.administrator}','[]'::jsonb,now(),now()+interval '1 day')`, `public.kpi_by_rep('${A.administrator}',now(),now()+interval '1 day')`, `public.kpi_money('${A.administrator}',now(),now()+interval '1 day')`]) {
      expect((await asApi(c, 'authenticated', A.administrator, `select ${fn}`)).code).toBe('42501'); expect((await asApi(c, 'anon', null, `select ${fn}`)).code).toBe('42501');
    }
  });
});

describe('every card equals its order list and the independent oracle, for all eight date options', () => {
  const orders: FxOrder[] = []; const NOW = new Date('2026-01-20T10:00:00Z');
  const KEY: Record<string, [string, string]> = { received: ['received', 'orders'], delivered: ['delivered', 'orders'], pending: ['pending', 'orders'], awaiting_verification: ['delivery_confirmation', 'pending_confirmation'], verified: ['delivery_confirmation', 'numerator'],
    payment_confirmed: ['payment_confirmation', 'numerator'], payment_pending: ['payment_confirmation', 'pending_payment'], completed: ['completed', 'orders'], cancelled: ['cancelled', 'orders'], delayed: ['delayed', 'orders'], delivery_rate: ['delivery_completion', 'denominator'], payment_rate: ['payment_confirmation', 'denominator'] };
  beforeAll(async () => { for (const seed of [77, 88]) orders.push(...randomFixtures(seed, 60)); await insertFixture(orders); });
  const rangeFor = (preset: DatePreset) => { const r = preset === 'custom' ? customRange('2026-01-05', '2026-01-25') : presetRange(preset, NOW); return { from: r!.from.toISOString(), to: r!.to.toISOString() }; };
  const payloadOf = async (range: { from: string; to: string }, filters: Row = {}) => (await c.query(`select public.kpi_segments($1,$2,$3,$4::jsonb,'asof') as r`, [A.administrator, range.from, range.to, JSON.stringify(filters)])).rows[0].r as SegmentsPayload;
  for (const preset of DATE_PRESETS) it(`${preset}: 12 cards = drill-down totals = oracle counts (and rates = numerator ÷ denominator)`, async () => {
    const range = rangeFor(preset); const cards = buildCards(await payloadOf(range), null); expect(cards.map((x) => x.id)).toEqual(CARDS.map((x) => x.id));
    const oracle = new Map<string, Map<string, null | number>>([...oracleSets(inserted, range, 'asof'), ...oracleExtSets(inserted, range, 'asof')]);
    const total = async (m: string, sg: string) => (await c.query(`select public.kpi_drilldown($1,$2,$3,$4,$5,'{}'::jsonb,'asof',1,0) as r`, [A.administrator, m, sg, range.from, range.to])).rows[0].r.total as number;
    for (const card of cards) {
      const [m, sg] = KEY[card.id]; const want = oracle.get(`${m}|${sg}`)?.size ?? 0; const listed = await total(card.metric, card.segment);
      expect(listed, `${preset}/${card.id} drill total vs oracle`).toBe(want);
      if (card.id.endsWith('_rate')) {
        const numKey = card.id === 'delivery_rate' ? 'delivery_completion|numerator' : 'payment_confirmation|numerator'; const num = oracle.get(numKey)?.size ?? 0;
        if (want === 0) { expect(card.state, `${preset}/${card.id}`).toBe('na'); expect(card.display).toBe('N/A'); } else { expect(card.value).toBeCloseTo((num / want) * 100, 9); expect(await total(card.extraLink!.metric, card.extraLink!.segment)).toBe(num); }
      } else { expect(card.state).toBe('value'); expect(card.value, `${preset}/${card.id} card vs oracle`).toBe(want); }
    }
    const ops = buildOps(await payloadOf(range)); const oo = oracleExtSets(inserted, range, 'asof');
    for (const o of ops) { expect(o.n, `${preset}/ops ${o.id}`).toBe(o.id === 'approaching' ? 0 : (oo.get(`ops|${o.segment}`)?.size ?? 0)); expect(await total('ops', o.segment)).toBe(o.n); }
  }, 120000);
  it('zero data: counts are 0 and rates are N/A (never 0 %), operational lists are 0, nothing is "unavailable"', async () => {
    const cards = buildCards(await payloadOf({ from: '2019-01-01T00:00:00Z', to: '2019-02-01T00:00:00Z' }), null);
    for (const x of cards) { if (x.id.endsWith('_rate')) expect([x.state, x.display]).toEqual(['na', 'N/A']); else expect([x.state, x.value, x.display]).toEqual(['value', 0, '0']); }
    expect(buildOps(await payloadOf({ from: '2019-01-01T00:00:00Z', to: '2019-02-01T00:00:00Z' })).every((o) => o.n === 0)).toBe(true);
  });
  it('comparison with the previous period attaches an absolute/percentage change and a verdict per card', async () => {
    const a = await payloadOf(rangeFor('this_month')), b = await payloadOf(rangeFor('last_month')); const cards = buildCards(a, b);
    for (const x of cards) { expect(x.change, x.id).not.toBeNull(); expect(x.previousDisplay).not.toBeNull(); }
    const rec = cards.find((x) => x.id === 'received')!; const pv = (b.segments.find((s) => s.metric === 'received' && s.segment === 'orders')?.n ?? 0); expect(rec.change!.abs).toBe((rec.value ?? 0) - pv); expect(rec.change!.verdict === 'neutral' || rec.change!.verdict === 'unchanged').toBe(true);
  });
  it('Cairo summer time: 23:59:59 on 14 July is “yesterday”, 00:00:00 on 15 July is “today” (UTC+3, not UTC+2)', async () => {
    const o = (k: string, at: string): FxOrder => ({ key: k, received: at, rep: 'a', events: [] }); await insertFixture([o('dst-before', '2025-07-14T20:59:59Z'), o('dst-after', '2025-07-14T21:00:00Z')]);
    const today = presetRange('today', new Date('2025-07-15T10:00:00Z'))!; expect(today.from.toISOString()).toBe('2025-07-14T21:00:00.000Z');
    const got = async (r: { from: Date; to: Date }) => [...(await allSets({ from: r.from.toISOString(), to: r.to.toISOString() }, 'asof')).keys()]; void got;
    const rows = async (r: { from: Date; to: Date }) => (await c.query(`select order_number from app_private.kpi_members($1,$2,$3,'{}'::jsonb,'asof') where metric='received'`, [A.administrator, r.from.toISOString(), r.to.toISOString()])).rows.map((x) => keyOf.get(x.order_number));
    expect(await rows(today)).toEqual(['dst-after']); expect(await rows(presetRange('yesterday', new Date('2025-07-15T10:00:00Z'))!)).toEqual(['dst-before']);
  });
  it('windowed drill-down returns exactly the orders in one chart bucket and its total equals the bucket value', async () => {
    const R = rangeFor('this_year'); const s = await series([{ key: 'd', metric: 'delivered', segments: ['orders'], bucket: 'month' }, { key: 'r', metric: 'received', segments: ['orders'], bucket: 'week' }], R);
    const { bucketWindow } = await import('../../src/lib/dashboard/links');
    for (const row of s.rows) {
      const w = bucketWindow(row.bucket, row.key === 'd' ? 'month' : 'week')!; const m = row.key === 'd' ? 'delivered' : 'received';
      const d = (await c.query(`select public.kpi_drilldown_window($1,$2,'orders',$3,$4,$5,$6,'{}'::jsonb,'asof',500,0) as r`, [A.administrator, m, R.from, R.to, w.from.toISOString(), w.to.toISOString()])).rows[0].r; expect(d.total, `${row.key} ${row.bucket}`).toBe(row.n);
    }
    await expect(c.query(`select public.kpi_drilldown_window($1,'received','orders',$2,$3,$3,$2,'{}'::jsonb,'asof',5,0)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
  });
});
