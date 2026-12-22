import { zonedMidnight } from '../date-presets';
import { GRAINS, type Grain } from './config';
import type { RawParams } from '../list-query';

/** The query parameters that define a dashboard view; every link out of the dashboard carries them, so a drill-down always uses the same period, filters and mode as the number it explains. */
export const VIEW_KEYS = ['range', 'from', 'to', 'compare', 'range2', 'from2', 'to2', 'rep', 'dept', 'warehouse', 'delivery', 'verification', 'payment', 'sla', 'basis', 'include_cancelled', 'mode', 'grain', 'reps', 'rank', 'src', 'ccy'] as const;
export function viewParams(raw: RawParams): URLSearchParams {
  const u = new URLSearchParams(); for (const k of VIEW_KEYS) { const v = raw[k]; const s = Array.isArray(v) ? (k === 'reps' ? v.join(',') : v[0]) : v; if (s) u.set(k, s); } return u;
}
export function dashboardHref(raw: RawParams, patch: Record<string, string | null> = {}): string {
  const u = viewParams(raw); for (const [k, v] of Object.entries(patch)) { if (v === null) u.delete(k); else u.set(k, v); } const s = u.toString(); return s ? `/dashboard?${s}` : '/dashboard';
}
export function drillHref(raw: RawParams, metric: string, segment: string, extra: { rep?: string; bucket?: string; grain?: Grain; src?: 'analytics'; vf?: number; vt?: number | null } = {}): string {
  const u = viewParams(raw); if (extra.src) u.set('src', extra.src); u.set('metric', metric); u.set('segment', segment); if (extra.rep) u.set('rep', extra.rep); if (extra.bucket && extra.grain) { u.set('b', extra.bucket); u.set('bg', extra.grain); } if (extra.vf !== undefined) { u.set('vf', String(extra.vf)); if (extra.vt !== null && extra.vt !== undefined) u.set('vt', String(extra.vt)); } return `/dashboard/drill?${u.toString()}`;
}
/** A chart bucket as a half-open window in Africa/Cairo: midnight of its first local day up to midnight of the first day after it. */
export function bucketWindow(bucket: string, grain: Grain): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bucket); if (!m || !(GRAINS as readonly string[]).includes(grain)) return null;
  const y = +m[1], mo = +m[2], d = +m[3]; const from = zonedMidnight(y, mo, d);
  const to = grain === 'day' ? zonedMidnight(y, mo, d + 1) : grain === 'week' ? zonedMidnight(y, mo, d + 7) : zonedMidnight(y, mo + 1, 1); return { from, to };
}

/** Link back to the analytics page (advanced overview / Sales) with the same view parameters. */
export function analyticsHref(raw: RawParams, patch: Record<string, string | null> = {}): string {
  const u = viewParams(raw); u.delete('src'); for (const [k, v] of Object.entries(patch)) { if (v === null) u.delete(k); else u.set(k, v); } const s = u.toString(); return s ? `/analytics?${s}` : '/analytics';
}

/** What the drill page accepts for `metric` and `segment`. Segments may carry digits, hyphens and a department code (e.g. `s4`, `cell:warehouse:s2`, `dept:sales-ops`); they are only ever passed to the database as bound parameters. */
export const DRILL_METRIC = /^[a-z][a-z0-9_]{0,60}$/; export const DRILL_SEGMENT = /^[a-z0-9][a-z0-9_:\-]{0,100}$/i;
export function validDrill(metric: string, segment: string): boolean { return DRILL_METRIC.test(metric) && DRILL_SEGMENT.test(segment); }
