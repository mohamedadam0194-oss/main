import type { Direction } from '../kpi/dictionary';

/** The 12 overview cards. `metric`/`segment` name the set of orders behind the number (the same set the drill-down lists). */
export interface CardDef { id: string; label: string; kind: 'count' | 'rate'; metric: string; segment: string; rateOf?: 'delivery_completion' | 'payment_confirmation'; direction: Direction; help: string }
export const CARDS: CardDef[] = [
  { id: 'received', label: 'Received', kind: 'count', metric: 'received', segment: 'orders', direction: 'neutral', help: 'Orders received in the period (business receipt date), excluding orders cancelled by the end of the period.' },
  { id: 'delivered', label: 'Delivered', kind: 'count', metric: 'delivered', segment: 'orders', direction: 'higher', help: 'Orders whose actual delivery happened in the period. Counted by delivery date, whenever the order was received.' },
  { id: 'pending', label: 'Pending', kind: 'count', metric: 'pending', segment: 'orders', direction: 'lower', help: 'Open backlog at the end of the period: received before then, not cancelled, not yet delivered, verified and paid. Includes orders from earlier periods.' },
  { id: 'awaiting_verification', label: 'Delivered, awaiting verification', kind: 'count', metric: 'delivery_confirmation', segment: 'pending_confirmation', direction: 'lower', help: 'Orders delivered in the period that Sales Operations has not yet verified.' },
  { id: 'verified', label: 'Delivered, verified', kind: 'count', metric: 'delivery_confirmation', segment: 'numerator', direction: 'higher', help: 'Orders delivered in the period whose delivery has been verified internally.' },
  { id: 'payment_confirmed', label: 'Payment confirmed', kind: 'count', metric: 'payment_confirmation', segment: 'numerator', direction: 'higher', help: 'Orders delivered in the period whose payment Finance has confirmed.' },
  { id: 'payment_pending', label: 'Payment pending', kind: 'count', metric: 'payment_confirmation', segment: 'pending_payment', direction: 'lower', help: 'Orders delivered in the period still awaiting Finance’s payment confirmation.' },
  { id: 'completed', label: 'Fully completed', kind: 'count', metric: 'completed', segment: 'orders', direction: 'higher', help: 'Orders that became complete (delivered, verified and paid) in the period — completion time is the latest of the three.' },
  { id: 'cancelled', label: 'Cancelled', kind: 'count', metric: 'cancelled', segment: 'orders', direction: 'lower', help: 'Orders cancelled in the period (by cancellation time). A cancellation that was later undone is not counted.' },
  { id: 'delayed', label: 'Delayed', kind: 'count', metric: 'delayed', segment: 'orders', direction: 'lower', help: 'Open orders at the end of the period past their expected collection date with nothing delivered, or with an open SLA stage over target.' },
  { id: 'delivery_rate', label: 'Overall delivery rate', kind: 'rate', metric: 'delivery_completion', segment: 'denominator', rateOf: 'delivery_completion', direction: 'higher', help: 'Of the orders received in the period, the share delivered by the end of it. Same orders on both sides.' },
  { id: 'payment_rate', label: 'Payment confirmation rate', kind: 'rate', metric: 'payment_confirmation', segment: 'denominator', rateOf: 'payment_confirmation', direction: 'higher', help: 'Of the orders delivered in the period, the share whose payment is confirmed.' },
];

/** Operational overview: a snapshot at the end of the period. Lists deliberately overlap (documented in docs/analysis/08-overview-dashboard.md). */
export interface OpsDef { id: string; label: string; segment: string; help: string }
export const OPS: OpsDef[] = [
  { id: 'in_warehouse', label: 'In warehouse', segment: 'in_warehouse', help: 'Received by the warehouse and not yet ready for collection.' },
  { id: 'ready', label: 'Ready for collection', segment: 'ready_for_collection', help: 'Ready and not yet delivered. Includes orders handed to the customer whose delivery is not recorded yet.' },
  { id: 'waiting', label: 'Waiting for customer collection', segment: 'waiting_collection', help: 'Ready, not handed over to the customer, not delivered. A subset of “Ready for collection”.' },
  { id: 'unverified', label: 'Delivered, unverified', segment: 'delivered_unverified', help: 'Delivered, not yet verified by Sales Operations (any delivery date).' },
  { id: 'awaiting_payment', label: 'Delivered, awaiting payment', segment: 'delivered_awaiting_payment', help: 'Delivered, payment not yet confirmed (any delivery date). May also appear in “Delivered, unverified”.' },
  { id: 'approaching', label: 'Approaching SLA breach', segment: 'approaching_sla', help: 'Open SLA stage inside its warning window. Needs SLA targets and a warning window in System settings.' },
];

export const OVERLAP_NOTES = [
  'Ready for collection includes Waiting for customer collection (waiting is the part not yet handed to the customer).',
  'An order delivered but neither verified nor paid appears in both “Delivered, unverified” and “Delivered, awaiting payment”.',
  'Approaching SLA breach and Delayed by department can include the same order only when it has one stage near its limit and another already over it; an order already past its date is counted as delayed.',
  'Operational lists show the position at the end of the selected period (the current position when the period includes today). Cards that count events in the period (Delivered, Completed, Cancelled) are different measures and are not expected to equal these lists.',
];

export const GRAINS = ['day', 'week', 'month'] as const;
export type Grain = (typeof GRAINS)[number];
export const GRAIN_LABELS: Record<Grain, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' };
/** Default chart grain: days for up to ~6 weeks, weeks up to ~6 months, otherwise months. Always changeable by the user. */
export function defaultGrain(from: Date, to: Date): Grain { const days = (to.getTime() - from.getTime()) / 86400000; return days <= 45 ? 'day' : days <= 190 ? 'week' : 'month'; }

export const KNOWN_DRILL: Record<string, string> = {
  'received|orders': 'Received orders', 'delivered|orders': 'Delivered orders', 'pending|orders': 'Pending orders', 'completed|orders': 'Completed orders', 'cancelled|orders': 'Cancelled orders', 'delayed|orders': 'Delayed orders',
  'delivery_confirmation|pending_confirmation': 'Delivered, awaiting verification', 'delivery_confirmation|numerator': 'Delivered, verified', 'delivery_confirmation|denominator': 'Delivered orders',
  'payment_confirmation|numerator': 'Payment confirmed', 'payment_confirmation|pending_payment': 'Payment pending', 'payment_confirmation|denominator': 'Delivered orders (payment population)',
  'delivery_completion|denominator': 'Received orders (cohort)', 'delivery_completion|numerator': 'Delivered orders (cohort)', 'delivery_completion|not_delivered': 'Received, not yet delivered',
  'on_time_delivery|numerator': 'Delivered on time', 'on_time_delivery|late': 'Delivered late', 'on_time_delivery|denominator': 'Deliveries with a deadline', 'on_time_delivery|excluded_no_deadline': 'Deliveries without a deadline',
  'payment_events|confirmed': 'Payments confirmed in the period', 'verification_events|confirmed': 'Deliveries verified in the period',
  'trend_delivery_rate|numerator': 'Cohort delivered', 'trend_delivery_rate|denominator': 'Cohort received', 'trend_payment_rate|numerator': 'Cohort payment confirmed', 'trend_payment_rate|denominator': 'Cohort delivered',
  'delayed|past_deadline': 'Overdue now: open past the expected collection date', 'delayed|sla_breach': 'Delayed: SLA breached',
  'wh_received|orders': 'Received by the warehouse', 'wh_ready|orders': 'Ready for collection in the period', 'wh_completion|denominator': 'Received by the warehouse (cohort)', 'wh_completion|numerator': 'Received and ready by period end',
  'wh_open|awaiting_receipt': 'Awaiting warehouse receipt', 'wh_open|awaiting_start': 'Pending preparation', 'wh_open|preparing': 'Preparing', 'wh_open|awaiting_collection': 'Ready for collection (awaiting delivery)',
  'wh_delayed|orders': 'Delayed in the warehouse', 'wh_receipt|valid_pairs': 'Registration → warehouse receipt (valid pairs)', 'wh_receipt|invalid_pairs': 'Receipt recorded before registration', 'wh_receipt|missing': 'No registration recorded',
  'wh_wait|valid_pairs': 'Wait before preparation (valid pairs)', 'wh_wait|invalid_pairs': 'Start recorded before receipt', 'wh_wait|missing': 'Started without a warehouse receipt',
  'avg_preparation|valid_pairs': 'Preparation time (valid pairs)', 'avg_preparation|invalid_pairs': 'Ready recorded before start', 'avg_preparation|missing': 'Ready without a preparation start',
  'avg_delivery|valid_pairs': 'Ready → delivered (valid pairs)', 'avg_delivery|invalid_pairs': 'Delivered before ready', 'avg_delivery|missing': 'Delivered without a ready time',
  'avg_verification|valid_pairs': 'Delivered → verified (valid pairs)', 'avg_verification|invalid_pairs': 'Verified before delivery', 'avg_verification|missing': 'Verified without a delivery',
  'fin_status|confirmed': 'Delivered, payment confirmed', 'fin_status|pending_verified': 'Delivered, payment pending, delivery verified', 'fin_status|pending_unverified': 'Delivered, payment pending, not yet verified', 'fin_status|reversed': 'Delivered, payment pending after a reversal',
  'fin_confirmed|orders': 'Payments confirmed in the period', 'fin_confirmed|verification_pending': 'Payments confirmed, delivery not yet verified', 'fin_confirmed|verification_confirmed': 'Payments confirmed, delivery verified',
  'fin_pending|orders': 'Delivered, awaiting payment confirmation', 'fin_pending|verification_pending': 'Awaiting payment, delivery not yet verified', 'fin_pending|verification_confirmed': 'Awaiting payment, delivery verified', 'fin_pending|with_target': 'Awaiting payment, with an SLA target', 'fin_pending|approaching': 'Awaiting payment, approaching the SLA target', 'fin_pending|overdue': 'Overdue payment confirmations (past the SLA target)',
  'fin_value|recorded': 'Delivered orders with an order amount', 'fin_value|missing': 'Delivered orders with no order amount', 'fin_receipt|recorded': 'Confirmed receipts with a recorded amount', 'fin_receipt|missing': 'Confirmed payments with no amount recorded', 'fin_receipt|currency_mismatch': 'Receipt currency differs from the order currency', 'fin_receipt|variance': 'Receipt differs from the order value (not treated as a balance)',
  'fin_balance|recorded': 'Outstanding balance (order value less recorded receipts)', 'fin_balance|missing': 'Awaiting payment, no order amount', 'fin_balance|unsupported': 'Balance not supported (ledger in another currency)', 'fin_balance|overpaid': 'Receipts exceed the order value', 'fin_ledger|orders': 'Orders with ledger receipts in the period',
  'ee_cohort|orders': 'Matched cohort: completed with every step recorded', 'ee_cohort|excluded': 'Completed, but a step is missing or out of order', 'ee_cohort|s1': 'Matched cohort: receipt → start', 'ee_cohort|s2': 'Matched cohort: start → ready', 'ee_cohort|s3': 'Matched cohort: ready → delivered',
  'ee_cohort|s4': 'Matched cohort: delivery → verification', 'ee_cohort|s5': 'Matched cohort: delivery → payment', 'ee_cohort|post': 'Matched cohort: delivery → completion', 'ee_cohort|post_ver': 'Verification finished last', 'ee_cohort|post_pay': 'Payment finished last', 'ee_cohort|post_tie': 'Both confirmations at the same time', 'ee_cohort|cycle': 'Matched cohort: whole cycle',
  'ee_open|s1': 'Waiting for preparation to start', 'ee_open|s2': 'Being prepared', 'ee_open|s3': 'Ready, waiting for delivery', 'ee_open|s4': 'Delivered, waiting for verification', 'ee_open|s5': 'Delivered, waiting for payment confirmation',
  'ee_delayed|s1': 'Past target: waiting for preparation to start', 'ee_delayed|s2': 'Past target: being prepared', 'ee_delayed|s3': 'Past target: ready, waiting for delivery', 'ee_delayed|s4': 'Past target: waiting for verification', 'ee_delayed|s5': 'Past target: waiting for payment confirmation',
  'ee_within|s1': 'Receipt → start, within target', 'ee_within|s2': 'Start → ready, within target', 'ee_within|s3': 'Ready → delivered, within target', 'ee_within|s4': 'Delivery → verification, within target', 'ee_within|s5': 'Delivery → payment, within target',
  'ee_outside|s1': 'Receipt → start, outside target', 'ee_outside|s2': 'Start → ready, outside target', 'ee_outside|s3': 'Ready → delivered, outside target', 'ee_outside|s4': 'Delivery → verification, outside target', 'ee_outside|s5': 'Delivery → payment, outside target',
  'bn_delayed|orders': 'Delayed orders', 'bn_onset|orders': 'Went past the expected date in the period', 'bn_repeat|repeat': 'Repeated delays (two or more episodes)', 'bn_repeat|episodes_2': 'Delayed in two episodes', 'bn_repeat|episodes_3plus': 'Delayed in three or more episodes',
  'submitted|orders': 'Submitted orders', 'order_value|recorded': 'Orders with a recorded amount', 'order_value|missing': 'Orders with no amount recorded', 'sub_to_wh|valid_pairs': 'Submission → warehouse receipt (valid pairs)', 'sub_to_wh|invalid_pairs': 'Warehouse receipt before submission',
};
const OPS_STAGE: Record<string, string> = { awaiting_receipt: 'awaiting warehouse receipt', awaiting_start: 'pending preparation', preparing: 'preparing', awaiting_collection: 'ready for collection' };
export function drillLabel(metric: string, segment: string, deptNames?: Record<string, string>): string {
  const k = `${metric}|${segment}`; if (KNOWN_DRILL[k]) return KNOWN_DRILL[k];
  if (metric === 'ops') { const o = OPS.find((x) => x.segment === segment); if (o) return o.label; if (segment.startsWith('delayed_dept:')) { const c = segment.slice(13); return `Delayed — ${deptNames?.[c] ?? (c === 'unassigned' ? 'Unassigned' : c)}`; } }
  if (metric === 'bn_delayed' || metric === 'bn_onset') { const st: Record<string, string> = { registration: 'before warehouse receipt', s1: 'waiting for preparation to start', s2: 'being prepared', s3: 'ready, waiting for delivery', s4: 'waiting for verification', s5: 'waiting for payment confirmation' }; const pre = metric === 'bn_delayed' ? 'Delayed' : 'Went past the expected date';
    if (segment.startsWith('stage:')) return `${pre} — ${st[segment.slice(6)] ?? segment.slice(6)}`; if (segment.startsWith('dept:')) return `${pre} — ${deptNames?.[segment.slice(5)] ?? segment.slice(5)}`;
    if (segment.startsWith('cell:')) { const [, d, s2] = segment.split(':'); return `${pre} — ${deptNames?.[d] ?? d}, ${st[s2] ?? s2}`; } }
  if (metric === 'bo_outlier') return `Unusually long open wait — ${({ s1: 'waiting for preparation to start', s2: 'being prepared', s3: 'ready, waiting for delivery', s4: 'waiting for verification', s5: 'waiting for payment confirmation' } as Record<string, string>)[segment] ?? segment}`;
  if (metric === 'bn_dur' && segment.startsWith('dur:')) { const [, s2, d] = segment.split(':'); return `Completed ${s2} durations — ${deptNames?.[d] ?? d}`; }
  if (metric === 'wh_delayed' && segment.startsWith('in:')) return `Delayed in the warehouse — ${OPS_STAGE[segment.slice(3)] ?? segment.slice(3)}`;
  return `${metric} / ${segment}`;
}
