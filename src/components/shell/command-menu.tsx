'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search, CornerDownLeft } from 'lucide-react';

export interface Command { id: string; label: string; href: string; hint?: string }

/** Ctrl/⌘K or the visible search field. Jumps to a page, or searches orders by number or customer. Nothing here changes data. */
export function CommandMenu({ pages }: { pages: Command[] }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [i, setI] = useState(0);
  const ref = useRef<HTMLDialogElement>(null); const input = useRef<HTMLInputElement>(null); const router = useRouter();
  const term = q.trim();
  const items = useMemo<Command[]>(() => {
    const m = pages.filter((p) => !term || p.label.toLowerCase().includes(term.toLowerCase()));
    return term ? [{ id: 'search', label: `Search orders for “${term}”`, href: `/orders?q=${encodeURIComponent(term)}`, hint: 'Orders' }, ...m] : m;
  }, [pages, term]);
  useEffect(() => { const on = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); } }; window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on); }, []);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) { d.showModal(); input.current?.focus(); } if (!open && d.open) d.close(); }, [open]);
  const go = (c: Command | undefined) => { if (!c) return; setOpen(false); setQ(''); setI(0); router.push(c.href); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setI((n) => Math.min(items.length - 1, n + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI((n) => Math.max(0, n - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[i]); }
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex h-10 min-w-10 items-center gap-2 rounded-control border border-control bg-surface px-2.5 text-body text-muted hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand min-[720px]:w-64">
        <Search size={20} aria-hidden /><span className="sr-only min-[720px]:not-sr-only">Search or jump to…</span><kbd aria-hidden className="ms-auto hidden rounded-badge border border-line px-1.5 text-note min-[720px]:inline">Ctrl K</kbd>
      </button>
      <dialog ref={ref} aria-label="Search and jump to" onClose={() => setOpen(false)} onClick={(e) => { if (e.target === ref.current) setOpen(false); }} className="so-cmd m-auto mt-[12vh] w-[min(36rem,calc(100vw-2rem))] rounded-band border border-line bg-surface p-0 text-ink shadow-float">
        <div className="flex items-center gap-2 border-b border-line px-3"><Search size={20} aria-hidden className="text-muted" />
          <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={onKey} role="combobox" aria-expanded aria-controls="cmd-list" aria-activedescendant={items[i] ? `cmd-${items[i].id}` : undefined} aria-label="Search orders or jump to a page" placeholder="Order number, customer, or page" className="h-12 flex-1 bg-transparent text-body outline-none focus-visible:outline-none placeholder:text-muted" /></div>
        <ul id="cmd-list" role="listbox" aria-label="Results" className="max-h-80 overflow-y-auto p-1">
          {items.map((c, n) => <li key={c.id} id={`cmd-${c.id}`} role="option" aria-selected={n === i} onMouseEnter={() => setI(n)} onClick={() => go(c)} className={`flex min-h-11 cursor-pointer items-center justify-between rounded-control px-3 text-body ${n === i ? 'bg-sunken' : ''}`}><span>{c.label}</span>{n === i ? <CornerDownLeft size={16} aria-hidden className="text-muted" /> : c.hint ? <span className="text-note text-muted">{c.hint}</span> : null}</li>)}
          {items.length === 0 && <li className="px-3 py-4 text-body text-muted" role="status">Nothing matches.</li>}
        </ul>
      </dialog>
    </>
  );
}
