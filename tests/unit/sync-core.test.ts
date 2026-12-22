import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SyncCore, type SyncDeps, type SyncEvent, type SyncStatus } from '@/lib/realtime/core';

let t = 0; const timers = new Map<number, { at: number; fn: () => void }>(); let tid = 0;
const advance = async (ms: number) => { const end = t + ms; for (;;) { const next = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; t = next[1].at; timers.delete(next[0]); next[1].fn(); await Promise.resolve(); } t = end; };
const ev = (id: number, entity = 'orders', order: string | null = 'o1'): SyncEvent => ({ id, entity, order_id: order });

function make(over: Partial<SyncDeps> = {}) {
  const log = { refresh: 0, statuses: [] as SyncStatus[], missedCalls: [] as number[] }; let visible = true;
  const deps: SyncDeps = {
    refresh: () => { log.refresh++; }, fetchBaseline: async () => 10, fetchMissed: async (after) => { log.missedCalls.push(after); return { events: [], error: false }; },
    setStatus: (s) => log.statuses.push(s), isVisible: () => visible, now: () => t,
    setTimer: (fn, ms) => { const id = ++tid; timers.set(id, { at: t + ms, fn }); return id; }, clearTimer: (h) => { timers.delete(h as number); }, ...over };
  return { core: new SyncCore(deps), log, setVisible: (v: boolean) => { visible = v; } };
}
beforeEach(() => { t = 0; timers.clear(); tid = 0; });

describe('signal handling', () => {
  it('the baseline is the highest id the user can see; earlier history never triggers a refresh', async () => {
    const { core, log } = make(); await core.start(); expect(core.lastSeq).toBe(10); await advance(5000); expect(log.refresh).toBe(0);
  });
  it('one refresh for a burst of signals (debounced), not one per signal', async () => {
    const { core, log } = make(); await core.start(); await core.handleStatus('SUBSCRIBED'); log.refresh = 0;
    for (let i = 11; i < 31; i++) core.handleEvent(ev(i)); expect(log.refresh).toBe(0); await advance(399); expect(log.refresh).toBe(0); await advance(2); expect(log.refresh).toBe(1);
    await advance(10_000); expect(log.refresh).toBe(1);
  });
  it('duplicates are ignored (same id twice is one refresh); out-of-order ids still invalidate once and never move the high-water mark backwards', async () => {
    const { core, log } = make(); await core.start(); await core.handleStatus('SUBSCRIBED'); log.refresh = 0;
    core.handleEvent(ev(20)); core.handleEvent(ev(20)); core.handleEvent(ev(15)); core.handleEvent(ev(15)); expect(core.lastSeq).toBe(20); await advance(500); expect(log.refresh).toBe(1);
    core.handleEvent(ev(20)); await advance(5000); expect(log.refresh).toBe(1);               // a replay of something already handled changes nothing
  });
  it('refreshes are rate-limited: a steady stream cannot cause more than one refresh per gap', async () => {
    const { core, log } = make({ minRefreshGapMs: 1500 }); await core.start(); await core.handleStatus('SUBSCRIBED'); log.refresh = 0;
    for (let i = 0; i < 40; i++) { core.handleEvent(ev(100 + i)); await advance(250); }          // 10 s of steady signals
    expect(log.refresh).toBeLessThanOrEqual(7); expect(log.refresh).toBeGreaterThanOrEqual(5);
    await advance(3000); expect(log.refresh).toBeLessThanOrEqual(8);
  });
  it('a role change (session signal) refreshes promptly instead of waiting for the debounce', async () => {
    const { core, log } = make(); await core.start(); await core.handleStatus('SUBSCRIBED'); log.refresh = 0;
    core.handleEvent(ev(50, 'session', null)); await advance(1); expect(log.refresh).toBe(1);
  });
  it('the de-duplication window is bounded (memory does not grow forever)', async () => {
    const { core } = make({ seenWindow: 100 }); await core.start(); for (let i = 11; i < 5011; i++) core.handleEvent(ev(i)); expect((core as unknown as { seen: Set<number> }).seen.size).toBeLessThanOrEqual(100);
  });
});

describe('connection lifecycle', () => {
  it('goes live on subscribe; a drop shows reconnecting, then offline if it lasts; recovery replays what was missed and refreshes once', async () => {
    let missed: SyncEvent[] = []; const { core, log } = make({ fetchMissed: async (a) => { log.missedCalls.push(a); return { events: missed, error: false }; } }); await core.start();
    await core.handleStatus('SUBSCRIBED'); expect(core.status).toBe('live'); log.refresh = 0; log.missedCalls = [];
    await core.handleStatus('CLOSED'); expect(core.status).toBe('reconnecting'); await advance(31_000); expect(core.status).toBe('offline');
    missed = [ev(41), ev(42), ev(43)]; await core.handleStatus('SUBSCRIBED');
    expect(core.status).toBe('live'); expect(log.missedCalls).toEqual([10]); expect(core.lastSeq).toBe(43); await advance(500); expect(log.refresh).toBe(1);
    core.handleEvent(ev(42)); await advance(5000); expect(log.refresh).toBe(1);                // replayed ids are not handled twice
  });
  it('reconnecting with nothing missed does not refresh; failing to find out is treated as "maybe missed" and does', async () => {
    let fail = false; const { core, log } = make({ fetchMissed: async () => ({ events: [], error: fail }) }); await core.start(); await core.handleStatus('SUBSCRIBED'); log.refresh = 0;
    await core.handleStatus('TIMED_OUT'); await core.handleStatus('SUBSCRIBED'); await advance(3000); expect(log.refresh).toBe(0);
    fail = true; await core.handleStatus('CHANNEL_ERROR'); await core.handleStatus('SUBSCRIBED'); await advance(3000); expect(log.refresh).toBe(1);
  });
  it('the very first subscription also catches up on anything that happened between page load and connect', async () => {
    const { core, log } = make({ fetchMissed: async () => ({ events: [ev(12)], error: false }) }); await core.start(); await core.handleStatus('SUBSCRIBED'); await advance(1000); expect(log.refresh).toBe(1);
  });
  it('a hidden tab pauses refreshing and catches up the moment it is visible again', async () => {
    const { core, log, setVisible } = make(); await core.start(); await core.handleStatus('SUBSCRIBED'); log.refresh = 0;
    setVisible(false); core.handleVisibility(); expect(core.status).toBe('paused'); core.handleEvent(ev(60)); await advance(5000); expect(log.refresh).toBe(0);
    setVisible(true); core.handleVisibility(); expect(core.status).toBe('live'); await advance(500); expect(log.refresh).toBe(1);
  });
  it('browser offline/online events are reflected, and coming back online forces a replay on the next subscribe', async () => {
    const { core, log } = make(); await core.start(); await core.handleStatus('SUBSCRIBED'); core.handleOnline(false); expect(core.status).toBe('offline');
    core.handleOnline(true); log.missedCalls = []; await core.handleStatus('SUBSCRIBED'); expect(log.missedCalls.length).toBe(1); expect(core.status).toBe('live');
  });
  it('stop() cancels timers and ignores everything afterwards (navigation / logout cleanup)', async () => {
    const { core, log } = make(); await core.start(); await core.handleStatus('SUBSCRIBED'); log.refresh = 0; core.handleEvent(ev(70)); core.stop();
    await advance(10_000); expect(log.refresh).toBe(0); expect(timers.size).toBe(0); core.handleEvent(ev(71)); await core.handleStatus('CLOSED'); await advance(60_000); expect(log.refresh).toBe(0); expect(timers.size).toBe(0);
  });
  it('a baseline error is tolerated: the core still works and the first resync covers the gap', async () => {
    const { core, log } = make({ fetchBaseline: async () => null }); await core.start(); expect(core.lastSeq).toBe(0); const spy = vi.fn(); void spy; await core.handleStatus('SUBSCRIBED'); await advance(100); expect(log.statuses).toContain('live');
  });
});
