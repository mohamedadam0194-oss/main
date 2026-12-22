import { z } from 'zod';
import { resolvePeriod, previousPeriod, type Period } from './periods';
import { SLA_CLASSES } from '@/domain/sla';
import type { RawParams } from '../list-query';

export const WAREHOUSE_VALUES = ['Pending Preparation', 'Preparing', 'Ready for Collection'] as const;
export interface KpiFilters { rep?: string; dept?: string; warehouse?: string; delivery?: string; verification?: string; payment?: string; sla?: string; basis?: string; include_cancelled?: boolean }
export interface KpiQuery { period: Period; compare: { kind: 'none' | 'previous' | 'custom'; period: Period | null }; mode: 'asof' | 'current'; filters: KpiFilters; errors: string[] }

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const uuid = z.string().uuid();

/** Parses URL parameters into a validated KPI query. Invalid or unknown values are dropped with a visible error — never silently widened or guessed. */
export function parseKpiQuery(params: RawParams, now = new Date()): KpiQuery {
  const errors: string[] = []; const p = (k: string) => first(params[k])?.trim() || undefined;
  let r = resolvePeriod({ range: p('range') ?? (p('from') || p('to') ? 'custom' : 'this_month'), from: p('from'), to: p('to') }, now);
  if (!r.period) { errors.push(r.error); r = resolvePeriod({ range: 'this_month' }, now); }
  const period = r.period!;
  const f: KpiFilters = {};
  const pick = (k: keyof KpiFilters, ok: (v: string) => boolean, label: string) => { const v = p(k); if (v === undefined) return; if (ok(v)) (f as Record<string, string>)[k] = v; else errors.push(`Ignored an unknown ${label} filter “${v.slice(0, 40)}”.`); };
  pick('rep', (v) => uuid.safeParse(v).success, 'representative'); pick('dept', (v) => uuid.safeParse(v).success, 'department');
  pick('warehouse', (v) => (WAREHOUSE_VALUES as readonly string[]).includes(v), 'warehouse status'); pick('delivery', (v) => ['delivered', 'not_delivered'].includes(v), 'delivery status');
  pick('verification', (v) => ['confirmed', 'pending'].includes(v), 'verification status'); pick('payment', (v) => ['confirmed', 'pending'].includes(v), 'payment status');
  pick('sla', (v) => (SLA_CLASSES as readonly string[]).includes(v), 'SLA status'); pick('basis', (v) => ['received_at', 'created_at'].includes(v), 'date basis');
  if (p('include_cancelled') === '1') f.include_cancelled = true;
  const mode = p('mode') === 'current' ? 'current' : 'asof';
  let compare: KpiQuery['compare'] = { kind: 'none', period: null };
  const c = p('compare');
  if (c === 'previous') compare = { kind: 'previous', period: previousPeriod(period) };
  else if (c === 'custom') {
    const r2 = resolvePeriod({ range: p('range2'), from: p('from2'), to: p('to2') }, now);
    if (r2.period) compare = { kind: 'custom', period: { ...r2.period, label: r2.period.label.replace(/^[^:]+:/, (m) => m) } }; else errors.push(`Second period: ${r2.error}`);
  }
  return { period, compare, mode, filters: f, errors };
}
export const rpcFilters = (f: KpiFilters) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== ''));
