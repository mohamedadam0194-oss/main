import { METRICS, type MetricDef, type Direction, type Unit } from './dictionary';

export interface SegmentRow { metric: string; segment: string; n: number; measured: number; avg_seconds: number | null; sum_seconds: number | null }
export interface SegmentsPayload { segments: SegmentRow[]; sla_configured: boolean; mode: string; from: string; to: string }

export type ValueState = 'value' | 'na' | 'unavailable';
export interface Part { key: string; label: string; n: number | null; state: ValueState }
export interface MetricValue {
  id: string; label: string; unit: Unit; direction: Direction; state: ValueState; value: number | null; reason: string | null; reasonText: string | null;
  contributing: number | null; numerator: number | null; denominator: number | null; excluded: { key: string; label: string; n: number }[]; parts: Part[]; notes: string[]; drill: { segment: string; label: string; n: number }[];
}
/** More invalid than valid pairs: the mean would describe the exceptions, so it is reported as N/A (unreliable). */
export const UNRELIABLE_INVALID_SHARE = 0.5;

const REASONS: Record<string, string> = {
  zero_denominator: 'N/A — there is nothing to divide by (no orders in the population)', no_valid_pairs: 'N/A — no order has both timestamps in a valid order',
  insufficient_evidence: 'N/A — no completed order has every bounding event', unreliable: 'N/A — more than half of the pairs are invalid, so the average would be unreliable', missing_data: 'Unavailable — the data could not be read',
};
const seg = (rows: SegmentRow[], metric: string, key: string) => rows.find((r) => r.metric === metric && r.segment === key);

/** Turns the segment counts of one period into metric values. Distinguishes zero (a real 0), N/A (cannot be calculated) and unavailable (configuration or data missing). */
export function buildMetrics(p: SegmentsPayload | null): MetricValue[] {
  return METRICS.map((def) => buildMetric(def, p));
}
export function buildMetric(def: MetricDef, p: SegmentsPayload | null): MetricValue {
  const base: MetricValue = { id: def.id, label: def.label, unit: def.unit, direction: def.direction, state: 'value', value: null, reason: null, reasonText: null, contributing: null, numerator: null, denominator: null, excluded: [], parts: [], notes: [], drill: [] };
  if (!p) return { ...base, state: 'unavailable', reason: 'missing_data', reasonText: REASONS.missing_data };
  const rows = p.segments; const n = (k: string) => seg(rows, def.id, k)?.n ?? 0;
  base.drill = def.segments.map((s) => ({ segment: s.key, label: s.label, n: n(s.key) }));
  base.excluded = def.segments.filter((s) => s.role === 'excluded').map((s) => ({ key: s.key, label: s.label, n: n(s.key) })).filter((x) => x.n > 0);
  const na = (reason: string): MetricValue => ({ ...base, state: 'na', value: null, reason, reasonText: REASONS[reason] });
  if (def.kind === 'count') {
    const v = n(def.valueSegment!); base.value = v; base.contributing = v;
    base.parts = def.segments.filter((s) => s.role === 'part').map((s) => ({ key: s.key, label: s.label, n: s.key === 'sla_breach' && !p.sla_configured ? null : n(s.key), state: s.key === 'sla_breach' && !p.sla_configured ? 'unavailable' as const : 'value' as const }));
    if (def.id === 'delayed' && !p.sla_configured) base.notes.push('No SLA targets are configured: only the expected-collection-date test is applied, so this count may be understated.');
    if (def.id === 'completed_late' && !p.sla_configured) base.notes.push('No SLA targets are configured: only the expected-collection-date test is applied.');
    if (def.id === 'received') { const c = n('cancelled'); if (c > 0) base.notes.push(`${c} cancelled order(s) included at your request.`); }
    return base;
  }
  if (def.kind === 'ratio') {
    const num = n(def.numSegment!), den = n(def.denSegment!); base.numerator = num; base.denominator = den; base.contributing = den;
    if (den === 0) return { ...na('zero_denominator'), numerator: num, denominator: den, contributing: den };
    base.value = (num / den) * 100;
    if (def.id === 'on_time_delivery') { const e = n('excluded_no_deadline'); if (e > 0) base.notes.push(`${e} deliver${e === 1 ? 'y' : 'ies'} without an expected collection date left out of both sides.`); }
    return base;
  }
  const valid = seg(rows, def.id, def.validSegment!); const vn = valid?.measured ?? 0; const bad = def.segments.filter((s) => s.role === 'excluded').reduce((a, s) => a + n(s.key), 0);
  base.contributing = vn;
  if (vn === 0) return { ...na(def.id === 'avg_processing' || def.id === 'avg_waiting' ? 'insufficient_evidence' : 'no_valid_pairs'), contributing: 0 };
  const invalid = n('invalid_pairs') + n('insufficient_evidence');
  if (invalid > 0 && invalid / (invalid + vn) > UNRELIABLE_INVALID_SHARE) return { ...na('unreliable'), contributing: vn };
  base.value = valid!.avg_seconds; if (bad > 0) base.notes.push(`${bad} order(s) left out (missing or invalid timestamps) — see the excluded lists.`);
  return base;
}
