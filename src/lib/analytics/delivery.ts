import { buildMetric, type SegmentsPayload } from '../kpi/engine';
import { METRIC_BY_ID } from '../kpi/dictionary';
import { segN, summarise, binViews, pctOf, type StatsPayload, type DurationSummary, type HistPayload, type BinView, type RepCount } from './stats';

export const DEL_STAT_SPECS = [
  { key: 'deliv', metric: 'avg_delivery', segment: 'valid_pairs' }, { key: 'verif', metric: 'avg_verification', segment: 'valid_pairs' },
  { key: 'late', metric: 'on_time_delivery', segment: 'late' }, { key: 'overdue', metric: 'delayed', segment: 'past_deadline' },
];
export const REP_SPECS = [{ key: 'delivered', metric: 'delivered', segment: 'orders' }, { key: 'verified', metric: 'delivery_confirmation', segment: 'numerator' }, { key: 'unverified', metric: 'delivery_confirmation', segment: 'pending_confirmation' },
  { key: 'late', metric: 'on_time_delivery', segment: 'late' }, { key: 'overdue', metric: 'delayed', segment: 'past_deadline' }];

export interface DelCard { id: string; label: string; display: string; sub: string | null; metric: string; segment: string; note: string }
export interface RepDelivery { rep_id: string | null; name: string; delivered: number; verified: number; unverified: number; late: number; overdue: number }
export interface DeliveryModel {
  cards: DelCard[]; deliveryTime: DurationSummary; verificationTime: DurationSummary; lateTime: DurationSummary; overdueTime: DurationSummary;
  cohort: { delivered: number; pending: number }; verification: { verified: number; unverified: number }; reps: RepDelivery[]; lateBins: BinView[]; overdueBins: BinView[]; failed: boolean;
}
const ex = (p: SegmentsPayload | null, metric: string, segs: [string, string][]) => segs.map(([segment, label]) => ({ label, n: segN(p, metric, segment) ?? 0, metric, segment }));

export function buildDelivery(seg: SegmentsPayload | null, st: StatsPayload | null, hist: HistPayload | null, reps: RepCount[] | null): DeliveryModel {
  const total = segN(seg, 'delivered', 'orders'); const ver = segN(seg, 'delivery_confirmation', 'numerator'), unv = segN(seg, 'delivery_confirmation', 'pending_confirmation');
  const vr = seg ? buildMetric(METRIC_BY_ID.get('delivery_confirmation')!, seg) : null; const ot = seg ? buildMetric(METRIC_BY_ID.get('on_time_delivery')!, seg) : null;
  const deliveryTime = summarise('Ready → delivered', st?.deliv, 'avg_delivery', 'valid_pairs', ex(seg, 'avg_delivery', [['invalid_pairs', 'delivered before ready'], ['missing', 'no ready time recorded']]));
  const verificationTime = summarise('Delivered → verified', st?.verif, 'avg_verification', 'valid_pairs', ex(seg, 'avg_verification', [['invalid_pairs', 'verified before delivery'], ['missing', 'no delivery recorded']]));
  const lateTime = summarise('How late, delivered after the expected date', st?.late, 'on_time_delivery', 'late', []); const overdueTime = summarise('How overdue, still open past the expected date', st?.overdue, 'delayed', 'past_deadline', []);
  const late = segN(seg, 'on_time_delivery', 'late'), overdue = segN(seg, 'delayed', 'past_deadline'); const noDl = segN(seg, 'on_time_delivery', 'excluded_no_deadline') ?? 0;
  const repMap = new Map<string, RepDelivery>(); for (const r of reps ?? []) { const k = r.rep_id ?? 'none'; const x = repMap.get(k) ?? { rep_id: r.rep_id, name: r.name, delivered: 0, verified: 0, unverified: 0, late: 0, overdue: 0 }; (x as unknown as Record<string, number>)[r.key] = r.n; repMap.set(k, x); }
  const card = (id: string, label: string, display: string, sub: string | null, metric: string, segment: string, note: string): DelCard => ({ id, label, display, sub, metric, segment, note });
  const cnt = (n: number | null) => (n === null ? 'Unavailable' : n.toLocaleString('en-US'));
  return {
    cards: [
      card('total', 'Delivered', cnt(total), null, 'delivered', 'orders', 'Orders delivered in the period (by delivery date).'),
      card('verified', 'Delivered, verified', cnt(ver), null, 'delivery_confirmation', 'numerator', 'Delivered in the period and verified by Sales Operations.'),
      card('unverified', 'Delivered, unverified', cnt(unv), null, 'delivery_confirmation', 'pending_confirmation', 'Delivered in the period, verification still pending.'),
      card('vrate', 'Verification rate', vr?.value === null || vr === null ? 'N/A' : `${vr.value!.toFixed(1)}%`, vr && vr.denominator ? `${vr.numerator} of ${vr.denominator}` : null, 'delivery_confirmation', 'denominator', 'Verified ÷ delivered, orders delivered in the period.'),
      card('deliv', 'Average ready → delivery', deliveryTime.avg, deliveryTime.n ? `n=${deliveryTime.n}` : null, 'avg_delivery', 'valid_pairs', 'Mean time from ready for collection to delivery, orders delivered in the period.'),
      card('ontime', 'On-time delivery rate', ot === null || ot.value === null ? 'N/A' : `${ot.value.toFixed(1)}%`, ot && ot.denominator ? `${ot.numerator} of ${ot.denominator}${noDl ? ` · ${noDl} without a date left out` : ''}` : null, 'on_time_delivery', 'denominator', 'Deliveries on or before the expected collection date (deliveries without a date are left out).'),
      card('late', 'Delivered late (history)', cnt(late), null, 'on_time_delivery', 'late', 'Deliveries made in the period AFTER the expected date. Already delivered; this is history.'),
      card('overdue', 'Overdue now (open work)', cnt(overdue), null, 'delayed', 'past_deadline', 'Orders still not delivered past their expected date at the end of the period. This is current work, not history.'),
      card('verif', 'Average verification time', verificationTime.avg, verificationTime.n ? `n=${verificationTime.n}` : null, 'avg_verification', 'valid_pairs', 'Mean time from delivery to verification, orders verified in the period.'),
    ],
    deliveryTime, verificationTime, lateTime, overdueTime, cohort: { delivered: segN(seg, 'delivery_completion', 'numerator') ?? 0, pending: segN(seg, 'delivery_completion', 'not_delivered') ?? 0 },
    verification: { verified: ver ?? 0, unverified: unv ?? 0 }, reps: [...repMap.values()].sort((a, b) => b.delivered - a.delivered || a.name.localeCompare(b.name)), lateBins: binViews(hist?.late), overdueBins: binViews(hist?.over), failed: seg === null,
  };
}
export { pctOf };
