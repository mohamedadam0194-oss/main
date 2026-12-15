// Standard formats (decision ST-01: Africa/Cairo, English LTR, EGP). All dates are stored UTC and shown in the business timezone.
export const BUSINESS_TZ = 'Africa/Cairo';

const dt = new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const d = new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TZ, day: '2-digit', month: 'short', year: 'numeric' });
const num = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export const EMPTY = '—';

export function formatDateTime(v: string | Date | null | undefined): string {
  if (!v) return EMPTY; const x = new Date(v); return Number.isNaN(x.getTime()) ? EMPTY : dt.format(x);
}
export function formatDate(v: string | Date | null | undefined): string {
  if (!v) return EMPTY; const x = new Date(v); return Number.isNaN(x.getTime()) ? EMPTY : d.format(x);
}
export function formatNumber(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return EMPTY; const n = Number(v); return Number.isFinite(n) ? num.format(n) : EMPTY;
}
/** Money: amount is a numeric string from Postgres; null means hidden or unset (never shown as 0). */
export function formatMoney(v: number | string | null | undefined, currency = 'EGP'): string {
  const n = formatNumber(v); return n === EMPTY ? EMPTY : `${n} ${currency}`;
}

/** Elapsed time as "2d 3h", "5h 12m", "14m" or "<1m". Null/negative shows an em dash (never "0"). */
export function formatDuration(seconds: number | string | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds === '') return EMPTY;
  const n = Number(seconds); if (!Number.isFinite(n) || n < 0) return EMPTY;
  const m = Math.floor(n / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d > 0) return `${d}d ${h % 24}h`;
  if (h > 0) return `${h}h ${m % 60}m`;
  return m > 0 ? `${m}m` : '<1m';
}
