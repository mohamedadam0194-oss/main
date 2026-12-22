/** Benchmark harness: builds a synthetic dataset in a scratch local PostgreSQL database and times the real database functions and views.
 *  Usage: npx tsx scripts/perf/bench.ts [orders=20000] [--keep] [--label=name]. Results are printed as JSON lines and a table. Nothing outside the scratch database is touched. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, connect, dropDb, applyMigrations, seedActors } from '../../tests/db/helpers';

const n = Number(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 20000); const keep = process.argv.includes('--keep'); const label = (process.argv.find((a) => a.startsWith('--label=')) ?? '--label=run').slice(8); const reuse = process.argv.includes('--reuse');
const DB = 'sales_ops_perf';
const FROM = '2026-01-01T00:00:00Z', TO = '2027-01-01T00:00:00Z', M_FROM = '2026-12-01T00:00:00Z';
(async () => {
  const c = reuse ? await connect(DB) : await createDb(DB); let A: Record<string, string>;
  if (!reuse) { await applyMigrations(c); A = await seedActors(c); await c.query(`update public.sales_representatives set name = 'Bench Rep 0' where name = 'Rep Two'`); // linked to the Sales user sales2, so the scoped-Sales cases hit real owned orders
    for (let i = 1; i < 8; i++) await c.query(`insert into public.sales_representatives (name) values ($1)`, [`Bench Rep ${i}`]);
    const t0 = Date.now(); await c.query(readFileSync(join(__dirname, 'seed.sql'), 'utf8').replace(/:n\b/g, String(n))); console.log(`seeded ${n} orders in ${((Date.now() - t0) / 1000).toFixed(1)} s`); }
  else A = { sales2: '', administrator: (await c.query(`select id from public.profiles where role='administrator'`)).rows[0].id, sales: (await c.query(`select id from public.profiles where full_name='Fixture sales2'`)).rows[0].id, finance: (await c.query(`select id from public.profiles where role='finance'`)).rows[0].id };
  const counts = (await c.query(`select (select count(*) from public.orders) o, (select count(*) from public.order_stage_events) e`)).rows[0]; console.log(`dataset: ${counts.o} orders, ${counts.e} events`);
  const oneId = (await c.query(`select id from public.orders order by created_at limit 1`)).rows[0].id; const F = '{}'; const adm = A.administrator, sal = A.sales2 || A.sales, fin = A.finance;
  const cases: [string, string, unknown[]][] = [
    ['kpi_segments, year, admin', `select public.kpi_segments($1,$2,$3,$4::jsonb,'asof')`, [adm, FROM, TO, F]], ['kpi_segments, month, admin', `select public.kpi_segments($1,$2,$3,$4::jsonb,'asof')`, [adm, M_FROM, TO, F]], ['kpi_segments, year, Sales (scoped)', `select public.kpi_segments($1,$2,$3,$4::jsonb,'asof')`, [sal, FROM, TO, F]],
    ['kpi_segments, year, current mode', `select public.kpi_segments($1,$2,$3,$4::jsonb,'current')`, [adm, FROM, TO, F]],
    ['kpi_drilldown delivered (page of 50)', `select public.kpi_drilldown($1,'delivered','orders',$2,$3,$4::jsonb,'asof',50,0)`, [adm, FROM, TO, F]],
    ['kpi_stats (preparation, cycle)', `select public.kpi_stats($1,'[{"key":"a","metric":"avg_preparation","segment":"valid_pairs"},{"key":"b","metric":"avg_cycle","segment":"valid_pairs"}]'::jsonb,$2,$3,$4::jsonb,'asof')`, [adm, FROM, TO, F]],
    ['kpi_sales_by_rep, year', `select public.kpi_sales_by_rep($1,$2,$3,$4::jsonb,'asof')`, [adm, FROM, TO, F]], ['kpi_finance_money, year', `select public.kpi_finance_money($1,$2,$3,$4::jsonb,'asof')`, [fin, FROM, TO, F]],
    ['kpi_series delivered by month', `select public.kpi_series($1,'[{"key":"d","metric":"delivered","segments":["orders"],"bucket":"month"}]'::jsonb,$2,$3,$4::jsonb,'asof')`, [adm, FROM, TO, F]],
    ['kpi_members_for efficiency+bottlenecks', `select count(*) from app_private.kpi_members_for($1,$2,$3,$4::jsonb,'asof',array['ee_cohort','bn_delayed'])`, [adm, FROM, TO, F]],
    ['kpi_export_orders (kpi family, 7 sections)', `select public.kpi_export_orders($1,$2,$3,$4::jsonb,'asof','[{"section":"r","metric":"received","segment":"orders"},{"section":"d","metric":"delivered","segment":"orders"},{"section":"p","metric":"pending","segment":"orders"},{"section":"c","metric":"completed","segment":"orders"}]'::jsonb,50000)`, [adm, FROM, TO, F]],
    ['kpi_segments, year, skipping bn/bo (Warehouse, Delivery, Finance, Efficiency pages)', `select public.kpi_segments($1,$2,$3,$4::jsonb,'asof',array['bn','bo'])`, [adm, FROM, TO, F]],
    ['history_events, newest page, no filter', `select public.history_events($1,'{}'::jsonb,25,0)`, [adm]], ['history_events, by customer', `select public.history_events($1,'{"customer":"Customer 17 "}'::jsonb,25,0)`, [adm]],
    ['history_events, by order number', `select public.history_events($1,'{"order":"SO-0001234"}'::jsonb,25,0)`, [adm]], ['history_events, one month', `select public.history_events($1,'{"from":"2026-06-01T00:00:00Z","to":"2026-07-01T00:00:00Z"}'::jsonb,25,0)`, [adm]],
    ['history_snapshot, now, page of 25', `select public.history_snapshot($1,now(),'recorded','{}'::jsonb,25,0)`, [adm]], ['history_snapshot, mid-year, filtered', `select public.history_snapshot($1,'2026-07-01T00:00:00Z','recorded','{"status":"Delivered"}'::jsonb,25,0)`, [adm]],
    ['history_diff, two moments', `select public.history_diff($1,'2026-06-30T00:00:00Z','2026-07-31T00:00:00Z','recorded','{}'::jsonb,25,0)`, [adm]],
  ];
  const api: [string, string, string][] = [['orders_api list page (admin)', adm, `select * from public.orders_api order by updated_at desc limit 25`], ['orders_api list page (Sales)', sal, `select * from public.orders_api order by updated_at desc limit 25`],
    ['orders_api search by customer', adm, `select * from public.orders_api where customer_name ilike '%Customer 17 %' order by updated_at desc limit 25`], ['pending_queue_api page', adm, `select * from public.pending_queue_api limit 25`],
    ['pending_queue_counts_api', adm, `select * from public.pending_queue_counts_api`], ['delivered_queue_api page', adm, `select * from public.delivered_queue_api limit 25`], ['order_events_api, one order', adm, `select * from public.order_events_api where order_id = '${oneId}'`]];
  const results: { name: string; ms: number; min: number; max: number }[] = [];
  const time = async (name: string, f: () => Promise<unknown>) => { const xs: number[] = []; for (let i = 0; i < 3; i++) { const t = performance.now(); await f(); xs.push(performance.now() - t); } xs.sort((a, b) => a - b); results.push({ name, ms: Math.round(xs[1]), min: Math.round(xs[0]), max: Math.round(xs[2]) }); console.log(JSON.stringify(results.at(-1))); };
  await c.query(`set statement_timeout = 120000`);
  for (const [name, sql, p] of cases) await time(name, () => c.query(sql, p));
  const { asApi } = await import('../../tests/db/helpers');
  for (const [name, uid, sql] of api) await time(name, async () => { const r = await asApi(c, 'authenticated', uid, sql); if (r.code) throw new Error(name + ': ' + r.msg); });
  // the analytics page issues about 25 calls; time a representative bundle serially
  await time('analytics page bundle (11 calls, year)', async () => { for (const q of cases.slice(0, 11)) await c.query(q[1], q[2]); });
  console.log('\n| Case | median ms | min | max |\n|---|---:|---:|---:|\n' + results.map((r) => `| ${r.name} | ${r.ms} | ${r.min} | ${r.max} |`).join('\n'));
  writeFileSync(`/tmp/bench-${label}-${n}.json`, JSON.stringify({ orders: Number(counts.o), events: Number(counts.e), results }, null, 1));
  if (!keep) await dropDb(c, DB); else await c.end();
})().catch((e) => { console.error(e); process.exit(1); });
