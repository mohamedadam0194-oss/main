import { toneFor, TONE_CLASSES, type Tone } from '@/domain/status-style';

export function StatusBadge({ status, overdue, tone }: { status: string | null | undefined; overdue?: boolean; tone?: Tone }) {
  const t = tone ?? toneFor(status, overdue);
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-note font-medium ring-1 ring-inset ${TONE_CLASSES[t]}`}>
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
      {status ?? '—'}{overdue ? ' (overdue)' : ''}
    </span>
  );
}
