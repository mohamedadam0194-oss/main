'use client';
import { useRef } from 'react';
import { NavLinks } from './nav-links';

/** Mobile navigation in a native modal <dialog>: focus is trapped, Escape closes, focus returns to the button. */
export function MobileNav({ isAdmin }: { isAdmin: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} aria-haspopup="dialog"
        className="rounded border border-gray-400 px-3 py-1.5 text-sm font-medium lg:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
        Menu
      </button>
      <dialog ref={ref} aria-label="Navigation" onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
        className="m-0 h-full max-h-none w-72 max-w-[85vw] bg-white p-4 shadow-xl backdrop:bg-black/40">
        <div className="mb-4 flex items-center justify-between">
          <span className="font-semibold">Sales Operations</span>
          <button type="button" onClick={() => ref.current?.close()} className="rounded border border-gray-400 px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-blue-700">Close</button>
        </div>
        <NavLinks isAdmin={isAdmin} onNavigate={() => ref.current?.close()} />
      </dialog>
    </>
  );
}
