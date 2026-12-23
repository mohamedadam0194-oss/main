import { z } from 'zod';
import { QUEUE_KEYS, WARNINGS } from '@/domain/queues';
import { DATE_PRESETS, presetRange, customRange, type DateRange } from './date-presets';

export const PAGE_SIZES = [10, 25, 50, 100] as const;

export interface ColumnDef { key: string; label: string; sortable?: boolean; defaultVisible?: boolean; virtual?: boolean }

const emptyToUndef = (v: unknown) => (v === '' ? undefined : v);
const raw = z.object({
  q: z.preprocess(emptyToUndef, z.string().trim().max(100).optional()),
  page: z.preprocess(emptyToUndef, z.coerce.number().int().min(1).max(100000).catch(1)).default(1),
  size: z.preprocess(emptyToUndef, z.coerce.number().int().refine((n) => (PAGE_SIZES as readonly number[]).includes(n)).catch(25)).default(25),
  sort: z.preprocess(emptyToUndef, z.string().max(40).optional()),
  dir: z.preprocess(emptyToUndef, z.enum(['asc', 'desc']).catch('desc')).default('desc'),
  status: z.preprocess(emptyToUndef, z.string().max(40).optional()),
  payment: z.preprocess(emptyToUndef, z.enum(['Pending', 'Confirmed']).optional().catch(undefined)),
  queue: z.preprocess(emptyToUndef, z.enum(QUEUE_KEYS).optional().catch(undefined)),
  warn: z.preprocess(emptyToUndef, z.enum(WARNINGS.map((w) => w.key) as [string, ...string[]]).optional().catch(undefined)),
  rep: z.preprocess(emptyToUndef, z.string().uuid().optional().catch(undefined)),
  dept: z.preprocess(emptyToUndef, z.string().uuid().optional().catch(undefined)),
  range: z.preprocess(emptyToUndef, z.enum(DATE_PRESETS).optional().catch(undefined)),
  from: z.preprocess(emptyToUndef, z.string().max(10).optional()),
  to: z.preprocess(emptyToUndef, z.string().max(10).optional()),
  cols: z.preprocess(emptyToUndef, z.string().max(300).optional()),
});
export type RawParams = Record<string, string | string[] | undefined>;

export interface ListQuery {
  q?: string; page: number; size: number; sort: string; dir: 'asc' | 'desc'; status?: string; rep?: string; dept?: string; queue?: string; warn?: string; payment?: string;
  range?: (typeof DATE_PRESETS)[number]; from?: string; to?: string; columns: string[]; dateRange: DateRange | null; rangeError?: string;
}

/** Parses untrusted URL params. Unknown sort keys/columns fall back to defaults (allow-list), bad values never throw. */
export function parseListQuery(params: RawParams, columns: ColumnDef[], opts: { defaultSort: string; defaultDir?: 'asc' | 'desc'; statusValues?: readonly string[]; now?: Date }): ListQuery {
  const flat = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, Array.isArray(v) ? (k === 'cols' ? v.join(',') : v[0]) : v]));
  const r = raw.parse(flat);
  if (!('dir' in flat) || flat.dir === '' || flat.dir === undefined) r.dir = opts.defaultDir ?? r.dir;
  const sortable = columns.filter((c) => c.sortable).map((c) => c.key);
  const sort = r.sort && sortable.includes(r.sort) ? r.sort : opts.defaultSort;
  const known = columns.map((c) => c.key);
  const picked = r.cols ? r.cols.split(',').filter((k) => known.includes(k)) : [];
  const defaults = columns.filter((c) => c.defaultVisible !== false).map((c) => c.key);
  const visible = picked.length ? picked : defaults;
  let dateRange: DateRange | null = null; let rangeError: string | undefined;
  if (r.range === 'custom') { dateRange = customRange(r.from ?? '', r.to ?? ''); if (!dateRange) rangeError = 'Enter a valid start and end date (start must not be after end).'; }
  else if (r.range) dateRange = presetRange(r.range, opts.now);
  const status = r.status && (!opts.statusValues || opts.statusValues.includes(r.status)) ? r.status : undefined;
  return { q: r.q, page: r.page, size: r.size, sort, dir: r.dir, status, rep: r.rep, dept: r.dept, queue: r.queue, warn: r.warn, payment: r.payment, range: r.range, from: r.from, to: r.to, columns: columns.map((c) => c.key).filter((k) => visible.includes(k)), dateRange, rangeError };
}

/** PostgREST `or`/`ilike` filter values must not contain syntax characters. Strip them rather than escape (search is best-effort text). */
export function safeSearchTerm(q: string): string {
  return q.replace(/[%_\\,()*"'`:;]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Builds a URL that keeps every active param and overrides some (null removes). Used by sort, pagination, drill-down and "back". */
export function hrefWith(base: string, current: RawParams, patch: Record<string, string | number | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(current)) { if (k === 'peek') continue; /* the order sheet never travels with sort, paging or filter links */ if (Array.isArray(v)) { for (const y of v) if (y !== '') sp.append(k, y); continue; } const x = v; if (x !== undefined && x !== '') sp.set(k, x); }
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined || v === '') sp.delete(k); else sp.set(k, String(v)); }
  const s = sp.toString(); return s ? `${base}?${s}` : base;
}
