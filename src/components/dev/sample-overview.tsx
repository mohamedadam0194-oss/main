import { DashboardView, type DashboardViewData } from '@/components/dashboard/dashboard-view';
import { buildCards, buildOps, buildDeptDelays, type SeriesPayload, type RepRow } from '@/lib/dashboard/build';
import { parseKpiQuery } from '@/lib/kpi/filters';
import type { SegmentsPayload } from '@/lib/kpi/engine';
import { buildAdvanced } from '@/lib/analytics/advanced';
import { AdvancedOverview } from '@/components/analytics/advanced-overview';
import { AnalyticsTabs } from '@/components/analytics/analytics-page';
import { FilterBar } from '@/components/dashboard/filter-bar';
import { PageHeader } from '@/components/ui/states';
import type { WorkList } from '@/server/work-list';

/** Fixed sample figures for the /dev/ui screens. Invented numbers, never real data. */
const seg = (metric: string, segment: string, n: number) => ({ metric, segment, n, measured: 0, avg_seconds: null, sum_seconds: null });
export const A: SegmentsPayload = { segments: [seg('received', 'orders', 128), seg('delivered', 'orders', 97), seg('pending', 'orders', 18), seg('delivery_confirmation', 'pending_confirmation', 4), seg('delivery_confirmation', 'numerator', 93), seg('delivery_confirmation', 'denominator', 97),
  seg('payment_confirmation', 'numerator', 71), seg('payment_confirmation', 'pending_payment', 22), seg('payment_confirmation', 'denominator', 93), seg('completed', 'orders', 68), seg('cancelled', 'orders', 5), seg('delayed', 'orders', 6),
  seg('delivery_completion', 'numerator', 97), seg('delivery_completion', 'denominator', 128), seg('ops', 'in_warehouse', 9), seg('ops', 'ready_for_collection', 7), seg('ops', 'waiting_collection', 3), seg('ops', 'delivered_unverified', 4), seg('ops', 'delivered_awaiting_payment', 22),
  seg('ops', 'approaching_sla', 2), seg('ops', 'delayed_dept:warehouse', 4), seg('ops', 'delayed_dept:unassigned', 2)], sla_configured: true, mode: 'asof', from: '', to: '' };
export const P: SegmentsPayload = { ...A, segments: A.segments.map((s) => ({ ...s, n: Math.max(0, Math.round(s.n * 0.9)) })) };
const axis = Array.from({ length: 14 }, (_, i) => `2026-03-${String(i + 1).padStart(2, '0')}`);
const SERIES: SeriesPayload = { axes: { day: axis }, rows: axis.flatMap((b, i) => [
  { key: 'delivered', bucket: b, segment: 'orders', n: 4 + ((i * 5) % 9) }, { key: 'received', bucket: b, segment: 'orders', n: 5 + ((i * 7) % 8) },
  { key: 'delivery_rate', bucket: b, segment: 'numerator', n: 6 + (i % 4) }, { key: 'delivery_rate', bucket: b, segment: 'denominator', n: 10 },
  { key: 'on_time', bucket: b, segment: 'numerator', n: 5 + (i % 5) }, { key: 'on_time', bucket: b, segment: 'denominator', n: 10 },
  { key: 'pay_events', bucket: b, segment: 'confirmed', n: 2 + ((i * 3) % 6) }, { key: 'pay_rate', bucket: b, segment: 'numerator', n: 4 + (i % 5) }, { key: 'pay_rate', bucket: b, segment: 'denominator', n: 9 }]) };
const REPS: RepRow[] = [{ rep_id: 'r1', name: 'Mona Hassan', received: 52, delivered: 41, completed: 30, cohort: 52, cohort_delivered: 41 }, { rep_id: 'r2', name: 'Karim Adel', received: 44, delivered: 33, completed: 22, cohort: 44, cohort_delivered: 33 }, { rep_id: 'r3', name: 'شركة النور', received: 32, delivered: 23, completed: 16, cohort: 32, cohort_delivered: 23 }];
export const SAMPLE_WORK: WorkList = { title: 'Needs attention', error: false, items: [
  { id: '1', number: 'SO-10482', customer: 'Nile Trading Co.', status: 'Ready for collection', next: 'Record customer handover', late: true, waitingSeconds: 190000, kind: 'open' },
  { id: '2', number: 'SO-10477', customer: 'شركة النور للتجارة', status: 'Preparing', next: 'Complete preparation', late: false, waitingSeconds: 21600, kind: 'open' },
  { id: '3', number: 'SO-10471', customer: 'Delta Foods', status: 'Delivered', next: 'Verify delivery', late: false, waitingSeconds: 9000, kind: 'delivered' },
  { id: '4', number: 'SO-10466', customer: 'Cairo Pharma', status: 'Pending warehouse receipt', next: 'Receive in warehouse', late: false, waitingSeconds: 3000, kind: 'open' }] };

export function sampleOverview(): DashboardViewData {
  const raw = { range: 'this_month' }; const query = parseKpiQuery(raw, new Date('2026-03-14T10:00:00Z'));
  return { query, raw, grain: 'day', cards: buildCards(A, P), ops: buildOps(A), deptDelays: buildDeptDelays(A, { warehouse: 'Warehouse' }), series: SERIES, reps: REPS,
    money: { visible: true, currencies: [{ currency: 'EGP', confirmed_amount: 1250500.5, confirmed_with_amount: 60, pending_amount: 280000, pending_with_amount: 18 }], confirmed_without_amount: 2, pending_without_amount: 0 },
    repOptions: [{ id: 'r1', name: 'Mona Hassan' }], deptOptions: [{ id: 'd1', name: 'Warehouse' }], slaConfigured: true, workList: SAMPLE_WORK, failed: { cards: false, series: false, reps: false, money: false } };
}
export const SampleOverview = () => <DashboardView d={sampleOverview()} />;

/** Analytics: tabs, shared filters and the comparison rows, from the same invented figures. */
export function SampleAnalytics() {
  const raw = { range: 'this_month', compare: 'previous' }; const query = parseKpiQuery(raw, new Date('2026-03-14T10:00:00Z'));
  return (<><PageHeader title="Full Analytics & Business Intelligence" /><AnalyticsTabs raw={{}} tab="overview" />
    <FilterBar action="/analytics" query={query} raw={raw} grain="day" repOptions={[{ id: 'r1', name: 'Mona Hassan' }]} deptOptions={[{ id: 'd1', name: 'Warehouse' }]} />
    <AdvancedOverview rows={buildAdvanced(A, P)} query={query} raw={raw} failed={false} /></>);
}
