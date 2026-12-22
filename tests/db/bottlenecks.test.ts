import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, asApi, type Actors } from './helpers';
import { buildBottlenecks, bnStatSpecs, BN_HIST_SPECS, type Dept } from '../../src/lib/analytics/bottlenecks';
import { AGE_EDGES } from '../../src/lib/analytics/finance';
import type { SegmentsPayload } from '../../src/lib/kpi/engine';
import { oracleBn, oracleSets, oracleWhSets, oracleEe, bottleneckFixtures, quantile, type FxOrder, type OracleFilters, type Sets } from '../helpers/kpi-oracle';

const DB = 'sales_ops_bottleneck_test'; let c: Client; let A: Actors; const keyOf = new Map<string, string>(); const ids = new Map<string, string>(); const inserted: FxOrder[] = []; const deptId = new Map<string, string>();
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const H = 3600, D = 86400;
const ev = (type: string, eff: string, dept: string | null = 'warehouse') => ({ type, eff, rec: eff, dept });

async function insertFixture(orders: FxOrder[], currentDept: Record<string, string> = {}) {
  for (const o of orders) {
    inserted.push(o); const created = o.created ?? o.received;
    const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at, responsible_department_id) values ($1,'0100 000 0001',$2,$3,'fixture',$4,$5,$5,$6,$7) returning id, order_number`,
      [`Fixture ${o.key}`, o.rep === 'a' ? A.repId : A.rep2Id, o.received, A.administrator, created, o.expected ?? null, currentDept[o.key] ? deptId.get(currentDept[o.key]) : null]); const oid = r.rows[0].id as string; ids.set(o.key, oid); keyOf.set(r.rows[0].order_number, o.key); const evIds: string[] = [];
    for (const e of o.events) { const x = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, department_id, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator',$6,'fixture',$7) returning id`,
      [oid, e.type, e.eff, e.rec ?? e.eff, A.administrator, e.dept ? deptId.get(e.dept) : null, e.corrects !== undefined ? evIds[e.corrects] : null]); evIds.push(x.rows[0].id); }
  }
}
const members = async (range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator): Promise<Sets> => {
  const r = await c.query(`select metric, segment, order_number, value_seconds from app_private.kpi_members_all($1,$2,$3,$4::jsonb,$5)`, [actor, range.from, range.to, JSON.stringify(filters), mode]);
  const m: Sets = new Map(); for (const x of r.rows) { const k = `${x.metric}|${x.segment}`; if (!m.has(k)) m.set(k, new Map()); m.get(k)!.set(keyOf.get(x.order_number) ?? x.order_number, x.value_seconds === null ? null : Number(x.value_seconds)); } return m;
};
const keys = (s: Sets, k: string) => [...(s.get(k)?.keys() ?? [])].sort(); const val = (s: Sets, k: string, o: string) => s.get(k)?.get(o);
const mine = (xs: string[], prefix: string) => xs.filter((x) => x.startsWith(prefix));

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); for (const x of (await c.query(`select id, code from public.departments`)).rows) deptId.set(x.code, x.id); });
afterAll(async () => { await dropDb(c, DB); });

describe('known delays, stages and department at event time', () => {
  const Y = 2024; const t = (m: string, d: string, hm: string) => `${Y}-${m}-${d}T${hm}:00Z`; const rng = { from: `${Y}-03-01T00:00:00Z`, to: `${Y}-04-01T00:00:00Z` }; const cut = Date.parse(rng.to) / 1000;
  const mk = (key: string, expected: string, events: ReturnType<typeof ev>[], over: Partial<FxOrder> = {}): FxOrder => ({ key, received: t('03', '01', '05:00'), expected, rep: 'a', dept: null, events, ...over });
  beforeAll(async () => {
    await insertFixture([
      mk('d-reg', t('03', '10', '12:00'), [ev('order_registered', t('03', '01', '06:00'), 'sales_operations')]),                                                                  // registered, never received: stage "registration"
      mk('d-s1', t('03', '10', '12:00'), [ev('order_registered', t('03', '01', '06:00'), 'sales_operations'), ev('warehouse_received', t('03', '02', '06:00'), 'warehouse')]),         // waiting for preparation to start
      mk('d-s2', t('03', '20', '12:00'), [ev('warehouse_received', t('03', '02', '06:00'), 'warehouse'), ev('preparation_started', t('03', '03', '06:00'), 'warehouse')]),         // preparing, 11 days past its date
      mk('d-s3', t('03', '25', '12:00'), [ev('warehouse_received', t('03', '02', '06:00'), 'warehouse'), ev('preparation_started', t('03', '03', '06:00'), 'warehouse'), ev('ready_for_collection', t('03', '04', '06:00'), 'warehouse')]),
      mk('d-ok', t('03', '30', '12:00'), [ev('warehouse_received', t('03', '02', '06:00'), 'warehouse')]),                                                                        // not yet due at the cutoff... due 30 Mar < cutoff 1 Apr: overdue after all
      mk('d-future', `${Y}-05-01T00:00:00Z`, [ev('warehouse_received', t('03', '02', '06:00'), 'warehouse')]),                                                                    // due after the cutoff: not delayed
      // reassignment: the delay began while the WAREHOUSE had the order; it was handed to Finance afterwards (current department = finance)
      mk('d-moved', t('03', '15', '12:00'), [ev('warehouse_received', t('03', '02', '06:00'), 'warehouse'), ev('preparation_started', t('03', '03', '06:00'), 'warehouse'), ev('department_reassigned', t('03', '20', '08:00'), 'finance')]),
    ], { 'd-moved': 'finance' });
  });
  it('every delayed order is in exactly the stage it sits in, with the right delay and the department at stage entry', async () => {
    const s = await members(rng); const mineK = (k: string) => mine(keys(s, k), 'd-');
    expect(mineK('bn_delayed|orders')).toEqual(['d-moved', 'd-ok', 'd-reg', 'd-s1', 'd-s2', 'd-s3']); expect(mineK('bn_delayed|orders')).not.toContain('d-future');
    for (const [st, who] of [['registration', ['d-reg']], ['s1', ['d-ok', 'd-s1']], ['s2', ['d-moved', 'd-s2']], ['s3', ['d-s3']]] as const) expect(mineK(`bn_delayed|stage:${st}`), st).toEqual([...who].sort());
    expect(val(s, 'bn_delayed|orders', 'd-s2')).toBe(cut - Date.parse(t('03', '20', '12:00')) / 1000); expect(val(s, 'bn_delayed|orders', 'd-s3')).toBe(cut - Date.parse(t('03', '25', '12:00')) / 1000);
    expect(mineK('bn_delayed|dept:sales_operations')).toEqual(['d-reg']); expect(mineK('bn_delayed|dept:warehouse')).toEqual(['d-moved', 'd-ok', 'd-s1', 'd-s2', 'd-s3']);
    expect(mineK('bn_delayed|cell:warehouse:s2')).toEqual(['d-moved', 'd-s2']); expect(mineK('bn_delayed|cell:sales_operations:registration')).toEqual(['d-reg']);
  });
  it('reassignment: the delay is attributed to the department that held the order when the stage began, not the one that holds it now', async () => {
    const s = await members(rng); expect(mine(keys(s, 'bn_delayed|dept:finance'), 'd-')).toEqual([]); expect(keys(s, 'bn_delayed|dept:warehouse')).toContain('d-moved');
    expect((await c.query(`select dp.code from public.orders o join public.departments dp on dp.id = o.responsible_department_id where o.id = $1`, [ids.get('d-moved')])).rows[0].code).toBe('finance');   // today it IS Finance's
  });
  it('the page model from database output: counts, stages, departments (at event time), sparse data not ranked, an explanatory state', async () => {
    const depts: Dept[] = (await c.query(`select code, name from public.departments where code is not null order by name`)).rows; const feb = { from: `${Y}-02-01T00:00:00Z`, to: `${Y}-03-01T00:00:00Z` }; const q = async <T,>(sql: string, a: unknown[]) => (await c.query(sql, a)).rows[0].r as T;
    const seg = (r: { from: string; to: string }) => q<SegmentsPayload>(`select public.kpi_segments($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, r.from, r.to]);
    const model = buildBottlenecks(await seg(rng), await seg(feb), await q(`select public.kpi_stats($1,$4::jsonb,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, rng.from, rng.to, JSON.stringify(bnStatSpecs(depts))]),
      await q(`select public.kpi_histogram($1,$4::jsonb,$5,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, rng.from, rng.to, JSON.stringify(BN_HIST_SPECS), AGE_EDGES]), await q(`select public.kpi_stage_baseline($1,$2,'{}'::jsonb,'asof') as r`, [A.administrator, rng.to]), depts);
    expect(model.delayedTotal).toBe(6); expect(model.stages.filter((s) => s.n).map((s) => [s.id, s.n])).toEqual([['registration', 1], ['s1', 2], ['s2', 2], ['s3', 1]]);
    expect(model.mostDelayedDept.top).toMatchObject({ labels: [depts.find((d) => d.code === 'warehouse')!.name], value: 5, tie: false });      // the warehouse has exactly the minimum (5) and is named; Sales Operations, with 1, is listed as below the minimum, not ranked
    expect(model.mostDelayedDept.insufficient).toEqual([{ label: depts.find((d) => d.code === 'sales_operations')!.name, n: 1 }]);
    const wh = model.depts.find((d) => d.dept.code === 'warehouse')!; expect(wh.delayed).toBe(5); expect(model.depts.find((d) => d.dept.code === 'finance')?.delayed ?? 0).toBe(0);
    expect(model.longestProcessingDept.top).toBeNull(); expect(model.greatestDelayStage.byTotal.top).toBeNull();    // no department/stage has five completed or delayed orders of its own: nothing is ranked
    expect(model.emptyState).toBeNull(); expect(model.repeat.total).toBe(0); expect(model.outliers.every((o) => !o.enough)).toBe(true);
  });
  it('the delayed total equals Part 12’s "delayed" set exactly, in both modes', async () => {
    for (const mode of ['asof', 'current']) { const s = await members(rng, mode); expect(keys(s, 'bn_delayed|orders'), mode).toEqual(keys(s, 'delayed|orders')); }
  });
  it('a segment’s orders can overlap other segments: the cell sets partition the stage-department pairs and every cell sits inside its stage and its department', async () => {
    const s = await members(rng); for (const key of s.keys()) if (key.startsWith('bn_delayed|cell:')) { const [, dept, st] = key.split('|')[1].split(':'); const cell = keys(s, key); for (const o of cell) { expect(keys(s, `bn_delayed|stage:${st}`)).toContain(o); expect(keys(s, `bn_delayed|dept:${dept}`)).toContain(o); } }
  });
  it('stage durations are attributed to the department at stage entry', async () => {
    const Z = 2023; const z = (d: string, hm: string) => `${Z}-06-${d}T${hm}:00Z`; await insertFixture([
      { key: 'p1', received: z('01', '05:00'), rep: 'a', events: [ev('warehouse_received', z('01', '06:00'), 'warehouse'), ev('preparation_started', z('01', '07:00'), 'warehouse'), ev('ready_for_collection', z('01', '09:00'), 'finance')] },    // 2 h, started under the warehouse
      { key: 'p2', received: z('02', '05:00'), rep: 'a', events: [ev('warehouse_received', z('02', '06:00'), 'sales_operations'), ev('preparation_started', z('02', '07:00'), 'sales_operations'), ev('ready_for_collection', z('02', '11:00'), 'sales_operations')] }]);   // 4 h under Sales Operations
    const s = await members({ from: `${Z}-06-01T00:00:00Z`, to: `${Z}-07-01T00:00:00Z` }); expect([val(s, 'bn_dur|dur:s2:warehouse', 'p1'), val(s, 'bn_dur|dur:s2:sales_operations', 'p2')]).toEqual([2 * H, 4 * H]); expect(val(s, 'bn_dur|dur:s1:warehouse', 'p1')).toBe(1 * H); expect(val(s, 'bn_dur|dur:s1:sales_operations', 'p2')).toBe(1 * H);
  });
});

describe('repeat delays (episodes) and onsets across periods', () => {
  const Y = 2022; const t = (m: string, d: string, hm: string) => `${Y}-${m}-${d}T${hm}:00Z`; const jan = { from: `${Y}-01-01T00:00:00Z`, to: `${Y}-02-01T00:00:00Z` }, feb = { from: `${Y}-02-01T00:00:00Z`, to: `${Y}-03-01T00:00:00Z` };
  const mk = (key: string, expected: string, tail: ReturnType<typeof ev>[]): FxOrder => ({ key, received: t('01', '02', '05:00'), expected, rep: 'a', events: [ev('warehouse_received', t('01', '02', '06:00'), 'warehouse'), ...tail] });
  beforeAll(async () => {
    await insertFixture([
      mk('r-once', t('01', '10', '12:00'), [ev('delivery_recorded', t('01', '12', '12:00'))]),                                                                                                                    // delivered late once: 1 episode
      mk('r-twice', t('01', '10', '12:00'), [ev('delivery_recorded', t('01', '12', '12:00')), ev('delivery_reversed', t('01', '13', '12:00')), ev('delivery_recorded', t('01', '15', '12:00'))]),                // late, reversed, late again: 2 episodes
      mk('r-thrice', t('01', '10', '12:00'), [ev('delivery_recorded', t('01', '12', '12:00')), ev('delivery_reversed', t('01', '13', '12:00')), ev('delivery_recorded', t('01', '15', '12:00')), ev('delivery_reversed', t('01', '16', '12:00'))]),   // two late deliveries reversed, overdue again now: 3
      mk('r-early', t('01', '10', '12:00'), [ev('delivery_recorded', t('01', '08', '12:00')), ev('delivery_reversed', t('01', '13', '12:00')), ev('delivery_recorded', t('01', '15', '12:00'))]),                // delivered ON TIME, reversed after the date, re-delivered late: only 1 delayed episode
      mk('r-never', t('01', '10', '12:00'), []),                                                                                                                                                                   // never delivered: 1 episode (open)
      mk('r-dup', t('01', '10', '12:00'), [ev('delivery_recorded', t('01', '12', '12:00')), ev('delivery_recorded', t('01', '12', '13:00'))]),                                                                      // the same delivery recorded twice, no reversal: 1 episode, not 2
      mk('f-feb', t('02', '10', '12:00'), []),                                                                                                                                                                     // expected in February, never delivered
      mk('f-ontime', t('02', '10', '12:00'), [ev('delivery_recorded', t('02', '09', '12:00'))]),                                                                                                                    // delivered before its date: no onset
      mk('f-late', t('02', '10', '12:00'), [ev('delivery_recorded', t('02', '12', '12:00'))]),                                                                                                                      // delivered after: onset
    ]);
  });
  it('episodes: each undelivered stretch past the expected date counts once; a duplicate record is not a second episode; delivered on time then reversed counts only the stretch after the date', async () => {
    const s = await members(jan); expect(mine(keys(s, 'bn_repeat|repeat'), 'r-')).toEqual(['r-thrice', 'r-twice']); expect(mine(keys(s, 'bn_repeat|episodes_2'), 'r-')).toEqual(['r-twice']); expect(mine(keys(s, 'bn_repeat|episodes_3plus'), 'r-')).toEqual(['r-thrice']);
    for (const k of ['r-once', 'r-early', 'r-never', 'r-dup']) expect(keys(s, 'bn_repeat|repeat'), k).not.toContain(k);
  });
  it('repeat status is as of the cutoff: before the second delivery was reversed the order had one episode', async () => {
    const before = await members({ from: jan.from, to: t('01', '13', '00:00') }); expect(keys(before, 'bn_repeat|repeat')).not.toContain('r-twice');   // 13 Jan 00:00: delivered late on the 12th, not yet reversed: one episode
    const after = await members({ from: jan.from, to: t('01', '14', '00:00') }); expect(keys(after, 'bn_repeat|repeat')).toContain('r-twice');      // the reversal at 12:00 on the 13th reopened it, still past its date: a second episode
  });
  it('onsets are placed in the period of the expected date; cross-period comparisons count each period’s own onsets', async () => {
    const j = await members(jan), f = await members(feb); const g = (s: Sets) => mine(keys(s, 'bn_onset|orders'), 'r-').concat(mine(keys(s, 'bn_onset|orders'), 'f-')).sort();
    expect(g(j)).toEqual(['r-dup', 'r-early', 'r-never', 'r-once', 'r-thrice', 'r-twice']); expect(g(f)).toEqual(['f-feb', 'f-late']); expect(keys(f, 'bn_onset|orders')).not.toContain('f-ontime');   // delivered before its date: no onset in February
    expect(keys(j, 'bn_onset|orders')).toContain('r-early');      // r-early was delivered on time but its delivery was reversed afterwards; it counts as in force today: delivered 15 Jan, after the 10 Jan date
  });
});

describe('unusually long waits: Tukey fence over a 90-day baseline, with minimum evidence', () => {
  const Y = 2021; const t = (d: string, hm: string) => `${Y}-05-${d}T${hm}:00Z`; const rng = { from: `${Y}-05-01T00:00:00Z`, to: `${Y}-06-01T00:00:00Z` };
  const wait = (key: string, readyHm: string, d: string, hours: number | null): FxOrder => ({ key, received: t(d, '01:00'), rep: 'a', events: [ev('warehouse_received', t(d, '02:00')), ev('preparation_started', t(d, '03:00')), ev('ready_for_collection', t(d, readyHm)), ...(hours === null ? [] : [ev('delivery_recorded', new Date(Date.parse(t(d, readyHm)) + hours * H * 1000).toISOString())])] });
  beforeAll(async () => {
    const hrs = [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3];   // twelve completed ready → delivered durations: Q1 = 1 h, Q3 = 3 h, IQR 2 h, fence 6 h
    const open = (key: string, readyAt: string): FxOrder => ({ key, received: t('20', '01:00'), rep: 'a', events: [ev('warehouse_received', t('20', '02:00')), ev('preparation_started', t('20', '03:00')), ev('ready_for_collection', readyAt)] });
    await insertFixture([...hrs.map((h, i) => wait(`b${i}`, '04:00', String(i + 1).padStart(2, '0'), h)), open('o-long', `${Y}-05-31T17:00:00Z`), open('o-edge', `${Y}-05-31T19:00:00Z`)]);   // open since 17:00 / 19:00 on the 31st: 7 h and 5 h at the cutoff
  });
  it('baseline quartiles and fence are computed from completed stage durations and published with their sample size', async () => {
    const b = ((await c.query(`select public.kpi_stage_baseline($1,$2,'{}'::jsonb,'asof') as r`, [A.administrator, rng.to])).rows[0].r as Row[]); const s3 = b.find((x) => x.stage === 's3')!;
    expect([s3.n, Number(s3.q1), Number(s3.median), Number(s3.q3), Number(s3.fence), s3.enough]).toEqual([12, 1 * H, 2 * H, 3 * H, 6 * H, true]);
    const want = (() => { const v = [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3].map((x) => x * H); const q1 = quantile(v, 0.25), q3 = quantile(v, 0.75); return q3 + 1.5 * (q3 - q1); })(); expect(Number(s3.fence)).toBe(want);
  });
  it('only open waits beyond the fence are outliers (7 h yes, 5 h no); stages with fewer than 10 completed durations are never judged', async () => {
    const s = await members(rng); expect(keys(s, 'bo_outlier|s3')).toEqual(['o-long']); expect(val(s, 'bo_outlier|s3', 'o-long')).toBe(7 * H); for (const st of ['s1', 's2', 's4', 's5']) expect(keys(s, `bo_outlier|${st}`), st).toEqual([]);
    const b = ((await c.query(`select public.kpi_stage_baseline($1,$2,'{}'::jsonb,'asof') as r`, [A.administrator, rng.to])).rows[0].r as Row[]); expect(b.find((x) => x.stage === 's1')!.n).toBeGreaterThan(0); expect(b.find((x) => x.stage === 's1')!.enough).toBe(b.find((x) => x.stage === 's1')!.n >= 10);
  });
  it('the baseline window is the 90 days ending at the period end, not the period itself', async () => {
    const late = { from: `${Y}-05-30T00:00:00Z`, to: `${Y}-06-01T00:00:00Z` }; const s = await members(late); expect(keys(s, 'bo_outlier|s3')).toEqual(['o-long']);      // a two-day period still judged against the earlier completions
    const far = await members({ from: `${Y}-12-01T00:00:00Z`, to: `${Y + 1}-01-01T00:00:00Z` }); expect(keys(far, 'bo_outlier|s3')).toEqual([]);                  // by December the May completions are outside the 90 days: insufficient evidence, nothing flagged
  });
});

describe('every segment equals its contributing orders; independent oracle on random fixtures', () => {
  const ranges = [{ name: 'Jan Cairo', from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' }, { name: 'one week', from: '2026-01-03T22:00:00Z', to: '2026-01-10T22:00:00Z' }, { name: 'long', from: '2025-12-20T00:00:00Z', to: '2026-03-01T00:00:00Z' }, { name: 'Dec', from: '2025-11-30T22:00:00Z', to: '2025-12-31T22:00:00Z' }];
  const fsets: { db: Row; or: OracleFilters }[] = [{ db: {}, or: {} }, { db: { rep: '#a' }, or: { rep: 'a' } }, { db: { delivery: 'not_delivered' }, or: { delivery: 'not_delivered' } }, { db: { basis: 'created_at' }, or: { basis: 'created_at' } }];
  const fill = (f: Row) => JSON.parse(JSON.stringify(f).replace('"#a"', JSON.stringify(A.repId)));
  beforeAll(async () => { await insertFixture([...bottleneckFixtures(501, 70), ...bottleneckFixtures(502, 70)]); });
  for (const mode of ['asof', 'current'] as const) it(`${mode}: every bottleneck set (members and values) equals the oracle under all ranges and filters`, async () => {
    let compared = 0;
    for (const r of ranges) for (const f of fsets) {
      const sql = await members(r, mode, fill(f.db)); const o = oracleBn(inserted, r, mode, f.or); const label = `${mode}/${r.name}/${JSON.stringify(f.or)}`;
      for (const k of new Set([...sql.keys(), ...o.keys()].filter((x) => x.startsWith('bn_')))) {
        expect(keys(sql, k), `${label} :: ${k}`).toEqual(keys(o, k)); compared += keys(o, k).length;
        for (const [ord, v] of o.get(k) ?? []) { const w = sql.get(k)!.get(ord); if (v === null) expect(w ?? null, `${label} ${k} ${ord}`).toBeNull(); else expect(Math.abs(Number(w) - v), `${label} ${k} ${ord} (sql ${w} vs ${v})`).toBeLessThan(mode === 'current' && k.startsWith('bn_delayed') ? 10 : 0.005); }
      }
    }
    expect(compared).toBeGreaterThan(300);
  }, 240000);
  it('outliers equal an independent computation of the 90-day Tukey fence from the oracle’s completed durations and open ages', async () => {
    let flagged = 0;
    for (const r of ranges) { const base = new Map([...oracleSets(inserted, { from: new Date(Date.parse(r.to) - 90 * D * 1000).toISOString(), to: r.to }, 'asof'), ...oracleWhSets(inserted, { from: new Date(Date.parse(r.to) - 90 * D * 1000).toISOString(), to: r.to }, 'asof')]);
      const open = oracleEe(inserted, r, 'asof'); const sql = await members(r); const stages: [string, string][] = [['s1', 'wh_wait'], ['s2', 'avg_preparation'], ['s3', 'avg_delivery'], ['s4', 'avg_verification'], ['s5', 'avg_payment']];
      for (const [st, metric] of stages) { const vals = [...(base.get(`${metric}|valid_pairs`)?.values() ?? [])].filter((x): x is number => x !== null).sort((a, b) => a - b); const want: string[] = [];
        if (vals.length >= 10) { const q1 = quantile(vals, 0.25), q3 = quantile(vals, 0.75), fence = q3 + 1.5 * (q3 - q1); if (fence > 0) for (const [k, v] of open.get(`ee_open|${st}`) ?? []) if (v !== null && v > fence) want.push(k); }
        expect(keys(sql, `bo_outlier|${st}`), `${r.name} ${st}`).toEqual(want.sort()); flagged += want.length; }
    }
    expect(flagged).toBeGreaterThanOrEqual(0);
  }, 240000);
  it('every segment the page can open lists exactly the orders it counts (counts = drill-down totals = distinct ids), for all bottleneck families', async () => {
    const R = ranges[2]; const p = (await c.query(`select public.kpi_segments($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, R.from, R.to])).rows[0].r.segments as Row[]; const segs = p.filter((x) => /^b[no]_/.test(x.metric)); expect(segs.length).toBeGreaterThan(20);
    for (const s of segs) { const d = (await c.query(`select public.kpi_drilldown($1,$2,$3,$4,$5,'{}'::jsonb,'asof',500,0) as r`, [A.administrator, s.metric, s.segment, R.from, R.to])).rows[0].r; expect(d.total, `${s.metric}/${s.segment}`).toBe(s.n); expect(new Set(d.rows.map((x: Row) => x.order_id)).size).toBe(Math.min(s.n, 500)); }
  }, 240000);
  it('the delayed total equals Part 12’s delayed set for every range, mode and filter; stage and department rows only ever contain delayed orders', async () => {
    for (const mode of ['asof', 'current']) for (const r of ranges) for (const f of fsets) { const s = await members(r, mode, fill(f.db)); expect(keys(s, 'bn_delayed|orders'), `${mode}/${r.name}`).toEqual(keys(s, 'delayed|orders')); const all = new Set(keys(s, 'bn_delayed|orders')); for (const k of s.keys()) if (k.startsWith('bn_delayed|') && k !== 'bn_delayed|orders') for (const o of s.get(k)!.keys()) expect(all.has(o), `${k} ${o}`).toBe(true); }
  }, 240000);
  it('Sales users see only their own orders in every bottleneck set; both together equal the staff view; unauthorised callers are refused', async () => {
    const R = ranges[2]; const staff = await members(R), s1 = await members(R, 'asof', {}, A.sales), s2 = await members(R, 'asof', {}, A.sales2);
    for (const k of ['bn_delayed|orders', 'bn_onset|orders', 'bn_repeat|repeat', 'bo_outlier|s3']) expect([...keys(s1, k), ...keys(s2, k)].sort(), k).toEqual(keys(staff, k));
    for (const fn of [`app_private.kpi_members_bn('${A.administrator}', now(), now() + interval '1 day', '{}'::jsonb, 'asof')`, `public.kpi_stage_baseline('${A.administrator}', now())`]) { expect((await asApi(c, 'authenticated', A.administrator, `select * from ${fn}`)).code).toBe('42501'); expect((await asApi(c, 'anon', null, `select * from ${fn}`)).code).toBe('42501'); }
    await expect(c.query(`select public.kpi_stage_baseline('00000000-0000-4000-8000-000000000000', now())`)).rejects.toMatchObject({ code: 'SO003' });
  });
});
