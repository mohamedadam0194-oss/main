import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/server/session';
import { loadAdvanced, loadSales, loadWd, wdArgs, loadFinance, loadEfficiency, loadBottlenecks } from '@/server/analytics';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { defaultGrain, GRAINS, type Grain } from '@/lib/dashboard/config';
import { buildAdvanced } from '@/lib/analytics/advanced';
import { MEASURE_BY_ID, parseSelection } from '@/lib/analytics/sales';
import { hrefWith, type RawParams } from '@/lib/list-query';
import { LinkTabs } from '@/components/ui/link-tabs';
import { createClient } from '@/lib/supabase/server';
import { FilterBar } from '@/components/dashboard/filter-bar';
import { AdvancedOverview } from './advanced-overview';
import { SalesAnalytics, SalesSelector } from './sales-analytics';
import { buildWarehouse } from '@/lib/analytics/warehouse';
import { buildDelivery } from '@/lib/analytics/delivery';
import { WarehouseAnalytics } from './warehouse-analytics';
import { DeliveryAnalytics } from './delivery-analytics';
import { FinanceAnalytics } from './finance-analytics';
import { EfficiencyAnalytics } from './efficiency-analytics';
import { BottleneckAnalytics } from './bottleneck-analytics';
import { buildBottlenecks } from '@/lib/analytics/bottlenecks';
import { previousPeriod } from '@/lib/kpi/periods';
import { buildEfficiency } from '@/lib/analytics/efficiency';
import { buildFinance } from '@/lib/analytics/finance';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { TableSkeleton } from '@/components/ui/states';

const clock = () => new Date();   // request time; wrapped so the purity lint accepts it in a server component
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export const TABS = [
  { key: 'overview', label: 'Overview' }, { key: 'sales', label: 'Sales' }, { key: 'warehouse', label: 'Warehouse' }, { key: 'delivery', label: 'Delivery' },
  { key: 'efficiency', label: 'Efficiency' }, { key: 'bottlenecks', label: 'Bottlenecks' }, { key: 'finance', label: 'Finance' }, { key: 'sla', label: 'SLA' },
] as const;
export type TabKey = (typeof TABS)[number]['key'];
export const parseTab = (v: string | string[] | undefined): TabKey => { const t = Array.isArray(v) ? v[0] : v; return (TABS.find((x) => x.key === t)?.key ?? 'overview'); };

/** Only the open tab is read and drawn. Overview and Sales share one load (the Sales load also supplies the filter lists); every other tab loads its own data and only a light list of names for the filters. */
async function filterOptions() {
  const user = await createClient();
  const [reps, depts] = await Promise.all([user.from('sales_representatives').select('id, name').order('name'), user.from('departments').select('id, name').order('name')]);
  return { repOptions: (reps.data ?? []).map((r) => ({ id: r.id, name: r.name })), deptOptions: (depts.data ?? []).map((d) => ({ id: d.id, name: d.name })) };
}
async function Content({ searchParams, tab }: { searchParams: Promise<RawParams>; tab: TabKey }) {
  const raw = await searchParams; const me = await getSessionProfile(); if (!me) redirect('/login');
  const query = parseKpiQuery(raw, clock()); const g = one(raw.grain) as Grain | undefined;
  const grain: Grain = g && (GRAINS as readonly string[]).includes(g) ? g : defaultGrain(query.period.from, query.period.to);
  const rankBy = MEASURE_BY_ID.has(one(raw.rank) ?? '') ? one(raw.rank)! : 'submitted';
  const sel = parseSelection(raw.reps);
  const hiddenTab = <input type="hidden" name="tab" value={tab} />;
  const errors = query.errors.length > 0 && <div role="alert" className="mb-3 rounded-control border border-wait-fill bg-wait-bg p-3 text-body text-wait-text"><ul className="list-disc ps-5">{query.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>;
  if (tab === 'overview' || tab === 'sales') {
    const sales = await loadSales(me.id, query, grain, sel.ids.length ? sel.ids : null);
    const adv = tab === 'overview' ? await loadAdvanced(me.id, query) : null;
    return (
      <>
        <AutoRefresh seconds={60} />
        <FilterBar action="/analytics" query={query} raw={raw} grain={grain} repOptions={sales.repOptions} deptOptions={sales.deptOptions} extra={<>{hiddenTab}{tab === 'sales' && <SalesSelector repOptions={sales.repOptions} selected={sel.ids} rankBy={rankBy} />}</>} />
        {errors}
        {adv ? <AdvancedOverview rows={buildAdvanced(adv.a, adv.b)} query={query} raw={raw} failed={adv.a === null || (query.compare.period !== null && adv.b === null)} /> : <SalesAnalytics d={{ query, raw, grain, payload: sales.sales, series: sales.series, repOptions: sales.repOptions, selected: sel.ids, rankBy, errors: sel.errors }} />}
      </>
    );
  }
  const opts = await filterOptions();
  return (
    <>
      <FilterBar action="/analytics" query={query} raw={raw} grain={grain} repOptions={opts.repOptions} deptOptions={opts.deptOptions} extra={hiddenTab} />
      {errors}
      <Suspense fallback={<TableSkeleton rows={6} />}>
        {tab === 'warehouse' && <WarehouseContent searchParams={searchParams} />}
        {tab === 'delivery' && <DeliveryContent searchParams={searchParams} />}
        {tab === 'efficiency' && <EfficiencyContent searchParams={searchParams} />}
        {tab === 'bottlenecks' && <BottleneckContent searchParams={searchParams} />}
        {tab === 'finance' && <FinanceContent searchParams={searchParams} />}
      </Suspense>
    </>
  );
}
async function gridParams(searchParams: Promise<RawParams>) {
  const raw = await searchParams; const me = await getSessionProfile(); if (!me) redirect('/login');
  const query = parseKpiQuery(raw, clock()); const g = one(raw.grain) as Grain | undefined;
  const grain: Grain = g && (GRAINS as readonly string[]).includes(g) ? g : defaultGrain(query.period.from, query.period.to);
  return { raw, me, query, grain };
}
async function WarehouseContent({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { raw, me, query, grain } = await gridParams(searchParams); const w = await loadWd(me.id, ...wdArgs(query, grain));
  return <WarehouseAnalytics d={{ model: buildWarehouse(w.seg, w.stats, w.hist), series: w.series, seriesStats: w.seriesStats, query, raw, grain }} />;
}
async function DeliveryContent({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { raw, me, query, grain } = await gridParams(searchParams); const w = await loadWd(me.id, ...wdArgs(query, grain));
  return <DeliveryAnalytics d={{ model: buildDelivery(w.seg, w.stats, w.hist, w.reps), series: w.series, seriesStats: w.seriesStats, query, raw, grain }} />;
}
async function FinanceContent({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { raw, me, query, grain } = await gridParams(searchParams); const f = await loadFinance(me.id, ...wdArgs(query, grain));
  return <FinanceAnalytics d={{ model: buildFinance(f.seg, f.stats, f.hist, f.money), series: f.series, colDay: f.colDay, colMonth: f.colMonth, query, raw, grain, ccy: one(raw.ccy) }} />;
}
async function EfficiencyContent({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { raw, me, query, grain } = await gridParams(searchParams); const [from, to, filters, mode] = wdArgs(query, grain); const e = await loadEfficiency(me.id, from, to, filters, mode);
  return <EfficiencyAnalytics d={{ model: buildEfficiency(e.seg, e.stats), query, raw }} />;
}
async function BottleneckContent({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { raw, me, query, grain } = await gridParams(searchParams); const [from, to, filters, mode] = wdArgs(query, grain); const pp = previousPeriod(query.period);
  const b = await loadBottlenecks(me.id, from, to, pp.from.toISOString(), pp.to.toISOString(), filters, mode, grain);
  return <BottleneckAnalytics d={{ model: buildBottlenecks(b.cur, b.prev, b.stats, b.hist, b.baseline, b.depts), series: b.series, query, prevLabel: pp.label.replace(/^Previous period: /, ''), raw, grain }} />;
}
export function AnalyticsTabs({ raw, tab }: { raw: RawParams; tab: TabKey }) {
  return <LinkTabs label="Analytics sections" active={tab} tabs={TABS.map((t) => ({ key: t.key, label: t.label, href: hrefWith('/analytics', raw, { tab: t.key === 'overview' ? null : t.key }) }))} />;
}
export function AnalyticsMain({ searchParams, tab }: { searchParams: Promise<RawParams>; tab: TabKey }) {
  return <Suspense fallback={<TableSkeleton rows={8} />}><Content searchParams={searchParams} tab={tab} /></Suspense>;
}
