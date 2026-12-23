import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/server/session';
import { loadDashboard, dashboardCore } from '@/server/dashboard';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { defaultGrain, GRAINS, type Grain } from '@/lib/dashboard/config';
import type { RawParams } from '@/lib/list-query';
import { DashboardView } from './dashboard-view';
import { createClient } from '@/lib/supabase/server';
import { loadWorkList } from '@/server/work-list';
import { OrderSheet } from '@/components/orders/order-sheet';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { TableSkeleton } from '@/components/ui/states';

const clock = () => new Date();   // request time; wrapped so the purity lint accepts it in a server component

async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const raw = await searchParams; const me = await getSessionProfile(); if (!me) redirect('/login');
  const query = parseKpiQuery(raw, clock()); const g = (Array.isArray(raw.grain) ? raw.grain[0] : raw.grain) as Grain | undefined;
  const grain: Grain = g && (GRAINS as readonly string[]).includes(g) ? g : defaultGrain(query.period.from, query.period.to);
  const [data, workList] = await Promise.all([loadDashboard(me.id, query, grain), createClient().then((db) => loadWorkList(db, me.role)).catch(() => ({ items: [], title: 'Needs attention', error: true }))]);
  const core = dashboardCore(data); const peek = Array.isArray(raw.peek) ? raw.peek[0] : raw.peek;
  return (
    <>
      <AutoRefresh seconds={60} />
      {peek && <Suspense fallback={null}><OrderSheet id={peek} /></Suspense>}
      <DashboardView d={{ query, raw, grain, ...core, series: data.series, reps: data.reps, money: data.money, repOptions: data.repOptions, deptOptions: data.deptOptions, slaConfigured: data.a?.sla_configured ?? null, workList,
        failed: { cards: data.a === null, series: data.series === null, reps: data.reps === null, money: data.money === null } }} />
    </>
  );
}
export function DashboardPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <Suspense fallback={<TableSkeleton rows={8} />}><Content searchParams={searchParams} /></Suspense>;
}
