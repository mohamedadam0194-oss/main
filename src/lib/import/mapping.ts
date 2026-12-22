import { TARGET_FIELDS, REQUIRED_KEYS, FIELD_KEYS, fieldLabel, type FieldKey } from './fields';
import type { Mapping, RawCell, RawTable } from './types';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Suggests a column for each target field by header name (exact key, label, then synonyms). Each file column is used at most once. */
export function autoMap(headers: string[]): Mapping {
  const used = new Set<number>(); const out: Mapping = {};
  const nh = headers.map(norm);
  const take = (key: FieldKey, names: string[]) => {
    for (const n of names) { const i = nh.findIndex((h, idx) => h === n && !used.has(idx)); if (i >= 0) { used.add(i); out[key] = i; return true; } }
    return false;
  };
  for (const f of TARGET_FIELDS) take(f.key, [norm(f.key), norm(f.label)]);
  for (const f of TARGET_FIELDS) if (out[f.key] === undefined) take(f.key, f.synonyms.map(norm));
  for (const k of FIELD_KEYS) if (out[k] === undefined) out[k] = null;
  return out;
}

export function mappingIssues(mapping: Mapping, columnCount: number): string[] {
  const issues: string[] = []; const seen = new Map<number, FieldKey>();
  for (const k of FIELD_KEYS) {
    const i = mapping[k];
    if (i === null || i === undefined) { if (REQUIRED_KEYS.includes(k)) issues.push(`The required field “${fieldLabel(k)}” is not mapped to any column.`); continue; }
    if (!Number.isInteger(i) || i < 0 || i >= columnCount) { issues.push(`“${fieldLabel(k)}” points to a column that does not exist.`); continue; }
    const other = seen.get(i); if (other) issues.push(`One column cannot fill both “${fieldLabel(other)}” and “${fieldLabel(k)}”.`); else seen.set(i, k);
  }
  return issues;
}

export interface MappedRecord { row: number; values: Partial<Record<FieldKey, string>>; kinds: Partial<Record<FieldKey, RawCell['k']>> }
export function applyMapping(table: RawTable, mapping: Mapping): MappedRecord[] {
  return table.rows.map((r) => {
    const values: MappedRecord['values'] = {}; const kinds: MappedRecord['kinds'] = {};
    for (const k of FIELD_KEYS) { const i = mapping[k]; if (i === null || i === undefined) continue; const c = r.cells[i]; values[k] = c ? c.v : ''; kinds[k] = c ? c.k : 'empty'; }
    return { row: r.row, values, kinds };
  });
}
