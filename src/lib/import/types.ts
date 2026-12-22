import type { FieldKey } from './fields';

export type CellKind = 'text' | 'number' | 'date' | 'boolean' | 'formula' | 'error' | 'empty';
export interface RawCell { v: string; k: CellKind }
export interface RawRow { row: number; cells: RawCell[] }
export interface RawTable { headers: string[]; rows: RawRow[] }
export interface ParsedFile { format: 'xlsx' | 'csv'; table: RawTable; warnings: string[]; sha256: string; sheetName?: string }

export type Mapping = Partial<Record<FieldKey, number | null>>;
export interface Issue { column: FieldKey | null; code: string; message: string; raw?: string }
export interface ImportRowData {
  rep_id: string; customer_name: string; customer_phone: string; received_at: string; description: string; expected_collection_at: string | null; notes: string | null;
  additional_info: Record<string, string>; amount: number | null; order_type: string | null; external_source: string | null; external_reference: string | null;
  override_duplicate?: boolean; override_reason?: string | null;
}
export type RowStatus = 'valid' | 'invalid' | 'duplicate';
export interface ValidatedRow { row: number; values: Partial<Record<FieldKey, string>>; issues: Issue[]; status: RowStatus; data: ImportRowData | null; override: boolean }
export const DUPLICATE_CODES = ['duplicate_in_file', 'duplicate_confirmed', 'duplicate_suspected'] as const;
