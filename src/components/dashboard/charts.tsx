import Link from 'next/link';

/** Server-rendered SVG charts: no client JavaScript, readable without a pointer, each with a text alternative and a data table. Colours pass 3:1 on white; meaning is never colour-only. */
const PAL = { bar: '#1d4ed8', bar2: '#9ca3af', line: '#0f766e', warn: '#b45309', grid: '#e5e7eb', text: '#374151' };
export interface Bar { label: string; value: number; href?: string; sub?: string }

export function ChartFrame({ title, caption, children, table, empty }: { title: string; caption?: string; children: React.ReactNode; table?: { head: string[]; rows: (string | number)[][] }; empty?: boolean }) {
  return (
    <figure className="min-w-0 rounded-lg border border-gray-200 bg-white p-3">
      <figcaption className="mb-2"><span className="block text-sm font-semibold text-gray-900">{title}</span>{caption && <span className="block text-xs text-gray-600">{caption}</span>}</figcaption>
      {empty ? <p role="status" className="py-8 text-center text-sm text-gray-600">No data in this period.</p> : children}
      {table && !empty && (
        <details className="mt-2 text-xs"><summary className="cursor-pointer text-blue-800 underline">Show data table</summary>
          <div className="mt-1 overflow-x-auto"><table className="w-full min-w-[16rem] text-left"><thead><tr>{table.head.map((h) => <th key={h} scope="col" className="border-b border-gray-300 py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="border-b border-gray-100 py-1 pr-3 tabular-nums">{c}</td>)}</tr>)}</tbody></table></div></details>
      )}
    </figure>
  );
}

/** Vertical bars over time; zero buckets are drawn as an empty slot (a real 0). Labels are thinned to fit. */
export function ColumnChart({ title, caption, points, unit = 'orders', color = PAL.bar }: { title: string; caption?: string; points: { label: string; value: number; href?: string }[]; unit?: string; color?: string }) {
  const W = 640, H = 200, L = 34, B = 26, T = 8; const max = Math.max(1, ...points.map((p) => p.value)); const step = Math.ceil(max / 4); const top = step * 4; const bw = (W - L) / Math.max(1, points.length);
  const every = Math.max(1, Math.ceil(points.length / 10)); const total = points.reduce((s, p) => s + p.value, 0);
  return (
    <ChartFrame title={title} caption={caption} empty={points.length === 0} table={{ head: ['Period', unit], rows: points.map((p) => [p.label, p.value]) }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${total} ${unit} across ${points.length} periods`} className="h-auto w-full">
        {[0, 1, 2, 3, 4].map((i) => { const y = T + (H - B - T) * (1 - i / 4); return <g key={i}><line x1={L} x2={W} y1={y} y2={y} stroke={PAL.grid} /><text x={L - 4} y={y + 3} textAnchor="end" fontSize="10" fill={PAL.text}>{step * i}</text></g>; })}
        {points.map((p, i) => { const h = (p.value / top) * (H - B - T); const x = L + i * bw; const bar = <rect x={x + bw * 0.12} y={H - B - h} width={Math.max(1, bw * 0.76)} height={Math.max(0, h)} fill={color}><title>{`${p.label}: ${p.value} ${unit}`}</title></rect>;
          return <g key={i}>{p.href && p.value > 0 ? <a href={p.href} aria-label={`${p.label}: ${p.value} ${unit} — show orders`}>{bar}</a> : bar}{i % every === 0 && <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="10" fill={PAL.text}>{p.label}</text>}</g>; })}
      </svg>
    </ChartFrame>
  );
}

/** Percentage line over time; gaps where the rate is N/A (no denominator) — never drawn as 0 %. */
export function LineChart({ title, caption, points, color = PAL.line }: { title: string; caption?: string; points: { label: string; value: number | null; detail?: string }[]; color?: string }) {
  const W = 640, H = 200, L = 38, B = 26, T = 8; const n = points.length; const x = (i: number) => L + (n <= 1 ? (W - L) / 2 : (i * (W - L - 8)) / (n - 1)); const y = (v: number) => T + (H - B - T) * (1 - v / 100);
  const segs: string[] = []; let cur = ''; points.forEach((p, i) => { if (p.value === null) { if (cur) segs.push(cur); cur = ''; } else cur += `${cur ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)} `; }); if (cur) segs.push(cur);
  const every = Math.max(1, Math.ceil(n / 10)); const known = points.filter((p) => p.value !== null).length;
  return (
    <ChartFrame title={title} caption={caption} empty={n === 0 || known === 0} table={{ head: ['Period', 'Rate', 'Detail'], rows: points.map((p) => [p.label, p.value === null ? 'N/A' : `${p.value.toFixed(1)}%`, p.detail ?? '']) }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${known} of ${n} periods have a rate`} className="h-auto w-full">
        {[0, 25, 50, 75, 100].map((g) => <g key={g}><line x1={L} x2={W} y1={y(g)} y2={y(g)} stroke={PAL.grid} /><text x={L - 4} y={y(g) + 3} textAnchor="end" fontSize="10" fill={PAL.text}>{g}%</text></g>)}
        {segs.map((d, i) => <path key={i} d={d} fill="none" stroke={color} strokeWidth="2" />)}
        {points.map((p, i) => p.value !== null && <circle key={i} cx={x(i)} cy={y(p.value)} r="3" fill={color}><title>{`${p.label}: ${p.value.toFixed(1)}%${p.detail ? ` (${p.detail})` : ''}`}</title></circle>)}
        {points.map((p, i) => i % every === 0 && <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill={PAL.text}>{p.label}</text>)}
      </svg>
    </ChartFrame>
  );
}

/** Horizontal bars with the value written at the end (never colour-only). Each bar can link to its order list. */
export function HBarChart({ title, caption, bars, unit = 'orders', color = PAL.bar, emptyNote }: { title: string; caption?: string; bars: Bar[]; unit?: string; color?: string; emptyNote?: string }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <ChartFrame title={title} caption={caption} empty={bars.length === 0} table={{ head: ['Item', unit, ''], rows: bars.map((b) => [b.label, b.value, b.sub ?? '']) }}>
      <ul className="space-y-1.5" aria-label={title}>
        {bars.map((b, i) => (
          <li key={i} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-xs sm:grid-cols-[minmax(0,9rem)_1fr_auto]">
            <span className="truncate" title={b.label}>{b.label}</span>
            <span className="h-3 rounded bg-gray-100" aria-hidden="true"><span className="block h-3 rounded" style={{ width: `${(b.value / max) * 100}%`, background: color }} /></span>
            {b.href ? <Link href={b.href} prefetch={false} className="tabular-nums font-medium text-blue-800 underline">{b.value}{b.sub ? ` · ${b.sub}` : ''}</Link> : <span className="tabular-nums font-medium">{b.value}{b.sub ? ` · ${b.sub}` : ''}</span>}
          </li>))}
      </ul>
      {bars.length === 0 && emptyNote && <p className="text-sm text-gray-600">{emptyNote}</p>}
    </ChartFrame>
  );
}

/** One stacked bar for a two-part split (e.g. delivered vs pending) with counts and percentages in text. */
export function SplitBar({ title, caption, a, b, href }: { title: string; caption?: string; a: { label: string; value: number; href?: string }; b: { label: string; value: number; href?: string }; href?: string }) {
  const t = a.value + b.value; void href;
  return (
    <ChartFrame title={title} caption={caption} empty={t === 0} table={{ head: ['Part', 'Orders', 'Share'], rows: [[a.label, a.value, t ? `${((a.value / t) * 100).toFixed(1)}%` : 'N/A'], [b.label, b.value, t ? `${((b.value / t) * 100).toFixed(1)}%` : 'N/A']] }}>
      <div className="flex h-5 overflow-hidden rounded" role="img" aria-label={`${a.label} ${a.value}, ${b.label} ${b.value}`}><span style={{ width: `${(a.value / (t || 1)) * 100}%`, background: PAL.bar }} /><span style={{ width: `${(b.value / (t || 1)) * 100}%`, background: PAL.bar2 }} /></div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {[[a, PAL.bar], [b, PAL.bar2]].map(([x, col]) => { const p = x as typeof a; return <li key={p.label} className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: col as string }} />{p.href ? <Link href={p.href} prefetch={false} className="underline text-blue-800">{p.label}</Link> : p.label}: <b className="tabular-nums">{p.value}</b> ({t ? ((p.value / t) * 100).toFixed(1) : 'N/A'}%)</li>; })}
      </ul>
    </ChartFrame>
  );
}
