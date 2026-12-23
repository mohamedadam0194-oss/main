'use client';
import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';

/** Side sheet over the current page. Native <dialog> gives focus trapping, Escape and a backdrop; closing removes ?peek= so the URL is the state. */
export function SheetFrame({ title, children }: { title: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null); const router = useRouter();
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const close = () => { const u = new URLSearchParams(window.location.search); u.delete('peek'); const s = u.toString(); router.replace(s ? `${window.location.pathname}?${s}` : window.location.pathname, { scroll: false }); };
  return (
    <dialog ref={ref} aria-label={title} onClose={close} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }} className="so-sheet m-0 ms-auto h-dvh max-h-none w-full max-w-md overflow-y-auto rounded-none border-s border-line bg-surface p-0 text-ink shadow-float">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface px-4 py-3">
        <h2 className="text-section">{title}</h2>
        <button type="button" onClick={() => ref.current?.close()} aria-label="Close order sheet" className="grid size-11 place-items-center rounded-control hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand"><X size={20} aria-hidden /></button>
      </div>
      <div className="p-4">{children}</div>
    </dialog>
  );
}
