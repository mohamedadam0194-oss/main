'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Remembers the chosen columns on this device. When a page is opened without a `cols` choice in the URL, the saved choice is put into the URL (so the URL stays the single source of the view). */
export function SavedLayout({ storageKey, hasCols }: { storageKey: string; hasCols: boolean }) {
  const router = useRouter();
  useEffect(() => {
    const key = `so-cols:${storageKey}`;
    try {
      const u = new URL(window.location.href);
      if (hasCols) { localStorage.setItem(key, JSON.stringify(u.searchParams.getAll('cols'))); return; }
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as string[] | null;
      if (Array.isArray(saved) && saved.length > 0 && saved.every((s) => /^[a-z_]{1,40}$/.test(s))) { for (const c of saved) u.searchParams.append('cols', c); router.replace(u.pathname + u.search, { scroll: false }); }
    } catch { /* storage unavailable: the default columns are used */ }
  }, [storageKey, hasCols, router]);
  return null;
}
