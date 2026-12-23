'use client';
import { useRef, useState } from 'react';

/** Small client layer over a server-drawn SVG chart: shows the value under the pointer, or under keyboard focus, in a readout. The chart itself, its text alternative and its data table stay server-rendered. */
export function ChartTip({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null); const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const show = (el: Element | null) => {
    const hit = el?.closest('rect, circle, path, a'); const text = hit?.querySelector(':scope > title, :scope title')?.textContent ?? hit?.getAttribute('data-tip');
    const b = box.current?.getBoundingClientRect(); if (!hit || !text || !b) return setTip(null);
    const r = hit.getBoundingClientRect(); setTip({ text, x: Math.min(Math.max(r.left + r.width / 2 - b.left, 8), b.width - 8), y: Math.max(r.top - b.top - 6, 0) });
  };
  return (
    <div ref={box} className="so-chart relative" onPointerOver={(e) => show(e.target as Element)} onPointerLeave={() => setTip(null)} onFocus={(e) => show(e.target as Element)} onBlur={() => setTip(null)}>
      {children}
      {tip && <div role="status" aria-live="polite" className="pointer-events-none absolute z-10 max-w-60 -translate-x-1/2 -translate-y-full rounded-control bg-ink px-2 py-1 text-note text-canvas shadow-float" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
    </div>
  );
}
