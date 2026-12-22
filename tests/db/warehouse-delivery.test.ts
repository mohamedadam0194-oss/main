import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, asApi, type Actors } from './helpers';
import type { OracleFilters } from '../helpers/kpi-oracle';
import { presetRange, customRange, DATE_PRESETS, type DatePreset } from '../../src/lib/date-presets';
import { buildWarehouse, WH_STAT_SPECS } from '../../src/lib/analytics/warehouse';
import { buildDelivery, DEL_STAT_SPECS, REP_SPECS } from '../../src/lib/analytics/delivery';
import { BIN_EDGES, dur, type StatsPayload, type HistPayload, type RepCount } from '../../src/lib/analytics/stats';
import type { SegmentsPayload } from '../../src/lib/kpi/engine';
import { oracleSets, oracleWhSets, oracleExtSets, warehouseFixtures, cairoBucket, milestonesAt, statsOf, type FxOrder, type Sets } from '../helpers/kpi-oracle';

const DB = 'sales_ops_wh_delivery_test'; let c: Client; let A: Actors; let WH: string; const keyOf = new Map<string, string>(); const inserted: FxOrder[] = [];
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ev = (type: string, eff: string) => ({ type, eff, rec: eff });
const H = 3600, D = 86400; const EDGES = [0, 3600, 21600, 86400, 259200, 604800];

async function insertFixture(orders: FxOrder[]) {
  for (const o of orders) {
    inserted.push(o); const created = o.created ?? o.received;
    const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at, responsible_department_id)
      values ($1,'0100 000 0001',$2,$3,'fixture',$4,$5,$5,$6,$7) returning id, order_number`, [`Fixture ${o.key}`, o.rep === 'a' ? A.repId : A.rep2Id, o.received, A.administrator, created, o.expected ?? null, o.dept === 'wh' ? WH : null]);
    keyOf.set(r.rows[0].order_number, o.key); const oid = r.rows[0].id as string;
    for (const e of o.events) await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, reason) values ($1,$2,$3,$4,$5,'administrator','fixture')`, [oid, e.type, e.eff, e.rec ?? e.eff, A.administrator]);
  }
}
const members = async (range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator): Promise<Sets> => {
  const r = await c.query(`select metric, segment, order_number, value_seconds from app_private.kpi_members_all($1,$2,$3,$4::jsonb,$5)`, [actor, range.from, range.to, JSON.stringify(filters), mode]);
  const m: Sets = new Map(); for (const x of r.rows) { const k = `${x.metric}|${x.segment}`; if (!m.has(k)) m.set(k, new Map()); m.get(k)!.set(keyOf.get(x.order_number) ?? x.order_number, x.value_seconds === null ? null : Number(x.value_seconds)); } return m;
};
const keys = (s: Sets, k: string) => [...(s.get(k)?.keys() ?? [])].sort();
const stats = async (specs: Row[], range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator) => (await c.query(`select public.kpi_stats($1,$2::jsonb,$3,$4,$5::jsonb,$6) as r`, [actor, JSON.stringify(specs), range.from, range.to, JSON.stringify(filters), mode])).rows[0].r as Record<string, Row>;
const yr = (y: number) => ({ from: `${y}-01-01T00:00:00Z`, to: `${y + 1}-01-01T00:00:00Z` });
const T = (y: number, d: string) => `${y}-01-${d}:00Z`;   // 'DDTHH:MM'

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); WH = (await c.query(`select id from public.departments where code='warehouse'`)).rows[0].id; });
afterAll(async () => { await dropDb(c, DB); });

describe('hand-calculated warehouse stages', () => {
  const Y = 2081; const t = (d: string) => T(Y, d);
  const mk = (key: string, events: ReturnType<typeof ev>[], over: Partial<FxOrder> = {}): FxOrder => ({ key, received: t('05T08:00'), expected: t('10T12:00'), rep: 'a', dept: 'wh', events: [ev('order_registered', t('05T08:00')), ...events], ...over });
  beforeAll(async () => {
    await insertFixture([
      mk('w1', [ev('warehouse_received', t('05T09:00')), ev('preparation_started', t('05T11:00')), ev('preparation_completed', t('05T12:00')), ev('ready_for_collection', t('05T13:00')), ev('customer_handover', t('06T07:00')), ev('delivery_recorded', t('06T09:00')), ev('delivery_verified', t('06T10:00'))]),
      mk('w2', [ev('warehouse_received', t('05T09:00')), ev('warehouse_received', t('05T10:00')), ev('preparation_started', t('05T12:00')), ev('ready_for_collection', t('05T14:00'))]),     // receipt recorded twice: the later record (10:00) stands
      mk('w3', [ev('preparation_started', t('05T13:00')), ev('ready_for_collection', t('05T15:00'))]),                                                                                      // preparation started with no warehouse receipt
      mk('w4', [ev('warehouse_received', t('05T09:00')), ev('preparation_started', t('05T11:00')), ev('ready_for_collection', t('05T10:00'))]),                                              // ready recorded BEFORE start
      mk('w5', []), mk('w6', [ev('warehouse_received', t('05T09:00'))]), mk('w7', [ev('warehouse_received', t('05T09:00')), ev('preparation_started', t('05T10:00'))])]);
  });
  it('stage durations: valid pairs only, repeated receipts use the latest record, missing and out-of-order endpoints are listed, never averaged', async () => {
    const s = await members(yr(Y)); const v = (k: string) => Object.fromEntries([...(s.get(k) ?? new Map())].map(([o, x]) => [o, x === null ? null : x / H]));
    expect(v('wh_receipt|valid_pairs')).toEqual({ w1: 1, w2: 2, w4: 1, w6: 1, w7: 1 }); expect(keys(s, 'wh_receipt|missing')).toEqual([]);            // w2: 10:00 − 08:00 = 2 h (not 1 h)
    expect(v('wh_wait|valid_pairs')).toEqual({ w1: 2, w2: 2, w4: 2, w7: 1 }); expect(keys(s, 'wh_wait|missing')).toEqual(['w3']);
    expect(v('avg_preparation|valid_pairs')).toEqual({ w1: 2, w2: 2, w3: 2 }); expect(keys(s, 'avg_preparation|invalid_pairs')).toEqual(['w4']);
    const st = await stats([{ key: 'receipt', metric: 'wh_receipt', segment: 'valid_pairs' }, { key: 'wait', metric: 'wh_wait', segment: 'valid_pairs' }, { key: 'prep', metric: 'avg_preparation', segment: 'valid_pairs' }, { key: 'none', metric: 'wh_receipt', segment: 'nothing' }], yr(Y));
    expect(st.receipt).toMatchObject({ n: 5, measured: 5, min: H, max: 2 * H, median: H }); expect(Number(st.receipt.avg)).toBeCloseTo(1.2 * H, 6);
    expect(st.wait).toMatchObject({ n: 4, min: H, max: 2 * H, median: 2 * H }); expect(Number(st.wait.avg)).toBe(1.75 * H);
    expect(st.prep).toMatchObject({ n: 3, min: 2 * H, max: 2 * H, median: 2 * H, avg: 2 * H }); expect(st.none).toMatchObject({ n: 0, measured: 0, min: null, avg: null, median: null, max: null });   // an empty set is n = 0 / null, never 0
  });
  it('position at the cutoff: each open order sits in exactly one stage, ages measured from the stage entry', async () => {
    const s = await members(yr(Y)); const cutoff = Date.parse(`${Y + 1}-01-01T00:00:00Z`) / 1000; const age = (k: string, seg: string, entered: string) => expect(s.get(`wh_open|${seg}`)!.get(k), `${k} age`).toBe(cutoff - Date.parse(entered) / 1000);
    expect(keys(s, 'wh_open|awaiting_receipt')).toEqual(['w5']); expect(keys(s, 'wh_open|awaiting_start')).toEqual(['w6']); expect(keys(s, 'wh_open|preparing')).toEqual(['w7']); expect(keys(s, 'wh_open|awaiting_collection')).toEqual(['w2', 'w3', 'w4']);
    age('w5', 'awaiting_receipt', t('05T08:00')); age('w6', 'awaiting_start', t('05T09:00')); age('w7', 'preparing', t('05T10:00')); age('w2', 'awaiting_collection', t('05T14:00'));
    const all = ['awaiting_receipt', 'awaiting_start', 'preparing', 'awaiting_collection'].flatMap((g) => keys(s, `wh_open|${g}`)); expect(all.sort()).toEqual(['w2', 'w3', 'w4', 'w5', 'w6', 'w7']); expect(new Set(all).size).toBe(all.length);   // w1 is delivered: in no stage
  });
  it('warehouse completion rate is a cohort: received by the warehouse in the period, ready by its end', async () => {
    const s = await members(yr(Y)); expect(keys(s, 'wh_completion|denominator')).toEqual(['w1', 'w2', 'w4', 'w6', 'w7']); expect(keys(s, 'wh_completion|numerator')).toEqual(['w1', 'w2', 'w4']);
    const early = await members({ from: `${Y}-01-01T00:00:00Z`, to: t('05T09:30') }); expect(keys(early, 'wh_completion|denominator').length).toBeGreaterThan(0); expect(keys(early, 'wh_completion|numerator')).toEqual([]);   // at 09:30 nothing was ready yet
  });
});

describe('hand-calculated warehouse delay analysis and late vs overdue deliveries', () => {
  it('delay durations fall into the right bins; delayed-by-stage adds up; the histogram bin drills to exactly its orders', async () => {
    const Y = 2082; const cutoff = Date.parse(`${Y + 1}-01-01T00:00:00Z`); const exp = (secs: number) => new Date(cutoff - secs * 1000).toISOString();
    const open = (k: string, secs: number): FxOrder => ({ key: k, received: `${Y}-06-01T08:00:00Z`, expected: exp(secs), rep: 'a', dept: 'wh', events: [ev('order_registered', `${Y}-06-01T08:00:00Z`), ev('warehouse_received', `${Y}-06-01T09:00:00Z`)] });
    await insertFixture([open('d1', 1800), open('d2', 2 * H), open('d3', 2 * D), open('d4', -5 * D)]);                      // overdue by 30 min, 2 h, 2 days; the last is due in the future
    const h = (await c.query(`select public.kpi_histogram($1,'[{"key":"d","metric":"wh_delayed","segment":"orders"}]'::jsonb,$2,$3,$4,'{}'::jsonb,'asof') as r`, [A.administrator, EDGES, yr(Y).from, yr(Y).to])).rows[0].r.d;
    expect(h.bins.slice(0, 5).map((b: Row) => b.n)).toEqual([1, 1, 0, 1, 0]); expect(h.bins[5].n).toBe(6); expect(h.total).toBe(9); expect(h.without_value).toBe(0); expect(h.below).toBe(0);   // < 1 h, 1–6 h, 1–3 days; the last bin is the six orders still open from 2081 (backlog is counted)
    const s = await members(yr(Y)); const mine = (k: string) => keys(s, k).filter((x) => x.startsWith('d')); expect(mine('wh_delayed|orders')).toEqual(['d1', 'd2', 'd3']); expect(mine('wh_delayed|in:awaiting_start')).toEqual(['d1', 'd2', 'd3']);
    const bin = (await c.query(`select public.kpi_drilldown_value($1,'wh_delayed','orders',$2,$3,$4,$5,'{}'::jsonb,'asof',50,0) as r`, [A.administrator, yr(Y).from, yr(Y).to, 86400, 259200])).rows[0].r; expect(bin.rows.map((x: Row) => x.order_number).map((n: string) => keyOf.get(n))).toEqual(['d3']);
    expect((await c.query(`select public.kpi_drilldown_value($1,'wh_delayed','orders',$2,$3,$4,null,'{}'::jsonb,'asof',50,0) as r`, [A.administrator, yr(Y).from, yr(Y).to, 0])).rows[0].r.total).toBe(9);   // open-ended window from 0 = everything with a value
  });
  it('delivered-late (history) and overdue-now (open work) are different sets; a reversed delivery is overdue, not late', async () => {
    const Y = 2083; const t = (d: string) => T(Y, d); const base = (k: string, events: ReturnType<typeof ev>[], expected = t('10T12:00')): FxOrder => ({ key: k, received: t('05T08:00'), expected, rep: 'a', dept: 'wh', events: [ev('order_registered', t('05T08:00')), ev('warehouse_received', t('05T09:00')), ev('ready_for_collection', t('05T13:00')), ...events] });
    await insertFixture([base('l1', [ev('delivery_recorded', t('12T12:00'))]), base('l2', []), base('l3', [ev('delivery_recorded', t('09T12:00'))]), base('l4', [], `${Y + 1}-02-01T00:00:00Z`), base('l5', [ev('delivery_recorded', t('12T12:00')), ev('delivery_reversed', t('13T12:00'))])]);
    const s = await members(yr(Y)); const mine = (k: string) => keys(s, k).filter((x) => x.startsWith('l')); expect(mine('on_time_delivery|late')).toEqual(['l1']); expect(mine('on_time_delivery|numerator')).toEqual(['l3']); expect(mine('delayed|past_deadline')).toEqual(['l2', 'l5']);   // (older years' open orders are legitimately still overdue)
    expect(s.get('on_time_delivery|late')!.get('l1')).toBe(2 * D); expect(keys(s, 'delayed|past_deadline')).not.toContain('l4');
    const late = (await stats([{ key: 'late', metric: 'on_time_delivery', segment: 'late' }, { key: 'over', metric: 'delayed', segment: 'past_deadline' }], yr(Y)));
    expect(late.late).toMatchObject({ n: 1, min: 2 * D, max: 2 * D }); expect(late.over.n).toBe(keys(s, 'delayed|past_deadline').length);
    const hh = (await c.query(`select public.kpi_histogram($1,'[{"key":"late","metric":"on_time_delivery","segment":"late"},{"key":"over","metric":"delayed","segment":"past_deadline"}]'::jsonb,$2,$3,$4,'{}'::jsonb,'asof') as r`, [A.administrator, EDGES, yr(Y).from, yr(Y).to])).rows[0].r;
    expect(hh.late.bins.map((b: Row) => b.n)).toEqual([0, 0, 0, 1, 0, 0]);                                                                              // 48 h late → 1–3 days
    expect(hh.over.bins[5].n).toBe(hh.over.total); expect(hh.over.total).toBe(keys(s, 'delayed|past_deadline').length);                                     // everything overdue is about a year or more old → the 7+ days bin
  });
});

describe('independent oracle on warehouse-heavy random fixtures', () => {
  const ranges = [{ name: 'Jan Cairo', from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' }, { name: 'one week', from: '2026-01-03T22:00:00Z', to: '2026-01-10T22:00:00Z' }, { name: 'long', from: '2025-12-20T00:00:00Z', to: '2026-03-01T00:00:00Z' }, { name: 'Dec', from: '2025-11-30T22:00:00Z', to: '2025-12-31T22:00:00Z' }];
  const WHK = (k: string) => k.startsWith('wh_'); const orders: FxOrder[] = [];
  beforeAll(async () => { for (const seed of [201, 202, 203]) orders.push(...warehouseFixtures(seed, 55)); await insertFixture(orders); });
  const fsets: { db: Row; or: OracleFilters }[] = [{ db: {}, or: {} }, { db: { rep: '#a' }, or: { rep: 'a' } }, { db: { dept: '#wh' }, or: { dept: 'wh' } }, { db: { delivery: 'not_delivered' }, or: { delivery: 'not_delivered' } }];
  const fill = (f: Row) => JSON.parse(JSON.stringify(f).replace('"#a"', JSON.stringify(A.repId)).replace('"#wh"', JSON.stringify(WH)));
  for (const mode of ['asof', 'current'] as const) it(`${mode}: every warehouse set (members and values) equals the oracle under all ranges and filters`, async () => {
    for (const r of ranges) for (const f of fsets) {
      const sql = await members(r, mode, fill(f.db)); const oracle = oracleWhSets(inserted, r, mode, f.or); const label = `${mode}/${r.name}/${JSON.stringify(f.or)}`;
      const names = new Set([...sql.keys(), ...oracle.keys()].filter((k) => WHK(k)));
      for (const k of names) { expect(keys(sql, k), `${label} :: ${k} members`).toEqual(keys(oracle, k)); for (const [o, v] of oracle.get(k) ?? []) { const w = sql.get(k)!.get(o); if (v === null) expect(w ?? null, `${label} ${k} ${o}`).toBeNull(); else expect(Math.abs(Number(w) - v), `${label} ${k} ${o} (sql ${w} vs ${v})`).toBeLessThan(mode === 'current' ? 10 : 0.001); } }
    }
  }, 200000);
  it('min / mean / median / max of every duration set reconcile with independent event calculations', async () => {
    const specs = [['prep', 'avg_preparation', 'valid_pairs'], ['wait', 'wh_wait', 'valid_pairs'], ['receipt', 'wh_receipt', 'valid_pairs'], ['deliv', 'avg_delivery', 'valid_pairs'], ['verif', 'avg_verification', 'valid_pairs'], ['late', 'on_time_delivery', 'late'], ['over', 'delayed', 'past_deadline'], ['cycle', 'avg_cycle', 'valid_pairs']] as const;
    let nonEmpty = 0;
    for (const mode of ['asof', 'current'] as const) for (const r of ranges) for (const f of fsets.slice(0, 3)) {
      const got = await stats(specs.map(([key, metric, segment]) => ({ key, metric, segment })), r, mode, fill(f.db)); const o = new Map([...oracleSets(inserted, r, mode, f.or), ...oracleWhSets(inserted, r, mode, f.or)]);
      for (const [key, metric, segment] of specs) { const want = statsOf(o.get(`${metric}|${segment}`)?.values() ?? []); const g = got[key]; const label = `${mode}/${r.name}/${JSON.stringify(f.or)}/${key}`; const tol = mode === 'current' && key === 'over' ? 10 : 0.01;
        expect(g.measured, `${label} measured`).toBe(want.measured); expect(g.n, `${label} n`).toBe(o.get(`${metric}|${segment}`)?.size ?? 0);
        for (const k of ['min', 'avg', 'median', 'max'] as const) { if (want[k] === null) expect(g[k], `${label} ${k}`).toBeNull(); else expect(Math.abs(Number(g[k]) - (want[k] as number)), `${label} ${k}`).toBeLessThan(tol); }
        if (want.measured) { nonEmpty++; expect(Number(g.min)).toBeLessThanOrEqual(Number(g.median)); expect(Number(g.median)).toBeLessThanOrEqual(Number(g.max)); expect(Number(g.avg)).toBeGreaterThanOrEqual(Number(g.min) - 1e-6); expect(Number(g.avg)).toBeLessThanOrEqual(Number(g.max) + 1e-6); } }
    }
    expect(nonEmpty).toBeGreaterThan(100);   // the reconciliation is not vacuous
  }, 200000);
  it('per-bucket means (preparation time, verification time, wait before preparation) equal an Intl-based bucketing of the same pairs', async () => {
    const R = ranges[2]; const cut = Date.parse(R.to); const o = new Map([...oracleSets(inserted, R, 'asof'), ...oracleWhSets(inserted, R, 'asof')]);
    const atOf = (metric: string, k: string) => { const ord = inserted.find((x) => x.key === k)!; const m = milestonesAt(ord, cut); return metric === 'avg_preparation' ? m.ready! : metric === 'avg_verification' ? m.ver! : m.ps!; };
    for (const grain of ['day', 'week', 'month'] as const) {
      const specs = [['prep', 'avg_preparation'], ['verif', 'avg_verification'], ['wait', 'wh_wait']].map(([key, metric]) => ({ key, metric, segment: 'valid_pairs', bucket: grain }));
      const r = (await c.query(`select public.kpi_series_stats($1,$2::jsonb,$3,$4,'{}'::jsonb,'asof') as r`, [A.administrator, JSON.stringify(specs), R.from, R.to])).rows[0].r as { axes: Record<string, string[]>; rows: Row[] };
      for (const [key, metric] of [['prep', 'avg_preparation'], ['verif', 'avg_verification'], ['wait', 'wh_wait']]) {
        const want: Record<string, number[]> = {}; for (const [ord, v] of o.get(`${metric}|valid_pairs`) ?? []) { const b = cairoBucket(atOf(metric, ord), grain); (want[b] ??= []).push(v as number); }
        const got = Object.fromEntries(r.rows.filter((x) => x.key === key).map((x) => [x.bucket, x])); expect(Object.keys(got).sort(), `${grain}/${key} buckets`).toEqual(Object.keys(want).sort());
        for (const [b, vals] of Object.entries(want)) { expect(got[b].measured).toBe(vals.length); expect(Math.abs(Number(got[b].avg) - vals.reduce((a, x) => a + x, 0) / vals.length)).toBeLessThan(0.01); expect(Math.abs(Number(got[b].max) - Math.max(...vals))).toBeLessThan(0.01); expect(r.axes[grain]).toContain(b); }
      }
    }
  });
  it('histograms equal bins computed from the oracle values; every bin drills to exactly its orders', async () => {
    const R = ranges[0]; const o = new Map([...oracleSets(inserted, R, 'asof'), ...oracleWhSets(inserted, R, 'asof')]); const specs = [['late', 'on_time_delivery', 'late'], ['over', 'delayed', 'past_deadline'], ['whd', 'wh_delayed', 'orders']] as const;
    const h = (await c.query(`select public.kpi_histogram($1,$2::jsonb,$3,$4,$5,'{}'::jsonb,'asof') as r`, [A.administrator, JSON.stringify(specs.map(([key, metric, segment]) => ({ key, metric, segment }))), EDGES, R.from, R.to])).rows[0].r as Record<string, Row>;
    let total = 0;
    for (const [key, metric, segment] of specs) {
      const vals = [...(o.get(`${metric}|${segment}`)?.values() ?? [])].filter((x): x is number => x !== null); total += vals.length; const want = EDGES.map((lo, i) => vals.filter((v) => v >= lo && (i + 1 >= EDGES.length || v < EDGES[i + 1])).length);
      expect(h[key].bins.map((b: Row) => b.n), key).toEqual(want); expect(h[key].total).toBe(o.get(`${metric}|${segment}`)?.size ?? 0); expect(h[key].bins.reduce((a: number, b: Row) => a + b.n, 0) + h[key].below + h[key].without_value).toBe(h[key].total);
      for (const [i, b] of (h[key].bins as Row[]).entries()) { const d = (await c.query(`select public.kpi_drilldown_value($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb,'asof',500,0) as r`, [A.administrator, metric, segment, R.from, R.to, b.from, b.to])).rows[0].r; expect(d.total, `${key} bin ${i}`).toBe(b.n); }
    }
    expect(total).toBeGreaterThan(10);
  });
  it('per-representative counts equal the oracle sets grouped by representative', async () => {
    const R = ranges[0]; const o = new Map([...oracleSets(inserted, R, 'asof'), ...oracleExtSets(inserted, R, 'asof')]); const specs = [['delivered', 'delivered', 'orders'], ['verified', 'delivery_confirmation', 'numerator'], ['unverified', 'delivery_confirmation', 'pending_confirmation'], ['late', 'on_time_delivery', 'late'], ['overdue', 'delayed', 'past_deadline']] as const;
    const rows = (await c.query(`select public.kpi_rep_counts($1,$2::jsonb,$3,$4,'{}'::jsonb,'asof') as r`, [A.administrator, JSON.stringify(specs.map(([key, metric, segment]) => ({ key, metric, segment }))), R.from, R.to])).rows[0].r as Row[];
    for (const [key, metric, segment] of specs) for (const [rep, id] of [['a', A.repId], ['b', A.rep2Id]] as const) { const want = [...(o.get(`${metric}|${segment}`)?.keys() ?? [])].filter((k) => inserted.find((x) => x.key === k)!.rep === rep).length; expect(rows.find((x) => x.key === key && x.rep_id === id)?.n ?? 0, `${key}/${rep}`).toBe(want); }
  });
  it('relationships between the sets: delayed by stage adds up; the open stages cover every undelivered registered order once; ready for collection matches the Part 13 list', async () => {
    const R = ranges[0]; const s = await members(R); const stages = ['awaiting_receipt', 'awaiting_start', 'preparing', 'awaiting_collection'];
    const all = stages.flatMap((g) => keys(s, `wh_open|${g}`)); expect(new Set(all).size).toBe(all.length);
    expect(stages.flatMap((g) => keys(s, `wh_delayed|in:${g}`)).sort()).toEqual(keys(s, 'wh_delayed|orders')); for (const k of keys(s, 'wh_delayed|orders')) expect(all).toContain(k);
    for (const k of keys(s, 'ops|ready_for_collection')) expect(keys(s, 'wh_open|awaiting_collection')).toContain(k); for (const k of keys(s, 'ops|in_warehouse')) expect(all).toContain(k);
  });
  it('scope: Sales users see only their own representative’s warehouse sets; the two together equal the staff view; API roles and unknown actors are refused', async () => {
    const R = ranges[0]; const staff = await members(R), s1 = await members(R, 'asof', {}, A.sales), s2 = await members(R, 'asof', {}, A.sales2);
    for (const k of ['wh_received|orders', 'wh_ready|orders', 'wh_open|awaiting_collection', 'wh_open|preparing', 'wh_delayed|orders', 'wh_wait|valid_pairs']) expect([...keys(s1, k), ...keys(s2, k)].sort(), k).toEqual(keys(staff, k));
    expect(keys(s1, 'wh_received|orders').every((k) => inserted.find((x) => x.key === k)!.rep === 'a')).toBe(true);
    for (const fn of [`public.kpi_stats('${A.administrator}','[]'::jsonb, now(), now()+interval '1 day')`, `public.kpi_series_stats('${A.administrator}','[]'::jsonb, now(), now()+interval '1 day')`, `public.kpi_histogram('${A.administrator}','[]'::jsonb, array[0,1], now(), now()+interval '1 day')`, `public.kpi_rep_counts('${A.administrator}','[]'::jsonb, now(), now()+interval '1 day')`]) { expect((await asApi(c, 'authenticated', A.administrator, `select ${fn}`)).code).toBe('42501'); expect((await asApi(c, 'anon', null, `select ${fn}`)).code).toBe('42501'); }
    await expect(c.query(`select public.kpi_stats('00000000-0000-4000-8000-000000000000','[{"key":"a","metric":"received","segment":"orders"}]'::jsonb, now(), now()+interval '1 day')`)).rejects.toMatchObject({ code: 'SO003' });
  });
  it('invalid requests are rejected: unsorted or too few bin edges, empty windows, bad buckets, empty specs', async () => {
    const R = ranges[0]; const spec = '[{"key":"a","metric":"delayed","segment":"past_deadline"}]';
    for (const edges of [[0], [5, 5, 9], [10, 2]]) await expect(c.query(`select public.kpi_histogram($1,$2::jsonb,$3,$4,$5)`, [A.administrator, spec, edges, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
    await expect(c.query(`select public.kpi_drilldown_value($1,'delayed','past_deadline',$2,$3,10,5)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
    await expect(c.query(`select public.kpi_series_stats($1,'[{"key":"a","metric":"delayed","segment":"past_deadline","bucket":"hour"}]'::jsonb,$2,$3)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
    await expect(c.query(`select public.kpi_stats($1,'[]'::jsonb,$2,$3)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
  });
});

describe('models built from real database output match the oracle and their order lists, for every date option', () => {
  const NOW = new Date('2026-01-20T10:00:00Z'); const SPECS = [...WH_STAT_SPECS, ...DEL_STAT_SPECS.filter((d) => !WH_STAT_SPECS.some((w) => w.key === d.key))];
  const HIST = [{ key: 'delay', metric: 'wh_delayed', segment: 'orders' }, { key: 'late', metric: 'on_time_delivery', segment: 'late' }, { key: 'over', metric: 'delayed', segment: 'past_deadline' }];
  const rangeFor = (p: DatePreset) => { const r = p === 'custom' ? customRange('2026-01-05', '2026-01-25') : presetRange(p, NOW); return { from: r!.from.toISOString(), to: r!.to.toISOString() }; };
  const load = async (r: { from: string; to: string }, filters: Row = {}, actor = A.administrator) => {
    const q = async <T,>(sql: string, args: unknown[]) => (await c.query(sql, args)).rows[0].r as T; const f = JSON.stringify(filters); const a = [actor, r.from, r.to, f, 'asof'];
    return { seg: await q<SegmentsPayload>(`select public.kpi_segments($1,$2,$3,$4::jsonb,$5) as r`, a), stats: await q<StatsPayload>(`select public.kpi_stats($1,$6::jsonb,$2,$3,$4::jsonb,$5) as r`, [...a, JSON.stringify(SPECS)]),
      hist: await q<HistPayload>(`select public.kpi_histogram($1,$6::jsonb,$7,$2,$3,$4::jsonb,$5) as r`, [...a, JSON.stringify(HIST), BIN_EDGES]), reps: await q<RepCount[]>(`select public.kpi_rep_counts($1,$6::jsonb,$2,$3,$4::jsonb,$5) as r`, [...a, JSON.stringify(REP_SPECS)]) };
  };
  const total = async (r: { from: string; to: string }, m: string, sg: string) => (await c.query(`select public.kpi_drilldown($1,$2,$3,$4,$5,'{}'::jsonb,'asof',1,0) as r`, [A.administrator, m, sg, r.from, r.to])).rows[0].r.total as number;
  for (const preset of DATE_PRESETS) it(`${preset}: warehouse and delivery cards, stage table and rep table = oracle = drill-down totals`, async () => {
    const r = rangeFor(preset); const { seg, stats, hist, reps } = await load(r); const wm = buildWarehouse(seg, stats, hist), dm = buildDelivery(seg, stats, hist, reps); const o = new Map([...oracleSets(inserted, r, 'asof'), ...oracleWhSets(inserted, r, 'asof')]); const n = (k: string) => o.get(k)?.size ?? 0;
    const wc = Object.fromEntries(wm.cards.map((x) => [x.id, x])); expect([wc.received.display, wc.preparing.display, wc.ready.display, wc.pending.display, wc.delayed.display]).toEqual([n('wh_received|orders'), n('wh_open|preparing'), n('wh_open|awaiting_collection'), n('wh_open|awaiting_start'), n('wh_delayed|orders')].map(String));
    const cd = n('wh_completion|denominator'); if (cd === 0) expect(wc.completion.display).toBe('N/A'); else expect(wc.completion.display).toBe(`${((n('wh_completion|numerator') / cd) * 100).toFixed(1)}%`);
    for (const card of wm.cards) if (!['completion', 'wait'].includes(card.id)) expect(await total(r, card.metric, card.segment), `${preset} wh ${card.id} drill`).toBe(Number(card.display));
    for (const st of wm.stages) { expect(st.open, `${preset} stage ${st.stage.id}`).toBe(n(`wh_open|${st.stage.id}`)); expect(st.delayed).toBe(n(`wh_delayed|in:${st.stage.id}`)); expect(await total(r, 'wh_open', st.stage.id)).toBe(st.open);
      const vals = [...(o.get(`${st.stage.closedMetric}|${st.stage.closedSegment}`)?.values() ?? [])].filter((x): x is number => x !== null); const want = statsOf(vals); expect(st.closed.n).toBe(want.measured); expect(st.closed.avg).toBe(want.avg === null ? 'N/A' : dur(want.avg)); expect(st.closed.max).toBe(want.max === null ? 'N/A' : dur(want.max)); }
    expect(wm.status.reduce((a, x) => a + x.n, 0)).toBe(n('wh_open|awaiting_start') + n('wh_open|preparing') + n('wh_open|awaiting_collection')); expect(wm.stages.reduce((a, x) => a + (x.delayed ?? 0), 0)).toBe(wm.delayedTotal);
    const dc = Object.fromEntries(dm.cards.map((x) => [x.id, x])); expect([dc.total.display, dc.verified.display, dc.unverified.display, dc.late.display, dc.overdue.display]).toEqual([n('delivered|orders'), n('delivery_confirmation|numerator'), n('delivery_confirmation|pending_confirmation'), n('on_time_delivery|late'), n('delayed|past_deadline')].map(String));
    for (const card of dm.cards) if (/^\d+$/.test(card.display)) expect(await total(r, card.metric, card.segment), `${preset} del ${card.id} drill`).toBe(Number(card.display));
    expect(dm.cohort).toEqual({ delivered: n('delivery_completion|numerator'), pending: n('delivery_completion|not_delivered') }); expect(dm.reps.reduce((a, x) => a + x.delivered, 0)).toBe(n('delivered|orders')); expect(dm.reps.reduce((a, x) => a + x.late, 0)).toBe(n('on_time_delivery|late'));
    expect(dm.lateBins.reduce((a, b) => a + b.n, 0)).toBe(n('on_time_delivery|late')); expect(dm.overdueBins.reduce((a, b) => a + b.n, 0)).toBe(n('delayed|past_deadline'));
    for (const [id, metric, segment] of [['deliv', 'avg_delivery', 'valid_pairs'], ['verif', 'avg_verification', 'valid_pairs']] as const) { const want = statsOf(o.get(`${metric}|${segment}`)?.values() ?? []); const sm = id === 'deliv' ? dm.deliveryTime : dm.verificationTime; expect([sm.n, sm.min, sm.max]).toEqual([want.measured, want.min === null ? 'N/A' : dur(want.min), want.max === null ? 'N/A' : dur(want.max)]); }
  }, 120000);
  it('filters apply to every warehouse and delivery figure', async () => {
    const filterSets: { db: Row; or: OracleFilters }[] = [{ db: { rep: A.repId }, or: { rep: 'a' } }, { db: { dept: WH }, or: { dept: 'wh' } }, { db: { delivery: 'not_delivered' }, or: { delivery: 'not_delivered' } }, { db: { payment: 'pending', verification: 'confirmed' }, or: { payment: 'pending', verification: 'confirmed' } }];
    const fill = (f: Row) => f;
    const r = rangeFor('this_year'); for (const f of filterSets) { const { seg, stats, hist, reps } = await load(r, fill(f.db)); const wm = buildWarehouse(seg, stats, hist), dm = buildDelivery(seg, stats, hist, reps); const o = new Map([...oracleSets(inserted, r, 'asof', f.or), ...oracleWhSets(inserted, r, 'asof', f.or)]); const n = (k: string) => o.get(k)?.size ?? 0;
      expect(wm.cards.find((x) => x.id === 'received')!.display, JSON.stringify(f.or)).toBe(String(n('wh_received|orders'))); expect(wm.stages.map((x) => x.open)).toEqual(['awaiting_receipt', 'awaiting_start', 'preparing', 'awaiting_collection'].map((g) => n(`wh_open|${g}`))); expect(dm.cards.find((x) => x.id === 'total')!.display).toBe(String(n('delivered|orders'))); }
  });
  it('a warehouse-role user sees only warehouse-scope orders and no amounts anywhere in these sections; Sales users see only their own', async () => {
    const r = rangeFor('this_year'); const staff = await load(r), wh = await load(r, {}, A.warehouse), s1 = await load(r, {}, A.sales), s2 = await load(r, {}, A.sales2); const n = (p: SegmentsPayload, k: [string, string]) => p.segments.find((x) => x.metric === k[0] && x.segment === k[1])?.n ?? 0;
    for (const k of [['wh_received', 'orders'], ['delivered', 'orders'], ['wh_open', 'preparing'], ['wh_delayed', 'orders']] as [string, string][]) { expect(n(s1.seg, k) + n(s2.seg, k), k.join('/')).toBe(n(staff.seg, k)); expect(n(wh.seg, k)).toBeLessThanOrEqual(n(staff.seg, k)); }
    expect(JSON.stringify(wh)).not.toMatch(/amount|currency/i);
  });
});
