import { z } from 'zod';
import { localInputToIso } from '@/lib/date-presets';

/** One schema for browser (instant feedback) and server (authoritative). The database validates again. */
const dateTime = (label: string) => z.string().trim().refine((v) => localInputToIso(v) !== null, `${label} must be a valid date and time`);
const optionalDateTime = (label: string) => z.preprocess((v) => (v === '' || v == null ? undefined : v), dateTime(label).optional());

export function parseAdditionalInfo(text: string): { ok: true; value: Record<string, string> } | { ok: false; error: string } {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const i = line.indexOf(':');
    if (i < 1 || i === line.length - 1) return { ok: false, error: `Use "name: value" on each line (problem: "${line.slice(0, 40)}")` };
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
    if (!k || !v || k.length > 60 || v.length > 500) return { ok: false, error: 'Names are up to 60 characters and values up to 500.' };
    out[k] = v;
  }
  return Object.keys(out).length > 20 ? { ok: false, error: 'At most 20 additional fields.' } : { ok: true, value: out };
}

export const orderFormSchema = z.object({
  repId: z.string().uuid('Choose a sales representative'),
  customerName: z.string().trim().min(1, 'Customer name is required').max(200),
  customerPhone: z.string().trim().regex(/^[0-9+()\-\s]+$/, 'Phone may contain digits, spaces, + ( ) -').refine((v) => { const n = v.replace(/\D/g, '').length; return n >= 7 && n <= 15; }, 'Phone must have 7 to 15 digits'),
  receivedAt: dateTime('Received date'),
  description: z.string().trim().min(1, 'Order details are required').max(4000),
  expectedCollectionAt: optionalDateTime('Expected collection date'),
  notes: z.string().trim().max(4000).optional(),
  additionalInfo: z.string().max(6000).optional().refine((v) => !v || parseAdditionalInfo(v).ok, 'Additional information: use "name: value" lines'),
  amount: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Amount must be a number with up to 2 decimals').optional()),
  orderType: z.string().trim().max(100).optional(),
  register: z.boolean().default(false),
  overrideDuplicate: z.boolean().default(false),
  overrideReason: z.string().trim().max(1000).optional(),
}).superRefine((v, ctx) => {
  const r = localInputToIso(v.receivedAt), e = v.expectedCollectionAt ? localInputToIso(v.expectedCollectionAt) : null;
  if (r && new Date(r).getTime() > Date.now() + 5 * 60_000) ctx.addIssue({ code: 'custom', path: ['receivedAt'], message: 'Received date cannot be in the future' });
  if (r && e && new Date(e) < new Date(r)) ctx.addIssue({ code: 'custom', path: ['expectedCollectionAt'], message: 'Expected collection must not be before the received date' });
  if (v.overrideDuplicate && !v.overrideReason) ctx.addIssue({ code: 'custom', path: ['overrideReason'], message: 'Give a reason to create a suspected duplicate' });
});
export type OrderFormInput = z.infer<typeof orderFormSchema>;
export type FieldErrors = Partial<Record<keyof OrderFormInput, string>>;

export function formToObject(f: FormData) {
  const s = (k: string) => { const v = f.get(k); return typeof v === 'string' ? v : undefined; };
  return {
    repId: s('repId'), customerName: s('customerName'), customerPhone: s('customerPhone'), receivedAt: s('receivedAt'), description: s('description'),
    expectedCollectionAt: s('expectedCollectionAt'), notes: s('notes'), additionalInfo: s('additionalInfo'), amount: s('amount'), orderType: s('orderType'),
    register: f.get('register') === 'on', overrideDuplicate: f.get('overrideDuplicate') === 'on', overrideReason: s('overrideReason'),
  };
}
export function fieldErrors(issues: z.core.$ZodIssue[]): FieldErrors {
  const out: FieldErrors = {};
  for (const i of issues) { const k = String(i.path[0]) as keyof OrderFormInput; if (!out[k]) out[k] = i.message; }
  return out;
}
