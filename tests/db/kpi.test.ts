import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, asApi, type Actors } from './helpers';
import { oracleSets, randomFixtures, type FxOrder, type OracleFilters, type Sets } from '../helpers/kpi-oracle';
import { buildMetrics, buildMetric, type SegmentsPayload, type MetricValue } from '../../src/lib/kpi/engine';
import { METRICS } from '../../src/lib/kpi/dictionary';

const DB = 'sales_ops_kpi_test';
let c: Client; let A: Actors; let WH: string; let FIN: string;
const ids = new Map<string, string>(); const keyOf = new Map<string, string>();   // fixture key <-> order id
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Inserts orders and their events DIRECTLY (as the table owner), so the KPI layer is tested in isolation from the state machine: statuses columns are irrelevant to the KPIs. */
async function insertFixture(orders: FxOrder[]) {
  for (const o of orders) {
    const dept = o.dept === 'wh' ? WH : o.dept === 'fin' ? FIN : null;
    const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at, responsible_department_id)
      values ($1,'0100 000 0001',$2,$3,'fixture',$4,$5,$5,$6,$7) returning id, order_number`, [`Fixture ${o.key}`, o.rep === 'a' ? A.repId : A.rep2Id, o.received, A.administrator, o.created ?? o.received, o.expected ?? null, dept]);
    const oid = r.rows[0].id as string; ids.set(o.key, oid); keyOf.set(oid, o.key); keyOf.set(r.rows[0].order_number, o.key);
    const evIds: string[] = [];
    for (const [i, e] of o.events.entries()) {
      const ev = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator','fixture',$6) returning id`,
        [oid, e.type, e.eff, e.rec ?? e.eff, A.administrator, e.corrects !== undefined ? evIds[e.corrects] : null]);
      evIds[i] = ev.rows[0].id;
    }
  }
}
const sqlSets = async (range: { from: string; to: string }, mode: string, filters: Row = {}, actor = A.administrator): Promise<Sets> => {
  const r = await c.query(`select metric, segment, order_number, value_seconds from app_private.kpi_members($1,$2,$3,$4::jsonb,$5)`, [actor, range.from, range.to, JSON.stringify(filters), mode]);
  const m: Sets = new Map(); for (const x of r.rows) { const k = `${x.metric}|${x.segment}`; if (!m.has(k)) m.set(k, new Map()); m.get(k)!.set(keyOf.get(x.order_number) ?? x.order_number, x.value_seconds === null ? null : Number(x.value_seconds)); }
  return m;
};
const payload = async (range: { from: string; to: string }, mode: string, filters: Row = {}, actor = A.administrator): Promise<SegmentsPayload> =>
  (await c.query(`select public.kpi_segments($1,$2,$3,$4::jsonb,$5) as r`, [actor, range.from, range.to, JSON.stringify(filters), mode])).rows[0].r;
const keysOf = async (range: { from: string; to: string }, mode: string, m: string, seg: string, filters: Row = {}) => [...((await sqlSets(range, mode, filters)).get(`${m}|${seg}`)?.keys() ?? [])].sort();
const metric = (p: SegmentsPayload, id: string): MetricValue => buildMetric(METRICS.find((m) => m.id === id)!, p);
const yearRange = (y: number) => ({ from: `${y}-01-01T00:00:00Z`, to: `${y + 1}-01-01T00:00:00Z` });
const ev = (type: string, eff: string, rec?: string) => ({ type, eff, rec });
const full = (y: number, over: Partial<FxOrder> = {}): FxOrder => ({ key: `s${y}-full`, received: `${y}-01-05T08:00:00Z`, expected: `${y}-01-10T12:00:00Z`, rep: 'a', dept: 'wh', events: [
  ev('order_registered', `${y}-01-05T08:30:00Z`), ev('warehouse_received', `${y}-01-05T09:00:00Z`), ev('preparation_started', `${y}-01-05T10:00:00Z`), ev('preparation_completed', `${y}-01-05T11:30:00Z`), ev('ready_for_collection', `${y}-01-05T12:00:00Z`),
  ev('customer_handover', `${y}-01-06T07:00:00Z`), ev('delivery_recorded', `${y}-01-06T08:00:00Z`), ev('delivery_verified', `${y}-01-06T10:00:00Z`), ev('payment_confirmed', `${y}-01-06T11:00:00Z`)], ...over });

function expectSets(sql: Sets, oracle: Sets, label: string) {
  const keys = new Set([...sql.keys(), ...oracle.keys()]);
  for (const k of keys) {
    const a = sql.get(k) ?? new Map(), b = oracle.get(k) ?? new Map();
    expect([...a.keys()].sort(), `${label} :: ${k} members`).toEqual([...b.keys()].sort());
    for (const [o, v] of b) { const w = a.get(o); if (v === null) expect(w ?? null, `${label} :: ${k} :: ${o} value`).toBeNull(); else expect(Math.abs(Number(w) - v), `${label} :: ${k} :: ${o} value (sql ${w} vs oracle ${v})`).toBeLessThan(k === 'delayed|past_deadline' ? 5 : 0.001); }   // only the age of a deadline depends on the wall clock
  }
}

beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  WH = (await c.query(`select id from public.departments where code='warehouse'`)).rows[0].id; FIN = (await c.query(`select id from public.departments where code='finance'`)).rows[0].id;
});
afterAll(async () => { await dropDb(c, DB); });

describe('hand-calculated scenarios (each in its own year, values worked out on paper)', () => {
  it('S1 happy path: every metric has the value computed by hand', async () => {
    await insertFixture([full(2031)]); const p = await payload(yearRange(2031), 'asof'); const v = (id: string) => metric(p, id);
    expect([v('received').value, v('delivered').value, v('pending').value, v('completed').value]).toEqual([1, 1, 0, 1]);
    expect([v('delivery_completion').value, v('delivery_confirmation').value, v('payment_confirmation').value, v('on_time_delivery').value]).toEqual([100, 100, 100, 100]);
    expect(v('avg_preparation').value).toBe(2 * 3600);              // 10:00 -> 12:00
    expect(v('avg_delivery').value).toBe(20 * 3600);                // 12:00 (5th) -> 08:00 (6th)
    expect(v('avg_verification').value).toBe(2 * 3600);             // 08:00 -> 10:00
    expect(v('avg_payment').value).toBe(3 * 3600);                  // 08:00 -> 11:00 (separate from verification; never added)
    expect(v('avg_cycle').value).toBe(27 * 3600);                   // received 05th 08:00 -> completion = latest of delivered/verified/paid = 06th 11:00
    expect(v('avg_processing').value).toBe(2 * 3600);               // start -> ready
    expect(v('avg_waiting').value).toBe(1 * 3600 + 20 * 3600 + 3 * 3600);   // received by warehouse -> start (1 h) + ready -> delivered (20 h) + delivered -> completion (3 h)
    expect([v('delayed').value, v('completed_late').value]).toEqual([0, 0]);
  });
  it('S2 empty period: counts are a real 0; ratios and means are N/A with a reason — never 0%', async () => {
    const p = await payload(yearRange(2032), 'asof'); const v = (id: string) => metric(p, id);
    for (const id of ['received', 'delivered', 'pending', 'completed', 'delayed', 'completed_late']) expect([id, v(id).state, v(id).value]).toEqual([id, 'value', 0]);
    for (const id of ['delivery_completion', 'delivery_confirmation', 'payment_confirmation', 'on_time_delivery']) expect([id, v(id).state, v(id).reason, v(id).value]).toEqual([id, 'na', 'zero_denominator', null]);
    for (const id of ['avg_preparation', 'avg_delivery', 'avg_verification', 'avg_payment', 'avg_cycle']) expect([id, v(id).state, v(id).reason]).toEqual([id, 'na', 'no_valid_pairs']);
    expect([v('avg_processing').reason, v('avg_waiting').reason]).toEqual(['insufficient_evidence', 'insufficient_evidence']);
  });
  it('S3 cancelled orders: excluded from received, pending and the completion denominator; one cancelled AFTER the cutoff still counts as of the cutoff', async () => {
    const y = 2033;
    await insertFixture([
      { key: 'c-before', received: `${y}-01-05T08:00:00Z`, rep: 'a', events: [ev('order_cancelled', `${y}-01-06T08:00:00Z`)] },
      { key: 'c-after', received: `${y}-01-07T08:00:00Z`, rep: 'a', events: [ev('order_cancelled', `${y + 1}-02-01T08:00:00Z`)] },
      { key: 'c-open', received: `${y}-01-08T08:00:00Z`, rep: 'a', events: [] }]);
    const asof = await payload(yearRange(y), 'asof'), cur = await payload(yearRange(y), 'current');
    expect([metric(asof, 'received').value, metric(asof, 'pending').value, metric(asof, 'delivery_completion').denominator]).toEqual([2, 2, 2]);   // c-after was alive on 31 Dec
    expect([metric(cur, 'received').value, metric(cur, 'pending').value, metric(cur, 'delivery_completion').denominator]).toEqual([1, 1, 1]);      // today it is cancelled
    const inc = await payload(yearRange(y), 'asof', { include_cancelled: true }); expect(metric(inc, 'received').value).toBe(3); expect(metric(inc, 'pending').value).toBe(2);   // cancelled is never "pending"
    expect(metric(inc, 'received').notes.join(' ')).toMatch(/cancelled order/);
  });
  it('S4 reversals: a verification reversed AFTER the cutoff still counts as confirmed as of the cutoff, but not today', async () => {
    const y = 2034; const o = full(y, { key: 'rev', events: full(y).events.slice(0, 8).concat([ev('delivery_verification_reversed', `${y + 1}-03-01T10:00:00Z`)]) });
    await insertFixture([o]);
    const asof = await payload(yearRange(y), 'asof'), cur = await payload(yearRange(y), 'current');
    expect([metric(asof, 'delivery_confirmation').value, metric(asof, 'delivery_confirmation').numerator]).toEqual([100, 1]);
    expect([metric(cur, 'delivery_confirmation').value, metric(cur, 'delivery_confirmation').numerator, metric(cur, 'delivery_confirmation').denominator]).toEqual([0, 0, 1]);
    expect(metric(cur, 'completed').value).toBe(0);                                   // reopened: no longer completed
    const inside = full(2035, { key: 'rev-in', events: full(2035).events.slice(0, 8).concat([ev('delivery_verification_reversed', `2035-01-06T12:00:00Z`)]) }); await insertFixture([inside]);
    expect(metric(await payload(yearRange(2035), 'asof'), 'delivery_confirmation').value).toBe(0);                    // reversed before the cutoff
  });
  it('S5 cross-period: received in December, delivered in January — cohort rate and event throughput are different things', async () => {
    const o: FxOrder = { key: 'x', received: '2036-12-28T08:00:00Z', expected: '2037-01-05T08:00:00Z', rep: 'a', events: [ev('order_registered', '2036-12-28T09:00:00Z'), ev('ready_for_collection', '2037-01-02T08:00:00Z'), ev('delivery_recorded', '2037-01-03T08:00:00Z')] };
    await insertFixture([o]); const dec = { from: '2036-12-01T00:00:00Z', to: '2037-01-01T00:00:00Z' }, jan = { from: '2037-01-01T00:00:00Z', to: '2037-02-01T00:00:00Z' };
    const d1 = await payload(dec, 'asof'), j1 = await payload(jan, 'asof'), d2 = await payload(dec, 'current');
    expect([metric(d1, 'received').value, metric(d1, 'delivered').value, metric(d1, 'delivery_completion').value]).toEqual([1, 0, 0]);          // December: received 1, delivered nothing yet at 31 Dec
    expect([metric(d2, 'delivery_completion').value]).toEqual([100]);                                                                            // "ever delivered" view of the same cohort
    expect([metric(j1, 'received').value, metric(j1, 'delivered').value, metric(j1, 'delivery_completion').state]).toEqual([0, 1, 'na']);        // January: delivered 1, but the January cohort is empty
    expect(await keysOf(jan, 'asof', 'pending', 'orders')).toContain('x');                                                                   // received before the January cutoff and still incomplete (backlog from earlier months is included)
    expect(await keysOf(dec, 'asof', 'pending', 'orders')).toContain('x');
  });
  it('S6 missing timestamps are excluded and listed — never zero-filled; no deadline means excluded from both sides of on-time', async () => {
    const y = 2038; const ok = full(y, { key: 'm-ok', expected: null });
    const noStart: FxOrder = { key: 'm-nostart', received: `${y}-02-01T08:00:00Z`, expected: `${y}-02-03T08:00:00Z`, rep: 'a', events: [ev('ready_for_collection', `${y}-02-01T12:00:00Z`), ev('delivery_recorded', `${y}-02-02T08:00:00Z`)] };
    const late: FxOrder = { key: 'm-late', received: `${y}-02-05T08:00:00Z`, expected: `${y}-02-06T08:00:00Z`, rep: 'a', events: [ev('preparation_started', `${y}-02-05T09:00:00Z`), ev('ready_for_collection', `${y}-02-05T12:00:00Z`), ev('delivery_recorded', `${y}-02-06T09:00:00Z`)] };
    await insertFixture([ok, noStart, late]); const p = await payload(yearRange(y), 'asof'); const v = (id: string) => metric(p, id);
    expect(v('avg_preparation').value).toBe((2 * 3600 + 3 * 3600) / 2);          // ok: 2 h, late: 3 h; no-start is NOT counted as 0
    expect(v('avg_preparation').excluded).toEqual([{ key: 'missing', label: 'Missing start', n: 1 }]);
    expect([v('on_time_delivery').numerator, v('on_time_delivery').denominator, v('on_time_delivery').value]).toEqual([1, 2, 50]);     // m-nostart on time, m-late 1 h late; m-ok has no deadline
    expect(v('on_time_delivery').notes.join(' ')).toMatch(/without an expected collection date/); expect(v('completed_late').value).toBe(1);
    expect(v('avg_delivery').contributing).toBe(3); expect(v('avg_verification').contributing).toBe(1);
  });
  it('S7 repeated events and re-delivery after a reversal count once', async () => {
    const y = 2039; const o = full(y, { key: 'rep', events: [...full(y).events, ev('delivery_reversed', `${y}-01-07T08:00:00Z`), ev('delivery_recorded', `${y}-01-08T08:00:00Z`), ev('delivery_recorded', `${y}-01-08T09:00:00Z`)] });
    await insertFixture([o]); const p = await payload(yearRange(y), 'asof');
    expect(metric(p, 'delivered').value).toBe(1); expect(metric(p, 'delivery_completion').numerator).toBe(1); expect(metric(p, 'delivered').drill[0].n).toBe(1);
    expect(metric(p, 'completed').value).toBe(0);                      // the reversal also cleared verification and payment; they are pending again
    expect(metric(p, 'delivery_confirmation').value).toBe(0); expect(metric(p, 'avg_delivery').value).toBe((24 * 2 + 21) * 3600);   // ready 05th 12:00 -> latest delivery 08th 09:00 = 2 d 21 h = 69 h
  });
  it('S8 time zones: 00:30 on 1 January in Cairo belongs to January in Cairo, to December in UTC', async () => {
    const o: FxOrder = { key: 'tz', received: '2040-12-31T22:30:00Z', rep: 'a', events: [] }; await insertFixture([o]);
    const cairoJan = { from: '2040-12-31T22:00:00Z', to: '2041-01-31T22:00:00Z' }, utcJan = { from: '2041-01-01T00:00:00Z', to: '2041-02-01T00:00:00Z' }, utcDec = { from: '2040-12-01T00:00:00Z', to: '2041-01-01T00:00:00Z' };
    expect(metric(await payload(cairoJan, 'asof'), 'received').value).toBe(1); expect(metric(await payload(utcJan, 'asof'), 'received').value).toBe(0); expect(metric(await payload(utcDec, 'asof'), 'received').value).toBe(1);
    const edge = { from: '2040-12-31T22:30:00Z', to: '2040-12-31T22:30:01Z' };
    expect(metric(await payload(edge, 'asof'), 'received').value).toBe(1);                              // half-open: the start instant is included…
    expect(metric(await payload({ from: '2040-12-31T22:29:59Z', to: '2040-12-31T22:30:00Z' }, 'asof'), 'received').value).toBe(0);   // …and the end instant is not
  });
  it('S9 partial completion: delivered only / verified only / paid-without-verification never count as completed and stay pending', async () => {
    const y = 2042; const e = full(y).events;
    await insertFixture([{ ...full(y), key: 'p-delivered', events: e.slice(0, 7) }, { ...full(y), key: 'p-verified', events: e.slice(0, 8) }, { ...full(y), key: 'p-paid-only', events: [...e.slice(0, 7), e[8]] }, { ...full(y), key: 'p-done', events: e }]);
    const p = await payload(yearRange(y), 'asof'); const v = (id: string) => metric(p, id);
    expect([v('received').value, v('delivered').value, v('completed').value]).toEqual([4, 4, 1]);
    expect(await keysOf(yearRange(y), 'asof', 'pending', 'orders')).toEqual(expect.arrayContaining(['p-delivered', 'p-verified', 'p-paid-only'])); expect(await keysOf(yearRange(y), 'asof', 'pending', 'orders')).not.toContain('p-done');
    expect([v('delivery_confirmation').numerator, v('delivery_confirmation').denominator]).toEqual([2, 4]); expect([v('payment_confirmation').numerator, v('payment_confirmation').denominator]).toEqual([2, 4]);
    expect(v('delivery_confirmation').drill.find((d) => d.segment === 'pending_confirmation')!.n).toBe(2);
  });
  it('S10 unreliable averages: when most pairs are invalid the mean is N/A, not a misleading number', async () => {
    const y = 2043; const mk = (k: string, readyAt: string): FxOrder => ({ key: k, received: `${y}-01-01T08:00:00Z`, rep: 'a', events: [ev('preparation_started', `${y}-01-01T12:00:00Z`), ev('ready_for_collection', readyAt)] });
    await insertFixture([mk('u1', `${y}-01-01T14:00:00Z`), mk('u2', `${y}-01-01T10:00:00Z`), mk('u3', `${y}-01-01T09:00:00Z`)]);
    const p = await payload(yearRange(y), 'asof'); expect([metric(p, 'avg_preparation').state, metric(p, 'avg_preparation').reason]).toEqual(['na', 'unreliable']);
  });
});

describe('independent oracle vs the database on randomised fixtures', () => {
  const ranges = [{ name: 'Jan (Cairo)', from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' }, { name: 'Jan (UTC)', from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' }, { name: 'one day', from: '2026-01-14T22:00:00Z', to: '2026-01-15T22:00:00Z' }, { name: 'Dec', from: '2025-11-30T22:00:00Z', to: '2025-12-31T22:00:00Z' }];
  const filterSets: { name: string; db: Row; or: OracleFilters }[] = [{ name: 'none', db: {}, or: {} }, { name: 'rep a', db: { rep: '#a' }, or: { rep: 'a' } }, { name: 'dept wh', db: { dept: '#wh' }, or: { dept: 'wh' } },
    { name: 'delivered + payment pending', db: { delivery: 'delivered', payment: 'pending' }, or: { delivery: 'delivered', payment: 'pending' } }, { name: 'created_at basis + cancelled included', db: { basis: 'created_at', include_cancelled: true }, or: { basis: 'created_at', include_cancelled: true } },
    { name: 'warehouse ready + verification confirmed', db: { warehouse: 'Ready for Collection', verification: 'confirmed' }, or: { warehouse: 'Ready for Collection', verification: 'confirmed' } }];
  const orders: FxOrder[] = [];
  beforeAll(async () => { for (const seed of [11, 22, 33]) orders.push(...randomFixtures(seed, 50)); await insertFixture(orders); });
  for (const mode of ['asof', 'current'] as const) for (const r of ranges) it(`${mode} / ${r.name}: every metric segment has exactly the orders and values the oracle expects, under every filter set`, async () => {
    for (const fs of filterSets) {
      const dbFilters = JSON.parse(JSON.stringify(fs.db).replace('"#a"', JSON.stringify(A.repId)).replace('"#wh"', JSON.stringify(WH)));
      const sql = await sqlSets(r, mode, dbFilters); const oracle = oracleSets(orders, r, mode, fs.or);
      expectSets(sql, oracle, `${mode}/${r.name}/${fs.name}`);
    }
  }, 120000);
  it('the fixtures are rich enough: every metric has contributing orders somewhere (the comparison is not vacuous)', async () => {
    const seen = new Set<string>(); for (const r of ranges) for (const mode of ['asof', 'current'] as const) for (const k of (await sqlSets(r, mode)).keys()) seen.add(k.split('|')[0]);
    expect([...seen].sort()).toEqual(METRICS.map((m) => m.id).sort());
  });
});

describe('drill-down is the same set as the number, scoped to what the user may see', () => {
  const R = { from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' };
  it('for every metric and segment the drill-down total equals the counted orders, pages add up, and ids are unique', async () => {
    const p = await payload(R, 'asof'); expect(p.segments.length).toBeGreaterThan(20);
    for (const s of p.segments) {
      const d1 = (await c.query(`select public.kpi_drilldown($1,$2,$3,$4,$5,'{}'::jsonb,'asof',7,0) as r`, [A.administrator, s.metric, s.segment, R.from, R.to])).rows[0].r;
      expect(d1.total, `${s.metric}/${s.segment}`).toBe(s.n); const all: string[] = d1.rows.map((x: Row) => x.order_id);
      for (let off = 7; off < s.n; off += 7) { const d = (await c.query(`select public.kpi_drilldown($1,$2,$3,$4,$5,'{}'::jsonb,'asof',7,$6) as r`, [A.administrator, s.metric, s.segment, R.from, R.to, off])).rows[0].r; all.push(...d.rows.map((x: Row) => x.order_id)); }
      expect(all.length).toBe(s.n); expect(new Set(all).size).toBe(s.n);
    }
  }, 120000);
  it('a Sales user sees KPIs only over their own representative’s orders; Finance and warehouse see only their scope; unknown users are refused', async () => {
    const staff = await payload(R, 'asof'), sales = await payload(R, 'asof', {}, A.sales), sales2 = await payload(R, 'asof', {}, A.sales2);
    const n = (p: SegmentsPayload, m: string, s: string) => p.segments.find((x) => x.metric === m && x.segment === s)?.n ?? 0;
    expect(n(sales, 'received', 'orders') + n(sales2, 'received', 'orders')).toBe(n(staff, 'received', 'orders')); expect(n(sales, 'received', 'orders')).toBeGreaterThan(0);
    const fin = await payload(R, 'asof', {}, A.finance); expect(n(fin, 'received', 'orders')).toBeLessThan(n(staff, 'received', 'orders'));
    await expect(c.query(`select public.kpi_segments('00000000-0000-4000-8000-000000000000',$1,$2)`, [R.from, R.to])).rejects.toMatchObject({ code: 'SO003' });
    const d = (await c.query(`select public.kpi_drilldown($1,'received','orders',$2,$3,'{}'::jsonb,'asof',500,0) as r`, [A.sales, R.from, R.to])).rows[0].r;
    const reps = (await c.query(`select distinct sales_representative_id from public.orders where id = any($1)`, [d.rows.map((x: Row) => x.order_id)])).rows; expect(reps.map((x) => x.sales_representative_id)).toEqual([A.repId]);
  });
  it('the functions are not callable by API roles; drill-down rows carry no customer data', async () => {
    for (const fn of [`public.kpi_segments('${A.administrator}', now(), now() + interval '1 day')`, `public.kpi_drilldown('${A.administrator}','received','orders', now(), now() + interval '1 day')`]) expect((await asApi(c, 'authenticated', A.administrator, `select ${fn}`)).code).toBe('42501');
    const d = (await c.query(`select public.kpi_drilldown($1,'received','orders',$2,$3,'{}'::jsonb,'asof',1,0) as r`, [A.administrator, R.from, R.to])).rows[0].r; expect(Object.keys(d.rows[0]).sort()).toEqual(['at', 'order_id', 'order_number', 'value_seconds']);
  });
  it('invalid input is refused, not guessed: empty or reversed ranges, unknown mode or basis', async () => {
    for (const args of [[R.to, R.from, '{}', 'asof'], [R.from, R.from, '{}', 'asof'], [R.from, R.to, '{}', 'weekly'], [R.from, R.to, '{"basis":"updated_at"}', 'asof']]) {
      await expect(c.query(`select public.kpi_segments($1,$2,$3,$4::jsonb,$5)`, [A.administrator, ...args])).rejects.toMatchObject({ code: 'SO004' });
    }
  });
});

describe('SLA-based delayed and completed-late parts use real stage snapshots', () => {
  it('without SLA targets the SLA part is reported unavailable; with a breached open stage the order is delayed even before its collection date', async () => {
    const y = 2024; const o: FxOrder = { key: 'sla', received: `${y}-01-02T08:00:00Z`, expected: `${y + 1}-12-31T00:00:00Z`, rep: 'a', events: [ev('order_registered', `${y}-01-02T09:00:00Z`)] }; await insertFixture([o]);
    const before = await payload(yearRange(y), 'asof'); expect(before.sla_configured).toBe(false); const m0 = metric(before, 'delayed'); expect(await keysOf({ from: `${y}-01-01T00:00:00Z`, to: `${y}-02-01T00:00:00Z` }, 'asof', 'delayed', 'orders')).not.toContain('sla'); expect(m0.parts.find((x) => x.key === 'sla_breach')).toMatchObject({ state: 'unavailable', n: null }); expect(m0.notes.join(' ')).toMatch(/No SLA targets/);
    await c.query(`insert into public.sla_settings (department_id, stage, target_value, unit, effective_from, responsible_department_id) values ($1,'registration',1,'hours','2000-01-01',$1)`, [(await c.query(`select id from public.departments where code='sales_operations'`)).rows[0].id]);
    const eid = (await c.query(`select id from public.order_stage_events where order_id=$1`, [ids.get('sla')])).rows[0].id;
    await c.query(`insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at, target_seconds, calendar_mode) values ($1,'registration',$2,$3,3600,'elapsed')`, [ids.get('sla'), eid, `${y}-01-02T08:00:00Z`]);   // open for ~weeks against a 1 h target
    const after = await payload({ from: `${y}-01-01T00:00:00Z`, to: `${y}-02-01T00:00:00Z` }, 'asof'); expect(after.sla_configured).toBe(true);
    const m1 = metric(after, 'delayed'); expect(m1.parts.find((x) => x.key === 'sla_breach')).toMatchObject({ state: 'value' });
    const R = { from: `${y}-01-01T00:00:00Z`, to: `${y}-02-01T00:00:00Z` };
    expect(await keysOf(R, 'asof', 'delayed', 'sla_breach')).toEqual(['sla']); expect(await keysOf(R, 'asof', 'delayed', 'past_deadline')).not.toContain('sla'); expect(await keysOf(R, 'asof', 'delayed', 'orders')).toContain('sla');   // delayed through its SLA stage, before any collection date
    expect(await keysOf({ from: `${y}-01-01T00:00:00Z`, to: `${y}-01-02T08:30:00Z` }, 'asof', 'delayed', 'orders')).not.toContain('sla');   // half an hour into a 1 h target: not yet
    const filtered = await payload({ from: `${y}-01-01T00:00:00Z`, to: `${y}-02-01T00:00:00Z` }, 'asof', { sla: 'breached' }); expect(metric(filtered, 'received').value).toBe(1);
  });
});

describe('the engine on top of real segments', () => {
  it('buildMetrics returns every dictionary metric, in order, with drill segments that match the database', async () => {
    const p = await payload({ from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' }, 'asof'); const all = buildMetrics(p);
    expect(all.map((m) => m.id)).toEqual(METRICS.map((m) => m.id));
    for (const m of all) for (const d of m.drill) expect(d.n, `${m.id}/${d.segment}`).toBe(p.segments.find((s) => s.metric === m.id && s.segment === d.segment)?.n ?? 0);
  });
});
