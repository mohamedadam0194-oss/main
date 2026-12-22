import { buildMetric, type SegmentsPayload, type MetricValue } from '../kpi/engine';
import { METRIC_BY_ID } from '../kpi/dictionary';
import { compareValues, type Change } from '../kpi/compare';
import { formatDuration } from '../format';

/** The twelve metrics of the advanced overview, in the order required by Part 14. Every value comes from the same segment payload as the Overview Dashboard cards. */
export interface AdvDef { id: string; label: string; unit: 'count' | 'percent' | 'duration'; metric: string; segment: string; drillNote: string; from: { kind: 'metric'; id: string } | { kind: 'count'; metric: string; segment: string } }
export const ADVANCED: AdvDef[] = [
  { id: 'received', label: 'Received', unit: 'count', metric: 'received', segment: 'orders', drillNote: 'Orders received in the period', from: { kind: 'metric', id: 'received' } },
  { id: 'delivered', label: 'Delivered', unit: 'count', metric: 'delivered', segment: 'orders', drillNote: 'Orders delivered in the period', from: { kind: 'metric', id: 'delivered' } },
  { id: 'pending', label: 'Pending', unit: 'count', metric: 'pending', segment: 'orders', drillNote: 'Open backlog at the end of the period', from: { kind: 'metric', id: 'pending' } },
  { id: 'verification_rate', label: 'Verification rate', unit: 'percent', metric: 'delivery_confirmation', segment: 'denominator', drillNote: 'Orders delivered in the period (verified ÷ delivered)', from: { kind: 'metric', id: 'delivery_confirmation' } },
  { id: 'pending_verifications', label: 'Pending verifications', unit: 'count', metric: 'delivery_confirmation', segment: 'pending_confirmation', drillNote: 'Delivered in the period, not yet verified', from: { kind: 'count', metric: 'delivery_confirmation', segment: 'pending_confirmation' } },
  { id: 'payment_rate', label: 'Payment confirmation rate', unit: 'percent', metric: 'payment_confirmation', segment: 'denominator', drillNote: 'Orders delivered in the period (confirmed ÷ delivered)', from: { kind: 'metric', id: 'payment_confirmation' } },
  { id: 'completed', label: 'Completed', unit: 'count', metric: 'completed', segment: 'orders', drillNote: 'Orders that completed in the period', from: { kind: 'metric', id: 'completed' } },
  { id: 'avg_cycle', label: 'Average cycle time', unit: 'duration', metric: 'avg_cycle', segment: 'valid_pairs', drillNote: 'Orders completed in the period (receipt → completion)', from: { kind: 'metric', id: 'avg_cycle' } },
  { id: 'avg_delivery', label: 'Average delivery time', unit: 'duration', metric: 'avg_delivery', segment: 'valid_pairs', drillNote: 'Orders delivered in the period (ready → delivered)', from: { kind: 'metric', id: 'avg_delivery' } },
  { id: 'on_time', label: 'On-time delivery rate', unit: 'percent', metric: 'on_time_delivery', segment: 'denominator', drillNote: 'Deliveries with an expected collection date', from: { kind: 'metric', id: 'on_time_delivery' } },
  { id: 'delayed', label: 'Delayed', unit: 'count', metric: 'delayed', segment: 'orders', drillNote: 'Open orders past their date or SLA target at the end of the period', from: { kind: 'metric', id: 'delayed' } },
  { id: 'avg_processing', label: 'Average processing time', unit: 'duration', metric: 'avg_processing', segment: 'valid_pairs', drillNote: 'Orders completed in the period (preparation start → ready)', from: { kind: 'metric', id: 'avg_processing' } },
];

/** Shown with every comparison so nobody reads a drop in delays as bad, or a drop in deliveries as good. */
export const DIRECTION_LABEL: Record<string, string> = { higher: 'Higher is better', lower: 'Lower is better', neutral: 'No good or bad direction' };

export interface AdvRow {
  id: string; label: string; unit: AdvDef['unit']; direction: 'higher' | 'lower' | 'neutral'; state: MetricValue['state']; reason: string | null; display: string; value: number | null;
  previousDisplay: string | null; previousState: MetricValue['state'] | null; change: Change | null; absText: string; pctText: string; verdictText: string; notes: string[]; contributing: number | null; drill: { metric: string; segment: string; note: string };
}
const fmt = (unit: AdvDef['unit'], v: number | null, state: MetricValue['state']): string => state === 'unavailable' ? 'Unavailable' : v === null ? 'N/A' : unit === 'percent' ? `${v.toFixed(1)}%` : unit === 'duration' ? formatDuration(v) : v.toLocaleString('en-US');
function signed(unit: AdvDef['unit'], d: number): string {
  const sign = d > 0 ? '+' : d < 0 ? '−' : ''; const a = Math.abs(d);
  return unit === 'percent' ? `${sign}${a.toFixed(1)} pp` : unit === 'duration' ? `${sign}${formatDuration(a) === '—' ? '0m' : formatDuration(a)}` : `${sign}${a.toLocaleString('en-US')}`;
}
function toMetric(def: AdvDef, p: SegmentsPayload | null): MetricValue {
  if (def.from.kind === 'metric') return buildMetric(METRIC_BY_ID.get(def.from.id)!, p);
  const base = buildMetric(METRIC_BY_ID.get('received')!, p); const { metric, segment } = def.from;
  if (!p) return { ...base, id: def.id, label: def.label, direction: 'lower' };
  const n = p.segments.find((x) => x.metric === metric && x.segment === segment)?.n ?? 0;
  return { ...base, id: def.id, label: def.label, direction: 'lower', state: 'value', value: n, contributing: n, notes: [], excluded: [], parts: [], drill: [] };
}
export function buildAdvanced(a: SegmentsPayload | null, b: SegmentsPayload | null): AdvRow[] {
  return ADVANCED.map((def) => {
    const cur = toMetric(def, a), prev = b ? toMetric(def, b) : null;
    const direction = cur.direction as AdvRow['direction']; const change = prev ? compareValues(cur, prev) : null;
    const comparable = !!change && change.verdict !== 'na';
    const absText = change === null ? '' : comparable ? signed(def.unit, change.abs ?? 0) : 'Not comparable';
    const pctText = change === null ? '' : !comparable ? '' : change.pctState === 'value' ? `${(change.pct ?? 0) > 0 ? '+' : (change.pct ?? 0) < 0 ? '−' : ''}${Math.abs(change.pct ?? 0).toFixed(1)}%` : change.pctState === 'zero_base' ? 'n/a (previous was 0)' : 'n/a';
    const verdictText = change === null ? '' : change.verdict === 'favorable' ? 'Better' : change.verdict === 'unfavorable' ? 'Worse' : change.verdict === 'neutral' ? 'Neutral' : change.verdict === 'unchanged' ? 'No change' : 'Not comparable';
    return { id: def.id, label: def.label, unit: def.unit, direction, state: cur.state, reason: cur.reasonText, display: fmt(def.unit, cur.value, cur.state), value: cur.value, previousDisplay: prev ? fmt(def.unit, prev.value, prev.state) : null, previousState: prev?.state ?? null,
      change, absText, pctText, verdictText, notes: cur.notes, contributing: cur.contributing, drill: { metric: def.metric, segment: def.segment, note: def.drillNote } };
  });
}
