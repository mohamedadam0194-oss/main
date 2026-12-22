import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, asApi, type Actors } from './helpers';
import { buildAdvanced } from '../../src/lib/analytics/advanced';
import { buildCards } from '../../src/lib/dashboard/build';
import { presetRange, customRange } from '../../src/lib/date-presets';
import { previousPeriod, resolvePeriod } from '../../src/lib/kpi/periods';
import type { SegmentsPayload } from '../../src/lib/kpi/engine';
import { oracleSets, oracleExtSets, oracleSalesSets, randomFixtures, cairoBucket, milestonesAt, type FxOrder, type Sets } from '../helpers/kpi-oracle';

const DB = 'sales_ops_sales_analytics_test';
let c: Client; let A: Actors; let WH: string; let FIN: string; const ids = new Map<string, string>(); const inserted: FxOrder[] = [];
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ev = (type: string, eff: string, rec?: string) => ({ type, eff, rec });

async function insertFixture(orders: FxOrder[]) {
  for (const o of orders) {
    inserted.push(o); const dept = o.dept === 'wh' ? WH : o.dept === 'fin' ? FIN : null; const created = o.created ?? o.received;
    const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at, responsible_department_id, order_amount, currency)
      values ($1,'0100 000 0001',$2,$3,'fixture',$4,$5,$6,$7,$8,$9,$10) returning id`, [`Fixture ${o.key}`, o.rep === 'a' ? A.repId : A.rep2Id, o.received, A.administrator, created, o.submitted ?? created, o.expected ?? null, dept, o.amount ?? null, o.currency ?? 'EGP']);
    const oid = r.rows[0].id as string; ids.set(o.key, oid); const evIds: string[] = [];
    for (const [i, e] of o.events.entries()) {
      const x = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator','fixture',$6) returning id`, [oid, e.type, e.eff, e.rec ?? e.eff, A.administrator, e.corrects !== undefined ? evIds[e.corrects] : null]);
      evIds[i] = x.rows[0].id;
    }
  }
}
const byRep = async (range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator) => (await c.query(`select public.kpi_sales_by_rep($1,$2,$3,$4::jsonb,$5) as r`, [actor, range.from, range.to, JSON.stringify(filters), mode])).rows[0].r as { rows: Row[]; money_visible: boolean };
const seg = async (range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator) => {
  const p = (await c.query(`select public.kpi_segments($1,$2,$3,$4::jsonb,$5) as r`, [actor, range.from, range.to, JSON.stringify(filters), mode])).rows[0].r; return (m: string, s: string) => (p.segments as Row[]).find((x) => x.metric === m && x.segment === s)?.n ?? 0;
};
const yr = (y: number) => ({ from: `${y}-01-01T00:00:00Z`, to: `${y + 1}-01-01T00:00:00Z` });
const base = (y: number, key: string, over: Partial<FxOrder> = {}): FxOrder => ({ key, received: `${y}-01-05T08:00:00Z`, expected: `${y}-01-10T12:00:00Z`, rep: 'a', dept: 'wh', events: [
  ev('order_registered', `${y}-01-05T08:30:00Z`), ev('warehouse_received', `${y}-01-05T09:00:00Z`), ev('preparation_started', `${y}-01-05T10:00:00Z`), ev('preparation_completed', `${y}-01-05T11:30:00Z`), ev('ready_for_collection', `${y}-01-05T12:00:00Z`),
  ev('customer_handover', `${y}-01-06T07:00:00Z`), ev('delivery_recorded', `${y}-01-06T08:00:00Z`), ev('delivery_verified', `${y}-01-06T10:00:00Z`), ev('payment_confirmed', `${y}-01-06T11:00:00Z`)], ...over });

beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  WH = (await c.query(`select id from public.departments where code='warehouse'`)).rows[0].id; FIN = (await c.query(`select id from public.departments where code='finance'`)).rows[0].id;
});
afterAll(async () => { await dropDb(c, DB); });

describe('hand-calculated Sales analytics', () => {
  it('submitted vs received are different dates; cancelled orders stay submitted but leave order value; value coverage is explicit', async () => {
    const y = 2061; await insertFixture([
      base(y, 'v1', { received: `${y - 1}-12-28T08:00:00Z`, created: `${y}-01-02T08:00:00Z`, submitted: `${y}-01-02T08:00:00Z`, amount: 1000 }),                       // received last year, SUBMITTED this year
      base(y, 'v2', { amount: 500, currency: 'EGP' }), base(y, 'v3', { amount: null }), base(y, 'v4', { amount: 80, currency: 'USD' }),
      { key: 'v5', received: `${y}-01-07T08:00:00Z`, rep: 'a', amount: 9999, events: [ev('order_cancelled', `${y}-01-08T08:00:00Z`)] },                                   // cancelled: submitted yes, value no
      base(y, 'v6', { rep: 'b', amount: 40 })]);
    const r = await byRep(yr(y)); const a = r.rows.find((x) => x.rep_id === A.repId)!, b = r.rows.find((x) => x.rep_id === A.rep2Id)!;
    expect([a.submitted, b.submitted]).toEqual([5, 1]); expect(a.cancelled).toBe(1);
    expect(a.value_orders).toBe(4); expect(a.value_recorded).toBe(3);                                  // v1,v2,v3,v4 are non-cancelled and submitted; v3 has no amount (coverage 3 of 4)
    const cur = Object.fromEntries((a.value as Row[]).map((x) => [x.currency, x])); expect(Number(cur.EGP.total)).toBe(1500); expect(cur.EGP.n).toBe(2); expect(Number(cur.USD.total)).toBe(80);
    expect(r.rows.every((x) => !(x.value as Row[]).some((v) => Number(v.total) === 9999))).toBe(true);   // the cancelled order's amount is not counted
    expect(await byRep(yr(y)).then((x) => x.money_visible)).toBe(true);
    const wh = await byRep(yr(y), 'asof', {}, A.warehouse); expect(wh.money_visible).toBe(false); for (const x of wh.rows) { expect(x.value).toBeNull(); expect(x.value_orders).toBeNull(); }   // amounts masked for the warehouse
  });
  it('submission → warehouse receipt: mean of valid pairs, invalid pairs listed, never zero-filled', async () => {
    const y = 2062; const mk = (k: string, sub: string, whr: string | null): FxOrder => ({ key: k, received: sub, submitted: sub, rep: 'a', events: whr ? [ev('warehouse_received', whr)] : [] });
    await insertFixture([mk('w1', `${y}-02-01T08:00:00Z`, `${y}-02-01T10:00:00Z`), mk('w2', `${y}-02-02T08:00:00Z`, `${y}-02-02T14:00:00Z`), mk('w3', `${y}-02-03T08:00:00Z`, null), mk('w4', `${y}-02-04T08:00:00Z`, `${y}-02-04T07:00:00Z`)]);
    const a = (await byRep(yr(y))).rows.find((x) => x.rep_id === A.repId)!; expect(a.sub_wh_n).toBe(2); expect(Number(a.sub_wh_avg)).toBe(4 * 3600); expect(a.sub_wh_invalid).toBe(1);     // (2h + 6h)/2; w3 never received (not counted), w4 negative (listed)
  });
  it('a representative with no activity does not appear; an empty period returns no rows (not zero rows)', async () => {
    expect((await byRep(yr(2019))).rows).toEqual([]);   // before any data. (A far-future range correctly lists reps with older unfinished orders as pending backlog.)
  });
});

describe('independent oracle (random fixtures with partial amounts and two currencies)', () => {
  const ranges = [{ name: 'Jan Cairo', from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' }, { name: 'one day', from: '2026-01-14T22:00:00Z', to: '2026-01-15T22:00:00Z' }, { name: 'long', from: '2025-12-20T00:00:00Z', to: '2026-03-01T00:00:00Z' }, { name: 'Dec', from: '2025-11-30T22:00:00Z', to: '2025-12-31T22:00:00Z' }];
  const orders: FxOrder[] = [];
  beforeAll(async () => {
    for (const seed of [101, 102, 103]) orders.push(...randomFixtures(seed, 50));
    orders.forEach((o, i) => { o.amount = i % 4 === 0 ? null : 100 + i * 7.25; o.currency = i % 5 === 0 ? 'USD' : 'EGP'; if (i % 9 === 0) o.submitted = new Date(Date.parse(o.created ?? o.received) + 3 * 3600_000).toISOString(); });
    await insertFixture(orders);
  });
  const repId = (k: 'a' | 'b') => (k === 'a' ? A.repId : A.rep2Id);
  function expected(range: { from: string; to: string }, mode: 'asof' | 'current', f: Row) {
    const base = oracleSets(inserted, range, mode, f), ext = oracleExtSets(inserted, range, mode, f), sales = oracleSalesSets(inserted, range, mode, f);
    const get = (src: Sets, k: string) => src.get(k) ?? new Map<string, number | null>(); const rep = (key: string) => inserted.find((o) => o.key === key)!.rep;
    const out = new Map<string, Row>();
    const row = (r: 'a' | 'b') => { if (!out.has(r)) out.set(r, { submitted: 0, delivered: 0, pending: 0, completed: 0, cancelled: 0, delayed: 0, cohort: 0, cohort_delivered: 0, proc: [], cyc: [], sw: [], swInvalid: 0, rec: 0, vo: 0, money: {} as Record<string, number> }); return out.get(r)!; };
    const each = (src: Sets, k: string, fn: (r: Row, key: string, v: number | null) => void) => { for (const [key, v] of get(src, k)) fn(row(rep(key)), key, v); };
    each(sales, 'submitted|orders', (r) => r.submitted++); each(base, 'delivered|orders', (r) => r.delivered++); each(base, 'pending|orders', (r) => r.pending++); each(base, 'completed|orders', (r) => r.completed++); each(ext, 'cancelled|orders', (r) => r.cancelled++); each(base, 'delayed|orders', (r) => r.delayed++);
    each(base, 'delivery_completion|denominator', (r) => r.cohort++); each(base, 'delivery_completion|numerator', (r) => r.cohort_delivered++);
    each(base, 'avg_processing|valid_pairs', (r, _k, v) => r.proc.push(v)); each(base, 'avg_cycle|valid_pairs', (r, _k, v) => r.cyc.push(v)); each(sales, 'sub_to_wh|valid_pairs', (r, _k, v) => r.sw.push(v)); each(sales, 'sub_to_wh|invalid_pairs', (r) => r.swInvalid++);
    each(sales, 'order_value|recorded', (r, key, v) => { r.rec++; r.vo++; const cur = inserted.find((o) => o.key === key)!.currency ?? 'EGP'; r.money[cur] = (r.money[cur] ?? 0) + (v as number); }); each(sales, 'order_value|missing', (r) => r.vo++);
    return out;
  }
  const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null);
  for (const mode of ['asof', 'current'] as const) it(`${mode}: every per-representative figure equals the oracle (counts, means, money, coverage) over ranges and filters`, async () => {
    for (const r of ranges) for (const f of [{ db: {}, or: {} }, { db: { delivery: 'delivered' }, or: { delivery: 'delivered' } }, { db: { dept: WH }, or: { dept: 'wh' } }, { db: { basis: 'created_at' }, or: { basis: 'created_at' } }]) {
      const got = await byRep(r, mode, f.db); const want = expected(r, mode, f.or); const label = `${mode}/${r.name}/${JSON.stringify(f.or)}`;
      const active = [...want.entries()].filter(([, w]) => Object.entries(w).some(([k, v]) => typeof v === 'number' && v > 0 && k !== 'rec' ? true : false) || w.vo > 0 || w.swInvalid > 0 || w.proc.length || w.cyc.length || w.sw.length);
      expect(got.rows.map((x) => x.rep_id).sort(), `${label} reps listed`).toEqual(active.map(([k]) => repId(k as 'a' | 'b')).sort());
      for (const [k, w] of active) {
        const g = got.rows.find((x) => x.rep_id === repId(k as 'a' | 'b'))!;
        for (const key of ['submitted', 'delivered', 'pending', 'completed', 'cancelled', 'delayed', 'cohort', 'cohort_delivered']) expect(g[key], `${label} ${k} ${key}`).toBe(w[key]);
        for (const [key, arr, n] of [['processing', w.proc, 'processing_n'], ['cycle', w.cyc, 'cycle_n'], ['sub_wh', w.sw, 'sub_wh_n']] as const) { expect(g[n], `${label} ${k} ${n}`).toBe(arr.length); const m = mean(arr); if (m === null) expect(g[`${key}_avg`]).toBeNull(); else expect(Math.abs(Number(g[`${key}_avg`]) - m), `${label} ${k} ${key}`).toBeLessThan(0.01); }
        expect(g.sub_wh_invalid).toBe(w.swInvalid); expect([g.value_orders, g.value_recorded], `${label} ${k} coverage`).toEqual([w.vo, w.rec]);
        const money = Object.fromEntries((g.value as Row[]).map((x) => [x.currency, Number(x.total)])); expect(Object.keys(money).sort()).toEqual(Object.keys(w.money).sort()); for (const cur of Object.keys(money)) expect(money[cur]).toBeCloseTo(w.money[cur], 2);
      }
    }
  }, 180000);
  it('consistent with page 1: per-representative delivered/completed/cohort equal the dashboard table, and totals equal the cards', async () => {
    const R = ranges[0]; const s = (await byRep(R)).rows; const p1 = (await c.query(`select public.kpi_by_rep($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, R.from, R.to])).rows[0].r as Row[]; const n = await seg(R);
    for (const x of s) { const d = p1.find((y) => y.rep_id === x.rep_id); expect([x.delivered, x.completed, x.cohort, x.cohort_delivered]).toEqual([d?.delivered ?? 0, d?.completed ?? 0, d?.cohort ?? 0, d?.cohort_delivered ?? 0]); }
    const sum = (k: string) => s.reduce((a, x) => a + x[k], 0); expect([sum('delivered'), sum('pending'), sum('completed'), sum('cancelled'), sum('delayed'), sum('submitted')]).toEqual([n('delivered', 'orders'), n('pending', 'orders'), n('completed', 'orders'), n('cancelled', 'orders'), n('delayed', 'orders'), n('submitted', 'orders')]);
  });
  it('every representative figure opens exactly its orders (drill-down by representative equals the number)', async () => {
    const R = ranges[0]; const rows = (await byRep(R)).rows; const tot = async (rep: string, m: string, sg: string) => (await c.query(`select public.kpi_drilldown($1,$2,$3,$4,$5,$6::jsonb,'asof',1,0) as r`, [A.administrator, m, sg, R.from, R.to, JSON.stringify({ rep })])).rows[0].r.total as number;
    for (const x of rows) for (const [key, m, sg] of [['submitted', 'submitted', 'orders'], ['delivered', 'delivered', 'orders'], ['pending', 'pending', 'orders'], ['completed', 'completed', 'orders'], ['cancelled', 'cancelled', 'orders'], ['delayed', 'delayed', 'orders'], ['cohort', 'delivery_completion', 'denominator'], ['value_recorded', 'order_value', 'recorded']] as const) expect(await tot(x.rep_id, m, sg), `${x.name} ${key}`).toBe(x[key]);
  });
  it('per-representative series equal an Intl-based bucketing, per representative and grain', async () => {
    const R = ranges[2]; const cutoff = Date.parse(R.to); const sub = oracleSalesSets(inserted, R, 'asof').get('submitted|orders') ?? new Map();
    for (const grain of ['day', 'week', 'month']) {
      const r = (await c.query(`select public.kpi_rep_series($1,$2::jsonb,$3,$4,'{}'::jsonb,'asof',null) as r`, [A.administrator, JSON.stringify([{ key: 's', metric: 'submitted', segments: ['orders'], bucket: grain }]), R.from, R.to])).rows[0].r as { axes: Record<string, string[]>; rows: Row[] };
      const got: Record<string, number> = {}; for (const x of r.rows) got[`${x.rep_id}|${x.bucket}`] = x.n; const want: Record<string, number> = {};
      for (const o of inserted) if (sub.has(o.key)) { const t = Date.parse(o.submitted ?? o.created ?? o.received); const k = `${o.rep === 'a' ? A.repId : A.rep2Id}|${cairoBucket(t, grain as 'day')}`; want[k] = (want[k] ?? 0) + 1; }
      expect(got, grain).toEqual(want); for (const x of r.rows) expect(r.axes[grain]).toContain(x.bucket); void cutoff; void milestonesAt;
    }
    const only = (await c.query(`select public.kpi_rep_series($1,$2::jsonb,$3,$4,'{}'::jsonb,'asof',$5) as r`, [A.administrator, JSON.stringify([{ key: 's', metric: 'submitted', segments: ['orders'], bucket: 'month' }]), R.from, R.to, [A.repId]])).rows[0].r.rows as Row[]; expect(new Set(only.map((x) => x.rep_id))).toEqual(new Set([A.repId]));
  });
  it('scope: a Sales user sees only their own representative; the two Sales users together equal the staff view; Finance/warehouse rows add up to their own totals', async () => {
    const R = ranges[0]; const staff = (await byRep(R)).rows, s1 = (await byRep(R, 'asof', {}, A.sales)).rows, s2 = (await byRep(R, 'asof', {}, A.sales2)).rows;
    expect(s1.map((x) => x.rep_id)).toEqual([A.repId]); expect(s2.map((x) => x.rep_id)).toEqual([A.rep2Id]); for (const x of staff) { const mine = (x.rep_id === A.repId ? s1 : s2)[0]; for (const k of ['submitted', 'delivered', 'pending', 'completed', 'cancelled', 'delayed']) expect(mine[k], k).toBe(x[k]); }
    for (const who of [A.finance, A.warehouse]) { const rows = (await byRep(R, 'asof', {}, who)).rows; const n = await seg(R, 'asof', {}, who); expect(rows.reduce((a, x) => a + x.delivered, 0)).toBe(n('delivered', 'orders')); expect(rows.reduce((a, x) => a + x.submitted, 0)).toBe(n('submitted', 'orders')); }
    expect((await byRep(R, 'asof', {}, A.finance)).money_visible).toBe(true); expect((await byRep(R, 'asof', {}, A.warehouse)).money_visible).toBe(false);
  });
  it('refusals: API roles cannot call; unknown actors and absurd requests are rejected', async () => {
    for (const fn of [`public.kpi_sales_by_rep('${A.administrator}', now(), now() + interval '1 day')`, `public.kpi_rep_series('${A.administrator}','[]'::jsonb, now(), now() + interval '1 day')`]) { expect((await asApi(c, 'authenticated', A.administrator, `select ${fn}`)).code).toBe('42501'); expect((await asApi(c, 'anon', null, `select ${fn}`)).code).toBe('42501'); }
    await expect(c.query(`select public.kpi_sales_by_rep('00000000-0000-4000-8000-000000000000', now(), now() + interval '1 day')`)).rejects.toMatchObject({ code: 'SO003' });
    const spec = JSON.stringify([{ key: 's', metric: 'submitted', segments: ['orders'], bucket: 'day' }]); const many = Array.from({ length: 13 }, (_, i) => `00000000-0000-4000-8000-0000000000${String(10 + i)}`);
    await expect(c.query(`select public.kpi_rep_series($1,$2::jsonb,now(),now() + interval '1 day','{}'::jsonb,'asof',$3)`, [A.administrator, spec, many])).rejects.toMatchObject({ code: 'SO004' });
    await expect(c.query(`select public.kpi_rep_series($1,'[{"key":"s","metric":"submitted","segments":["orders"],"bucket":"hour"}]'::jsonb,now(),now() + interval '1 day')`, [A.administrator])).rejects.toMatchObject({ code: 'SO004' });
  });
});

describe('advanced overview against the database and the oracle', () => {
  const NOW = new Date('2026-02-10T10:00:00Z'); const iso = (r: { from: Date; to: Date }) => ({ from: r.from.toISOString(), to: r.to.toISOString() });
  const payload = async (r: { from: string; to: string }, mode = 'asof', f: Row = {}, actor = A.administrator) => (await c.query(`select public.kpi_segments($1,$2,$3,$4::jsonb,$5) as r`, [actor, r.from, r.to, JSON.stringify(f), mode])).rows[0].r as SegmentsPayload;
  const periods = () => {
    const cur = resolvePeriod({ range: 'this_month' }, NOW).period!; const prev = previousPeriod(cur); const second = customRange('2026-01-05', '2026-01-25')!;
    return { cur: iso(cur), prev: iso(prev), custom: iso(second), lastMonth: iso(presetRange('last_month', NOW)!) };
  };
  const mean = (m: Map<string, number | null> | undefined) => { const v = [...(m?.values() ?? [])].filter((x): x is number => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  it('previous-period and custom-period comparisons: values, absolute and percentage differences equal independently computed ones', async () => {
    const { cur, prev, custom } = periods();
    for (const other of [prev, custom]) {
      const rows = buildAdvanced(await payload(cur), await payload(other)); const by = (id: string) => rows.find((r) => r.id === id)!;
      const a = oracleSets(inserted, cur, 'asof'), b = oracleSets(inserted, other, 'asof'); const cnt = (src: Sets, k: string) => src.get(k)?.size ?? 0;
      for (const k of ['received|orders', 'delivered|orders', 'pending|orders', 'avg_cycle|valid_pairs']) { expect(cnt(a, k), `current period has ${k}`).toBeGreaterThan(0); expect(cnt(b, k) + cnt(oracleSets(inserted, other, 'current'), k), `compared period has ${k}`).toBeGreaterThan(0); }   // the comparison is not vacuous
      for (const [id, key] of [['received', 'received|orders'], ['delivered', 'delivered|orders'], ['pending', 'pending|orders'], ['completed', 'completed|orders'], ['delayed', 'delayed|orders'], ['pending_verifications', 'delivery_confirmation|pending_confirmation']] as const) {
        const x = cnt(a, key), y = cnt(b, key); expect(by(id).display, `${id} value`).toBe(String(x)); expect(by(id).previousDisplay, `${id} previous`).toBe(String(y)); expect(by(id).change!.abs, `${id} abs`).toBe(x - y);
        if (y !== 0) expect(by(id).change!.pct).toBeCloseTo(((x - y) / y) * 100, 9); else expect(by(id).change!.pctState).toBe(x === 0 ? 'na' : 'zero_base');
      }
      for (const [id, n, d] of [['verification_rate', 'delivery_confirmation|numerator', 'delivery_confirmation|denominator'], ['payment_rate', 'payment_confirmation|numerator', 'payment_confirmation|denominator'], ['on_time', 'on_time_delivery|numerator', 'on_time_delivery|denominator']] as const) {
        const dx = cnt(a, d), dy = cnt(b, d); if (dx && dy) expect(by(id).change!.abs, `${id} pp`).toBeCloseTo((cnt(a, n) / dx) * 100 - (cnt(b, n) / dy) * 100, 9); else expect(by(id).change!.verdict).toBe('na');
      }
      for (const [id, key] of [['avg_cycle', 'avg_cycle|valid_pairs'], ['avg_delivery', 'avg_delivery|valid_pairs'], ['avg_processing', 'avg_processing|valid_pairs']] as const) {
        const mx = mean(a.get(key)), my = mean(b.get(key)); if (mx !== null && my !== null) expect(by(id).change!.abs, `${id} seconds`).toBeCloseTo(mx - my, 2); else expect(by(id).change!.verdict).toBe('na');
      }
      expect(by('delayed').direction).toBe('lower'); expect(by('delivered').direction).toBe('higher');
      const dd = by('delayed').change!, dv = by('delivered').change!; if ((dd.abs ?? 0) > 0) expect(dd.verdict).toBe('unfavorable'); if ((dd.abs ?? 0) < 0) expect(dd.verdict).toBe('favorable'); if ((dv.abs ?? 0) > 0) expect(dv.verdict).toBe('favorable'); if ((dv.abs ?? 0) < 0) expect(dv.verdict).toBe('unfavorable');
    }
  });
  it('every Part 12 filter applies to the advanced overview (compared with the oracle under each)', async () => {
    const { cur } = periods(); const sets: { db: Row; or: Row }[] = [{ db: { rep: A.repId }, or: { rep: 'a' } }, { db: { dept: WH }, or: { dept: 'wh' } }, { db: { delivery: 'delivered' }, or: { delivery: 'delivered' } }, { db: { payment: 'pending' }, or: { payment: 'pending' } }, { db: { verification: 'confirmed', basis: 'created_at' }, or: { verification: 'confirmed', basis: 'created_at' } }, { db: { warehouse: 'Ready for Collection' }, or: { warehouse: 'Ready for Collection' } }];
    for (const f of sets) { const rows = buildAdvanced(await payload(cur, 'asof', f.db), null); const o = oracleSets(inserted, cur, 'asof', f.or); for (const [id, key] of [['received', 'received|orders'], ['delivered', 'delivered|orders'], ['completed', 'completed|orders'], ['pending_verifications', 'delivery_confirmation|pending_confirmation']] as const) expect(rows.find((r) => r.id === id)!.display, `${JSON.stringify(f.or)} ${id}`).toBe(String(o.get(key)?.size ?? 0)); }
  });
  it('consistent with page 1 for the same period and filters (cards and advanced rows come from one payload)', async () => {
    const { cur } = periods(); for (const f of [{}, { rep: A.repId }, { delivery: 'delivered' }]) { const p = await payload(cur, 'asof', f); const adv = buildAdvanced(p, null), cards = buildCards(p, null); const get = (id: string) => adv.find((r) => r.id === id)!.display;
      expect([get('received'), get('delivered'), get('pending'), get('completed'), get('delayed'), get('pending_verifications'), get('payment_rate')]).toEqual(['received', 'delivered', 'pending', 'completed', 'delayed', 'awaiting_verification', 'payment_rate'].map((id) => cards.find((x) => x.id === id)!.display)); }
  });
  it('a Sales user’s advanced overview covers only their own orders; the sum over the two Sales users equals the staff view for counts', async () => {
    const { cur } = periods(); const get = async (who: string) => buildAdvanced(await payload(cur, 'asof', {}, who), null); const staff = await get(A.administrator), s1 = await get(A.sales), s2 = await get(A.sales2);
    for (const id of ['received', 'delivered', 'pending', 'completed', 'delayed', 'pending_verifications']) expect(Number(s1.find((r) => r.id === id)!.display) + Number(s2.find((r) => r.id === id)!.display), id).toBe(Number(staff.find((r) => r.id === id)!.display));
  });
});
