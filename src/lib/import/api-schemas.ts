import { z } from 'zod';
import { FIELD_KEYS, LIMITS } from './fields';

const cell = z.object({ v: z.string().max(LIMITS.maxCellChars), k: z.enum(['text', 'number', 'date', 'boolean', 'formula', 'error', 'empty']) });
export const tableSchema = z.object({
  headers: z.array(z.string().max(200)).max(LIMITS.maxColumns),
  rows: z.array(z.object({ row: z.number().int().min(1).max(1_000_000), cells: z.array(cell).max(LIMITS.maxColumns) })).max(LIMITS.maxRows),
});
const mappingSchema = z.record(z.enum(FIELD_KEYS as [string, ...string[]]), z.number().int().min(0).max(LIMITS.maxColumns).nullable());
const editsSchema = z.record(z.string().regex(/^\d+$/), z.record(z.enum(FIELD_KEYS as [string, ...string[]]), z.string().max(LIMITS.maxCellChars)));
const overridesSchema = z.record(z.string().regex(/^\d+$/), z.boolean());

export const validateBodySchema = z.object({
  table: tableSchema, mapping: mappingSchema, edits: editsSchema.default({}), overrides: overridesSchema.default({}),
  defaultSource: z.string().trim().max(100).optional().nullable(), overrideReason: z.string().trim().max(500).optional().nullable(),
});
export const commitBodySchema = validateBodySchema.extend({
  mode: z.enum(['all_or_nothing', 'valid_rows_only']), register: z.boolean().default(false), key: z.string().min(8).max(100),
  sha256: z.string().regex(/^[0-9a-f]{64}$/), fileName: z.string().min(1).max(255), format: z.enum(['xlsx', 'csv']), allowReimport: z.boolean().default(false),
});
export type ValidateBody = z.infer<typeof validateBodySchema>;
export type CommitBody = z.infer<typeof commitBodySchema>;
