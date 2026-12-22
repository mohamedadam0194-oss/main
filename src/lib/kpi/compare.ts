import type { Direction } from './dictionary';
import type { MetricValue } from './engine';

export type Verdict = 'favorable' | 'unfavorable' | 'neutral' | 'unchanged' | 'na';
export interface Change { abs: number | null; pct: number | null; pctState: 'value' | 'zero_base' | 'na'; verdict: Verdict; label: string }

/** Absolute change (percentage points for % metrics, seconds for durations), percentage change, zero-base handling and a metric-specific verdict. */
export function compareValues(cur: MetricValue, prev: MetricValue): Change {
  if (cur.state !== 'value' || prev.state !== 'value' || cur.value === null || prev.value === null) return { abs: null, pct: null, pctState: 'na', verdict: 'na', label: 'Not comparable (one of the periods has no value)' };
  const abs = cur.value - prev.value; const eps = 1e-9;
  if (Math.abs(abs) < eps) return { abs: 0, pct: prev.value === 0 ? null : 0, pctState: prev.value === 0 ? 'na' : 'value', verdict: 'unchanged', label: 'No change' };
  const verdict = verdictFor(abs, cur.direction);
  if (Math.abs(prev.value) < eps) return { abs, pct: null, pctState: 'zero_base', verdict, label: 'New: the previous period was zero, so a percentage change is not defined' };
  return { abs, pct: (abs / Math.abs(prev.value)) * 100, pctState: 'value', verdict, label: '' };
}
export function verdictFor(abs: number, d: Direction): Verdict {
  if (d === 'neutral') return 'neutral';
  return (abs > 0) === (d === 'higher') ? 'favorable' : 'unfavorable';
}
