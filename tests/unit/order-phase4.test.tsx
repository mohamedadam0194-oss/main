import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...(r as object)}>{children}</a> }));
import { orderProgress } from '@/lib/order-progress';
import { ProgressSteps } from '@/components/orders/progress-steps';
import { ActionButton } from '@/components/orders/action-button';

const full = { registered_at: 'a', warehouse_received_at: 'b', preparation_started_at: 'c', preparation_completed_at: 'd', ready_at: 'e', handover_at: 'f', delivered_at: 'g' };
describe('order progress (the forked path)', () => {
  it('a new order has registered as the next step, nothing done', () => {
    const p = orderProgress({}); expect(p.main[0].state).toBe('current'); expect(p.main.slice(1).every((s) => s.state === 'todo')).toBe(true); expect(p.fork.every((s) => s.state === 'todo')).toBe(true);
  });
  it('shows exactly one next step on the main path', () => {
    const p = orderProgress({ registered_at: 'a', warehouse_received_at: 'b' }); expect(p.main.filter((s) => s.state === 'current').map((s) => s.key)).toEqual(['prep_start']); expect(p.main.filter((s) => s.state === 'done')).toHaveLength(2);
  });
  it('after delivery both checks are open at once; completed only when both are done', () => {
    expect(orderProgress(full).fork.map((s) => s.state)).toEqual(['current', 'current']); expect(orderProgress(full).completed).toBe(false);
    expect(orderProgress({ ...full, verified_at: 'h' }).completed).toBe(false);
    expect(orderProgress({ ...full, verified_at: 'h', payment_confirmed_at: 'i' }).completed).toBe(true);
  });
  it('a cancelled order has no next step', () => { const p = orderProgress({ registered_at: 'a' }, true); expect([...p.main, ...p.fork].some((s) => s.state === 'current')).toBe(false); expect(p.cancelled).toBe(true); });
  it('never relies on colour alone: every step has words for its state', () => {
    const h = renderToStaticMarkup(<ProgressSteps milestones={{ registered_at: '2026-03-10T08:00:00Z' }} />);
    expect(h).toContain('Registered<span class="sr-only"> — done</span>'); expect(h).toContain('— next'); expect(h).toContain('— not yet'); expect(h).toContain('Completed');
  });
});
describe('confirmation dialog keeps its safeguards after the restyle', () => {
  const act = async () => ({ ok: true, message: 'x' });
  it('has all hidden fields, the idempotency key, a required reason and a native dialog', () => {
    const h = renderToStaticMarkup(<ActionButton action={act} label="Cancel order" reasonRequired destructive fields={{ orderId: 'o1', command: 'cancel', version: '3' }} />);
    expect(h).toContain('<dialog'); for (const n of ['orderId', 'command', 'version', 'key']) expect(h).toContain(`name="${n}"`); expect(h).toContain('name="reason" required');
  });
});
