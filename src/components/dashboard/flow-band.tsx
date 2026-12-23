import Link from 'next/link';
import type { OpsView } from '@/lib/dashboard/build';
import type { CardView } from '@/lib/dashboard/build';
import { drillHref } from '@/lib/dashboard/links';
import type { RawParams } from '@/lib/list-query';
import { formatNumber } from '@/lib/format';

/** The forked path at overview size: where orders stand right now. Counts are the same figures as the operational list below (N/A stays N/A). */
export function FlowBand({ ops, cards, raw }: { ops: OpsView[]; cards: CardView[]; raw: RawParams }) {
  const op = (id: string) => ops.find((o) => o.id === id); const completed = cards.find((c) => c.id === 'completed');
  const stages = [
    { key: 'wh', label: 'In warehouse', n: op('in_warehouse')?.n ?? null, href: drillHref(raw, 'ops', 'in_warehouse') },
    { key: 'ready', label: 'Ready for collection', n: op('ready')?.n ?? null, href: drillHref(raw, 'ops', 'ready_for_collection') },
  ];
  const branches = [
    { key: 'ver', label: 'To verify', n: op('unverified')?.n ?? null, href: drillHref(raw, 'ops', 'delivered_unverified') },
    { key: 'pay', label: 'To pay', n: op('awaiting_payment')?.n ?? null, href: drillHref(raw, 'ops', 'delivered_awaiting_payment') },
  ];
  const done = completed?.state === 'value' ? completed.value : null;
  const Stage = ({ label, n, href }: { label: string; n: number | null; href: string }) => (
    <li className="min-w-0 flex-1">
      <Link href={href} prefetch={false} className="flex min-h-11 flex-col rounded-control px-3 py-2 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand">
        <span className="text-figure tabular-nums">{n === null ? 'N/A' : formatNumber(n)}</span>
        <span className="text-note text-muted">{label}</span>
      </Link>
    </li>
  );
  return (
    <section aria-labelledby="flow-h" className="rounded-group border border-line bg-surface p-4" data-testid="flow-band">
      <h2 id="flow-h" className="text-section">Where orders stand</h2>
      <p className="text-note text-muted">Every order follows one path, then two checks run side by side before it is complete.</p>
      <div className="mt-3 grid gap-3 min-[900px]:grid-cols-[auto_6rem_auto] min-[900px]:items-center min-[900px]:justify-start">
        <ol className="flex rounded-group bg-sunken" aria-label="Preparation path">{stages.map((s) => <Stage key={s.key} label={s.label} n={s.n} href={s.href} />)}</ol>
        <svg viewBox="0 0 120 56" aria-hidden className="hidden h-14 w-full min-[900px]:block" fill="none" stroke="var(--brand)" strokeWidth="3" strokeLinecap="round"><path d="M0 28H30C52 28 52 10 74 10H120M30 28C52 28 52 46 74 46H120" /></svg>
        <div className="grid gap-2 min-[900px]:min-w-72">
          <ol className="flex rounded-group bg-sunken" aria-label="Checks after delivery">{branches.map((s) => <Stage key={s.key} label={s.label} n={s.n} href={s.href} />)}</ol>
          <p className="px-1 text-note text-muted">Completed in this period: <b className="text-ink tabular-nums">{done === null ? 'N/A' : formatNumber(done)}</b></p>
        </div>
      </div>
    </section>
  );
}
