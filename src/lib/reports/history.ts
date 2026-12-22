import type { ExportColumn } from '../export/build';
import { customRange } from '../date-presets';
import type { RawParams } from '../list-query';

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const KINDS = [['', 'Everything'], ['status', 'Status changes'], ['verification', 'Verification and reversals'], ['payment', 'Payment and reversals'], ['cancellations', 'Cancellations'], ['corrections', 'Corrections'], ['assignments', 'Reassignments']] as const;
export const ORDER_STATUS_FILTER = ['New', 'Pending Preparation', 'Preparing', 'Ready for Collection', 'Delivered', 'Completed', 'Cancelled'] as const;
export const SNAPSHOT_STATUSES = ['New', 'Registered', 'Pending Preparation', 'Preparing', 'Ready for Collection', 'Delivered', 'Completed', 'Cancelled'] as const;
export interface HistoryParams { filters: Record<string, string>; page: number; errors: string[] }
/** Event-feed filters from the URL (prefix h_). Invalid values are reported and dropped, never guessed. */
export function parseHistory(p: RawParams): HistoryParams {
  const f: Record<string, string> = {}; const errors: string[] = []; const g = (k: string) => one(p[`h_${k}`]);
  const from = g('from'), to = g('to'); if (from || to) { const r = customRange(from ?? to!, to ?? from!); if (!r) errors.push('Enter a valid start and end date (the start must not be after the end).'); else { f.from = r.from.toISOString(); f.to = r.to.toISOString(); } }
  for (const k of ['order', 'customer']) { const v = g(k); if (v) f[k] = v.slice(0, 80); }
  const rep = g('rep'); if (rep) { if (UUID.test(rep)) f.rep = rep.toLowerCase(); else errors.push('Ignored an invalid representative.'); }
  const dept = g('dept'); if (dept) { if (/^[a-z0-9_-]{1,40}$/i.test(dept)) f.dept = dept; else errors.push('Ignored an invalid department.'); }
  const status = g('status'); if (status) { if ((ORDER_STATUS_FILTER as readonly string[]).includes(status)) f.status = status; else errors.push(`Ignored an unknown order status “${status.slice(0, 30)}”.`); }
  const pay = g('payment'); if (pay) { if (['Confirmed', 'Pending'].includes(pay)) f.payment = pay; else errors.push('Ignored an unknown payment status.'); }
  const ver = g('verification'); if (ver) { if (['Confirmed', 'Pending Confirmation'].includes(ver)) f.verification = ver; else errors.push('Ignored an unknown verification status.'); }
  const user = g('user'); if (user) f.user = user.slice(0, 80); const kind = g('kind'); if (kind) { if (KINDS.some(([k]) => k === kind)) f.kind = kind; else errors.push('Ignored an unknown kind of event.'); }
  return { filters: f, page: Math.max(1, Number.parseInt(g('page') ?? '1', 10) || 1), errors };
}
export interface SnapshotParams { asOf: Date | null; compareTo: Date | null; basis: 'recorded' | 'corrected'; filters: Record<string, string>; page: number; errors: string[] }
/** Snapshot controls (prefix s_). "As of" a date means the END of that day in Africa/Cairo (everything recorded or effective that day is included). */
export function parseSnapshot(p: RawParams): SnapshotParams {
  const errors: string[] = []; const g = (k: string) => one(p[`s_${k}`]); const end = (d?: string) => { if (!d) return null; const r = customRange(d, d); if (!r) { errors.push(`“${d.slice(0, 20)}” is not a valid date.`); return null; } return r.to; };
  const asOf = end(g('at')); const compareTo = end(g('cmp')); const basis = g('basis') === 'corrected' ? 'corrected' : 'recorded'; const f: Record<string, string> = {};
  for (const k of ['order', 'customer']) { const v = g(k); if (v) f[k] = v.slice(0, 80); } const rep = g('rep'); if (rep && UUID.test(rep)) f.rep = rep.toLowerCase(); const dept = g('dept'); if (dept && /^[a-z0-9_-]{1,40}$/i.test(dept)) f.dept = dept;
  const st = g('status'); if (st && (SNAPSHOT_STATUSES as readonly string[]).includes(st)) f.status = st; const ver = g('verification'); if (ver && ['Confirmed', 'Pending Confirmation'].includes(ver)) f.verification = ver; const pay = g('payment'); if (pay && ['Confirmed', 'Pending'].includes(pay)) f.payment = pay;
  if (asOf && compareTo && compareTo <= asOf) errors.push('The comparison date must be after the first date.');
  return { asOf, compareTo: asOf && compareTo && compareTo > asOf ? compareTo : null, basis, filters: f, page: Math.max(1, Number.parseInt(g('page') ?? '1', 10) || 1), errors };
}
export const EVENT_EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'effective_at', header: 'happened_at', type: 'datetime', width: 18 }, { key: 'recorded_at', header: 'recorded_at', type: 'datetime', width: 18 }, { key: 'order_number', header: 'order_number', type: 'text' }, { key: 'customer_name', header: 'customer_name', type: 'text', width: 24 },
  { key: 'rep_name', header: 'sales_representative', type: 'text', width: 20 }, { key: 'event_type', header: 'event', type: 'text', width: 26 }, { key: 'actor_name', header: 'by', type: 'text', width: 22 }, { key: 'actor_role', header: 'role', type: 'text' }, { key: 'dept_name', header: 'department_at_event', type: 'text' },
  { key: 'reason', header: 'reason', type: 'text', width: 36 }, { key: 'previous_values', header: 'previous_values', type: 'text', width: 30 }, { key: 'new_values', header: 'new_values', type: 'text', width: 30 }, { key: 'corrects_event_id', header: 'corrects_event', type: 'text', width: 36 },
  { key: 'current_status', header: 'order_status_now', type: 'text' }, { key: 'current_payment', header: 'payment_status_now', type: 'text' }, { key: 'current_verification', header: 'verification_status_now', type: 'text' },
];
export const SNAPSHOT_EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'order_number', header: 'order_number', type: 'text' }, { key: 'customer_name', header: 'customer_name', type: 'text', width: 24 }, { key: 'rep_name', header: 'sales_representative', type: 'text', width: 20 }, { key: 'dept_code', header: 'department_at_that_time', type: 'text' },
  { key: 'status_at', header: 'status_at_that_time', type: 'text' }, { key: 'verification_at', header: 'verification_at_that_time', type: 'text' }, { key: 'payment_at', header: 'payment_at_that_time', type: 'text' }, { key: 'current_status', header: 'order_status_now', type: 'text' },
  { key: 'registered_at', header: 'registered_at', type: 'datetime', width: 18 }, { key: 'wh_received_at', header: 'warehouse_received_at', type: 'datetime', width: 18 }, { key: 'prep_start_at', header: 'preparation_started_at', type: 'datetime', width: 18 }, { key: 'ready_at', header: 'ready_at', type: 'datetime', width: 18 },
  { key: 'delivered_at', header: 'delivered_at', type: 'datetime', width: 18 }, { key: 'verified_at', header: 'verified_at', type: 'datetime', width: 18 }, { key: 'paid_at', header: 'payment_confirmed_at', type: 'datetime', width: 18 }, { key: 'cancelled_at', header: 'cancelled_at', type: 'datetime', width: 18 },
];
export const ACTIVITY_EXPORT_COLUMNS: ExportColumn[] = [{ key: 'at', header: 'at', type: 'datetime', width: 18 }, { key: 'actor_name', header: 'user', type: 'text', width: 22 }, { key: 'action', header: 'action', type: 'text', width: 24 }, { key: 'entity', header: 'entity', type: 'text' }, { key: 'entity_id', header: 'entity_id', type: 'text', width: 30 }, { key: 'detail', header: 'detail', type: 'text', width: 50 }];
export const EVENT_LABELS_SHORT = (t: string) => t.replace(/_/g, ' ');
