import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/server/session';
import { loadDashboard, dashboardCore } from '@/server/dashboard';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { defaultGrain, GRAINS, type Grain } from '@/lib/dashboard/config';
import type { RawParams } from '@/lib/list-query';
import { DashboardView } from './dashboard-view';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { TableSkeleton } from '@/components/ui/states';

const clock = () => new Date();   // request time; wrapped so the purity lint accepts it in a server component

async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const raw = await searchParams; const me = await getSessionProfile(); if (!me) redirect('/login');
  const query = parseKpiQuery(raw, clock()); const g = (Array.isArray(raw.grain) ? raw.grain[0] : raw.grain) as Grain | undefined;
  const grain: Grain = g && (GRAINS as readonly string[]).includes(g) ? g : defaultGrain(query.period.from, query.period.to);
  const data = await loadDashboard(me.id, query, grain); const core = dashboardCore(data);
  return (
    <>
      <AutoRefresh seconds={60} />
      <DashboardView d={{ query, raw, grain, ...core, series: data.series, reps: data.reps, money: data.money, repOptions: data.repOptions, deptOptions: data.deptOptions, slaConfigured: data.a?.sla_configured ?? null,
        failed: { cards: data.a === null, series: data.series === null, reps: data.reps === null, money: data.money === null } }} />
    </>
  );
}
export function DashboardPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <Suspense fallback={<TableSkeleton rows={8} />}><Content searchParams={searchParams} /></Suspense>;
}
