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
  green: 'bg-green-50 text-green-800 ring-green-600/30',
  yellow: 'bg-yellow-50 text-yellow-900 ring-yellow-600/40',
  red: 'bg-red-50 text-red-800 ring-red-600/30',
  blue: 'bg-blue-50 text-blue-800 ring-blue-600/30',
  gray: 'bg-gray-100 text-gray-700 ring-gray-500/30',
};
