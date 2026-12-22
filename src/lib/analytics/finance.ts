import { buildMetric, type SegmentsPayload } from '../kpi/engine';
import { METRIC_BY_ID } from '../kpi/dictionary';
import { segN, summarise, binViews, type StatsPayload, type DurationSummary, type HistPayload, type BinView } from './stats';

/** Age bins of pending payment confirmations, in seconds: < 1 day, 1–3, 3–7, 7–14, 14–30, 30+ days. */
export const AGE_EDGES = [0, 86400, 259200, 604800, 1209600, 2592000];
export const AGE_LABELS = ['< 1 day', '1–3 days', '3–7 days', '7–14 days', '14–30 days', '30+ days'];
export const FIN_STAT_SPECS = [{ key: 'pay', metric: 'avg_payment', segment: 'valid_pairs' }];
export const FIN_HIST_SPECS = [{ key: 'age', metric: 'fin_pending', segment: 'orders' }];

export interface Amt { total: number | string | null; n: number }
export interface FinCurrency { currency: string; order_value: Amt | null; pending_value: Amt | null; receipts: Amt | null; balance: (Amt & { overpaid: number }) | null; ledger: Amt | null }
export interface FinMoney { order_value_visible: boolean; receipts_visible: boolean; payment_sla_configured?: boolean; currencies: FinCurrency[] }
export interface CollectionRow { kind: 'confirmed' | 'ledger'; bucket: string; currency: string | null; total: number | string | null; n_recorded: number; n_missing: number }
export interface CollectionsPayload { receipts_visible: boolean; axis: string[]; rows: CollectionRow[] }

export interface FinCard { id: string; label: string; display: string; sub: string | null; metric: string; segment: string; note: string; unavailable?: boolean }
export interface Coverage {
  valueRecorded: number; valueMissing: number; receiptRecorded: number; receiptMissing: number; mismatch: number; variance: number; pendingTotal: number; balanceRecorded: number; balanceMissing: number; balanceUnsupported: number; overpaid: number; withTarget: number;
}
export interface FinanceModel {
  cards: FinCard[]; pay: DurationSummary; status: { id: string; label: string; n: number; metric: string; segment: string }[]; ageBins: BinView[]; coverage: Coverage; slaConfigured: boolean | null; verification: { pending: number; confirmed: number };
  money: FinMoney | null; failed: boolean;
}
export function buildFinance(seg: SegmentsPayload | null, st: StatsPayload | null, hist: HistPayload | null, money: FinMoney | null): FinanceModel {
  const n = (m: string, s: string) => segN(seg, m, s); const z = (m: string, s: string) => n(m, s) ?? 0; const cnt = (v: number | null) => (v === null ? 'Unavailable' : v.toLocaleString('en-US'));
  const rate = seg ? buildMetric(METRIC_BY_ID.get('payment_confirmation')!, seg) : null;
  const pay = summarise('Delivery → payment confirmation', st?.pay, 'avg_payment', 'valid_pairs', [{ label: 'confirmed before delivery', n: z('avg_payment', 'invalid_pairs'), metric: 'avg_payment', segment: 'invalid_pairs' }, { label: 'no delivery recorded', n: z('avg_payment', 'missing'), metric: 'avg_payment', segment: 'missing' }]);
  const slaConfigured = money?.payment_sla_configured ?? null; const withTarget = z('fin_pending', 'with_target'); const pending = z('fin_pending', 'orders');
  const overdueCard: FinCard = slaConfigured === false || (slaConfigured === null && withTarget === 0 && seg !== null && !seg.sla_configured)
    ? { id: 'overdue', label: 'Overdue payment confirmations', display: 'Unavailable', sub: 'no SLA target for delivery → payment', metric: 'fin_pending', segment: 'overdue', note: 'Overdue means an open delivery → payment stage past its SLA target. Set a target in System settings to enable this figure; it is not shown as zero.', unavailable: true }
    : { id: 'overdue', label: 'Overdue payment confirmations', display: cnt(n('fin_pending', 'overdue')), sub: `${withTarget} of ${pending} pending orders have a target${z('fin_pending', 'approaching') ? ` · ${z('fin_pending', 'approaching')} approaching` : ''}`, metric: 'fin_pending', segment: 'overdue', note: 'Delivered orders awaiting payment confirmation past the SLA target that applied when they were delivered. Orders delivered before a target existed are not classified.' };
  return {
    cards: [
      { id: 'confirmed', label: 'Payment confirmed', display: cnt(n('payment_confirmation', 'numerator')), sub: 'delivered in the period', metric: 'payment_confirmation', segment: 'numerator', note: 'Orders delivered in the period whose payment Finance has confirmed (as of the end of the period).' },
      { id: 'pending', label: 'Payment pending', display: cnt(n('payment_confirmation', 'pending_payment')), sub: 'delivered in the period', metric: 'payment_confirmation', segment: 'pending_payment', note: 'Orders delivered in the period still awaiting payment confirmation.' },
      { id: 'rate', label: 'Confirmation rate', display: rate === null || rate.value === null ? 'N/A' : `${rate.value.toFixed(1)}%`, sub: rate && rate.denominator ? `${rate.numerator} of ${rate.denominator}` : null, metric: 'payment_confirmation', segment: 'denominator', note: 'Confirmed ÷ delivered, orders delivered in the period.' },
      { id: 'time', label: 'Average delivery → confirmation', display: pay.avg, sub: pay.n ? `n=${pay.n}` : null, metric: 'avg_payment', segment: 'valid_pairs', note: 'Mean time from delivery to payment confirmation, payments confirmed in the period (valid pairs only).' },
      { id: 'in_period', label: 'Confirmed in the period', display: cnt(n('fin_confirmed', 'orders')), sub: z('fin_confirmed', 'verification_pending') ? `${z('fin_confirmed', 'verification_pending')} not yet verified` : null, metric: 'fin_confirmed', segment: 'orders', note: 'Payments confirmed in the period, whenever the order was delivered. Payment is independent of internal verification.' },
      { id: 'backlog', label: 'Awaiting confirmation now', display: cnt(n('fin_pending', 'orders')), sub: `${z('fin_pending', 'verification_pending')} unverified · ${z('fin_pending', 'verification_confirmed')} verified`, metric: 'fin_pending', segment: 'orders', note: 'All delivered orders still awaiting payment confirmation at the end of the period (any delivery date).' },
      overdueCard,
    ],
    pay, status: [{ id: 'confirmed', label: 'Payment confirmed', n: z('fin_status', 'confirmed'), metric: 'fin_status', segment: 'confirmed' }, { id: 'pending_verified', label: 'Pending, delivery verified', n: z('fin_status', 'pending_verified'), metric: 'fin_status', segment: 'pending_verified' },
      { id: 'pending_unverified', label: 'Pending, not yet verified', n: z('fin_status', 'pending_unverified'), metric: 'fin_status', segment: 'pending_unverified' }, { id: 'reversed', label: 'Pending after a reversal', n: z('fin_status', 'reversed'), metric: 'fin_status', segment: 'reversed' }],
    ageBins: binViews(hist?.age).map((b, i) => ({ ...b, label: AGE_LABELS[i] ?? b.label })), slaConfigured, verification: { pending: z('fin_pending', 'verification_pending'), confirmed: z('fin_pending', 'verification_confirmed') },
    coverage: { valueRecorded: z('fin_value', 'recorded'), valueMissing: z('fin_value', 'missing'), receiptRecorded: z('fin_receipt', 'recorded'), receiptMissing: z('fin_receipt', 'missing'), mismatch: z('fin_receipt', 'currency_mismatch'), variance: z('fin_receipt', 'variance'), pendingTotal: pending,
      balanceRecorded: z('fin_balance', 'recorded'), balanceMissing: z('fin_balance', 'missing'), balanceUnsupported: z('fin_balance', 'unsupported'), overpaid: z('fin_balance', 'overpaid'), withTarget },
    money, failed: seg === null,
  };
}
/** Points for the collections chart: one value per bucket of the axis for one currency and kind. A bucket without receipts is a real 0; confirmations without an amount are reported separately. */
export function collectionPoints(p: CollectionsPayload | null, kind: 'confirmed' | 'ledger', ccy: string | null): { bucket: string; total: number; n: number; missing: number }[] {
  if (!p) return []; return p.axis.map((bucket) => { const rows = p.rows.filter((r) => r.kind === kind && r.bucket === bucket && (r.currency === ccy)); const miss = kind === 'confirmed' ? p.rows.filter((r) => r.kind === 'confirmed' && r.bucket === bucket).reduce((a, r) => a + r.n_missing, 0) : 0;
    return { bucket, total: rows.reduce((a, r) => a + Number(r.total ?? 0), 0), n: rows.reduce((a, r) => a + r.n_recorded, 0), missing: miss }; });
}
/** The currency to chart: the requested one if it has data, else the one with the largest confirmed receipts. */
export function pickCurrency(p: CollectionsPayload | null, money: FinMoney | null, want: string | undefined): { current: string | null; options: string[] } {
  const set = new Set<string>(); for (const r of p?.rows ?? []) if (r.currency) set.add(r.currency); for (const c of money?.currencies ?? []) if (c.receipts || c.ledger) set.add(c.currency);
  const options = [...set].sort(); if (want && set.has(want)) return { current: want, options };
  const tot = (c: string) => (p?.rows ?? []).filter((r) => r.kind === 'confirmed' && r.currency === c).reduce((a, r) => a + Number(r.total ?? 0), 0); return { current: options.length ? options.reduce((a, b) => (tot(b) > tot(a) ? b : a)) : null, options };
}
