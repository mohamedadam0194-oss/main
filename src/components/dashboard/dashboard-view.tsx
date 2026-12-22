import Link from 'next/link';
import { formatMoney, formatNumber } from '@/lib/format';
import { DATE_PRESETS, PRESET_LABELS } from '@/lib/date-presets';
import { GRAINS, GRAIN_LABELS, OVERLAP_NOTES, type Grain } from '@/lib/dashboard/config';
import { buildSeries, bucketLabel, share, repRate, type CardView, type OpsView, type DeptDelay, type SeriesPayload, type RepRow, type MoneyPayload } from '@/lib/dashboard/build';
import { dashboardHref, drillHref } from '@/lib/dashboard/links';
import type { KpiQuery } from '@/lib/kpi/filters';
import type { RawParams } from '@/lib/list-query';
import { WAREHOUSE_VALUES } from '@/lib/kpi/filters';
import { SLA_CLASSES } from '@/domain/sla';
import { ColumnChart, LineChart, HBarChart, SplitBar } from './charts';

export interface DashboardViewData {
  query: KpiQuery; raw: RawParams; grain: Grain; cards: CardView[]; ops: OpsView[]; deptDelays: DeptDelay[]; series: SeriesPayload | null; reps: RepRow[] | null; money: MoneyPayload | null;
  repOptions: { id: string; name: string }[]; deptOptions: { id: string; name: string }[]; slaConfigured: boolean | null; failed: { cards: boolean; series: boolean; reps: boolean; money: boolean };
}

const field = 'rounded border border-gray-400 bg-white px-2 py-1.5 text-sm';
const TONE: Record<string, string> = { favorable: 'text-green-800', unfavorable: 'text-red-800', neutral: 'text-gray-700', unchanged: 'text-gray-700', na: 'text-gray-600' };
function changeText(c: NonNullable<CardView['change']>): string {
  if (c.verdict === 'na') return 'Not comparable'; const arrow = c.abs === 0 ? '■' : (c.abs ?? 0) > 0 ? '▲' : '▼'; const sign = (c.abs ?? 0) > 0 ? '+' : '';
  const p = c.pctState === 'value' ? ` (${sign}${(c.pct ?? 0).toFixed(1)}%)` : c.pctState === 'zero_base' ? ' (new — previous was 0)' : '';
  const verdict = c.verdict === 'favorable' ? ' · better' : c.verdict === 'unfavorable' ? ' · worse' : '';
  return `${arrow} ${sign}${Number.isInteger(c.abs) ? c.abs : (c.abs ?? 0).toFixed(1)}${p}${verdict}`;
}

export function FilterBar({ d }: { d: DashboardViewData }) {
  const f = d.query.filters; const u = d.raw; const val = (k: string) => { const v = u[k]; return (Array.isArray(v) ? v[0] : v) ?? ''; };
  const dates = ['from', 'to', 'grain', 'compare'].some((k) => val(k) && val(k) !== 'none');
  const advanced = ['rep', 'dept', 'warehouse', 'delivery', 'verification', 'payment', 'sla', 'basis', 'include_cancelled', 'mode'].some((k) => val(k));
  return (
    <form method="get" action="/dashboard" className="mb-4 rounded-lg border border-gray-200 bg-white p-3" aria-label="Dashboard filters">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium">Period
          <select name="range" defaultValue={d.query.period.preset ?? 'this_month'} className={field}>{DATE_PRESETS.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}</select></label>
        <button type="submit" className="rounded bg-blue-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-900">Apply</button>
        <Link href="/dashboard" prefetch={false} className="py-1.5 text-sm text-blue-800 underline">Reset</Link>
      </div>
      <details className="mt-3" open={dates}><summary className="cursor-pointer text-sm font-medium text-blue-800">Custom dates, chart grain and comparison</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium">From (custom)<input name="from" type="date" defaultValue={val('from')} className={field} /></label>
        <label className="flex flex-col gap-1 text-xs font-medium">To (custom)<input name="to" type="date" defaultValue={val('to')} className={field} /></label>
        <label className="flex flex-col gap-1 text-xs font-medium">Chart grain
          <select name="grain" defaultValue={d.grain} className={field}>{GRAINS.map((g) => <option key={g} value={g}>{GRAIN_LABELS[g]}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-xs font-medium">Compare
          <select name="compare" defaultValue={val('compare') || 'none'} className={field}><option value="none">No comparison</option><option value="previous">Previous period</option></select></label>
        </div></details>
      <details className="mt-2" open={advanced}><summary className="cursor-pointer text-sm font-medium text-blue-800">More filters</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium">Representative<select name="rep" defaultValue={f.rep ?? ''} className={field}><option value="">All</option>{d.repOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Department<select name="dept" defaultValue={f.dept ?? ''} className={field}><option value="">All</option>{d.deptOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Warehouse status<select name="warehouse" defaultValue={f.warehouse ?? ''} className={field}><option value="">All</option>{WAREHOUSE_VALUES.map((v) => <option key={v}>{v}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Delivery<select name="delivery" defaultValue={f.delivery ?? ''} className={field}><option value="">All</option><option value="delivered">Delivered</option><option value="not_delivered">Not delivered</option></select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Verification<select name="verification" defaultValue={f.verification ?? ''} className={field}><option value="">All</option><option value="confirmed">Confirmed</option><option value="pending">Pending</option></select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Payment<select name="payment" defaultValue={f.payment ?? ''} className={field}><option value="">All</option><option value="confirmed">Confirmed</option><option value="pending">Pending</option></select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">SLA status<select name="sla" defaultValue={f.sla ?? ''} className={field}><option value="">All</option>{SLA_CLASSES.map((v) => <option key={v} value={v}>{v.replace(/_/g, ' ')}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">Date basis<select name="basis" defaultValue={f.basis ?? 'received_at'} className={field}><option value="received_at">Order received date</option><option value="created_at">Entered in system</option></select></label>
          <label className="flex flex-col gap-1 text-xs font-medium">State reading<select name="mode" defaultValue={d.query.mode} className={field}><option value="asof">As of end of period</option><option value="current">Current state</option></select></label>
          <label className="flex items-center gap-2 pb-2 text-xs font-medium"><input type="checkbox" name="include_cancelled" value="1" defaultChecked={!!f.include_cancelled} className="h-6 w-6" />Count cancelled in Received</label>
        </div></details>
    </form>
  );
}

function Card({ c, raw }: { c: CardView; raw: RawParams }) {
  const href = drillHref(raw, c.metric, c.segment);
  return (
    <article className="flex min-w-0 flex-col rounded-lg border border-gray-200 bg-white p-3" aria-label={c.label}>
      <h3 className="text-xs font-medium text-gray-700"><span title={c.help}>{c.label}</span></h3>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-gray-900">
        {c.state === 'value' && c.value !== null && c.value > 0 || (c.state === 'value' && c.value === 0) ? <Link href={href} prefetch={false} className="-my-1 inline-block min-h-8 min-w-8 py-1 underline decoration-gray-300 underline-offset-4 hover:decoration-blue-800">{c.display}</Link> : <span title={c.notes[0]}>{c.display}</span>}
      </p>
      {c.sub && <p className="text-xs text-gray-600">{c.sub}{c.extraLink && <> · <Link href={drillHref(raw, c.extraLink.metric, c.extraLink.segment)} prefetch={false} className="inline-block min-h-6 min-w-6 py-1 text-blue-800 underline">{c.extraLink.label}</Link></>}</p>}
      {c.change && <p className={`mt-1 text-xs ${TONE[c.change.verdict]}`}>{changeText(c.change)} <span className="text-gray-600">vs {c.previousDisplay}</span></p>}
      {c.notes.length > 0 && <p className="mt-1 text-xs text-gray-600">{c.notes[0]}</p>}
    </article>
  );
}

function Section({ title, hint, open, children, id }: { title: string; hint?: string; open?: boolean; children: React.ReactNode; id: string }) {
  return (
    <details open={open} className="mb-4 rounded-lg border border-gray-200 bg-gray-50" id={id}>
      <summary className="cursor-pointer px-3 py-2.5 text-base font-semibold text-gray-900">{title}{hint && <span className="ml-2 text-xs font-normal text-gray-600">{hint}</span>}</summary>
      <div className="grid gap-3 p-3 pt-1 lg:grid-cols-2">{children}</div>
    </details>
  );
}

export function DashboardView({ d }: { d: DashboardViewData }) {
  const { raw, grain } = d; const S = d.series; const lab = (b: string) => bucketLabel(b, grain);
  const delivered = buildSeries(S, 'delivered', grain, ['orders']), received = buildSeries(S, 'received', grain, ['orders']), drate = buildSeries(S, 'delivery_rate', grain, ['numerator', 'denominator'], { num: 'numerator', den: 'denominator' });
  const ontime = buildSeries(S, 'on_time', grain, ['numerator', 'denominator'], { num: 'numerator', den: 'denominator' }), payEv = buildSeries(S, 'pay_events', grain, ['confirmed']), prate = buildSeries(S, 'pay_rate', grain, ['numerator', 'denominator'], { num: 'numerator', den: 'denominator' });
  const card = (id: string) => d.cards.find((c) => c.id === id)!; const reps = d.reps ?? []; const topN = [...reps].sort((a, b) => b.received - a.received).slice(0, 5);
  const cohortDelivered = reps.reduce((s, r) => s + r.cohort_delivered, 0), cohort = reps.reduce((s, r) => s + r.cohort, 0);
  const payOk = card('payment_confirmed').value ?? 0, payNo = card('payment_pending').value ?? 0;
  const ptsCol = (p: { bucket: string; values: Record<string, number> }, k: string) => ({ label: lab(p.bucket), value: p.values[k] ?? 0 });
  return (
    <>
      <FilterBar d={d} />
      <p className="mb-3 text-sm text-gray-700" data-testid="period-label">Showing <b>{d.query.period.label}</b>{d.query.compare.period ? <> compared with <b>{d.query.compare.period.label}</b></> : null}. Times are in Africa/Cairo. {d.query.mode === 'asof' ? 'States are read as of the end of the period.' : 'States are read as they are now.'}</p>
      {d.query.errors.length > 0 && <div role="alert" className="mb-3 rounded border border-yellow-400 bg-yellow-50 p-3 text-sm text-yellow-900"><ul className="list-disc pl-5">{d.query.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}
      {d.failed.cards && <div role="alert" className="mb-3 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">The figures could not be calculated. Nothing is shown as zero. <Link href={dashboardHref(raw)} prefetch={false} className="underline">Retry</Link></div>}

      <section aria-label="Key figures" className="mb-4"><h2 className="sr-only">Key figures</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" data-testid="cards">{d.cards.map((c) => <Card key={c.id} c={c} raw={raw} />)}</div></section>

      <Section id="operations" title="Operational overview" hint="position at the end of the period" open>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:col-span-2" data-testid="ops">
          {d.ops.map((o) => <div key={o.id} className="rounded-lg border border-gray-200 bg-white p-3"><p className="text-xs font-medium text-gray-700" title={o.help}>{o.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{o.n === null ? 'Unavailable' : o.n === 0 ? <span>0</span> : <Link href={drillHref(raw, 'ops', o.segment)} prefetch={false} className="inline-block min-h-8 min-w-8 py-1 underline decoration-gray-300 underline-offset-4">{formatNumber(o.n)}</Link>}</p>
            {o.id === 'approaching' && d.slaConfigured === false && <p className="text-xs text-gray-600">No SLA targets configured.</p>}</div>)}
        </div>
        <HBarChart title="Delayed orders by department" caption="Open orders past their date or SLA target, by responsible department" color="#b45309" bars={d.deptDelays.map((x) => ({ label: x.name, value: x.n, href: drillHref(raw, 'ops', `delayed_dept:${x.code}`) }))} />
        <div className="rounded-lg border border-gray-200 bg-white p-3 text-xs text-gray-700"><p className="mb-1 font-semibold text-gray-900">How these lists overlap</p><ul className="list-disc space-y-1 pl-4">{OVERLAP_NOTES.map((t) => <li key={t}>{t}</li>)}</ul></div>
      </Section>

      <Section id="delivery" title="Delivery" hint={`${GRAIN_LABELS[grain].toLowerCase()} view`} open>
        <ColumnChart title={`${GRAIN_LABELS[grain]} deliveries`} caption="Orders delivered in each period (by delivery date)" points={delivered.map((p) => ({ ...ptsCol(p, 'orders'), href: drillHref(raw, 'delivered', 'orders', { bucket: p.bucket, grain }) }))} />
        <SplitBar title="Delivered vs pending" caption="Orders received in the period: delivered by the end of it, or not yet" a={{ label: 'Delivered', value: cohortDelivered, href: drillHref(raw, 'delivery_completion', 'numerator') }} b={{ label: 'Not yet delivered', value: Math.max(0, cohort - cohortDelivered), href: drillHref(raw, 'delivery_completion', 'not_delivered') }} />
        <LineChart title="Delivery completion rate" caption="Share of orders received in each period that are delivered" points={drate.map((p) => ({ label: lab(p.bucket), value: p.rate, detail: `${p.values.numerator} of ${p.values.denominator}` }))} />
        <LineChart title="On-time delivery rate" caption="Deliveries on or before the expected collection date (deliveries without a date are left out)" color="#7c3aed" points={ontime.map((p) => ({ label: lab(p.bucket), value: p.rate, detail: `${p.values.numerator} of ${p.values.denominator}` }))} />
      </Section>

      <Section id="sales" title="Sales representatives" hint="orders received">
        <HBarChart title="Orders received by representative" bars={reps.map((r) => ({ label: r.name, value: r.received, href: r.rep_id ? drillHref(raw, 'received', 'orders', { rep: r.rep_id }) : undefined }))} />
        <ColumnChart title={`${GRAIN_LABELS[grain]} order intake`} caption="Orders received in each period" points={received.map((p) => ({ ...ptsCol(p, 'orders'), href: drillHref(raw, 'received', 'orders', { bucket: p.bucket, grain }) }))} />
        <HBarChart title="Distribution of orders" caption="Each representative’s share of orders received" unit="share" bars={share(reps, 'received').map((s) => ({ label: s.name, value: Math.round(s.pct * 10) / 10, sub: `${s.n} orders` }))} />
        <HBarChart title="Top representatives by volume" caption="Five highest by orders received" bars={topN.filter((r) => r.received > 0).map((r, i) => ({ label: `${i + 1}. ${r.name}`, value: r.received, href: r.rep_id ? drillHref(raw, 'received', 'orders', { rep: r.rep_id }) : undefined }))} />
        <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-3 lg:col-span-2"><p className="mb-2 text-sm font-semibold text-gray-900">Comparative performance</p>
          {reps.length === 0 ? <p className="py-4 text-center text-sm text-gray-600" role="status">No representative activity in this period.</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[30rem] text-left text-sm"><thead><tr className="border-b border-gray-300 text-xs"><th scope="col" className="py-1 pr-3">Representative</th><th scope="col" className="py-1 pr-3 text-right">Received</th><th scope="col" className="py-1 pr-3 text-right">Delivered</th><th scope="col" className="py-1 pr-3 text-right">Completed</th><th scope="col" className="py-1 text-right">Delivery rate</th></tr></thead>
              <tbody>{reps.map((r) => { const rt = repRate(r); return <tr key={r.rep_id ?? 'none'} className="border-b border-gray-100"><th scope="row" className="py-1 pr-3 font-normal">{r.name}</th><td className="py-1 pr-3 text-right tabular-nums">{r.received}</td><td className="py-1 pr-3 text-right tabular-nums">{r.delivered}</td><td className="py-1 pr-3 text-right tabular-nums">{r.completed}</td><td className="py-1 text-right tabular-nums">{rt === null ? 'N/A' : `${rt.toFixed(1)}%`}</td></tr>; })}</tbody></table></div>)}
          <p className="mt-2 text-xs text-gray-600">Received and delivery rate count orders received in the period; Delivered and Completed count events in the period.</p></div>
      </Section>

      <Section id="finance" title="Finance" hint="payments">
        <HBarChart title="Confirmed vs pending payments" caption="Orders delivered in the period" color="#0f766e" bars={[{ label: 'Confirmed', value: payOk, href: drillHref(raw, 'payment_confirmation', 'numerator') }, { label: 'Pending', value: payNo, href: drillHref(raw, 'payment_confirmation', 'pending_payment') }]} />
        <div className="rounded-lg border border-gray-200 bg-white p-3"><p className="text-sm font-semibold text-gray-900">Payment confirmation rate</p><p className="mt-1 text-2xl font-semibold tabular-nums">{card('payment_rate').display}</p><p className="text-xs text-gray-600">{card('payment_rate').sub ?? card('payment_rate').notes[0] ?? ''}</p></div>
        <ColumnChart title={`${GRAIN_LABELS[grain]} payment confirmations`} caption="Payments confirmed in each period (by confirmation date)" color="#0f766e" points={payEv.map((p) => ({ ...ptsCol(p, 'confirmed'), href: drillHref(raw, 'payment_events', 'confirmed', { bucket: p.bucket, grain }) }))} />
        <LineChart title="Payment confirmation rate trend" caption="Share of orders delivered in each period whose payment is confirmed" color="#0f766e" points={prate.map((p) => ({ label: lab(p.bucket), value: p.rate, detail: `${p.values.numerator} of ${p.values.denominator}` }))} />
        <Money m={d.money} failed={d.failed.money} />
      </Section>
      <p className="mb-6 text-xs text-gray-600">Numbers on cards and charts open the exact orders behind them. Everything here is limited to the orders your role may see.</p>
    </>
  );
}

function Money({ m, failed }: { m: MoneyPayload | null; failed: boolean }) {
  return (
    <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-3 lg:col-span-2"><p className="text-sm font-semibold text-gray-900">Payment values</p>
      {failed || !m ? <p role="alert" className="mt-1 text-sm text-red-800">Payment values could not be loaded.</p>
        : !m.visible ? <p className="mt-1 text-sm text-gray-600">Amounts are not shown for your role.</p>
        : m.currencies.length === 0 ? <p className="mt-1 text-sm text-gray-600" role="status">No amounts are recorded for the orders in this period, so no monetary value is shown.</p>
        : <div className="mt-1 overflow-x-auto"><table className="w-full min-w-[26rem] text-left text-sm"><thead><tr className="border-b border-gray-300 text-xs"><th scope="col" className="py-1 pr-3">Currency</th><th scope="col" className="py-1 pr-3 text-right">Confirmed (payment records)</th><th scope="col" className="py-1 text-right">Pending (order amounts)</th></tr></thead>
          <tbody>{m.currencies.map((c) => <tr key={c.currency} className="border-b border-gray-100"><th scope="row" className="py-1 pr-3 font-normal">{c.currency}</th><td className="py-1 pr-3 text-right tabular-nums">{formatMoney(c.confirmed_amount, c.currency)} <span className="text-xs text-gray-600">({c.confirmed_with_amount} {c.confirmed_with_amount === 1 ? 'record' : 'records'})</span></td><td className="py-1 text-right tabular-nums">{formatMoney(c.pending_amount, c.currency)} <span className="text-xs text-gray-600">({c.pending_with_amount} {c.pending_with_amount === 1 ? 'order' : 'orders'})</span></td></tr>)}</tbody></table>
          {((m.confirmed_without_amount ?? 0) > 0 || (m.pending_without_amount ?? 0) > 0) && <p className="mt-1 text-xs text-gray-600">Not included, no amount recorded: {m.confirmed_without_amount ?? 0} confirmed payment(s) and {m.pending_without_amount ?? 0} pending order(s).</p>}</div>}
    </div>
  );
}
