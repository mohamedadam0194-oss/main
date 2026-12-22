import { buildMetric, type SegmentsPayload } from '../kpi/engine';
import { METRIC_BY_ID } from '../kpi/dictionary';
import { compareValues, type Change } from '../kpi/compare';
import { CARDS, OPS, type Grain } from './config';

const n = (p: SegmentsPayload | null, m: string, s: string): number | null => (p ? (p.segments.find((x) => x.metric === m && x.segment === s)?.n ?? 0) : null);
const pct = (x: number) => `${x.toFixed(1)}%`;

export interface CardView { id: string; label: string; help: string; state: 'value' | 'na' | 'unavailable'; value: number | null; display: string; sub: string | null; metric: string; segment: string; extraLink: { label: string; metric: string; segment: string } | null; change: Change | null; previousDisplay: string | null; notes: string[]; direction: string }
export interface OpsView { id: string; label: string; help: string; segment: string; n: number | null }
export interface DeptDelay { code: string; name: string; n: number }
export interface Point { bucket: string; values: Record<string, number>; rate: number | null }
export interface RepRow { rep_id: string | null; name: string; received: number; delivered: number; completed: number; cohort: number; cohort_delivered: number }
export interface SeriesPayload { axes: Partial<Record<Grain, string[]>>; rows: { key: string; bucket: string; segment: string; n: number }[] }
export interface MoneyPayload { visible: boolean; receipts_visible?: boolean; currencies: { currency: string; confirmed_amount: number | string; confirmed_with_amount: number; pending_amount: number | string; pending_with_amount: number }[]; confirmed_without_amount?: number; pending_without_amount?: number }

function display(kind: 'count' | 'rate', v: number | null) { return v === null ? 'N/A' : kind === 'rate' ? pct(v) : v.toLocaleString('en-US'); }

export function buildCards(a: SegmentsPayload | null, b: SegmentsPayload | null): CardView[] {
  return CARDS.map((def) => {
    const mk = (p: SegmentsPayload | null) => {
      if (!p) return { state: 'unavailable' as const, value: null as number | null, num: null as number | null, den: null as number | null, notes: [] as string[] };
      if (def.kind === 'count') { const metric = METRIC_BY_ID.get(def.metric); void metric; const v = n(p, def.metric, def.segment); const notes: string[] = []; if (def.id === 'delayed' && !p.sla_configured) notes.push('No SLA targets configured: only the expected-collection-date test is applied.'); return { state: 'value' as const, value: v, num: null, den: null, notes }; }
      const mv = buildMetric(METRIC_BY_ID.get(def.rateOf!)!, p); return { state: mv.state, value: mv.value, num: mv.numerator, den: mv.denominator, notes: mv.reasonText ? [mv.reasonText] : [] };
    };
    const cur = mk(a), prev = b ? mk(b) : null;
    const toMv = (x: ReturnType<typeof mk>) => ({ state: x.state === 'unavailable' ? 'unavailable' : x.state, value: x.value, direction: def.direction }) as never;
    const change = prev ? compareValues(toMv(cur), toMv(prev)) : null;
    const sub = def.kind === 'rate' && cur.state === 'value' ? `${cur.num} of ${cur.den}` : null;
    return { id: def.id, label: def.label, help: def.help, state: cur.state, value: cur.value, display: cur.state === 'unavailable' ? 'Unavailable' : display(def.kind, cur.value), sub, metric: def.metric, segment: def.rateOf ? 'denominator' : def.segment,
      extraLink: def.rateOf ? { label: def.rateOf === 'delivery_completion' ? 'Delivered' : 'Confirmed', metric: def.metric, segment: 'numerator' } : null, change, previousDisplay: prev ? (prev.state === 'unavailable' ? 'Unavailable' : display(def.kind, prev.value)) : null, notes: cur.notes, direction: def.direction };
  });
}
export function buildOps(a: SegmentsPayload | null): OpsView[] { return OPS.map((o) => ({ id: o.id, label: o.label, help: o.help, segment: o.segment, n: n(a, 'ops', o.segment) })); }
export function buildDeptDelays(a: SegmentsPayload | null, names: Record<string, string>): DeptDelay[] {
  if (!a) return []; return a.segments.filter((s) => s.metric === 'ops' && s.segment.startsWith('delayed_dept:')).map((s) => { const code = s.segment.slice(13); return { code, name: code === 'unassigned' ? 'Unassigned' : (names[code] ?? code), n: s.n }; }).sort((x, y) => y.n - x.n || x.name.localeCompare(y.name));
}

/** Axis + rows → points. Missing buckets are zero (a real zero); rate points are null where the denominator is zero (N/A, drawn as a gap). */
export function buildSeries(p: SeriesPayload | null, key: string, grain: Grain, segs: string[], rate?: { num: string; den: string }): Point[] {
  const axis = p?.axes[grain]; if (!p || !axis) return [];
  const rows = p.rows.filter((r) => r.key === key);
  return axis.map((bucket) => {
    const values: Record<string, number> = Object.fromEntries(segs.map((s) => [s, 0]));
    for (const r of rows) if (r.bucket === bucket && r.segment in values) values[r.segment] = r.n;
    const d = rate ? values[rate.den] : 0; return { bucket, values, rate: rate ? (d > 0 ? (values[rate.num] / d) * 100 : null) : null };
  });
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function bucketLabel(bucket: string, grain: Grain): string {
  const [y, m, d] = bucket.split('-').map(Number); if (grain === 'month') return `${MONTHS[m - 1]} ${y}`; return `${d} ${MONTHS[m - 1]}${grain === 'week' ? ' (wk)' : ''}`;
}
export function share(rows: RepRow[], key: 'received' | 'delivered'): { name: string; n: number; pct: number }[] {
  const total = rows.reduce((s, r) => s + r[key], 0); return rows.filter((r) => r[key] > 0).map((r) => ({ name: r.name, n: r[key], pct: total ? (r[key] / total) * 100 : 0 }));
}
export function repRate(r: RepRow): number | null { return r.cohort > 0 ? (r.cohort_delivered / r.cohort) * 100 : null; }
