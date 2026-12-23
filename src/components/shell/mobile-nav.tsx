'use client';
import { useRef } from 'react';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { BottomBar, NavLinks, type NavCounts } from './nav-links';
import { BAR_PAGES, isActive } from '@/lib/nav';

/** Phone navigation: a bottom bar plus a "More" sheet (native modal <dialog>: focus is trapped, Escape closes, focus returns to the button). */
export function MobileNav({ isAdmin, counts }: { isAdmin: boolean; counts?: NavCounts }) {
  const ref = useRef<HTMLDialogElement>(null); const path = usePathname();
  const moreActive = !BAR_PAGES.some((h) => isActive(path, h)) && path !== '/';
  return (
    <>
      <BottomBar counts={counts} onMore={() => ref.current?.showModal()} moreActive={moreActive} />
      <dialog ref={ref} aria-label="More pages" onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
        className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[80vh] w-full max-w-none overflow-y-auto rounded-b-none rounded-t-band p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <div className="mb-2 flex items-center justify-between"><h2 className="text-section">More</h2>
          <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="grid size-11 place-items-center rounded-control hover:bg-sunken"><X size={20} aria-hidden /></button></div>
        <NavLinks isAdmin={isAdmin} counts={counts} variant="sheet" onNavigate={() => ref.current?.close()} />
      </dialog>
    </>
  );
}
