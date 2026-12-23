'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/browser';
import { SyncCore, type SyncStatus, type SyncEvent, type ChannelStatus } from '@/lib/realtime/core';

const LABEL: Record<SyncStatus, string> = { connecting: 'Connecting…', live: 'Live', reconnecting: 'Reconnecting…', offline: 'Offline — data may be out of date', paused: 'Live (paused while this tab is hidden)' };
const DOT: Record<SyncStatus, string> = { connecting: 'bg-control', live: 'bg-done-fill', reconnecting: 'bg-wait-fill', offline: 'bg-late-fill', paused: 'bg-control' };

/** Keeps every open page current. One scoped subscription to the data-free signal table; row-level security decides which signals this user receives.
 *  Cleans up when the tab closes, the user signs out (navigation) or the layout unmounts. */
export function SyncProvider() {
  const router = useRouter(); const [status, setStatus] = useState<SyncStatus>('connecting'); const refreshRef = useRef(router.refresh);
  useEffect(() => { refreshRef.current = router.refresh; }, [router]);
  useEffect(() => {
    const supabase = createClient();
    const core = new SyncCore({
      refresh: () => refreshRef.current(),
      isVisible: () => document.visibilityState === 'visible', now: () => Date.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h as number), setStatus,
      fetchBaseline: async () => { const { data, error } = await supabase.from('sync_events').select('id').order('id', { ascending: false }).limit(1); return error ? null : (data?.[0]?.id ?? 0); },
      fetchMissed: async (after) => { const { data, error } = await supabase.from('sync_events').select('id, entity, order_id').gt('id', after).order('id').limit(500); return { events: (data ?? []) as SyncEvent[], error: Boolean(error) || (data?.length ?? 0) === 500 }; },
    });
    void core.start();
    const channel = supabase.channel('sync-signals')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sync_events' }, (p) => core.handleEvent(p.new as SyncEvent))
      .subscribe((s) => { void core.handleStatus(s as ChannelStatus); });
    const vis = () => core.handleVisibility(); const on = () => core.handleOnline(true); const off = () => core.handleOnline(false);
    document.addEventListener('visibilitychange', vis); window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', on); window.removeEventListener('offline', off); core.stop(); void supabase.removeChannel(channel); };
  }, []);
  const degraded = status === 'offline' || status === 'reconnecting';
  return (
    <>
      <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-note text-muted" data-sync-status={status}>
        <span aria-hidden="true" className={`size-2 rounded-full ${DOT[status]}`} /><span className={status === 'live' ? 'sr-only md:not-sr-only' : ''}>{LABEL[status]}</span>
      </span>
      {degraded && <div className="fixed inset-x-0 top-0 z-40 bg-wait-bg px-4 py-1.5 text-center text-note font-medium text-wait-text" data-sync-banner>{status === 'offline' ? 'Connection lost. The data on this page may be out of date.' : 'Reconnecting. The data on this page may be out of date.'}</div>}
    </>
  );
}
