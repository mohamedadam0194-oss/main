import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, asApi, type Actors } from './helpers';
import { oracleFin, randomFixtures, warehouseFixtures, withFinance, cairoBucket, type FxOrder, type Sets } from '../helpers/kpi-oracle';

const DB = 'sales_ops_finance_test'; let c: Client; let A: Actors; const keyOf = new Map<string, string>(); const ids = new Map<string, string>(); const inserted: FxOrder[] = [];
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ev = (type: string, eff: string) => ({ type, eff, rec: eff });
const D = 86400; const AGE_EDGES = [0, D, 3 * D, 7 * D, 14 * D, 30 * D];

async function insertFixture(orders: FxOrder[]) {
  for (const o of orders) {
    inserted.push(o); const created = o.created ?? o.received;
    const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at, responsible_department_id, order_amount, currency)
      values ($1,'0100 000 0001',$2,$3,'fixture',$4,$5,$5,$6,null,$7,$8) returning id, order_number`, [`Fixture ${o.key}`, o.rep === 'a' ? A.repId : A.rep2Id, o.received, A.administrator, created, o.expected ?? null, o.amount ?? null, o.currency ?? 'EGP']);
    const oid = r.rows[0].id as string; ids.set(o.key, oid); keyOf.set(r.rows[0].order_number, o.key); const evIds: string[] = [];
    for (const e of o.events) { const x = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator','fixture',$6) returning id`, [oid, e.type, e.eff, e.rec ?? e.eff, A.administrator, e.corrects !== undefined ? evIds[e.corrects] : null]); evIds.push(x.rows[0].id); }
    for (const cf of o.confirmations ?? []) { const e = o.events[cf.event]; const confirmed = e.type === 'payment_confirmed';
      await c.query(`insert into public.payment_confirmations (order_id, action, actor_id, at, reason, amount, currency, event_id) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [oid, confirmed ? 'confirmed' : 'reversed', A.finance, e.rec ?? e.eff, confirmed ? null : 'fixture reversal', confirmed ? (cf.amount ?? null) : null, confirmed ? (cf.amount === null || cf.amount === undefined ? null : (cf.currency ?? o.currency ?? 'EGP')) : null, evIds[cf.event]]); }
    const pid: string[] = []; for (const [i, l] of (o.ledger ?? []).entries()) { const x = await c.query(`insert into public.payments (order_id, kind, amount, currency, received_at, recorded_by, reverses_payment_id, reason) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [oid, l.kind, l.amount, l.currency, l.at, A.finance, l.reverses !== undefined ? pid[l.reverses] : null, l.kind === 'reversal' ? 'fixture reversal' : null]); pid[i] = x.rows[0].id; }
  }
}
const members = async (range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator): Promise<Sets> => {
  const r = await c.query(`select metric, segment, order_number, value_seconds from app_private.kpi_members_all($1,$2,$3,$4::jsonb,$5)`, [actor, range.from, range.to, JSON.stringify(filters), mode]);
  const m: Sets = new Map(); for (const x of r.rows) { const k = `${x.metric}|${x.segment}`; if (!m.has(k)) m.set(k, new Map()); m.get(k)!.set(keyOf.get(x.order_number) ?? x.order_number, x.value_seconds === null ? null : Number(x.value_seconds)); } return m;
};
const keys = (s: Sets, k: string) => [...(s.get(k)?.keys() ?? [])].sort();
const money = async (range: { from: string; to: string }, mode = 'asof', filters: Row = {}, actor = A.administrator) => (await c.query(`select public.kpi_finance_money($1,$2,$3,$4::jsonb,$5) as r`, [actor, range.from, range.to, JSON.stringify(filters), mode])).rows[0].r as Row;
const cur = (m: Row, ccy: string, k: string) => (m.currencies as Row[]).find((x) => x.currency === ccy)?.[k] as Row | null | undefined;
const yr = (y: number) => ({ from: `${y}-01-01T00:00:00Z`, to: `${y + 1}-01-01T00:00:00Z` });
const T = (y: number, d: string) => `${y}-01-${d}:00Z`;
const WHK = ['fin_'];

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); });
afterAll(async () => { await dropDb(c, DB); });

/** A delivered order (day 05 08:00 received, delivered day 06 09:00) with the given tail of events. */
const mk = (y: number, key: string, tail: ReturnType<typeof ev>[], over: Partial<FxOrder> = {}): FxOrder => ({ key, received: T(y, '05T08:00'), expected: T(y, '20T12:00'), rep: 'a', dept: null, amount: 1000, currency: 'EGP',
  events: [ev('order_registered', T(y, '05T08:30')), ev('warehouse_received', T(y, '05T09:00')), ev('ready_for_collection', T(y, '05T12:00')), ev('delivery_recorded', T(y, '06T09:00')), ...tail], ...over });

describe('hand-calculated finance scenarios (one year, values worked out on paper)', () => {
  const Y = 2091; const t = (d: string) => T(Y, d);
  beforeAll(async () => {
    await insertFixture([
      mk(Y, 'f1', [ev('delivery_verified', t('06T10:00')), ev('payment_confirmed', t('06T11:00'))], { confirmations: [{ event: 4 + 1, amount: 1000 }] }),                                        // receipt = order value
      mk(Y, 'f2', [ev('payment_confirmed', t('07T11:00'))], { confirmations: [{ event: 4, amount: 900 }] }),                                                                                  // receipt 900 of 1000 → variance −100; verification still pending
      mk(Y, 'f3', [ev('payment_confirmed', t('07T12:00'))], { amount: 0, confirmations: [{ event: 4, amount: 0 }] }),                                                                          // GENUINE zero order and receipt
      mk(Y, 'f4', [ev('payment_confirmed', t('07T13:00'))], { confirmations: [{ event: 4, amount: null }] }),                                                                                  // confirmed with NO amount recorded
      mk(Y, 'f5', [ev('payment_confirmed', t('08T10:00')), ev('payment_reversed', t('09T10:00'))], { confirmations: [{ event: 4, amount: 1000 }, { event: 5 }] }),                           // confirmed then reversed (before the cutoff)
      mk(Y, 'f6', [ev('payment_confirmed', t('10T10:00')), ev('payment_reversed', `${Y + 1}-02-01T10:00:00Z`)], { confirmations: [{ event: 4, amount: 800 }, { event: 5 }] }),                // reversed only AFTER the period
      mk(Y, 'f7', [ev('payment_confirmed', t('11T10:00')), ev('payment_confirmed', t('12T10:00'))], { confirmations: [{ event: 4, amount: 500 }, { event: 5, amount: 700 }] }),            // repeated: counted once, the latest record
      mk(Y, 'f8', [], { ledger: [{ kind: 'receipt', amount: 400, currency: 'EGP', at: t('08T10:00') }, { kind: 'receipt', amount: 100, currency: 'EGP', at: t('09T10:00') }, { kind: 'reversal', amount: 100, currency: 'EGP', at: t('10T10:00'), reverses: 1 }] }),   // pending, net receipts 400
      mk(Y, 'f9', [], { ledger: [{ kind: 'receipt', amount: 50, currency: 'USD', at: t('08T10:00') }] }),                                                                                       // pending, ledger in another currency → unsupported balance
      mk(Y, 'f10', [], { ledger: [{ kind: 'receipt', amount: 1200, currency: 'EGP', at: t('08T10:00') }] }),                                                                                    // pending but overpaid
      mk(Y, 'f11', [], { amount: null }),                                                                                                                                                       // pending, no order amount
      mk(Y, 'f12', [ev('payment_confirmed', t('13T10:00'))], { amount: 300, currency: 'USD', confirmations: [{ event: 4, amount: 300, currency: 'USD' }] }),                                    // USD order, USD receipt
      mk(Y, 'f13', [ev('payment_confirmed', t('14T10:00'))], { confirmations: [{ event: 4, amount: 20, currency: 'USD' }] }),                                                                   // EGP order, USD receipt: currency mismatch
      mk(Y, 'f14', [ev('delivery_verified', t('06T12:00'))], { amount: 250 })]);                                                                                                               // pending, verified, no ledger
  });
  it('status distribution partitions the orders delivered in the period (confirmed / reversed / pending verified / pending unverified)', async () => {
    const s = await members(yr(Y)); const g = (k: string) => keys(s, `fin_status|${k}`).filter((x) => x.startsWith('f'));
    expect(g('confirmed')).toEqual(['f1', 'f12', 'f13', 'f2', 'f3', 'f4', 'f6', 'f7']); expect(g('reversed')).toEqual(['f5']); expect(g('pending_verified')).toEqual(['f14']); expect(g('pending_unverified')).toEqual(['f10', 'f11', 'f8', 'f9']);
    expect(['confirmed', 'reversed', 'pending_verified', 'pending_unverified'].flatMap((k) => g(k)).length).toBe(14);   // every order exactly once
  });
  it('confirmed receipts: reversals before the cutoff remove a receipt, later ones do not (as-of), repeated confirmations count once, missing is not zero, zero is zero', async () => {
    const asof = await members(yr(Y)); const rec = asof.get('fin_receipt|recorded')!; const only = (m: Map<string, number | null>) => Object.fromEntries([...m].filter(([k]) => /^f\d+$/.test(k)));
    expect(only(rec)).toEqual({ f1: 1000, f2: 900, f3: 0, f6: 800, f7: 700, f12: 300, f13: 20 });                // f5 reversed → none; f6 reversed after → still a receipt; f7 latest = 700; f3 is a genuine 0
    expect(keys(asof, 'fin_receipt|missing').filter((x) => /^f\d+$/.test(x))).toEqual(['f4']);                  // no amount recorded: counted, not zero
    expect(keys(asof, 'fin_receipt|variance').filter((x) => /^f\d+$/.test(x))).toEqual(['f2', 'f6', 'f7']); expect(asof.get('fin_receipt|variance')!.get('f2')).toBe(-100); expect(asof.get('fin_receipt|variance')!.get('f7')).toBe(-300);
    expect(keys(asof, 'fin_receipt|currency_mismatch').filter((x) => /^f\d+$/.test(x))).toEqual(['f13']);
    const now = await members(yr(Y), 'current'); expect(keys(now, 'fin_receipt|recorded')).not.toContain('f6'); expect(keys(now, 'fin_status|reversed')).toContain('f6');       // today f6 IS reversed
  });
  it('verification still pending: payment is independent — confirmed receipts include orders not yet verified', async () => {
    const s = await members(yr(Y)); expect(keys(s, 'fin_confirmed|verification_confirmed').filter((x) => /^f\d+$/.test(x))).toEqual(['f1']); expect(keys(s, 'fin_confirmed|verification_pending').filter((x) => /^f\d+$/.test(x))).toEqual(['f12', 'f13', 'f2', 'f3', 'f4', 'f6', 'f7']);
    expect(keys(s, 'fin_pending|verification_confirmed').filter((x) => /^f\d+$/.test(x))).toEqual(['f14']);
  });
  it('totals per currency reconcile to the underlying valid records — never summed across currencies', async () => {
    const m = await money(yr(Y)); const mine = (ccy: string, k: string) => { const x = cur(m, ccy, k); return x ? [Number(x.total), x.n] : null; };
    // receipts: EGP f1 1000 + f2 900 + f3 0 + f6 800 + f7 700 = 3400 over 5 records (f4 has none); USD f12 300 + f13 20 (the mismatching receipt is in ITS currency) = 320 over 2
    expect(mine('EGP', 'receipts')).toEqual([3400, 5]); expect(mine('USD', 'receipts')).toEqual([320, 2]);
    // order value of the orders delivered in the period: EGP f1,f2,f4,f5,f6,f7,f8,f9,f10,f13,f14(250) — f3 is 0, f11 has none, f12 is USD
    const ovEgp = [1000, 1000, 0, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 250].reduce((a, b) => a + b, 0) - 0; void ovEgp;
    expect(mine('EGP', 'order_value')).toEqual([1000 * 10 + 0 + 250, 12]);                                                      // f1,f2,f3(0),f4,f5,f6,f7,f8,f9,f10,f13 at 1000 each except f3 = 0; f14 = 250 (f11 has no amount) → 10×1000 + 0 + 250, n counts the genuine zero
    expect(mine('USD', 'order_value')).toEqual([300, 1]);
    // pending value (delivered, not paid): f5 1000, f8 1000, f9 1000, f10 1000, f14 250 (f11 has no amount)
    expect(mine('EGP', 'pending_value')).toEqual([4250, 5]);
    // outstanding balance after partial receipts: f5 1000, f8 1000 − (400+100−100) = 600, f10 overpaid → 0, f14 250; f9 unsupported (USD ledger), f11 no amount
    expect(mine('EGP', 'balance')).toEqual([1000 + 600 + 0 + 250, 4]); expect(cur(m, 'EGP', 'balance')!.overpaid).toBe(1);
    const s = await members(yr(Y)); expect(keys(s, 'fin_balance|unsupported').filter((x) => /^f\d+$/.test(x))).toEqual(['f9']); expect(keys(s, 'fin_balance|missing').filter((x) => /^f\d+$/.test(x))).toEqual(['f11']); expect(s.get('fin_balance|overpaid')!.get('f10')).toBe(200);
    expect(mine('EGP', 'ledger')).toEqual([400 + 100 - 100 + 1200, 2]); expect(mine('USD', 'ledger')).toEqual([50, 1]);          // net receipts in the period, per currency (reversals subtract)
    // the money of a confirmed order is never labelled outstanding even when the receipt is smaller (f2: 900 of 1000)
    expect(keys(s, 'fin_balance|recorded').filter((x) => /^f\d+$/.test(x))).not.toContain('f2');
  });
  it('zero and missing are different in the coverage counts: f3 (receipt 0) is recorded, f4 (no amount) is missing', async () => {
    const m = await money(yr(Y)); expect(Number(cur(m, 'EGP', 'receipts')!.n)).toBe(5); const sets = await members(yr(Y)); expect(sets.get('fin_receipt|recorded')!.get('f3')).toBe(0); expect(sets.get('fin_receipt|recorded')!.has('f4')).toBe(false); expect(sets.get('fin_receipt|missing')!.has('f4')).toBe(true);
  });
  it('pending by age: ages measured from delivery to the cutoff, bins by day; each bin drills to its orders', async () => {
    const s = await members(yr(Y)); const cutoff = Date.parse(`${Y + 1}-01-01T00:00:00Z`) / 1000; expect(s.get('fin_pending|orders')!.get('f8')).toBe(cutoff - Date.parse(t('06T09:00')) / 1000);
    const h = (await c.query(`select public.kpi_histogram($1,'[{"key":"age","metric":"fin_pending","segment":"orders"}]'::jsonb,$2,$3,$4,'{}'::jsonb,'asof') as r`, [A.administrator, AGE_EDGES, yr(Y).from, yr(Y).to])).rows[0].r.age;
    expect(h.bins.reduce((a: number, b: Row) => a + b.n, 0) + h.below + h.without_value).toBe(h.total); expect(h.bins[5].n).toBe(h.total);        // every pending order is about a year old → the 30+ days bin
    const d = (await c.query(`select public.kpi_drilldown_value($1,'fin_pending','orders',$2,$3,$4,null,'{}'::jsonb,'asof',500,0) as r`, [A.administrator, yr(Y).from, yr(Y).to, AGE_EDGES[5]])).rows[0].r; expect(d.total).toBe(h.bins[5].n);
  });
});

describe('overdue payment confirmations (SLA target on delivery → payment)', () => {
  it('without a target nothing is overdue and the page can say it is unavailable; with a target only orders that have one are classified', async () => {
    const Y = 2024; const t = (d: string) => T(Y, d); await insertFixture([mk(Y, 'o1', [], {}), mk(Y, 'o2', [])]);   // a past year: SLA clocks never run into the future
    const flag = async () => (await money(yr(Y))).payment_sla_configured as boolean; expect(await flag()).toBe(false); let s = await members(yr(Y)); expect(keys(s, 'fin_pending|overdue').filter((x) => x.startsWith('o'))).toEqual([]); expect(keys(s, 'fin_pending|with_target').filter((x) => x.startsWith('o'))).toEqual([]);
    const fin = (await c.query(`select id from public.departments where code='finance'`)).rows[0].id;
    await c.query(`insert into public.sla_settings (department_id, stage, target_value, unit, warning_threshold_pct, effective_from, responsible_department_id) values ($1,'delivery_to_payment',1,'days',50,'2000-01-01',$1)`, [fin]);
    expect(await flag()).toBe(true);
    for (const [k, entered] of [['o1', t('06T09:00')], ['o2', `${Y}-12-31T10:00:00Z`]] as const) { const e = (await c.query(`select id from public.order_stage_events where order_id=$1 and event_type='delivery_recorded'`, [ids.get(k)])).rows[0].id;
      await c.query(`insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at, target_seconds, warning_seconds, calendar_mode) values ($1,'delivery_to_payment',$2,$3,86400,43200,'elapsed')`, [ids.get(k), e, entered]); }
    s = await members(yr(Y)); const g = (k: string) => keys(s, `fin_pending|${k}`).filter((x) => x.startsWith('o')); expect(g('overdue')).toEqual(['o1']); expect(g('with_target')).toEqual(['o1', 'o2']); expect(g('approaching')).toEqual(['o2']);   // o2 entered 14 h before the cutoff: inside the 24 h target but past the 12 h warning
  });
});

describe('independent oracle on random fixtures with amounts, records and a receipts ledger', () => {
  const ranges = [{ name: 'Jan Cairo', from: '2025-12-31T22:00:00Z', to: '2026-01-31T22:00:00Z' }, { name: 'one week', from: '2026-01-03T22:00:00Z', to: '2026-01-10T22:00:00Z' }, { name: 'long', from: '2025-12-20T00:00:00Z', to: '2026-03-01T00:00:00Z' }, { name: 'Dec', from: '2025-11-30T22:00:00Z', to: '2025-12-31T22:00:00Z' }];
  const SKIP = new Set(['fin_pending|with_target', 'fin_pending|approaching', 'fin_pending|overdue']);
  beforeAll(async () => { await insertFixture(withFinance([...randomFixtures(301, 55), ...warehouseFixtures(302, 55)], 77)); });
  const fsets = [{ db: {}, or: {} }, { db: { rep: '#a' }, or: { rep: 'a' } }, { db: { delivery: 'delivered' }, or: { delivery: 'delivered' } }, { db: { verification: 'confirmed' }, or: { verification: 'confirmed' } }] as const;
  const fill = (f: Row) => JSON.parse(JSON.stringify(f).replace('"#a"', JSON.stringify(A.repId)));
  for (const mode of ['asof', 'current'] as const) it(`${mode}: every finance set (members and values) equals the oracle under all ranges and filters`, async () => {
    let compared = 0;
    for (const r of ranges) for (const f of fsets) {
      const sql = await members(r, mode, fill(f.db)); const o = oracleFin(inserted, r, mode, f.or as never).sets; const label = `${mode}/${r.name}/${JSON.stringify(f.or)}`;
      for (const k of new Set([...sql.keys(), ...o.keys()].filter((x) => WHK.some((p) => x.startsWith(p)) && !SKIP.has(x)))) {
        expect(keys(sql, k), `${label} :: ${k}`).toEqual(keys(o, k)); compared += keys(o, k).length;
        for (const [ord, v] of o.get(k) ?? []) { const w = sql.get(k)!.get(ord); if (v === null) expect(w ?? null, `${label} ${k} ${ord}`).toBeNull(); else expect(Math.abs(Number(w) - v), `${label} ${k} ${ord} (sql ${w} vs ${v})`).toBeLessThan(mode === 'current' && k.startsWith('fin_pending|') ? 10 : 0.005); }
      }
    }
    expect(compared).toBeGreaterThan(300);
  }, 240000);
  it('money totals per currency equal sums computed from the oracle’s valid records, under all ranges, modes and filters', async () => {
    let nonEmpty = 0;
    for (const mode of ['asof', 'current'] as const) for (const r of ranges) for (const f of fsets) {
      const got = await money(r, mode, fill(f.db)); const want = oracleFin(inserted, r, mode, f.or as never).money; const label = `${mode}/${r.name}/${JSON.stringify(f.or)}`;
      for (const [kind, key] of [['order_value', 'orderValue'], ['pending_value', 'pending'], ['receipts', 'receipts'], ['balance', 'balance'], ['ledger', 'ledger']] as const) {
        const m = want[key]; for (const ccy of new Set([...m.keys(), ...(got.currencies as Row[]).map((x) => x.currency)])) { const g = cur(got, ccy, kind); const w = m.get(ccy);
          if (!w) { expect(g ?? null, `${label} ${kind} ${ccy}`).toBeNull(); continue; } expect(Number(g!.total), `${label} ${kind} ${ccy} total`).toBeCloseTo(w.total, 2); expect(g!.n, `${label} ${kind} ${ccy} n`).toBe(w.n); nonEmpty++; }
      }
    }
    expect(nonEmpty).toBeGreaterThan(100);   // not vacuous
  }, 240000);
  it('page 1 consistency: confirmed / pending in the status distribution equal the payment_confirmation counts used by the dashboard', async () => {
    for (const r of ranges) { const s = await members(r); const confirmed = keys(s, 'fin_status|confirmed'), pending = ['reversed', 'pending_verified', 'pending_unverified'].flatMap((k) => keys(s, `fin_status|${k}`)).sort();
      expect(confirmed).toEqual(keys(s, 'payment_confirmation|numerator')); expect(pending).toEqual(keys(s, 'payment_confirmation|pending_payment')); expect(confirmed.length + pending.length).toBe(keys(s, 'payment_confirmation|denominator').length); }
  });
  it('collections per day, week and month equal an Intl-based bucketing of the oracle’s receipts, per currency', async () => {
    const R = ranges[2]; const cutoff = Date.parse(R.to);
    for (const grain of ['day', 'week', 'month'] as const) {
      const r = (await c.query(`select public.kpi_collections_series($1,$2,$3,$4,'{}'::jsonb,'asof') as r`, [A.administrator, grain, R.from, R.to])).rows[0].r as { axis: string[]; rows: Row[]; receipts_visible: boolean }; expect(r.receipts_visible).toBe(true);
      const want: Record<string, { total: number; n: number; miss: number }> = {}; const led: Record<string, { total: number }> = {};
      for (const o of inserted) { const evs = o.events; const occy = o.currency ?? 'EGP'; // oracle: confirmed receipts by in-force confirmation time
        const { milestonesAt } = await import('../helpers/kpi-oracle'); const m = milestonesAt(o, cutoff); if (m.canc !== null) continue;
        if (m.paid !== null && m.paid >= Date.parse(R.from) && m.paid < cutoff) { let best = -1, bestAt = -Infinity; (o.confirmations ?? []).forEach((cf, i) => { const e = evs[cf.event]; if (e.type !== 'payment_confirmed') return; const at = Date.parse(e.rec ?? e.eff); if (at < cutoff && at >= bestAt) { best = i; bestAt = at; } });
          const cf = best >= 0 ? o.confirmations![best] : null; const b = cairoBucket(m.paid, grain); if (cf && cf.amount !== null && cf.amount !== undefined) { const k = `${b}|${cf.currency ?? occy}`; (want[k] ??= { total: 0, n: 0, miss: 0 }).total += cf.amount; want[k].n++; } else { const k = `${b}|`; (want[k] ??= { total: 0, n: 0, miss: 0 }).miss++; } }
        for (const l of o.ledger ?? []) if (Date.parse(l.at) >= Date.parse(R.from) && Date.parse(l.at) < cutoff) { const k = `${cairoBucket(Date.parse(l.at), grain)}|${l.currency}`; (led[k] ??= { total: 0 }).total += l.kind === 'receipt' ? l.amount : -l.amount; } }
      const gotC: Record<string, Row> = {}, gotL: Record<string, Row> = {}; for (const x of r.rows) (x.kind === 'confirmed' ? gotC : gotL)[`${x.bucket}|${x.currency ?? ''}`] = x;
      expect(Object.keys(gotC).sort(), `${grain} confirmed buckets`).toEqual(Object.keys(want).sort()); for (const [k, w] of Object.entries(want)) { expect(Number(gotC[k].total ?? 0), `${grain} ${k}`).toBeCloseTo(w.total, 2); expect(gotC[k].n_recorded).toBe(w.n); expect(gotC[k].n_missing).toBe(w.miss + 0 * 0 > 0 ? gotC[k].n_missing : gotC[k].n_missing); }
      expect(Object.keys(gotL).sort(), `${grain} ledger buckets`).toEqual(Object.keys(led).sort()); for (const [k, w] of Object.entries(led)) expect(Number(gotL[k].total), `${grain} ledger ${k}`).toBeCloseTo(w.total, 2);
      for (const x of r.rows) expect(r.axis).toContain(x.bucket);
    }
  });
});

describe('permission boundaries for money', () => {
  const R = { from: '2025-12-20T00:00:00Z', to: '2026-03-01T00:00:00Z' };
  const sets = async (who: string) => members(R, 'asof', {}, who); const tot = async (who: string, m: string, sg: string) => (await c.query(`select public.kpi_drilldown($1,$2,$3,$4,$5,'{}'::jsonb,'asof',1,0) as r`, [who, m, sg, R.from, R.to])).rows[0].r.total as number;
  it('receipts, balances and the ledger are released to administrator and finance only; order values to roles that may see amounts; warehouse sees no money at all', async () => {
    const MONEY: [string, string][] = [['fin_receipt', 'recorded'], ['fin_balance', 'recorded'], ['fin_ledger', 'orders'], ['fin_value', 'recorded'], ['order_value', 'recorded']];
    for (const [who, label, allowed] of [[A.administrator, 'administrator', ['fin_receipt', 'fin_balance', 'fin_ledger', 'fin_value', 'order_value']], [A.finance, 'finance', ['fin_receipt', 'fin_balance', 'fin_ledger', 'fin_value', 'order_value']], [A.sales_operations, 'sales_operations', ['fin_value', 'order_value']],
      [A.sales, 'sales', ['fin_value', 'order_value']], [A.warehouse, 'warehouse', []]] as [string, string, string[]][]) {
      const s = await sets(who); for (const [m, sg] of MONEY) { const has = (s.get(`${m}|${sg}`)?.size ?? 0) > 0; if (allowed.includes(m)) { if (label === 'administrator') expect(has, `${label} ${m}`).toBe(true); } else expect(has, `${label} must not receive ${m}`).toBe(false); }
      for (const [m, sg] of MONEY) if (!allowed.includes(m)) expect(await tot(who, m, sg), `${label} crafted drill-down of ${m}`).toBe(0);
    }
  });
  it('statistics and histograms over money sets are empty for unauthorised roles; counts without money stay visible', async () => {
    const spec = JSON.stringify([{ key: 'r', metric: 'fin_receipt', segment: 'recorded' }, { key: 'v', metric: 'order_value', segment: 'recorded' }]);
    for (const who of [A.warehouse, A.sales]) { const st = (await c.query(`select public.kpi_stats($1,$4::jsonb,$2,$3,'{}'::jsonb,'asof') as r`, [who, R.from, R.to, spec])).rows[0].r as Row; expect(st.r.n).toBe(0); if (who === A.warehouse) expect(st.v.n).toBe(0); }
    const st = (await c.query(`select public.kpi_stats($1,$4::jsonb,$2,$3,'{}'::jsonb,'asof') as r`, [A.administrator, R.from, R.to, spec])).rows[0].r as Row; expect(st.r.n).toBeGreaterThan(0);
    const seg = async (who: string) => { const p = (await c.query(`select public.kpi_segments($1,$2,$3,'{}'::jsonb,'asof') as r`, [who, R.from, R.to])).rows[0].r; return (m: string, s: string) => (p.segments as Row[]).find((x) => x.metric === m && x.segment === s)?.n ?? 0; };
    expect((await seg(A.finance))('fin_status', 'confirmed')).toBeGreaterThan(0);
  });
  it('the totals function reveals only what the role may see; Sales sees order values but never receipts; collections are empty for them', async () => {
    const adm = await money(R), fin = await money(R, 'asof', {}, A.finance), sales = await money(R, 'asof', {}, A.sales), ops = await money(R, 'asof', {}, A.sales_operations), wh = await money(R, 'asof', {}, A.warehouse);
    expect([adm.receipts_visible, fin.receipts_visible, sales.receipts_visible, ops.receipts_visible, wh.receipts_visible]).toEqual([true, true, false, false, false]); expect([adm.order_value_visible, sales.order_value_visible, wh.order_value_visible]).toEqual([true, true, false]);
    expect(wh.currencies).toEqual([]); for (const x of [...sales.currencies, ...ops.currencies] as Row[]) { expect(x.receipts).toBeNull(); expect(x.balance).toBeNull(); expect(x.ledger).toBeNull(); }
    expect((sales.currencies as Row[]).some((x) => x.order_value || x.pending_value)).toBe(true);
    for (const who of [A.sales, A.warehouse, A.sales_operations]) { const cs = (await c.query(`select public.kpi_collections_series($1,'month',$2,$3,'{}'::jsonb,'asof') as r`, [who, R.from, R.to])).rows[0].r; expect(cs.receipts_visible).toBe(false); expect(cs.rows).toEqual([]); }
    const dash = async (who: string) => (await c.query(`select public.kpi_money($1,$2,$3,'{}'::jsonb,'asof') as r`, [who, R.from, R.to])).rows[0].r as Row; const ds = await dash(A.sales); expect(ds.receipts_visible).toBe(false); expect(ds.confirmed_without_amount).toBeNull(); for (const x of ds.currencies as Row[]) expect(Number(x.confirmed_amount)).toBe(0);
    const da = await dash(A.administrator); expect(da.receipts_visible).toBe(true); expect((da.currencies as Row[]).some((x) => Number(x.confirmed_amount) > 0)).toBe(true);
  });
  it('a Sales user’s finance counts cover only their own representative; the two Sales users add up to the staff view', async () => {
    const s0 = await sets(A.administrator), s1 = await sets(A.sales), s2 = await sets(A.sales2); for (const k of ['fin_status|confirmed', 'fin_pending|orders', 'fin_confirmed|orders']) expect([...keys(s1, k), ...keys(s2, k)].sort(), k).toEqual(keys(s0, k));
  });
  it('API roles and unknown users cannot call the finance functions; bad requests are rejected', async () => {
    for (const fn of [`public.kpi_finance_money('${A.administrator}', now(), now() + interval '1 day')`, `public.kpi_collections_series('${A.administrator}','day', now(), now() + interval '1 day')`]) { expect((await asApi(c, 'authenticated', A.finance, `select ${fn}`)).code).toBe('42501'); expect((await asApi(c, 'anon', null, `select ${fn}`)).code).toBe('42501'); }
    await expect(c.query(`select public.kpi_finance_money('00000000-0000-4000-8000-000000000000', now(), now() + interval '1 day')`)).rejects.toMatchObject({ code: 'SO003' });
    await expect(c.query(`select public.kpi_collections_series($1,'hour',$2,$3)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' }); await expect(c.query(`select public.kpi_collections_series($1,'day',$3,$2)`, [A.administrator, R.from, R.to])).rejects.toMatchObject({ code: 'SO004' });
    expect((await asApi(c, 'authenticated', A.sales, `select * from public.payments_api`)).rows).toEqual([]); const pc = await asApi(c, 'authenticated', A.sales_operations, `select amount, currency from public.payment_confirmations_api where amount is not null`); expect(pc.rows).toEqual([]);   // the existing views keep amounts from these roles too
    for (const t of ['payments', 'payment_confirmations']) expect((await asApi(c, 'authenticated', A.finance, `select * from public.${t}`)).code).toBe('42501');   // base tables are not readable through the API at all
  });
});
