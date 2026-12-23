import Link from 'next/link';
import { ChartTip } from './chart-tip';

/** Server-rendered SVG charts: no client JavaScript, readable without a pointer, each with a text alternative and a data table. Colours pass 3:1 on white; meaning is never colour-only. */
const PAL = { bar: 'var(--chart-4)', bar2: 'var(--void-fill)', line: 'var(--chart-2)', warn: 'var(--chart-3)', grid: 'var(--line)', text: 'var(--muted)' };
export interface Bar { label: string; value: number; href?: string; sub?: string }

export function ChartFrame({ title, caption, children, table, empty }: { title: string; caption?: string; children: React.ReactNode; table?: { head: string[]; rows: (string | number)[][] }; empty?: boolean }) {
  return (
    <figure className="min-w-0 rounded-group border border-line bg-surface p-3">
      <figcaption className="mb-2"><span className="block text-body font-semibold text-ink">{title}</span>{caption && <span className="block text-note text-muted">{caption}</span>}</figcaption>
      {empty ? <p role="status" className="py-8 text-center text-body text-muted">No data in this period.</p> : <ChartTip>{children}</ChartTip>}
      {table && !empty && (
        <details className="mt-2 text-note"><summary className="cursor-pointer text-brand underline">Show data table</summary>
          <div className="mt-1 overflow-x-auto"><table className="w-full min-w-[16rem] text-start"><thead><tr>{table.head.map((h) => <th key={h} scope="col" className="border-b border-line py-1 pe-3 font-medium">{h}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="border-b border-line py-1 pe-3 tabular-nums">{c}</td>)}</tr>)}</tbody></table></div></details>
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
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${title}: ${total} ${unit} across ${points.length} periods`} className="h-auto w-full">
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
          <li key={i} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-note sm:grid-cols-[minmax(0,9rem)_1fr_auto]">
            <span className="truncate" title={b.label}>{b.label}</span>
            <span className="h-3 rounded-control bg-sunken" aria-hidden="true"><span className="block h-3 rounded" style={{ width: `${(b.value / max) * 100}%`, background: color }} /></span>
            {b.href ? <Link href={b.href} prefetch={false} className="inline-block min-h-6 min-w-6 py-1 text-right tabular-nums font-medium text-brand underline">{b.value}{b.sub ? ` · ${b.sub}` : ''}</Link> : <span className="tabular-nums font-medium">{b.value}{b.sub ? ` · ${b.sub}` : ''}</span>}
          </li>))}
      </ul>
      {bars.length === 0 && emptyNote && <p className="text-body text-muted">{emptyNote}</p>}
    </ChartFrame>
  );
}

/** One stacked bar for a two-part split (e.g. delivered vs pending) with counts and percentages in text. */
export function SplitBar({ title, caption, a, b, href }: { title: string; caption?: string; a: { label: string; value: number; href?: string }; b: { label: string; value: number; href?: string }; href?: string }) {
  const t = a.value + b.value; void href;
  return (
    <ChartFrame title={title} caption={caption} empty={t === 0} table={{ head: ['Part', 'Orders', 'Share'], rows: [[a.label, a.value, t ? `${((a.value / t) * 100).toFixed(1)}%` : 'N/A'], [b.label, b.value, t ? `${((b.value / t) * 100).toFixed(1)}%` : 'N/A']] }}>
      <div className="flex h-5 overflow-hidden rounded" role="img" aria-label={`${a.label} ${a.value}, ${b.label} ${b.value}`}><span style={{ width: `${(a.value / (t || 1)) * 100}%`, background: PAL.bar }} /><span style={{ width: `${(b.value / (t || 1)) * 100}%`, background: PAL.bar2 }} /></div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-note">
        {[[a, PAL.bar], [b, PAL.bar2]].map(([x, col]) => { const p = x as typeof a; return <li key={p.label} className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: col as string }} />{p.href ? <Link href={p.href} prefetch={false} className="inline-block min-h-6 py-1 text-brand underline">{p.label}</Link> : p.label}: <b className="tabular-nums">{p.value}</b> ({t ? ((p.value / t) * 100).toFixed(1) : 'N/A'}%)</li>; })}
      </ul>
    </ChartFrame>
  );
}

const SERIES_COLORS = ['var(--chart-4)', 'var(--chart-3)', 'var(--chart-2)', 'var(--chart-1)', 'var(--control)', 'var(--muted)'];
function Marker({ i, x, y, color }: { i: number; x: number; y: number; color: string }) {
  const s = 4; const k = i % 4;
  return k === 0 ? <circle cx={x} cy={y} r={s} fill={color} /> : k === 1 ? <rect x={x - s} y={y - s} width={s * 2} height={s * 2} fill={color} /> : k === 2 ? <polygon points={`${x},${y - s - 1} ${x + s + 1},${y + s} ${x - s - 1},${y + s}`} fill={color} /> : <polygon points={`${x},${y - s - 1} ${x + s + 1},${y} ${x},${y + s + 1} ${x - s - 1},${y}`} fill={color} />;
}
/** Several series on one count axis. Series differ by colour AND marker shape AND legend text, so it stays readable in greyscale and for colour-blind readers. At most six are drawn; every series is in the data table. */
export function MultiLineChart({ title, caption, labels, series, unit = 'orders', hidden = 0 }: { title: string; caption?: string; labels: string[]; series: { name: string; values: number[] }[]; unit?: string; hidden?: number }) {
  const W = 640, H = 220, L = 38, B = 26, T = 10; const drawn = series.slice(0, SERIES_COLORS.length); const n = labels.length;
  const max = Math.max(1, ...drawn.flatMap((s) => s.values)); const step = Math.ceil(max / 4); const top = step * 4; const x = (i: number) => L + (n <= 1 ? (W - L) / 2 : (i * (W - L - 8)) / (n - 1)); const y = (v: number) => T + (H - B - T) * (1 - v / top);
  const every = Math.max(1, Math.ceil(n / 10));
  return (
    <ChartFrame title={title} caption={caption} empty={n === 0 || series.length === 0 || series.every((s) => s.values.every((v) => v === 0))} table={{ head: ['Period', ...series.map((s) => s.name)], rows: labels.map((l, i) => [l, ...series.map((s) => s.values[i] ?? 0)]) }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${series.length} series over ${n} periods`} className="h-auto w-full">
        {[0, 1, 2, 3, 4].map((g) => <g key={g}><line x1={L} x2={W} y1={y(step * g)} y2={y(step * g)} stroke={PAL.grid} /><text x={L - 4} y={y(step * g) + 3} textAnchor="end" fontSize="10" fill={PAL.text}>{step * g}</text></g>)}
        {drawn.map((s, si) => <g key={s.name}><path d={s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} fill="none" stroke={SERIES_COLORS[si]} strokeWidth="2" />
          {s.values.map((v, i) => <g key={i}><Marker i={si} x={x(i)} y={y(v)} color={SERIES_COLORS[si]} /><title>{`${s.name} — ${labels[i]}: ${v} ${unit}`}</title></g>)}</g>)}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill={PAL.text}>{l}</text>)}
      </svg>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-note" aria-label="Legend">{drawn.map((s, i) => <li key={s.name} className="flex items-center gap-1"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><Marker i={i} x={7} y={7} color={SERIES_COLORS[i]} /></svg>{s.name}</li>)}</ul>
      {(hidden > 0 || series.length > drawn.length) && <p className="mt-1 text-note text-muted">Only the first {SERIES_COLORS.length} are drawn; all {series.length + hidden} are in the data table.</p>}
    </ChartFrame>
  );
}

/** Two stacked parts per row (e.g. delivered and pending per representative) with both counts written out. */
export function StackedBars({ title, caption, rows, aLabel, bLabel }: { title: string; caption?: string; aLabel: string; bLabel: string; rows: { label: string; a: number; b: number; hrefA?: string; hrefB?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.a + r.b));
  return (
    <ChartFrame title={title} caption={caption} empty={rows.length === 0 || rows.every((r) => r.a + r.b === 0)} table={{ head: ['Representative', aLabel, bLabel], rows: rows.map((r) => [r.label, r.a, r.b]) }}>
      <ul className="space-y-2" aria-label={title}>{rows.map((r) => (
        <li key={r.label} className="text-note"><div className="mb-0.5 flex justify-between gap-2"><span className="truncate" title={r.label}>{r.label}</span><span className="tabular-nums">
          {r.hrefA ? <Link href={r.hrefA} prefetch={false} className="inline-block min-h-6 py-1 text-brand underline">{aLabel} {r.a}</Link> : `${aLabel} ${r.a}`} · {r.hrefB ? <Link href={r.hrefB} prefetch={false} className="inline-block min-h-6 py-1 text-brand underline">{bLabel} {r.b}</Link> : `${bLabel} ${r.b}`}</span></div>
          <div className="flex h-3 overflow-hidden rounded-control bg-sunken" aria-hidden="true" style={{ width: `${((r.a + r.b) / max) * 100}%`, minWidth: '2px' }}><span style={{ width: `${r.a + r.b ? (r.a / (r.a + r.b)) * 100 : 0}%`, background: PAL.bar }} /><span style={{ width: `${r.a + r.b ? (r.b / (r.a + r.b)) * 100 : 0}%`, background: PAL.bar2 }} /></div></li>))}</ul>
      <p className="mt-2 flex gap-4 text-note"><span className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PAL.bar }} />{aLabel}</span><span className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PAL.bar2 }} />{bLabel}</span></p>
    </ChartFrame>
  );
}

/** A value (e.g. a mean duration) over time. Buckets with no measurements are gaps (N/A), never zero; the y axis labels come from `format`. */
export function ValueLineChart({ title, caption, points, format, color = PAL.line }: { title: string; caption?: string; points: { label: string; value: number | null; n: number }[]; format: (v: number) => string; color?: string }) {
  const W = 640, H = 200, L = 52, B = 26, T = 8; const n = points.length; const vals = points.map((p) => p.value).filter((v): v is number => v !== null); const max = Math.max(1, ...vals); const top = max * 1.1;
  const x = (i: number) => L + (n <= 1 ? (W - L) / 2 : (i * (W - L - 8)) / (n - 1)); const y = (v: number) => T + (H - B - T) * (1 - v / top);
  const segs: string[] = []; let cur = ''; points.forEach((p, i) => { if (p.value === null) { if (cur) segs.push(cur); cur = ''; } else cur += `${cur ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)} `; }); if (cur) segs.push(cur); const every = Math.max(1, Math.ceil(n / 10));
  return (
    <ChartFrame title={title} caption={caption} empty={n === 0 || vals.length === 0} table={{ head: ['Period', 'Mean', 'Orders measured'], rows: points.map((p) => [p.label, p.value === null ? 'N/A' : format(p.value), p.n]) }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${vals.length} of ${n} periods have a value`} className="h-auto w-full">
        {[0, 0.25, 0.5, 0.75, 1].map((g) => <g key={g}><line x1={L} x2={W} y1={y(top * g)} y2={y(top * g)} stroke={PAL.grid} /><text x={L - 4} y={y(top * g) + 3} textAnchor="end" fontSize="10" fill={PAL.text}>{format(top * g)}</text></g>)}
        {segs.map((d, i) => <path key={i} d={d} fill="none" stroke={color} strokeWidth="2" />)}
        {points.map((p, i) => p.value !== null && <circle key={i} cx={x(i)} cy={y(p.value)} r="3" fill={color}><title>{`${p.label}: ${format(p.value)} (n=${p.n})`}</title></circle>)}
        {points.map((p, i) => i % every === 0 && <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill={PAL.text}>{p.label}</text>)}
      </svg>
    </ChartFrame>
  );
}

const PART_COLORS = ['var(--chart-4)', 'var(--chart-3)', 'var(--chart-2)', 'var(--chart-1)'];
/** One bar split into several parts (a status distribution); every part has its count, share and link in text. */
export function PartsBar({ title, caption, parts }: { title: string; caption?: string; parts: { label: string; n: number; href?: string }[] }) {
  const t = parts.reduce((s, p) => s + p.n, 0);
  return (
    <ChartFrame title={title} caption={caption} empty={t === 0} table={{ head: ['Status', 'Orders', 'Share'], rows: parts.map((p) => [p.label, p.n, t ? `${((p.n / t) * 100).toFixed(1)}%` : 'N/A']) }}>
      <div className="flex h-5 overflow-hidden rounded-control bg-sunken" role="img" aria-label={parts.map((p) => `${p.label} ${p.n}`).join(', ')}>{parts.map((p, i) => <span key={p.label} style={{ width: `${(p.n / (t || 1)) * 100}%`, background: PART_COLORS[i % PART_COLORS.length] }} />)}</div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-note">{parts.map((p, i) => <li key={p.label} className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PART_COLORS[i % PART_COLORS.length] }} />
        {p.href && p.n > 0 ? <Link href={p.href} prefetch={false} className="inline-block min-h-6 py-1 text-brand underline">{p.label}</Link> : p.label}: <b className="tabular-nums">{p.n}</b> ({t ? ((p.n / t) * 100).toFixed(1) : 'N/A'}%)</li>)}</ul>
    </ChartFrame>
  );
}

/** Horizontal bars whose length is a duration and whose label is the duration in words. The longest is named in text ("longest"), never by colour alone. */
export function DurationBars({ title, caption, rows, note }: { title: string; caption?: string; rows: { label: string; seconds: number | null; text: string; n: number; href?: string; longest?: boolean; tag?: string }[]; note?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.seconds ?? 0)); const any = rows.some((r) => r.seconds !== null);
  return (
    <ChartFrame title={title} caption={caption} empty={!any} table={{ head: ['Stage', 'Mean', 'Orders (n)'], rows: rows.map((r) => [r.label, r.text, r.n]) }}>
      <ul className="space-y-2" aria-label={title}>{rows.map((r) => (
        <li key={r.label} className="text-note"><div className="mb-0.5 flex flex-wrap items-baseline justify-between gap-2"><span className={r.longest ? 'font-semibold' : ''}>{r.label}{r.tag && <span className="ms-1 rounded-control bg-sunken px-1 text-ink">{r.tag}</span>}{r.longest && <span className="ms-1 rounded-control bg-wait-bg px-1 font-medium text-wait-text">longest</span>}</span>
          <span className="tabular-nums">{r.href && r.n > 0 ? <Link href={r.href} prefetch={false} className="inline-block min-h-6 py-1 text-brand underline">{r.text}</Link> : r.text} <span className="text-muted">(n={r.n})</span></span></div>
          <div className="h-3 rounded-control bg-sunken" aria-hidden="true"><div className="h-3 rounded" style={{ width: `${r.seconds === null ? 0 : (r.seconds / max) * 100}%`, background: r.longest ? 'var(--chart-3)' : PAL.bar }} /></div></li>))}</ul>
      {note && <p className="mt-2 text-note text-muted">{note}</p>}
    </ChartFrame>
  );
}
/** One bar split into parts by SECONDS, so the parts add up to the whole (100 %). Each part is listed with its time and share. */
export function DurationShareBar({ title, caption, parts, total, note }: { title: string; caption?: string; total: string; parts: { label: string; seconds: number | null; share: number | null; n: number; text: string; href?: string }[]; note?: string }) {
  const sum = parts.reduce((s, p) => s + (p.seconds ?? 0), 0);
  return (
    <ChartFrame title={title} caption={caption} empty={sum === 0} table={{ head: ['Part', 'Time (sum over matched orders)', 'Share', 'Orders (n)'], rows: parts.map((p) => [p.label, p.text, p.share === null ? 'N/A' : `${p.share.toFixed(1)}%`, p.n]) }}>
      <div className="flex h-5 overflow-hidden rounded-control bg-sunken" role="img" aria-label={`${title}: ${parts.map((p) => `${p.label} ${p.share === null ? 'N/A' : p.share.toFixed(1) + '%'}`).join(', ')}`}>
        {parts.map((p, i) => <span key={p.label} style={{ width: `${sum ? ((p.seconds ?? 0) / sum) * 100 : 0}%`, background: PART_COLORS[i % PART_COLORS.length], borderRight: '1px solid var(--surface)' }} />)}</div>
      <ul className="mt-2 space-y-1 text-note">{parts.map((p, i) => <li key={p.label} className="flex items-start gap-1"><span aria-hidden="true" className="mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PART_COLORS[i % PART_COLORS.length] }} />
        <span>{p.href && p.n > 0 ? <Link href={p.href} prefetch={false} className="inline-block min-h-6 py-1 text-brand underline">{p.label}</Link> : p.label}: <b className="tabular-nums">{p.share === null ? 'N/A' : `${p.share.toFixed(1)}%`}</b> <span className="text-muted">({p.text} · n={p.n})</span></span></li>)}</ul>
      <p className="mt-1 text-note text-ink">Whole cycle (warehouse receipt → completion), mean: <b>{total}</b>. {note}</p>
    </ChartFrame>
  );
}
