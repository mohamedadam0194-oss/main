'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Time-driven refresh: SLA states change with the clock even when nobody writes to the database, so the page re-renders on a timer
 *  (and when the tab becomes visible again). Does nothing while the tab is hidden. */
export function AutoRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') router.refresh(); };
    const id = setInterval(tick, Math.max(15, seconds) * 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [router, seconds]);
  return <span className="sr-only" aria-live="off">This page refreshes automatically every {seconds} seconds.</span>;
}
