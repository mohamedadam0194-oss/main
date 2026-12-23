/** Colour semantics (Part 05): green completed/confirmed, yellow pending/waiting, red delayed/overdue, blue in progress, gray inactive/cancelled.
 *  Colour is never the only signal: every badge also carries its text label. */
export type Tone = 'green' | 'yellow' | 'red' | 'blue' | 'gray';

const MAP: Record<string, Tone> = {
  'New': 'yellow', 'Pending Preparation': 'yellow', 'Preparing': 'blue', 'Ready for Collection': 'blue',
  'Delivered': 'green', 'Completed': 'green', 'Cancelled': 'gray',
  'Not Delivered': 'yellow',
  'Pending Confirmation': 'yellow', 'Confirmed': 'green',
  'Pending': 'yellow',
};
export function toneFor(status: string | null | undefined, overdue = false): Tone {
  if (overdue) return 'red';
  if (!status) return 'gray';
  return MAP[status] ?? 'gray';
}
export const TONE_CLASSES: Record<Tone, string> = {
  green: 'bg-done-bg text-done-text ring-done-fill/40',
  yellow: 'bg-wait-bg text-wait-text ring-wait-fill/50',
  red: 'bg-late-bg text-late-text ring-late-fill/40',
  blue: 'bg-active-bg text-active-text ring-active-fill/40',
  gray: 'bg-void-bg text-void-text ring-void-fill/40',
};
