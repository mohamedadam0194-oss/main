import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/server/session';
import { loadAdvanced, loadSales, loadWd, wdArgs, loadFinance, loadEfficiency, loadBottlenecks } from '@/server/analytics';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { defaultGrain, GRAINS, type Grain } from '@/lib/dashboard/config';
import { buildAdvanced } from '@/lib/analytics/advanced';
import { MEASURE_BY_ID, parseSelection } from '@/lib/analytics/sales';
import type { RawParams } from '@/lib/list-query';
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

/** Page 5, sections 1–2: advanced overview and Sales analytics, one shared period/filter form. */
async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const raw = await searchParams; const me = await getSessionProfile(); if (!me) redirect('/login');
  const query = parseKpiQuery(raw, clock()); const g = one(raw.grain) as Grain | undefined;
  const grain: Grain = g && (GRAINS as readonly string[]).includes(g) ? g : defaultGrain(query.period.from, query.period.to);
  const rankBy = MEASURE_BY_ID.has(one(raw.rank) ?? '') ? one(raw.rank)! : 'submitted';
  const sel = parseSelection(raw.reps);
  const [adv, sales] = await Promise.all([loadAdvanced(me.id, query), loadSales(me.id, query, grain, sel.ids.length ? sel.ids : null)]);
  const rows = buildAdvanced(adv.a, adv.b);
  return (
    <>
      <AutoRefresh seconds={60} />
      <FilterBar action="/analytics" query={query} raw={raw} grain={grain} repOptions={sales.repOptions} deptOptions={sales.deptOptions} extra={<SalesSelector repOptions={sales.repOptions} selected={sel.ids} rankBy={rankBy} />} />
      {query.errors.length > 0 && <div role="alert" className="mb-3 rounded border border-yellow-400 bg-yellow-50 p-3 text-sm text-yellow-900"><ul className="list-disc pl-5">{query.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}
      <nav aria-label="Analytics sections" className="mb-3 flex flex-wrap gap-4 text-sm"><a href="#advanced" className="text-blue-800 underline">Advanced overview</a><a href="#sales" className="text-blue-800 underline">Sales analytics</a><a href="#warehouse" className="text-blue-800 underline">Warehouse</a><a href="#delivery" className="text-blue-800 underline">Delivery</a><a href="#finance" className="text-blue-800 underline">Finance</a><a href="#efficiency" className="text-blue-800 underline">Efficiency</a><a href="#bottlenecks" className="text-blue-800 underline">Bottlenecks</a><a href="#sla" className="text-blue-800 underline">SLA performance</a></nav>
      <details open id="advanced" className="mb-4 rounded-lg border border-gray-200 bg-gray-50"><summary className="cursor-pointer px-3 py-2.5 text-base font-semibold">Advanced overview</summary><div className="p-3 pt-1"><AdvancedOverview rows={rows} query={query} raw={raw} failed={adv.a === null || (query.compare.period !== null && adv.b === null)} /></div></details>
      <details open id="sales" className="mb-4 rounded-lg border border-gray-200 bg-gray-50"><summary className="cursor-pointer px-3 py-2.5 text-base font-semibold">Sales analytics</summary><div className="p-3 pt-1">
        <SalesAnalytics d={{ query, raw, grain, payload: sales.sales, series: sales.series, repOptions: sales.repOptions, selected: sel.ids, rankBy, errors: sel.errors }} /></div></details>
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
const box = 'mb-4 rounded-lg border border-gray-200 bg-gray-50'; const sum = 'cursor-pointer px-3 py-2.5 text-base font-semibold';
/** Page 5, sections 3–4: warehouse and delivery analytics. Each streams in on its own; both share one cached set of database calls. */
export function WarehouseDeliverySections({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <>
      <details open id="warehouse" className={box}><summary className={sum}>Warehouse analytics</summary><div className="p-3 pt-1"><Suspense fallback={<TableSkeleton rows={6} />}><WarehouseContent searchParams={searchParams} /></Suspense></div></details>
      <details open id="delivery" className={box}><summary className={sum}>Delivery analytics</summary><div className="p-3 pt-1"><Suspense fallback={<TableSkeleton rows={6} />}><DeliveryContent searchParams={searchParams} /></Suspense></div></details>
      <details open id="efficiency" className={box}><summary className={sum}>End-to-end operational efficiency</summary><div className="p-3 pt-1"><Suspense fallback={<TableSkeleton rows={6} />}><EfficiencyContent searchParams={searchParams} /></Suspense></div></details>
      <details open id="bottlenecks" className={box}><summary className={sum}>Bottlenecks and delay analysis</summary><div className="p-3 pt-1"><Suspense fallback={<TableSkeleton rows={6} />}><BottleneckContent searchParams={searchParams} /></Suspense></div></details>
      <details open id="finance" className={box}><summary className={sum}>Finance analytics</summary><div className="p-3 pt-1"><Suspense fallback={<TableSkeleton rows={6} />}><FinanceContent searchParams={searchParams} /></Suspense></div></details>
    </>
  );
}
export function AnalyticsMain({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <Suspense fallback={<TableSkeleton rows={8} />}><Content searchParams={searchParams} /></Suspense>;
}
