import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, asApi, type Actors } from './helpers';
import type { OracleFilters } from '../helpers/kpi-oracle';
import { buildEfficiency, EE_STAT_SPECS } from '../../src/lib/analytics/efficiency';
import type { SegmentsPayload } from '../../src/lib/kpi/engine';
import { oracleEe, oracleSets, oracleWhSets, randomFixtures, warehouseFixtures, statsOf, type FxOrder, type Sets } from '../helpers/kpi-oracle';

const DB = 'sales_ops_efficiency_test'; let c: Client; let A: Actors; const keyOf = new Map<string, string>(); const ids = new Map<string, string>(); const inserted: FxOrder[] = [];
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ev = (type: string, eff: string) => ({ type, eff, rec: eff }); const H = 3600;
const Y = 2024;   // a past year, so SLA clocks (which never run into the future) behave
const t = (d: string, hm: string) => `${Y}-01-${d}T${hm}:00Z`; const yr = { from: `${Y}-01-01T00:00:00Z`, to: `${Y + 1}-01-01T00:00:00Z` };

async function insertFixture(orders: FxOrder[]) {
  for (const o of orders) {
    inserted.push(o); const created = o.created ?? o.received;
    const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at) values ($1,'0100 000 0001',$2,$3,'fixture',$4,$5,$5,$6) returning id, order_number`,
      [`Fixture ${o.key}`, o.rep === 'a' ? A.repId : A.rep2Id, o.received, A.administrator, created, o.expected ?? null]); const oid = r.rows[0].id as string; ids.set(o.key, oid); keyOf.set(r.rows[0].order_number, o.key); const evIds: string[] = [];
    for (const e of o.events) { const x = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator','fixture',$6) returning id`, [oid, e.type, e.eff, e.rec ?? e.eff, A.administrator, e.corrects !== undefined ? evIds[e.corrects] : null]); evIds.push(x.rows[0].id); }
  }
}
const members = async (range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator): Promise<Sets> => {
  const r = await c.query(`select metric, segment, order_number, value_seconds from app_private.kpi_members_all($1,$2,$3,$4::jsonb,$5)`, [actor, range.from, range.to, JSON.stringify(filters), mode]);
  const m: Sets = new Map(); for (const x of r.rows) { const k = `${x.metric}|${x.segment}`; if (!m.has(k)) m.set(k, new Map()); m.get(k)!.set(keyOf.get(x.order_number) ?? x.order_number, x.value_seconds === null ? null : Number(x.value_seconds)); } return m;
};
const keys = (s: Sets, k: string) => [...(s.get(k)?.keys() ?? [])].sort(); const val = (s: Sets, k: string, o: string) => s.get(k)?.get(o);
const stats = async (specs: Row[], range = yr, mode = 'asof', filters: Row = {}, actor = A.administrator) => (await c.query(`select public.kpi_stats($1,$2::jsonb,$3,$4,$5::jsonb,$6) as r`, [actor, JSON.stringify(specs), range.from, range.to, JSON.stringify(filters), mode])).rows[0].r as Record<string, Row>;

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

/** A day-05 order with the warehouse chain 06:00 receipt, 07:00 start, 08:30 prep done, 09:00 ready, 10:00 delivered, then the given tail. */
const mk = (key: string, tail: ReturnType<typeof ev>[], over: Partial<FxOrder> = {}): FxOrder => ({ key, received: t('05', '05:00'), expected: t('25', '12:00'), rep: 'a', dept: null,
  events: [ev('order_registered', t('05', '05:30')), ev('warehouse_received', t('05', '06:00')), ev('preparation_started', t('05', '07:00')), ev('preparation_completed', t('05', '08:30')), ev('ready_for_collection', t('05', '09:00')), ev('customer_handover', t('05', '09:40')), ev('delivery_recorded', t('05', '10:00')), ...tail], ...over });

describe('the specified fixture: delivery 10:00, verification 12:00, payment 13:00', () => {
  beforeAll(async () => {
    await insertFixture([mk('a-fwd', [ev('delivery_verified', t('05', '12:00')), ev('payment_confirmed', t('05', '13:00'))])]);   // verify 2 h, pay 3 h, three elapsed hours to completion
    // the same chain on another day with the two confirmations in REVERSE order (payment 12:00, verification 13:00), a tie, and the other cases
    const day = (d: string, key: string, tail: [string, string][], over: Partial<FxOrder> = {}): FxOrder => ({ key, received: t(d, '05:00'), expected: t('25', '12:00'), rep: 'a', dept: null, ...over, events: over.events ?? [ev('order_registered', t(d, '05:30')), ev('warehouse_received', t(d, '06:00')), ev('preparation_started', t(d, '07:00')), ev('preparation_completed', t(d, '08:30')), ev('ready_for_collection', t(d, '09:00')), ev('customer_handover', t(d, '09:40')), ev('delivery_recorded', t(d, '10:00')), ...tail.map(([ty, hm]) => ev(ty, t(d, hm)))] });
    await insertFixture([
      day('06', 'b-rev', [['payment_confirmed', '12:00'], ['delivery_verified', '13:00']]),
      day('07', 'c-tie', [['delivery_verified', '12:00'], ['payment_confirmed', '12:00']]),
      day('08', 'd-noverify', [['payment_confirmed', '13:00']]),                                                         // payment only: not complete
      day('09', 'e-nopay', [['delivery_verified', '12:00']]),                                                            // verification only
      day('10', 'f-noreceipt', [['delivery_verified', '12:00'], ['payment_confirmed', '13:00']], { events: [ev('preparation_started', t('10', '07:00')), ev('ready_for_collection', t('10', '09:00')), ev('delivery_recorded', t('10', '10:00')), ev('delivery_verified', t('10', '12:00')), ev('payment_confirmed', t('10', '13:00'))] }),   // completed, but no warehouse receipt recorded
      day('11', 'g-before', [['delivery_verified', '09:30'], ['payment_confirmed', '13:00']]),                          // verification recorded BEFORE delivery: invalid pair
      day('12', 'h-reopen', [['delivery_verified', '12:00'], ['payment_confirmed', '13:00'], ['delivery_verification_reversed', '14:00'], ['delivery_verified', '18:00']]),   // reopened and re-verified
      day('13', 'i-payreopen', [['delivery_verified', '12:00'], ['payment_confirmed', '13:00'], ['payment_reversed', '15:00']]),                                         // payment reversed and not redone: open again
    ]);
  });
  it('forward order: verification 2 h, payment 3 h, three elapsed hours delivery → completion; the cycle is NOT inflated by the overlap', async () => {
    const s = await members(yr); expect(val(s, 'avg_verification|valid_pairs', 'a-fwd')).toBe(2 * H); expect(val(s, 'avg_payment|valid_pairs', 'a-fwd')).toBe(3 * H);
    expect(val(s, 'ee_cohort|post', 'a-fwd')).toBe(3 * H); expect(val(s, 'ee_cohort|s4', 'a-fwd')).toBe(2 * H); expect(val(s, 'ee_cohort|s5', 'a-fwd')).toBe(3 * H);
    expect([1, 2, 3].map((n) => val(s, `ee_cohort|s${n}`, 'a-fwd'))).toEqual([1 * H, 2 * H, 1 * H]);                                  // receipt 06:00 → start 07:00 → ready 09:00 → delivered 10:00
    expect(val(s, 'ee_cohort|cycle', 'a-fwd')).toBe(7 * H);                                                                           // 06:00 → 13:00
    expect(val(s, 'ee_cohort|cycle', 'a-fwd')).toBe(1 * H + 2 * H + 1 * H + 3 * H);                                                   // cycle = s1 + s2 + s3 + post
    expect(val(s, 'ee_cohort|cycle', 'a-fwd')).not.toBe(1 * H + 2 * H + 1 * H + 2 * H + 3 * H);                                       // NOT s1 + s2 + s3 + s4 + s5 (9 h): that double counts the overlap
    expect(keys(s, 'ee_cohort|post_pay')).toContain('a-fwd'); expect(keys(s, 'ee_cohort|post_ver')).not.toContain('a-fwd');           // payment finished last, so it carries the post-delivery time
  });
  it('reverse order (payment 12:00, verification 13:00): 3 h verification, 2 h payment, still three elapsed hours; attribution flips', async () => {
    const s = await members(yr); expect([val(s, 'avg_verification|valid_pairs', 'b-rev'), val(s, 'avg_payment|valid_pairs', 'b-rev'), val(s, 'ee_cohort|post', 'b-rev'), val(s, 'ee_cohort|cycle', 'b-rev')]).toEqual([3 * H, 2 * H, 3 * H, 7 * H]);
    expect(keys(s, 'ee_cohort|post_ver')).toContain('b-rev'); expect(keys(s, 'ee_cohort|post_pay')).not.toContain('b-rev');
  });
  it('a tie is its own attribution (neither confirmation is blamed); both elapsed intervals are the same', async () => {
    const s = await members(yr); expect([val(s, 'ee_cohort|s4', 'c-tie'), val(s, 'ee_cohort|s5', 'c-tie'), val(s, 'ee_cohort|post', 'c-tie')]).toEqual([2 * H, 2 * H, 2 * H]); expect(keys(s, 'ee_cohort|post_tie')).toContain('c-tie');
  });
  it('missing events: an order with only one confirmation is not completed, has no matched cohort entry, keeps its valid stage pair, and is pending in the other stage with an open-stage age', async () => {
    const s = await members(yr); const cutoff = Date.parse(yr.to) / 1000;
    expect(keys(s, 'ee_cohort|orders')).not.toContain('d-noverify'); expect(keys(s, 'ee_cohort|excluded')).not.toContain('d-noverify'); expect(keys(s, 'ee_cohort|excluded')).not.toContain('e-nopay');   // not completed ⇒ not in the cohort at all
    expect(val(s, 'avg_payment|valid_pairs', 'd-noverify')).toBe(3 * H); expect(keys(s, 'avg_verification|valid_pairs')).not.toContain('d-noverify');
    expect(val(s, 'ee_open|s4', 'd-noverify')).toBe(cutoff - Date.parse(t('08', '10:00')) / 1000); expect(keys(s, 'ee_open|s5')).not.toContain('d-noverify');       // pending verification: age since delivery
    expect(val(s, 'ee_open|s5', 'e-nopay')).toBe(cutoff - Date.parse(t('09', '10:00')) / 1000);
  });
  it('completed but unmatchable (no warehouse receipt) is excluded from the matched cohort and listed, while its measurable stages still count in the per-stage figures', async () => {
    const s = await members(yr); expect(keys(s, 'ee_cohort|excluded')).toContain('f-noreceipt'); expect(keys(s, 'ee_cohort|orders')).not.toContain('f-noreceipt'); expect(val(s, 'avg_verification|valid_pairs', 'f-noreceipt')).toBe(2 * H);
    expect(keys(s, 'wh_wait|missing')).toContain('f-noreceipt');                                                                      // start without receipt: listed, never averaged
  });
  it('verification recorded before delivery is an invalid pair: listed, never averaged, and the order is not matchable', async () => {
    const s = await members(yr); expect(keys(s, 'avg_verification|invalid_pairs')).toContain('g-before'); expect(keys(s, 'avg_verification|valid_pairs')).not.toContain('g-before'); expect(keys(s, 'ee_cohort|excluded')).toContain('g-before');
  });
  it('reopening: reverse verification after completion and re-verify later — the final verification counts, the stage clock restarts for pending age, and completion moves', async () => {
    const s = await members(yr); expect(val(s, 'avg_verification|valid_pairs', 'h-reopen')).toBe(8 * H); expect([val(s, 'ee_cohort|s4', 'h-reopen'), val(s, 'ee_cohort|post', 'h-reopen'), val(s, 'ee_cohort|cycle', 'h-reopen')]).toEqual([8 * H, 8 * H, 12 * H]);   // 10:00 → 18:00; cycle 06:00 → 18:00
    expect(keys(s, 'ee_cohort|post_ver')).toContain('h-reopen');
    // as of 16:00 the same day the order is NOT complete: verification pending, aged from the REVERSAL (14:00), not from delivery
    const mid = await members({ from: t('01', '00:00'), to: t('12', '16:00') }); expect(keys(mid, 'ee_cohort|orders')).not.toContain('h-reopen'); expect(val(mid, 'ee_open|s4', 'h-reopen')).toBe(2 * H); expect(keys(mid, 'ee_open|s5')).not.toContain('h-reopen');
    // reversal AFTER the cutoff does not rewrite history: as of 13:30 the order is verified and paid but 'completed' only at 13:00
    const early = await members({ from: t('01', '00:00'), to: t('12', '13:30') }); expect(val(early, 'ee_cohort|post', 'h-reopen')).toBe(3 * H); expect(val(early, 'ee_cohort|s4', 'h-reopen')).toBe(2 * H);
  });
  it('payment reversed after completion and not redone: the order leaves the cohort and is pending in payment, aged from the reversal', async () => {
    const s = await members(yr); expect(keys(s, 'ee_cohort|orders')).not.toContain('i-payreopen'); expect(keys(s, 'avg_payment|valid_pairs')).not.toContain('i-payreopen'); const cutoff = Date.parse(yr.to) / 1000;
    expect(val(s, 'ee_open|s5', 'i-payreopen')).toBe(cutoff - Date.parse(t('13', '15:00')) / 1000);
    const before = await members({ from: t('01', '00:00'), to: t('13', '14:00') }); expect(keys(before, 'ee_cohort|orders')).toContain('i-payreopen');   // before the reversal it was complete
  });
  it('the page model built from database output: matched cohort of four, hand-worked means, shares, longest stage and an additive attribution', async () => {
    const seg = (await c.query(`select public.kpi_segments($1,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, yr.from, yr.to])).rows[0].r as SegmentsPayload;
    const st = (await c.query(`select public.kpi_stats($1,$4::jsonb,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, yr.from, yr.to, JSON.stringify(EE_STAT_SPECS)])).rows[0].r; const m = buildEfficiency(seg, st);
    // matched: a-fwd, b-rev, c-tie, h-reopen. Excluded (completed, not matchable): f-noreceipt, g-before. Not completed: d-noverify, e-nopay, i-payreopen.
    expect([m.cohortN, m.cohortExcluded, m.lowEvidence]).toEqual([4, 2, true]);                                                                   // 4 < 5: flagged as low evidence
    // cohort means (h): s1 1, s2 2, s3 1, s4 (2+3+2+8)/4 = 3.75, s5 (3+2+2+3)/4 = 2.5; post (3+3+2+8)/4 = 4; cycle (7+7+6+12)/4 = 8
    expect(m.stages.map((r) => r.cohort.avg)).toEqual(['1h 0m', '2h 0m', '1h 0m', '3h 45m', '2h 30m']); expect([m.post.avg, m.cycle.avg]).toEqual(['4h 0m', '8h 0m']);
    expect(m.longest).toEqual({ labels: ['Delivery → verification'], tie: false, text: '3h 45m' }); expect(m.longestPath!.labels[0]).toContain('Delivery → completion'); expect(m.longestPath!.text).toBe('4h 0m');
    const pct = (i: number) => m.stages[i].shareOfCycle!; expect([pct(0), pct(1), pct(2)]).toEqual([12.5, 25, 12.5]); expect(pct(3)).toBeCloseTo(46.875, 9); expect(pct(4)).toBeCloseTo(31.25, 9);                       // elapsed shares of s4 and s5 add to 78 %: shown as NOT additive
    expect(m.attribution.map((a) => a.share)).toEqual([12.5, 25, 12.5, 34.375, 9.375, 6.25]); expect(m.attributionSum).toBeCloseTo(100, 9);                                                                    // the additive attribution sums to the whole cycle
    expect(pct(3) + pct(4)).toBeGreaterThan(100 - 12.5 - 25 - 12.5 + 1);                                                                          // adding s4 + s5 would claim more than the 50 % that actually follows delivery
    // per-stage figures over ALL valid pairs: verification n = 7 (+1 invalid), payment n = 7; pending: verification d-noverify, payment e-nopay and i-payreopen
    expect([m.stages[3].completed.n, m.stages[3].excluded.map((e) => [e.label, e.n])]).toEqual([7, [['out of order', 1]]]); expect(m.stages[4].completed.n).toBe(7);
    expect([m.stages[3].pending.n, m.stages[4].pending.n]).toEqual([1, 2]); expect(m.stages[0].target.delayed).toBeNull(); expect(m.slaAny).toBe(false);                                        // no targets in 2024: Unavailable, not zero
    expect(m.stages[1].meanWait.note).toContain('hand-off wait'); expect(m.stages[1].meanWait.text).toBe('30m');   // preparation completed 08:30 → ready 09:00 on every order: a 30-minute hand-off wait, separated because the events exist
  });
  it('statistics of the matched cohort and the cohort-level shares reconcile: identity per order, critical-path shares sum to the cycle', async () => {
    const st = await stats(['s1', 's2', 's3', 's4', 's5', 'cycle', 'post', 'post_ver', 'post_pay', 'post_tie', 'orders'].map((k) => ({ key: k, metric: 'ee_cohort', segment: k }))); const s = await members(yr);
    for (const o of keys(s, 'ee_cohort|orders')) expect(val(s, 'ee_cohort|cycle', o), `identity ${o}`).toBe(val(s, 'ee_cohort|s1', o)! + val(s, 'ee_cohort|s2', o)! + val(s, 'ee_cohort|s3', o)! + val(s, 'ee_cohort|post', o)!);
    expect(st.orders.n).toBe(keys(s, 'ee_cohort|orders').length); expect(st.post_ver.n + st.post_pay.n + st.post_tie.n).toBe(st.orders.n);                    // every matched order has exactly one attribution
    const sum = (k: string) => Number(st[k].sum ?? 0); expect(sum('s1') + sum('s2') + sum('s3') + sum('post_ver') + sum('post_pay') + sum('post_tie')).toBe(sum('cycle'));       // attributed shares are additive: 100 %
    expect(sum('s4') + sum('s5')).toBeGreaterThan(sum('post'));                                                                                                                   // the elapsed intervals overlap, so adding them would inflate
  });
});

describe('SLA targets per stage: % within target, delayed, coverage — Unavailable without a target', () => {
  it('uses the target recorded at stage entry; stages without one are not classified', async () => {
    const Z = 2023; const z = (d: string, hm: string) => `${Z}-02-${d}T${hm}:00Z`; const rng = { from: `${Z}-02-01T00:00:00Z`, to: `${Z}-03-01T00:00:00Z` };
    const dept = (await c.query(`select id from public.departments where code='warehouse'`)).rows[0].id; await c.query(`insert into public.sla_settings (department_id, stage, target_value, unit, warning_threshold_pct, effective_from, responsible_department_id) values ($1,'preparation_start',2,'hours',50,'2000-01-01',$1)`, [dept]);
    const mkz = (key: string, d: string, startHm: string): FxOrder => ({ key, received: z(d, '05:00'), rep: 'a', events: [ev('warehouse_received', z(d, '06:00')), ev('preparation_started', z(d, startHm))] }); await insertFixture([mkz('t1', '01', '07:00'), mkz('t2', '02', '10:00')]);
    const evOf = async (k: string, type: string) => (await c.query(`select id from public.order_stage_events where order_id=$1 and event_type=$2`, [ids.get(k), type])).rows[0].id;
    for (const [k, d, end] of [['t1', '01', '07:00'], ['t2', '02', '10:00']] as const) await c.query(`insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at, exited_event_id, exited_at, outcome, target_seconds, warning_seconds, calendar_mode) values ($1,'preparation_start',$2,$3,$4,$5,'completed',7200,3600,'elapsed')`, [ids.get(k), await evOf(k, 'warehouse_received'), z(d, '06:00'), await evOf(k, 'preparation_started'), z(d, end)]);   // t1: 1 h (within 2 h), t2: 4 h (outside)
    await insertFixture([{ key: 't3', received: z('03', '05:00'), rep: 'a', events: [ev('warehouse_received', z('03', '06:00'))] }]);
    await c.query(`insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at, target_seconds, warning_seconds, calendar_mode) values ($1,'preparation_start',$2,$3,7200,3600,'elapsed')`, [ids.get('t3'), await evOf('t3', 'warehouse_received'), z('03', '06:00')]);   // open for weeks against 2 h
    const s = await members(rng); expect(keys(s, 'ee_within|s1')).toEqual(['t1']); expect(keys(s, 'ee_outside|s1')).toEqual(['t2']); expect(val(s, 'ee_within|s1', 't1')).toBe(1 * H); expect(val(s, 'ee_outside|s1', 't2')).toBe(4 * H);
    expect(keys(s, 'ee_target|s1')).toEqual(['t3']); expect(keys(s, 'ee_delayed|s1')).toEqual(['t3']); expect(keys(s, 'ee_target|s2')).toEqual([]); expect(keys(s, 'ee_delayed|s2')).toEqual([]);   // no target for stage 2 or later: nothing classified (the page shows Unavailable)
  });
});

describe('independent oracle on random fixtures', () => {
  const ranges = [{ name: 'Jan Cairo', from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' }, { name: 'one week', from: '2026-01-03T22:00:00Z', to: '2026-01-10T22:00:00Z' }, { name: 'long', from: '2025-12-20T00:00:00Z', to: '2026-03-01T00:00:00Z' }, { name: 'Dec', from: '2025-11-30T22:00:00Z', to: '2025-12-31T22:00:00Z' }];
  const fsets: { db: Row; or: OracleFilters }[] = [{ db: {}, or: {} }, { db: { rep: '#a' }, or: { rep: 'a' } }, { db: { delivery: 'delivered' }, or: { delivery: 'delivered' } }, { db: { payment: 'confirmed' }, or: { payment: 'confirmed' } }];
  const fill = (f: Row) => JSON.parse(JSON.stringify(f).replace('"#a"', JSON.stringify(A.repId)));
  beforeAll(async () => { await insertFixture([...randomFixtures(401, 70), ...warehouseFixtures(402, 70)]); });
  for (const mode of ['asof', 'current'] as const) it(`${mode}: every efficiency set (members and values) equals the oracle under all ranges and filters`, async () => {
    let compared = 0;
    for (const r of ranges) for (const f of fsets) {
      const sql = await members(r, mode, fill(f.db)); const o = oracleEe(inserted, r, mode, f.or); const label = `${mode}/${r.name}/${JSON.stringify(f.or)}`;
      for (const k of new Set([...sql.keys(), ...o.keys()].filter((x) => x.startsWith('ee_') && !/^(ee_target|ee_delayed|ee_within|ee_outside)\|/.test(x)))) {
        expect(keys(sql, k), `${label} :: ${k}`).toEqual(keys(o, k)); compared += keys(o, k).length;
        for (const [ord, v] of o.get(k) ?? []) { const w = sql.get(k)!.get(ord); if (v === null) expect(w ?? null, `${label} ${k} ${ord}`).toBeNull(); else expect(Math.abs(Number(w) - v), `${label} ${k} ${ord} (sql ${w} vs ${v})`).toBeLessThan(mode === 'current' && k.startsWith('ee_open') ? 10 : 0.005); }
      }
    }
    expect(compared).toBeGreaterThan(400);
  }, 240000);
  it('per-stage statistics and the cohort mean shares reconcile with independently computed values', async () => {
    let nonEmpty = 0;
    for (const r of ranges) for (const f of fsets.slice(0, 2)) {
      const o = new Map([...oracleSets(inserted, r, 'asof', f.or), ...oracleWhSets(inserted, r, 'asof', f.or), ...oracleEe(inserted, r, 'asof', f.or)]);
      const specs = [['w1', 'wh_wait', 'valid_pairs'], ['w2', 'avg_preparation', 'valid_pairs'], ['w3', 'avg_delivery', 'valid_pairs'], ['w4', 'avg_verification', 'valid_pairs'], ['w5', 'avg_payment', 'valid_pairs'], ['cycle', 'ee_cohort', 'cycle'], ['post', 'ee_cohort', 'post'], ['c4', 'ee_cohort', 's4'], ['c5', 'ee_cohort', 's5'], ['pa', 'ee_prep_active', 'valid_pairs'], ['pl', 'ee_prep_lag', 'valid_pairs']] as const;
      const got = await stats(specs.map(([key, metric, segment]) => ({ key, metric, segment })), r, 'asof', fill(f.db));
      for (const [key, metric, segment] of specs) { const want = statsOf(o.get(`${metric}|${segment}`)?.values() ?? []); expect(got[key].measured, `${r.name} ${key}`).toBe(want.measured); for (const k of ['min', 'avg', 'median', 'max'] as const) { if (want[k] === null) expect(got[key][k]).toBeNull(); else expect(Math.abs(Number(got[key][k]) - (want[k] as number))).toBeLessThan(0.01); } if (want.measured) nonEmpty++; }
      const cs = statsOf(o.get('ee_cohort|cycle')?.values() ?? []); const parts = ['s1', 's2', 's3', 'post_ver', 'post_pay', 'post_tie'].map((k) => (o.get(`ee_cohort|${k}`) ? [...o.get(`ee_cohort|${k}`)!.values()].reduce((a: number, b) => a + (b ?? 0), 0) : 0)); const tot = parts.reduce((a, b) => a + b, 0);
      if (cs.measured) expect(Math.abs(tot - (cs.avg! * cs.measured))).toBeLessThan(0.01 * cs.measured);   // attributed shares add up to the total cycle
    }
    expect(nonEmpty).toBeGreaterThan(40);
  }, 240000);
  it('Sales users see only their own orders in every efficiency set; both together equal the staff view; API roles are refused', async () => {
    const R = ranges[2]; const staff = await members(R), s1 = await members(R, 'asof', {}, A.sales), s2 = await members(R, 'asof', {}, A.sales2);
    for (const k of ['ee_open|s3', 'ee_open|s4', 'ee_cohort|orders', 'ee_cohort|excluded', 'ee_prep_active|valid_pairs']) expect([...keys(s1, k), ...keys(s2, k)].sort(), k).toEqual(keys(staff, k));
    for (const k of keys(s1, 'ee_cohort|orders')) expect(inserted.find((x) => x.key === k)!.rep).toBe('a');
    expect((await asApi(c, 'authenticated', A.administrator, `select app_private.kpi_members_ee('${A.administrator}', now(), now() + interval '1 day', '{}'::jsonb, 'asof')`)).code).toBe('42501');
    await expect(c.query(`select * from app_private.kpi_members_ee($1, now() + interval '1 day', now(), '{}'::jsonb, 'asof')`, [A.administrator])).rejects.toMatchObject({ code: 'SO004' });
  });
});
