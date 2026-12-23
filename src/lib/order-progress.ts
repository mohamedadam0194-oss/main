/** Where an order is on its path, from the recorded stage times. Pure, so the order page, the quick view and the tests agree. */
export interface Milestones {
  registered_at?: string | null; warehouse_received_at?: string | null; preparation_started_at?: string | null; preparation_completed_at?: string | null;
  ready_at?: string | null; handover_at?: string | null; delivered_at?: string | null; verified_at?: string | null; payment_confirmed_at?: string | null;
}
export type StepState = 'done' | 'current' | 'todo';
export interface Step { key: string; label: string; at: string | null; state: StepState }
export interface Progress { main: Step[]; fork: Step[]; completed: boolean; cancelled: boolean }

const MAIN: [string, string, keyof Milestones][] = [
  ['registered', 'Registered', 'registered_at'], ['received', 'Received in warehouse', 'warehouse_received_at'], ['prep_start', 'Preparation started', 'preparation_started_at'],
  ['prep_done', 'Preparation complete', 'preparation_completed_at'], ['ready', 'Ready for collection', 'ready_at'], ['handover', 'Handed to customer', 'handover_at'], ['delivered', 'Delivery recorded', 'delivered_at'],
];
const FORK: [string, string, keyof Milestones][] = [['verified', 'Delivery verified', 'verified_at'], ['paid', 'Payment confirmed', 'payment_confirmed_at']];

export function orderProgress(m: Milestones | null | undefined, cancelled = false): Progress {
  const get = (k: keyof Milestones) => m?.[k] ?? null; let currentUsed = false;
  const main: Step[] = MAIN.map(([key, label, f]) => {
    const at = get(f); if (at) return { key, label, at, state: 'done' as const };
    const state = !currentUsed && !cancelled ? 'current' as const : 'todo' as const; currentUsed = true; return { key, label, at: null, state };
  });
  const delivered = main[main.length - 1].state === 'done';
  const fork: Step[] = FORK.map(([key, label, f]) => { const at = get(f); return at ? { key, label, at, state: 'done' as const } : { key, label, at: null, state: delivered && !cancelled ? 'current' as const : 'todo' as const }; });
  return { main, fork, completed: fork.every((s) => s.state === 'done') && delivered, cancelled };
}
