/** Browser-side synchronisation logic, free of React and Supabase so it can be tested exhaustively.
 *  Realtime delivers data-free signals (id, entity, order id). A signal never carries data: the page re-reads through the permission-aware views
 *  (router.refresh), so a stale, duplicated, reordered or missed signal can only cause an extra refresh, never a wrong or unauthorised value. */
export interface SyncEvent { id: number; entity: string; order_id: string | null }
export type SyncStatus = 'connecting' | 'live' | 'reconnecting' | 'offline' | 'paused';
export type ChannelStatus = 'SUBSCRIBED' | 'CLOSED' | 'CHANNEL_ERROR' | 'TIMED_OUT';

export interface SyncDeps {
  refresh: () => void;                                                   // re-render the current page from the server
  fetchBaseline: () => Promise<number | null>;                           // highest signal id this user may see (null = unknown/error)
  fetchMissed: (afterId: number) => Promise<{ events: SyncEvent[]; error: boolean }>;
  setStatus: (s: SyncStatus) => void;
  isVisible: () => boolean;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (h: unknown) => void;
  debounceMs?: number; minRefreshGapMs?: number; offlineAfterMs?: number; seenWindow?: number;
}

export class SyncCore {
  lastSeq = 0; status: SyncStatus = 'connecting'; refreshes = 0;
  private seen = new Set<number>(); private order: number[] = [];
  private timer: unknown = null; private offlineTimer: unknown = null; private dirty = false; private lastRefresh = -Infinity; private everLive = false; private stopped = false; private disconnected = false;
  private readonly debounceMs: number; private readonly gap: number; private readonly offlineAfter: number; private readonly window: number;
  constructor(private d: SyncDeps) { this.debounceMs = d.debounceMs ?? 400; this.gap = d.minRefreshGapMs ?? 1500; this.offlineAfter = d.offlineAfterMs ?? 30_000; this.window = d.seenWindow ?? 2000; }

  private set(s: SyncStatus) { if (this.status !== s) { this.status = s; this.d.setStatus(s); } }

  async start() { const b = await this.d.fetchBaseline(); if (b !== null && b > this.lastSeq) this.lastSeq = b; this.set(this.status === 'connecting' ? 'connecting' : this.status); }

  /** A signal arrived. Duplicates are ignored; out-of-order ones still count (invalidation is idempotent). 'session' signals (role changes) refresh immediately. */
  handleEvent(ev: SyncEvent) {
    if (this.stopped || this.seen.has(ev.id)) return;
    this.seen.add(ev.id); this.order.push(ev.id); if (this.order.length > this.window) this.seen.delete(this.order.shift()!);
    if (ev.id > this.lastSeq) this.lastSeq = ev.id;
    this.schedule(ev.entity === 'session');
  }

  /** Channel state from Realtime. After any gap we replay what was missed (and refresh once) instead of trusting that nothing was lost. */
  async handleStatus(s: ChannelStatus) {
    if (this.stopped) return;
    if (s === 'SUBSCRIBED') {
      this.clearOffline(); const wasDown = this.disconnected || !this.everLive; this.disconnected = false; this.everLive = true; this.set(this.d.isVisible() ? 'live' : 'paused');
      if (wasDown) await this.resync();
      return;
    }
    this.disconnected = true; this.set('reconnecting');
    if (!this.offlineTimer) this.offlineTimer = this.d.setTimer(() => { this.offlineTimer = null; if (!this.stopped && this.disconnected) this.set('offline'); }, this.offlineAfter);
  }

  /** What changed while we were away? Any signal, or any failure to find out, means refresh. */
  async resync() {
    const r = await this.d.fetchMissed(this.lastSeq);
    if (this.stopped) return;
    if (r.error) { this.schedule(true); return; }
    for (const e of r.events) { this.seen.add(e.id); this.order.push(e.id); if (e.id > this.lastSeq) this.lastSeq = e.id; }
    if (r.events.length > 0) this.schedule(true);
  }

  handleVisibility() {
    if (this.stopped) return;
    if (!this.d.isVisible()) { if (this.status === 'live') this.set('paused'); return; }
    if (this.status === 'paused') this.set(this.disconnected ? 'reconnecting' : 'live');
    if (this.dirty) this.schedule(true);
  }
  handleOnline(online: boolean) { if (online) { this.disconnected = true; } else { this.disconnected = true; this.clearOffline(); this.set('offline'); } }

  stop() { this.stopped = true; if (this.timer) this.d.clearTimer(this.timer); this.clearOffline(); this.timer = null; }

  private clearOffline() { if (this.offlineTimer) { this.d.clearTimer(this.offlineTimer); this.offlineTimer = null; } }
  private schedule(urgent: boolean) {
    this.dirty = true; if (this.timer) return;
    const wait = urgent ? 0 : Math.max(this.debounceMs, this.lastRefresh + this.gap - this.d.now());
    this.timer = this.d.setTimer(() => { this.timer = null; this.fire(); }, Math.max(0, urgent ? Math.max(0, this.lastRefresh + 250 - this.d.now()) : wait));
  }
  private fire() {
    if (this.stopped || !this.dirty) return;
    if (!this.d.isVisible()) return;                                  // stays dirty; refreshed when the tab is visible again
    this.dirty = false; this.lastRefresh = this.d.now(); this.refreshes++; this.d.refresh();
  }
}
