import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import Papa from 'papaparse';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { createDb, dropDb, applyMigrations, seedActors, type Actors } from './helpers';
import { bottleneckFixtures, withFinance, randomFixtures, type FxOrder } from '../helpers/kpi-oracle';
import { FAMILIES, FAMILY_IDS, SUMMARY_COLUMNS, ORDER_PART_COLUMNS, assembleFamily, statSpecsFor, orderSpecsFor, type FamilyId } from '../../src/lib/reports/families';
import { toCsv, toXlsxMulti } from '../../src/lib/export/build';

const DB = 'sales_ops_report_exports_test'; let c: Client; let A: Actors; const deptId = new Map<string, string>(); const keyOf = new Map<string, string>();
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const RANGE = { from: '2025-12-01T00:00:00Z', to: '2026-04-01T00:00:00Z' }; const FILTERS = {};
const period = { from: new Date(RANGE.from), to: new Date(RANGE.to) };

async function insertFixture(orders: FxOrder[]) {
  for (const o of orders) {
    const created = o.created ?? o.received;
    const r = await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at, responsible_department_id, order_amount, currency)
      values ($1,'0100 555 0199',$2,$3,'fixture',$4,$5,$5,$6,null,$7,$8) returning id, order_number`, [`Fixture ${o.key}`, o.rep === 'a' ? A.repId : A.rep2Id, o.received, A.administrator, created, o.expected ?? null, o.amount ?? null, o.currency ?? 'EGP']);
    const oid = r.rows[0].id as string; keyOf.set(r.rows[0].order_number, o.key); const evIds: string[] = [];
    for (const e of o.events) { const x = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, department_id, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator',$6,'fixture',$7) returning id`, [oid, e.type, e.eff, e.rec ?? e.eff, A.administrator, e.dept ? deptId.get(e.dept) ?? null : null, e.corrects !== undefined ? evIds[e.corrects] : null]); evIds.push(x.rows[0].id); }
    for (const cf of o.confirmations ?? []) { const e = o.events[cf.event]; const confirmed = e.type === 'payment_confirmed';
      await c.query(`insert into public.payment_confirmations (order_id, action, actor_id, at, reason, amount, currency, event_id) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [oid, confirmed ? 'confirmed' : 'reversed', A.finance, e.rec ?? e.eff, confirmed ? null : 'fixture reversal', confirmed ? (cf.amount ?? null) : null, confirmed ? (cf.amount === null || cf.amount === undefined ? null : (cf.currency ?? o.currency ?? 'EGP')) : null, evIds[cf.event]]); }
    const pid: string[] = []; for (const [i, l] of (o.ledger ?? []).entries()) { const x = await c.query(`insert into public.payments (order_id, kind, amount, currency, received_at, recorded_by, reverses_payment_id, reason) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [oid, l.kind, l.amount, l.currency, l.at, A.finance, l.reverses !== undefined ? pid[l.reverses] : null, l.kind === 'reversal' ? 'fixture reversal' : null]); pid[i] = x.rows[0].id; }
  }
}
const rpc = async (fn: string, args: unknown[]) => (await c.query(`select public.${fn} as r`, args)).rows[0].r;
const args = (actor: string) => [actor, RANGE.from, RANGE.to, JSON.stringify(FILTERS), 'asof'];
/** Payloads fetched exactly the way server/reports.ts fetches them (same functions and parameters). */
async function payloads(actor: string, id: FamilyId) {
  const def = FAMILIES[id]; const a = args(actor); const specs = statSpecsFor(def);
  const seg = await rpc('kpi_segments($1,$2,$3,$4::jsonb,$5)', a);
  const stats = specs.length ? await rpc('kpi_stats($1,$6::jsonb,$2,$3,$4::jsonb,$5)', [...a, JSON.stringify(specs)]) : {};
  const list = await rpc('kpi_export_orders($1,$2,$3,$4::jsonb,$5,$6::jsonb,50000)', [...a, JSON.stringify(orderSpecsFor(def))]);
  const salesReps = def.extras.includes('sales_reps') ? await rpc('kpi_sales_by_rep($1,$2,$3,$4::jsonb,$5)', a) : null;
  const deliveryReps = def.extras.includes('delivery_reps') ? await rpc('kpi_rep_counts($1,$6::jsonb,$2,$3,$4::jsonb,$5)', [...a, JSON.stringify([{ key: 'delivered', metric: 'delivered', segment: 'orders' }, { key: 'late', metric: 'on_time_delivery', segment: 'late' }])]) : null;
  const money = def.extras.includes('money') ? await rpc('kpi_finance_money($1,$2,$3,$4::jsonb,$5)', a) : null;
  return { seg, stats, list, salesReps, deliveryReps, money };
}
async function infoFor(ids: string[]) { const r = await c.query(`select o.id, o.customer_name, sr.name as sales_representative_name, null::text as responsible_department_name, o.order_status, o.delivery_confirmation_status, o.payment_status, o.expected_collection_at from public.orders o left join public.sales_representatives sr on sr.id = o.sales_representative_id where o.id = any ($1)`, [ids]); return new Map<string, Row>(r.rows.map((x) => [x.id, x])); }
async function build(actor: string, id: FamilyId) { const p = await payloads(actor, id); const info = await infoFor(p.list.rows.map((x: Row) => x.order_id)); return { p, ...assembleFamily(FAMILIES[id], p, info, period) }; }
const members = async (actor: string, metric: string, segment: string) => (await c.query(`select distinct order_number from app_private.kpi_members_all($1,$2,$3,$4::jsonb,'asof') where metric = $5 and segment = $6`, [actor, RANGE.from, RANGE.to, JSON.stringify(FILTERS), metric, segment])).rows.map((x) => x.order_number as string).sort();

beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); for (const x of (await c.query(`select id, code from public.departments`)).rows) deptId.set(x.code, x.id);
  await insertFixture([...withFinance(bottleneckFixtures(7, 45), 11), ...withFinance(randomFixtures(8, 30), 12)]);
  await c.query(`update public.orders set customer_name = '=HYPERLINK("http://x","click")' where order_number = (select order_number from public.orders order by created_at limit 1)`);
}, 240000);
afterAll(async () => { await dropDb(c, DB); });

describe('report family definitions', () => {
  it('seven families, each with a summary and an order listing, and every (metric, segment) they cite exists in the engine', async () => {
    expect(FAMILY_IDS.sort()).toEqual(['bottlenecks', 'delivery', 'efficiency', 'finance', 'kpi', 'sales', 'warehouse']);
    const sql = readdirSync(join(__dirname, '../../supabase/migrations')).map((f) => readFileSync(join(__dirname, '../../supabase/migrations', f), 'utf8')).join('\n');
    const metricOk = (m: string) => sql.includes(`'${m}'`); const segOk = (s: string) => sql.includes(`'${s}'`) || /^(s[1-5]|stage:.+|dept:.+|cell:.+)$/.test(s);
    const missing: string[] = [];
    for (const id of FAMILY_IDS) { const d = FAMILIES[id]; expect(d.measures.length).toBeGreaterThan(5); expect(d.orders.length).toBeGreaterThan(2);
      for (const m of d.measures) { if (!metricOk(m.metric)) missing.push(`${id}: metric ${m.metric}`); if (m.kind === 'count' || m.kind === 'stat') { if (!segOk(m.segment)) missing.push(`${id}: ${m.metric}|${m.segment}`); } else if (m.kind === 'ratio') { for (const s of [m.num, m.den]) if (!segOk(s)) missing.push(`${id}: ${m.metric}|${s}`); } }
      for (const o of d.orders) { if (!metricOk(o.metric) || !segOk(o.segment)) missing.push(`${id} orders: ${o.metric}|${o.segment}`); } }
    expect([...new Set(missing)]).toEqual([]);
  });
});

for (const id of FAMILY_IDS) {
  describe(`${id} report exported as CSV and Excel`, () => {
    let b: Awaited<ReturnType<typeof build>>; let csvSummary: Row[]; let csvOrders: Row[]; let xlsx: ExcelJS.Workbook;
    beforeAll(async () => {
      b = await build(A.administrator, id);
      const parse = (text: string) => Papa.parse<Row>(text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true }).data;
      csvSummary = parse(toCsv(SUMMARY_COLUMNS, b.summary as never)); csvOrders = parse(toCsv(ORDER_PART_COLUMNS, b.orders as never));
      xlsx = new ExcelJS.Workbook(); await xlsx.xlsx.load((await toXlsxMulti([{ name: 'Summary', columns: SUMMARY_COLUMNS, rows: b.summary as never }, { name: 'Orders', columns: ORDER_PART_COLUMNS, rows: b.orders as never }])) as never);
    }, 120000);
    it('reopens with the documented columns and one row per measure / per (section, order), identical in CSV and Excel', () => {
      expect(xlsx.worksheets.map((w) => w.name)).toEqual(['Summary', 'Orders']); const head = (w: ExcelJS.Worksheet) => (w.getRow(1).values as string[]).slice(1);
      expect(head(xlsx.getWorksheet('Summary')!)).toEqual(SUMMARY_COLUMNS.map((x) => x.header)); expect(head(xlsx.getWorksheet('Orders')!)).toEqual(ORDER_PART_COLUMNS.map((x) => x.header));
      expect(csvSummary.length).toBe(b.summary.length); expect(xlsx.getWorksheet('Summary')!.rowCount - 1).toBe(b.summary.length); expect(csvOrders.length).toBe(b.orders.length); expect(xlsx.getWorksheet('Orders')!.rowCount - 1).toBe(b.orders.length);
      const ws = xlsx.getWorksheet('Summary')!; b.summary.forEach((r, i) => { const cell = ws.getRow(i + 2); expect(String(cell.getCell(3).value)).toBe(r.measure); expect(cell.getCell(4).value ?? null).toEqual(r.value === null ? null : Number(r.value)); expect(csvSummary[i].measure).toBe(r.measure); expect(csvSummary[i].value === '' ? null : Number(csvSummary[i].value)).toEqual(r.value === null ? null : Number(r.value)); });
      expect(b.summary.length).toBeGreaterThan(5);
    });
    it('every count in the summary equals the number of distinct orders the engine puts in that segment; ratios are numerator ÷ denominator; N/A is never a zero', async () => {
      const def = FAMILIES[id]; const byMeasure = new Map(b.summary.map((r) => [`${r.section}|${r.measure}`, r]));
      for (const m of def.measures) {
        if (m.kind === 'count') { const r = byMeasure.get(`${m.section}|${m.label}`)!; expect(r.value, m.label).toBe((await members(A.administrator, m.metric, m.segment)).length); expect(r.state).toBe('value'); }
        else if (m.kind === 'ratio') { const r = byMeasure.get(`${m.section}|${m.label}`)!; const a = (await members(A.administrator, m.metric, m.num)).length, d = (await members(A.administrator, m.metric, m.den)).length; if (d === 0) { expect(r.value).toBeNull(); expect(r.state).toBe('na'); } else { expect(r.value).toBeCloseTo((a / d) * 100, 9); expect(r.note).toBe(`${a} of ${d}`); } }
        else if (m.kind === 'stat') { const r = byMeasure.get(`${m.section}|${m.label}`)!; const vals = (await c.query(`select value_seconds from app_private.kpi_members_all($1,$2,$3,'{}'::jsonb,'asof') where metric = $4 and segment = $5 and value_seconds is not null`, [A.administrator, RANGE.from, RANGE.to, m.metric, m.segment])).rows.map((x) => Number(x.value_seconds));
          if (vals.length === 0) { expect(r.value, m.label).toBeNull(); expect(r.state).toBe('na'); } else { const s = [...vals].sort((x, y) => x - y); const want = m.stat === 'min' ? s[0] : m.stat === 'max' ? s[s.length - 1] : m.stat === 'avg' ? s.reduce((x, y) => x + y, 0) / s.length : (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; expect(r.value, m.label).toBeCloseTo(want, 3); expect(r.n).toBe(vals.length); } }
      }
    });
    it('the Orders sheet lists exactly the orders in each section, once each, with real IDs and no phone number', async () => {
      const def = FAMILIES[id]; for (const sec of def.orders) { const want = await members(A.administrator, sec.metric, sec.segment); const got = b.orders.filter((o) => o.section === sec.section).map((o) => o.order_number as string).sort(); expect(got, sec.section).toEqual(want); expect(new Set(got).size).toBe(got.length); }
      expect(b.p.list.truncated).toBe(false); const all = new Set((await c.query(`select order_number from public.orders`)).rows.map((x) => x.order_number)); for (const o of b.orders) expect(all.has(o.order_number as string)).toBe(true);
      const text = JSON.stringify([ORDER_PART_COLUMNS, SUMMARY_COLUMNS]).toLowerCase(); expect(text).not.toMatch(/phone|mobile/); expect(JSON.stringify(b.orders)).not.toContain('555 0199');
      const ws = xlsx.getWorksheet('Orders')!; expect(ws.rowCount - 1).toBe(b.orders.length); for (let i = 0; i < Math.min(b.orders.length, 25); i++) expect(String(ws.getRow(i + 2).getCell(2).value)).toBe(b.orders[i].order_number);
      expect(b.orders.length).toBeGreaterThan(0);
    });
    it('values in the Orders sheet carry their unit, and amounts appear only in sections that are money by definition', async () => {
      const def = FAMILIES[id]; for (const o of b.orders) { const sec = def.orders.find((x) => x.section === o.section)!; expect(o.value_unit).toBe(sec.value === 'duration' ? 'seconds' : sec.value === 'amount' ? 'amount (order currency)' : ''); if (sec.value === 'none') expect(o.value).toBeNull(); }
    });
  });
}

describe('restricted fields and permissions', () => {
  it('the Finance family: receipts, balances and the ledger are exported for administrator and Finance only; a Sales Operations extract carries no receipt rows or amounts', async () => {
    const adm = await build(A.administrator, 'finance'), fin = await build(A.finance, 'finance'), ops = await build(A.sales_operations, 'finance');
    const receipts = (t: typeof adm) => t.orders.filter((o) => ['receipt_amounts', 'receipt_variance', 'outstanding_balance'].includes(o.section)).length; expect(receipts(adm)).toBeGreaterThan(0); expect(receipts(fin)).toBeGreaterThan(0); expect(receipts(ops)).toBe(0);
    const recSet = (t: typeof adm) => new Set(t.orders.filter((o) => o.section === 'receipt_amounts').map((o) => o.order_number as string)); for (const n of recSet(fin)) expect(recSet(adm).has(n)).toBe(true);   // Finance’s scope is a subset of the administrator’s
    const moneyRowsOf = (t: typeof adm) => t.summary.filter((r) => r.section.startsWith('money')); expect(moneyRowsOf(adm).some((r) => r.measure === 'Confirmed receipts')).toBe(true); expect(moneyRowsOf(ops).some((r) => r.measure === 'Confirmed receipts' || r.measure.startsWith('Outstanding') || r.measure.startsWith('Receipts ledger'))).toBe(false);
        const chk = await c.query(`select order_number, order_amount from public.orders where order_amount is not null`); const amt = new Map(chk.rows.map((x) => [x.order_number, Number(x.order_amount)])); for (const o of adm.orders.filter((x) => x.section === 'order_values')) expect(o.value).toBe(amt.get(o.order_number as string));
    // the summary never adds different currencies together: one group of money rows per currency
    for (const cur of ['EGP', 'USD']) expect(adm.summary.some((r) => r.section === `money (${cur})`)).toBe(true); expect(adm.summary.filter((r) => r.section.startsWith('money') && r.unit !== 'EGP' && r.unit !== 'USD' && r.state === 'value')).toEqual([]);
  });
  it('a Warehouse extract has no amounts at all; a Sales extract (order values are Sales-visible by policy) has no receipts, balances or ledger — even if someone were to build one', async () => {
    const wh = await build(A.warehouse, 'finance'); expect(wh.orders.filter((o) => o.value_unit.startsWith('amount'))).toEqual([]); expect(wh.summary.filter((r) => r.state === 'value' && !['orders', 'percent', 'seconds'].includes(r.unit))).toEqual([]);
    const sales = await build(A.sales, 'finance'); expect(sales.orders.filter((o) => ['receipt_amounts', 'receipt_variance', 'outstanding_balance'].includes(o.section))).toEqual([]); expect(sales.summary.some((r) => /receipts|balance|ledger/i.test(r.measure) && r.state === 'value' && r.unit !== 'orders')).toBe(false);
  });
  it('export permission matrix: history/analytics for administrator and Sales Operations; finance for administrator and Finance; everything else is denied and audited', async () => {
    const who = { administrator: A.administrator, sales_operations: A.sales_operations, sales: A.sales, warehouse: A.warehouse, finance: A.finance };
    const allowed: Record<string, string[]> = { history: ['administrator', 'sales_operations'], analytics: ['administrator', 'sales_operations'], finance: ['administrator', 'finance'] };
    for (const [res, roles] of Object.entries(allowed)) for (const [role, id] of Object.entries(who)) for (const fmt of ['csv', 'xlsx']) { const r = await rpc(`authorize_export($1,$2,$3,'{"family":"x"}'::jsonb,5)`, [id, res, fmt]); expect(r.allowed, `${role} ${res} ${fmt}`).toBe(roles.includes(role)); }
    const log = await c.query(`select action, count(*)::int n from public.activity_logs where action like 'export_%' group by 1 order by 1`); expect(log.rows.find((x) => x.action === 'export_generated')!.n).toBe(12); expect(log.rows.find((x) => x.action === 'export_denied')!.n).toBe(18);
  });
  it('formula-looking customer names are neutralised in both formats', async () => {
    const b = await build(A.administrator, 'kpi'); const evil = b.orders.find((o) => String(o.customer_name).startsWith('=')); expect(evil, 'the poisoned order is in at least one section').toBeTruthy();
    const csv = toCsv(ORDER_PART_COLUMNS, b.orders as never); expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m); const x = new ExcelJS.Workbook(); await x.xlsx.load((await toXlsxMulti([{ name: 'Orders', columns: ORDER_PART_COLUMNS, rows: b.orders as never }])) as never);
    const cells: unknown[] = []; x.getWorksheet('Orders')!.eachRow((r) => cells.push(r.getCell(3).value)); for (const v of cells) expect(typeof v === 'object' && v !== null && 'formula' in (v as object)).toBe(false);
  });
});
