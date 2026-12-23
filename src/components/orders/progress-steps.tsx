import { Check } from 'lucide-react';
import { orderProgress, type Milestones, type Step } from '@/lib/order-progress';
import { formatDateTime } from '@/lib/format';

const DOT: Record<Step['state'], string> = { done: 'bg-done-fill text-on-fill border-done-fill', current: 'bg-surface border-brand text-brand ring-4 ring-brand-soft', todo: 'bg-surface border-control text-muted' };
const STATE_TEXT: Record<Step['state'], string> = { done: 'done', current: 'next', todo: 'not yet' };

function Item({ s }: { s: Step }) {
  return (
    <li className="flex items-start gap-3 min-[720px]:min-w-0 min-[720px]:flex-1 min-[720px]:basis-0 min-[720px]:flex-col min-[720px]:items-center min-[720px]:text-center">
      <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full border-2 ${DOT[s.state]}`}>{s.state === 'done' && <Check size={14} strokeWidth={3} />}</span>
      <span className="min-w-0">
        <span className={`block text-body ${s.state === 'todo' ? 'text-muted' : 'font-medium text-ink'}`}>{s.label}<span className="sr-only"> — {STATE_TEXT[s.state]}</span></span>
        <span className="block text-note text-muted">{s.at ? <When at={s.at} /> : s.state === 'current' ? 'Next step' : 'Waiting'}</span>
      </span>
    </li>
  );
}

/** Date and time on two lines when there is little room, one line on a phone. */
function When({ at }: { at: string }) {
  const t = formatDateTime(at); const i = t.lastIndexOf(', ');
  return <bdi>{i < 0 ? t : <><span className="min-[720px]:block">{t.slice(0, i)}</span><span className="min-[720px]:hidden">, </span><span className="min-[720px]:block">{t.slice(i + 2)}</span></>}</bdi>;
}

function ForkItem({ s }: { s: Step }) {
  return (
    <li className="flex items-start gap-3">
      <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full border-2 ${DOT[s.state]}`}>{s.state === 'done' && <Check size={14} strokeWidth={3} />}</span>
      <span className="min-w-0"><span className={`block text-body ${s.state === 'todo' ? 'text-muted' : 'font-medium text-ink'}`}>{s.label}<span className="sr-only"> — {STATE_TEXT[s.state]}</span></span>
        <span className="block text-note text-muted">{s.at ? formatDateTime(s.at) : s.state === 'current' ? 'Next step' : 'Waiting'}</span></span>
    </li>
  );
}

/** The forked path at order size: one path to delivery, then verification and payment side by side. Words and times always accompany the colour. */
export function ProgressSteps({ milestones, cancelled = false }: { milestones: Milestones | null | undefined; cancelled?: boolean }) {
  const p = orderProgress(milestones, cancelled);
  return (
    <section aria-label="Order progress" className="rounded-group border border-line bg-surface p-4" data-testid="progress-steps">
      {p.cancelled && <p className="mb-3 rounded-control bg-void-bg px-3 py-2 text-body text-void-text">This order is cancelled. The path below shows how far it got.</p>}
      <div className="flex flex-col gap-4 min-[720px]:flex-row min-[720px]:items-stretch">
        <ol className="flex min-w-0 flex-col gap-3 min-[720px]:flex-1 min-[720px]:flex-row min-[720px]:items-start min-[720px]:gap-1" aria-label="Preparation and delivery">{p.main.map((s) => <Item key={s.key} s={s} />)}</ol>
        <div className="flex flex-col gap-3 border-line min-[720px]:w-44 min-[720px]:shrink-0 min-[720px]:border-s-2 min-[720px]:ps-4">
          <ol className="flex flex-col gap-3" aria-label="Checks after delivery (in any order)">{p.fork.map((s) => <ForkItem key={s.key} s={s} />)}</ol>
          <div className="flex items-center gap-3 border-t border-line pt-3">
            <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full border-2 ${p.completed ? DOT.done : DOT.todo}`}>{p.completed && <Check size={14} strokeWidth={3} />}</span>
            <span className={`text-body ${p.completed ? 'font-medium' : 'text-muted'}`}>Completed<span className="sr-only"> — {p.completed ? 'done' : 'not yet'}</span></span>
          </div>
        </div>
      </div>
    </section>
  );
}
