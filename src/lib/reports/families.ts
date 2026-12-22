import type { ExportColumn } from '../export/build';
import type { SegmentsPayload } from '../kpi/engine';
import type { StatsPayload } from '../analytics/stats';
import { wallText } from '../export/build';

export type FamilyId = 'kpi' | 'sales' | 'warehouse' | 'delivery' | 'finance' | 'efficiency' | 'bottlenecks';
export const FAMILY_IDS: FamilyId[] = ['kpi', 'sales', 'warehouse', 'delivery', 'finance', 'efficiency', 'bottlenecks'];
type StatName = 'min' | 'avg' | 'median' | 'max';
export type Measure =
  | { kind: 'count'; section: string; label: string; metric: string; segment: string }
  | { kind: 'ratio'; section: string; label: string; metric: string; num: string; den: string }
  | { kind: 'stat'; section: string; label: string; metric: string; segment: string; stat: StatName }
  | { kind: 'expand'; section: string; label: string; metric: string; prefix: string };
export interface OrderSection { section: string; metric: string; segment: string; value: 'duration' | 'amount' | 'none' }
export interface FamilyDef { id: FamilyId; title: string; description: string; resource: 'analytics' | 'finance'; measures: Measure[]; orders: OrderSection[]; extras: ('sales_reps' | 'delivery_reps' | 'money')[] }

const c = (section: string, label: string, metric: string, segment: string): Measure => ({ kind: 'count', section, label, metric, segment });
const r = (section: string, label: string, metric: string, num: string, den: string): Measure => ({ kind: 'ratio', section, label, metric, num, den });
const sts = (section: string, label: string, metric: string, segment: string): Measure[] => (['min', 'avg', 'median', 'max'] as StatName[]).map((stat) => ({ kind: 'stat', section, label: `${label} — ${stat === 'avg' ? 'mean' : stat === 'min' ? 'minimum' : stat === 'max' ? 'maximum' : 'median'}`, metric, segment, stat }));
const o = (section: string, metric: string, segment: string, value: OrderSection['value'] = 'none'): OrderSection => ({ section, metric, segment, value });

export const FAMILIES: Record<FamilyId, FamilyDef> = {
  kpi: { id: 'kpi', title: 'KPI summary', description: 'Every headline figure on the Overview Dashboard and the advanced overview, with its numerator and denominator.', resource: 'analytics', extras: [],
    measures: [c('volume', 'Received', 'received', 'orders'), c('volume', 'Delivered', 'delivered', 'orders'), c('volume', 'Pending (backlog at period end)', 'pending', 'orders'), c('volume', 'Completed', 'completed', 'orders'), c('volume', 'Cancelled', 'cancelled', 'orders'), c('volume', 'Delayed', 'delayed', 'orders'), c('volume', 'Delivered after the expected date', 'completed_late', 'orders'),
      r('rates', 'Delivery completion rate', 'delivery_completion', 'numerator', 'denominator'), r('rates', 'Verification rate', 'delivery_confirmation', 'numerator', 'denominator'), r('rates', 'Payment confirmation rate', 'payment_confirmation', 'numerator', 'denominator'), r('rates', 'On-time delivery rate', 'on_time_delivery', 'numerator', 'denominator'),
      ...sts('durations', 'Preparation time', 'avg_preparation', 'valid_pairs'), ...sts('durations', 'Ready → delivered', 'avg_delivery', 'valid_pairs'), ...sts('durations', 'Delivery → verification', 'avg_verification', 'valid_pairs'), ...sts('durations', 'Delivery → payment confirmation', 'avg_payment', 'valid_pairs'),
      ...sts('durations', 'Cycle time (receipt → completion)', 'avg_cycle', 'valid_pairs'), ...sts('durations', 'Processing time', 'avg_processing', 'valid_pairs')],
    orders: [o('received', 'received', 'orders'), o('delivered', 'delivered', 'orders'), o('pending', 'pending', 'orders'), o('completed', 'completed', 'orders'), o('cancelled', 'cancelled', 'orders'), o('delayed', 'delayed', 'orders'), o('delivered_late', 'completed_late', 'orders')] },
  sales: { id: 'sales', title: 'Sales', description: 'Per-representative volumes, rates and times, and the orders behind them.', resource: 'analytics', extras: ['sales_reps'],
    measures: [c('totals', 'Submitted', 'submitted', 'orders'), c('totals', 'Delivered', 'delivered', 'orders'), c('totals', 'Pending', 'pending', 'orders'), c('totals', 'Completed', 'completed', 'orders'), c('totals', 'Cancelled', 'cancelled', 'orders'), c('totals', 'Delayed', 'delayed', 'orders'), r('totals', 'Delivery completion rate', 'delivery_completion', 'numerator', 'denominator'), ...sts('totals', 'Submission → warehouse receipt', 'sub_to_wh', 'valid_pairs')],
    orders: [o('submitted', 'submitted', 'orders'), o('delivered', 'delivered', 'orders'), o('pending', 'pending', 'orders'), o('completed', 'completed', 'orders'), o('cancelled', 'cancelled', 'orders'), o('delayed', 'delayed', 'orders')] },
  warehouse: { id: 'warehouse', title: 'Warehouse', description: 'Receipt, preparation, readiness and delays in the warehouse, with preparation and wait times.', resource: 'analytics', extras: [],
    measures: [c('volume', 'Received by the warehouse', 'wh_received', 'orders'), c('volume', 'Became ready for collection', 'wh_ready', 'orders'), r('rates', 'Preparation completion rate', 'wh_completion', 'numerator', 'denominator'),
      c('position', 'Awaiting warehouse receipt', 'wh_open', 'awaiting_receipt'), c('position', 'Pending preparation', 'wh_open', 'awaiting_start'), c('position', 'Preparing', 'wh_open', 'preparing'), c('position', 'Ready, awaiting collection', 'wh_open', 'awaiting_collection'), c('delays', 'Delayed in the warehouse', 'wh_delayed', 'orders'),
      ...sts('durations', 'Registration → warehouse receipt', 'wh_receipt', 'valid_pairs'), ...sts('durations', 'Wait before preparation', 'wh_wait', 'valid_pairs'), ...sts('durations', 'Preparation time', 'avg_preparation', 'valid_pairs')],
    orders: [o('received_by_warehouse', 'wh_received', 'orders'), o('ready', 'wh_ready', 'orders'), o('awaiting_receipt', 'wh_open', 'awaiting_receipt', 'duration'), o('pending_preparation', 'wh_open', 'awaiting_start', 'duration'), o('preparing', 'wh_open', 'preparing', 'duration'), o('ready_awaiting_collection', 'wh_open', 'awaiting_collection', 'duration'), o('delayed', 'wh_delayed', 'orders', 'duration')] },
  delivery: { id: 'delivery', title: 'Delivery', description: 'Deliveries, verification, on-time performance, and late vs overdue orders.', resource: 'analytics', extras: ['delivery_reps'],
    measures: [c('volume', 'Delivered', 'delivered', 'orders'), c('verification', 'Delivered, verified', 'delivery_confirmation', 'numerator'), c('verification', 'Delivered, unverified', 'delivery_confirmation', 'pending_confirmation'), r('rates', 'Verification rate', 'delivery_confirmation', 'numerator', 'denominator'), r('rates', 'On-time delivery rate', 'on_time_delivery', 'numerator', 'denominator'),
      c('delays', 'Delivered late (history)', 'on_time_delivery', 'late'), c('delays', 'Overdue now (open work)', 'delayed', 'past_deadline'), c('delays', 'Deliveries without an expected date (left out of on-time)', 'on_time_delivery', 'excluded_no_deadline'),
      ...sts('durations', 'Ready → delivered', 'avg_delivery', 'valid_pairs'), ...sts('durations', 'Delivery → verification', 'avg_verification', 'valid_pairs'), ...sts('durations', 'How late (delivered late)', 'on_time_delivery', 'late'), ...sts('durations', 'How overdue (open)', 'delayed', 'past_deadline')],
    orders: [o('delivered', 'delivered', 'orders'), o('verified', 'delivery_confirmation', 'numerator'), o('unverified', 'delivery_confirmation', 'pending_confirmation'), o('delivered_late', 'on_time_delivery', 'late', 'duration'), o('overdue_now', 'delayed', 'past_deadline', 'duration')] },
  finance: { id: 'finance', title: 'Finance', description: 'Payment confirmations, pending and overdue payments, and money from real records only (administrator and Finance).', resource: 'finance', extras: ['money'],
    measures: [c('counts', 'Payment confirmed (delivered in the period)', 'payment_confirmation', 'numerator'), c('counts', 'Payment pending (delivered in the period)', 'payment_confirmation', 'pending_payment'), r('rates', 'Payment confirmation rate', 'payment_confirmation', 'numerator', 'denominator'),
      c('counts', 'Payments confirmed in the period', 'fin_confirmed', 'orders'), c('counts', 'Awaiting confirmation now', 'fin_pending', 'orders'), c('counts', 'Awaiting confirmation, delivery not yet verified', 'fin_pending', 'verification_pending'), c('counts', 'Overdue payment confirmations (past the SLA target)', 'fin_pending', 'overdue'),
      c('status', 'Confirmed', 'fin_status', 'confirmed'), c('status', 'Pending, delivery verified', 'fin_status', 'pending_verified'), c('status', 'Pending, not yet verified', 'fin_status', 'pending_unverified'), c('status', 'Pending after a reversal', 'fin_status', 'reversed'),
      c('coverage', 'Orders with an order amount', 'fin_value', 'recorded'), c('coverage', 'Orders without an order amount', 'fin_value', 'missing'), c('coverage', 'Confirmations with an amount', 'fin_receipt', 'recorded'), c('coverage', 'Confirmations without an amount', 'fin_receipt', 'missing'),
      c('coverage', 'Receipts that differ from the order value', 'fin_receipt', 'variance'), c('coverage', 'Receipts in a different currency than the order', 'fin_receipt', 'currency_mismatch'), ...sts('durations', 'Delivery → payment confirmation', 'avg_payment', 'valid_pairs')],
    orders: [o('payment_confirmed', 'payment_confirmation', 'numerator'), o('payment_pending', 'payment_confirmation', 'pending_payment'), o('confirmed_in_period', 'fin_confirmed', 'orders'), o('awaiting_confirmation', 'fin_pending', 'orders', 'duration'), o('overdue', 'fin_pending', 'overdue', 'duration'),
      o('receipt_amounts', 'fin_receipt', 'recorded', 'amount'), o('receipt_variance', 'fin_receipt', 'variance', 'amount'), o('outstanding_balance', 'fin_balance', 'recorded', 'amount'), o('order_values', 'fin_value', 'recorded', 'amount')] },
  efficiency: { id: 'efficiency', title: 'Operational efficiency', description: 'The five stages: completed durations, pending work, delays, within-target, and the matched cohort.', resource: 'analytics', extras: [],
    measures: [...['s1', 's2', 's3', 's4', 's5'].flatMap((s, i) => [c('pending', `Stage ${i + 1} pending now`, 'ee_open', s), c('delays', `Stage ${i + 1} past its SLA target`, 'ee_delayed', s), c('targets', `Stage ${i + 1} completed within target`, 'ee_within', s), c('targets', `Stage ${i + 1} completed outside target`, 'ee_outside', s)]),
      ...[['wh_wait', 'Stage 1 receipt → start'], ['avg_preparation', 'Stage 2 start → ready'], ['avg_delivery', 'Stage 3 ready → delivered'], ['avg_verification', 'Stage 4 delivery → verification'], ['avg_payment', 'Stage 5 delivery → payment']].flatMap(([m, l]) => sts('durations (all valid pairs)', l, m, 'valid_pairs')),
      c('matched cohort', 'Orders in the matched cohort', 'ee_cohort', 'orders'), c('matched cohort', 'Completed but not matchable', 'ee_cohort', 'excluded'), ...['s1', 's2', 's3', 's4', 's5', 'post', 'cycle'].flatMap((s) => sts('matched cohort durations', `Cohort ${s}`, 'ee_cohort', s)),
      c('attribution', 'Delivery → completion attributed to verification (finished last)', 'ee_cohort', 'post_ver'), c('attribution', 'Delivery → completion attributed to payment (finished last)', 'ee_cohort', 'post_pay'), c('attribution', 'Both finished together', 'ee_cohort', 'post_tie')],
    orders: [...['s1', 's2', 's3', 's4', 's5'].flatMap((s) => [o(`pending_${s}`, 'ee_open', s, 'duration'), o(`past_target_${s}`, 'ee_delayed', s, 'duration')]), o('matched_cohort', 'ee_cohort', 'orders', 'duration'), o('completed_not_matchable', 'ee_cohort', 'excluded')] },
  bottlenecks: { id: 'bottlenecks', title: 'Bottlenecks and delays', description: 'Delayed orders by stage and department (department at the time the stage began), onsets, repeats and unusually long waits.', resource: 'analytics', extras: [],
    measures: [c('delayed', 'Delayed orders', 'bn_delayed', 'orders'), { kind: 'expand', section: 'delayed by stage', label: 'Delayed', metric: 'bn_delayed', prefix: 'stage:' }, { kind: 'expand', section: 'delayed by department', label: 'Delayed', metric: 'bn_delayed', prefix: 'dept:' }, { kind: 'expand', section: 'delayed by department and stage', label: 'Delayed', metric: 'bn_delayed', prefix: 'cell:' },
      c('onsets', 'Went past the expected date in the period', 'bn_onset', 'orders'), { kind: 'expand', section: 'onsets by department', label: 'Onsets', metric: 'bn_onset', prefix: 'dept:' }, c('repeats', 'Repeated delays (two or more episodes)', 'bn_repeat', 'repeat'), c('repeats', 'Two episodes', 'bn_repeat', 'episodes_2'), c('repeats', 'Three or more episodes', 'bn_repeat', 'episodes_3plus'),
      ...['s1', 's2', 's3', 's4', 's5'].map((s) => c('unusually long waits', `Open longer than the fence — stage ${s.slice(1)}`, 'bo_outlier', s)), c('exceeded dates', 'Past the expected date, still open', 'delayed', 'past_deadline'), c('exceeded dates', 'Delivered after the expected date', 'on_time_delivery', 'late'),
      c('awaiting', 'Delivered, awaiting verification', 'ops', 'delivered_unverified'), c('awaiting', 'Delivered, awaiting payment', 'ops', 'delivered_awaiting_payment'), ...sts('delay durations', 'Delay (time past the limit)', 'bn_delayed', 'orders')],
    orders: [o('delayed', 'bn_delayed', 'orders', 'duration'), ...['registration', 's1', 's2', 's3', 's4', 's5'].map((s) => o(`delayed_stage_${s}`, 'bn_delayed', `stage:${s}`, 'duration')), o('onsets', 'bn_onset', 'orders'), o('repeated', 'bn_repeat', 'repeat'), ...['s1', 's2', 's3', 's4', 's5'].map((s) => o(`long_wait_${s}`, 'bo_outlier', s, 'duration'))] },
};

export const SUMMARY_COLUMNS: ExportColumn[] = [
  { key: 'report', header: 'report', type: 'text' }, { key: 'section', header: 'section', type: 'text', width: 26 }, { key: 'measure', header: 'measure', type: 'text', width: 52 }, { key: 'value', header: 'value', type: 'number' }, { key: 'unit', header: 'unit', type: 'text' },
  { key: 'n', header: 'n', type: 'integer' }, { key: 'state', header: 'state', type: 'text' }, { key: 'note', header: 'note', type: 'text', width: 40 }, { key: 'period_from', header: 'period_from', type: 'text' }, { key: 'period_to', header: 'period_to', type: 'text' },
];
export const ORDER_PART_COLUMNS: ExportColumn[] = [
  { key: 'section', header: 'section', type: 'text', width: 28 }, { key: 'order_number', header: 'order_number', type: 'text' }, { key: 'customer_name', header: 'customer_name', type: 'text', width: 24 }, { key: 'sales_representative_name', header: 'sales_representative', type: 'text', width: 20 },
  { key: 'responsible_department_name', header: 'responsible_department', type: 'text' }, { key: 'order_status', header: 'order_status', type: 'text' }, { key: 'delivery_confirmation_status', header: 'verification_status', type: 'text' }, { key: 'payment_status', header: 'payment_status', type: 'text' },
  { key: 'expected_collection_at', header: 'expected_collection_at', type: 'datetime', width: 18 }, { key: 'at', header: 'event_time', type: 'datetime', width: 18 }, { key: 'value', header: 'value', type: 'number' }, { key: 'value_unit', header: 'value_unit', type: 'text' },
];
export interface SummaryRow { report: string; section: string; measure: string; value: number | null; unit: string; n: number | null; state: 'value' | 'na' | 'unavailable'; note: string; period_from: string; period_to: string }
export interface PeriodInfo { from: Date; to: Date }
const day = (d: Date) => wallText(d.toISOString()).slice(0, 10);
export const periodText = (p: PeriodInfo) => ({ from: day(p.from), to: day(new Date(p.to.getTime() - 1)) });
export const statKey = (metric: string, segment: string) => `${metric}|${segment}`;
/** kpi_stats specs for every stat measure of a family (deduplicated). */
export function statSpecsFor(def: FamilyDef) { const seen = new Map<string, { key: string; metric: string; segment: string }>(); for (const m of def.measures) if (m.kind === 'stat') seen.set(statKey(m.metric, m.segment), { key: statKey(m.metric, m.segment), metric: m.metric, segment: m.segment }); return [...seen.values()]; }
export const orderSpecsFor = (def: FamilyDef) => def.orders.map((x) => ({ section: x.section, metric: x.metric, segment: x.segment }));

/** Summary rows exactly as the page computes them: counts from segments, ratios as numerator ÷ denominator (N/A when the denominator is 0), statistics from kpi_stats (N/A when nothing was measured). */
export function summaryRows(def: FamilyDef, seg: SegmentsPayload | null, st: StatsPayload | null, period: PeriodInfo): SummaryRow[] {
  const { from, to } = periodText(period); const n = (m: string, s: string) => (seg ? (seg.segments.find((x) => x.metric === m && x.segment === s)?.n ?? 0) : null); const base = { report: def.title, period_from: from, period_to: to };
  const rows: SummaryRow[] = [];
  for (const m of def.measures) {
    if (m.kind === 'count') { const v = n(m.metric, m.segment); rows.push({ ...base, section: m.section, measure: m.label, value: v, unit: 'orders', n: v, state: v === null ? 'unavailable' : 'value', note: '' }); }
    else if (m.kind === 'ratio') { const a = n(m.metric, m.num), b = n(m.metric, m.den); const ok = a !== null && b !== null && b > 0; rows.push({ ...base, section: m.section, measure: m.label, value: ok ? (a! / b!) * 100 : null, unit: 'percent', n: b, state: seg === null ? 'unavailable' : ok ? 'value' : 'na', note: ok ? `${a} of ${b}` : seg === null ? '' : 'no orders in the denominator' }); }
    else if (m.kind === 'stat') { const s = st?.[statKey(m.metric, m.segment)]; const has = !!s && s.measured > 0; const v = has ? Number(s![m.stat]) : null; rows.push({ ...base, section: m.section, measure: m.label, value: v, unit: 'seconds', n: s?.measured ?? 0, state: st === null ? 'unavailable' : has ? 'value' : 'na', note: has ? '' : 'nothing measured' }); }
    else for (const x of (seg?.segments ?? []).filter((y) => y.metric === m.metric && y.segment.startsWith(m.prefix)).sort((a, b) => a.segment.localeCompare(b.segment))) rows.push({ ...base, section: m.section, measure: `${m.label} — ${x.segment.slice(m.prefix.length)}`, value: x.n, unit: 'orders', n: x.n, state: 'value', note: '' });
  }
  return rows;
}
export interface OrderListRow { section: string; order_id: string; order_number: string; value_seconds: number | null; at: string | null }
/** The orders behind a report, one row per (section, order), enriched from the caller's own scoped view (so masks apply). */
export function orderRows(def: FamilyDef, list: OrderListRow[], info: Map<string, Record<string, unknown>>) {
  const kind = new Map(def.orders.map((x) => [x.section, x.value] as const));
  return list.map((r) => { const i = info.get(r.order_id) ?? {}; const k = kind.get(r.section) ?? 'none';
    return { section: r.section, order_number: r.order_number, customer_name: i.customer_name ?? '', sales_representative_name: i.sales_representative_name ?? '', responsible_department_name: i.responsible_department_name ?? '', order_status: i.order_status ?? '',
      delivery_confirmation_status: i.delivery_confirmation_status ?? '', payment_status: i.payment_status ?? '', expected_collection_at: i.expected_collection_at ?? null, at: r.at, value: k === 'none' ? null : r.value_seconds, value_unit: k === 'duration' ? 'seconds' : k === 'amount' ? 'amount (order currency)' : '' }; });
}

import { MEASURES as SALES_MEASURES, type SalesPayload } from '../analytics/sales';
import type { RepCount } from '../analytics/stats';
import type { FinMoney } from '../analytics/finance';
/** Per-representative rows of the Sales report: one row per representative and measure, with the sample size behind every rate and mean. */
export function salesRepRows(def: FamilyDef, p: SalesPayload | null, period: PeriodInfo): SummaryRow[] {
  const { from, to } = periodText(period); const base = { report: def.title, period_from: from, period_to: to };
  if (!p) return [{ ...base, section: 'representatives', measure: 'Per-representative figures', value: null, unit: '', n: null, state: 'unavailable', note: 'could not be calculated' }];
  return p.rows.flatMap((row) => SALES_MEASURES.map((m): SummaryRow => { const v = m.value(row); return { ...base, section: `representative: ${row.name}`, measure: m.label, value: v, unit: m.kind === 'percent' ? 'percent' : m.kind === 'duration' ? 'seconds' : 'orders', n: m.sample(row), state: v === null ? 'na' : 'value', note: v === null ? 'nothing measured' : '' }; }));
}
export function deliveryRepRows(def: FamilyDef, reps: RepCount[] | null, period: PeriodInfo): SummaryRow[] {
  const { from, to } = periodText(period); const base = { report: def.title, period_from: from, period_to: to }; const L: Record<string, string> = { delivered: 'Delivered', verified: 'Delivered, verified', unverified: 'Delivered, unverified', late: 'Delivered late (history)', overdue: 'Overdue now (open work)' };
  if (!reps) return [{ ...base, section: 'representatives', measure: 'Deliveries by representative', value: null, unit: '', n: null, state: 'unavailable', note: 'could not be calculated' }];
  return [...reps].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)).map((x): SummaryRow => ({ ...base, section: `representative: ${x.name}`, measure: L[x.key] ?? x.key, value: x.n, unit: 'orders', n: x.n, state: 'value', note: '' }));
}
/** Money rows per currency (administrator/finance report only). Order value, confirmed receipts, balance and ledger are separate rows and are never added together. */
export function moneyRows(def: FamilyDef, m: FinMoney | null, period: PeriodInfo): SummaryRow[] {
  const { from, to } = periodText(period); const base = { report: def.title, period_from: from, period_to: to };
  if (!m || !m.order_value_visible) return [{ ...base, section: 'money', measure: 'Monetary totals', value: null, unit: '', n: null, state: 'unavailable', note: 'not available for this role or could not be calculated' }];
  if (m.currencies.length === 0) return [{ ...base, section: 'money', measure: 'Monetary totals', value: null, unit: '', n: 0, state: 'na', note: 'no amounts are recorded for the orders in this period; no totals are shown' }];
  const L: [keyof FinMoney['currencies'][number], string, string][] = [['order_value', 'Order value of orders delivered in the period', 'order amounts, orders with an amount only'], ['pending_value', 'Order value awaiting payment confirmation', 'order value, not an amount known to be collectible'],
    ['receipts', 'Confirmed receipts', 'in-force confirmation records with an amount'], ['balance', 'Outstanding balance after partial receipts', 'supported balances only'], ['ledger', 'Receipts ledger, net of reversals', 'recorded separately; never added to confirmed receipts']];
  return m.currencies.flatMap((c) => L.flatMap(([k, label, note]) => { const x = c[k] as { total: number | string | null; n: number } | null; if (!x) return []; if ((k === 'receipts' || k === 'balance' || k === 'ledger') && !m.receipts_visible) return []; return [{ ...base, section: `money (${c.currency})`, measure: label, value: x.total === null ? null : Math.round(Number(x.total) * 100) / 100, unit: c.currency, n: x.n, state: 'value' as const, note }]; }));
}

export interface FamilyPayloads { seg: SegmentsPayload; stats: StatsPayload | null; list: { rows: OrderListRow[] }; salesReps: SalesPayload | null; deliveryReps: RepCount[] | null; money: FinMoney | null }
/** Pure assembly of a family's two tables from the same payloads the pages use. */
export function assembleFamily(def: FamilyDef, p: FamilyPayloads, info: Map<string, Record<string, unknown>>, period: PeriodInfo) {
  const summary = [...summaryRows(def, p.seg, p.stats, period), ...(def.extras.includes('sales_reps') ? salesRepRows(def, p.salesReps, period) : []), ...(def.extras.includes('delivery_reps') ? deliveryRepRows(def, p.deliveryReps, period) : []), ...(def.extras.includes('money') ? moneyRows(def, p.money, period) : [])];
  return { summary, orders: orderRows(def, p.list.rows, info) };
}
