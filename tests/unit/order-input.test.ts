import { describe, it, expect, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { orderFormSchema, parseAdditionalInfo, formToObject, fieldErrors } from '@/lib/order-input';
import { localInputToIso, isoToLocalInput } from '@/lib/date-presets';
import { createOrder, friendlyError } from '@/server/order-service';
import { canEditOrder } from '@/domain/edit-rules';
import { ROLES } from '@/domain/status';

const ok = { repId: '3f1d7f9e-8b6a-4a3b-9c55-0a1b2c3d4e5f', customerName: 'Mona Ali', customerPhone: '0100 123 4567', receivedAt: '2026-06-01T09:00', description: 'Kitchen unit' };

describe('datetime-local <-> UTC (Africa/Cairo)', () => {
  it('converts winter and summer time', () => {
    expect(localInputToIso('2026-12-15T10:00')).toBe('2026-12-15T08:00:00.000Z');
    expect(localInputToIso('2026-07-15T10:00')).toBe('2026-07-15T07:00:00.000Z');
  });
  it('round-trips', () => { for (const v of ['2026-12-15T00:00', '2026-07-15T23:59', '2026-01-01T12:30']) expect(isoToLocalInput(localInputToIso(v))).toBe(v); });
  it.each(['', '2026-13-01T10:00', '2026-02-30T10:00', '2026-06-01T25:00', '2026-06-01', 'garbage'])('rejects %j', (v) => { expect(localInputToIso(v)).toBeNull(); });
  it('empty or invalid ISO gives an empty field', () => { expect(isoToLocalInput(null)).toBe(''); expect(isoToLocalInput('nope')).toBe(''); });
});

describe('orderFormSchema', () => {
  it('accepts a minimal valid order and defaults flags to false', () => {
    const r = orderFormSchema.parse(ok); expect(r.register).toBe(false); expect(r.overrideDuplicate).toBe(false); expect(r.amount).toBeUndefined();
  });
  const bad: [string, object, string][] = [
    ['no rep', { repId: '' }, 'repId'], ['blank name', { customerName: '  ' }, 'customerName'], ['letters in phone', { customerPhone: 'abc' }, 'customerPhone'],
    ['short phone', { customerPhone: '12345' }, 'customerPhone'], ['blank details', { description: '' }, 'description'], ['bad date', { receivedAt: '2026-02-30T10:00' }, 'receivedAt'],
    ['future received', { receivedAt: '2999-01-01T10:00' }, 'receivedAt'], ['expected before received', { expectedCollectionAt: '2026-05-01T10:00' }, 'expectedCollectionAt'],
    ['amount text', { amount: 'abc' }, 'amount'], ['amount 3 decimals', { amount: '1.234' }, 'amount'], ['negative amount', { amount: '-5' }, 'amount'],
    ['override without reason', { overrideDuplicate: true }, 'overrideReason'], ['bad additional info', { additionalInfo: 'no colon here' }, 'additionalInfo'],
  ];
  it.each(bad)('%s', (_n, over, field) => {
    const r = orderFormSchema.safeParse({ ...ok, ...over }); expect(r.success).toBe(false);
    if (!r.success) expect(Object.keys(fieldErrors(r.error.issues))).toContain(field);
  });
  it('amount zero and empty amount are both valid and distinct', () => {
    expect(orderFormSchema.parse({ ...ok, amount: '0' }).amount).toBe('0'); expect(orderFormSchema.parse({ ...ok, amount: '' }).amount).toBeUndefined();
  });
  it('formToObject reads checkboxes', () => {
    const f = new FormData(); f.set('register', 'on'); f.set('customerName', 'x');
    expect(formToObject(f)).toMatchObject({ register: true, overrideDuplicate: false, customerName: 'x' });
  });
});

describe('additional information', () => {
  it('parses name: value lines', () => { expect(parseAdditionalInfo('Floor: 3\n\nGate: B: north')).toEqual({ ok: true, value: { Floor: '3', Gate: 'B: north' } }); });
  it.each(['nocolon', ': value', 'name:', 'a'.repeat(61) + ': v'])('rejects %j', (t) => { expect(parseAdditionalInfo(t).ok).toBe(false); });
});

describe('order service boundary', () => {
  const v = orderFormSchema.parse(ok);
  const rpcReturning = (data: unknown, error: { code?: string; message: string } | null = null) => ({ rpc: vi.fn(async () => ({ data, error })) });
  it('sends converted UTC dates, nulls for blanks, and never a status', async () => {
    const rpc = rpcReturning({ created: true, order_id: 'o1', order_number: 'SO-1', replayed: false });
    const out = await createOrder(rpc, 'actor', 'ui:k', v);
    expect(out).toEqual({ kind: 'created', orderId: 'o1', orderNumber: 'SO-1', replayed: false });
    const [fn, args] = rpc.rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(fn).toBe('create_order'); expect(args.p_received_at).toBe('2026-06-01T06:00:00.000Z'); expect(args.p_amount).toBeNull(); expect(args.p_actor).toBe('actor');
    expect(Object.keys(args).filter((k) => /status|registered_at|created_by/.test(k))).toEqual([]);
  });
  it('maps duplicates', async () => {
    const out = await createOrder(rpcReturning({ created: false, duplicate: 'suspected', matches: [{ order_id: 'a', order_number: 'SO-2' }], visible_matches: 1, total_matches: 2 }), 'a', 'k', v);
    expect(out).toEqual({ kind: 'duplicate', info: { kind: 'suspected', matches: [{ order_id: 'a', order_number: 'SO-2' }], visible: 1, total: 2 } });
  });
  it('shows our validation text but hides unexpected database errors', async () => {
    expect(friendlyError({ code: 'SO004', message: 'validation: phone must have 7 to 15 digits' })).toBe('phone must have 7 to 15 digits');
    expect(friendlyError({ code: '23505', message: 'duplicate key value violates unique constraint "orders_pkey"' })).not.toMatch(/orders_pkey|constraint/);
    expect(friendlyError({ code: 'SO003', message: 'forbidden: whatever internal' })).not.toMatch(/internal/);
    const out = await createOrder(rpcReturning(null, { code: 'XX000', message: 'relation "orders" internals' }), 'a', 'k', v);
    expect(out).toEqual({ kind: 'error', message: 'The change could not be saved. Nothing was modified.' });
  });
});

describe('edit control rules (mirror of update_order)', () => {
  const st = (order_status: string, registered_at: string | null = null) => ({ order_status, registered_at });
  it('matrix', () => {
    for (const r of ROLES) {
      expect(canEditOrder(r, st('New'))).toBe(r === 'administrator' || r === 'sales_operations' || r === 'sales');
      expect(canEditOrder(r, st('New', 'x'))).toBe(r === 'administrator' || r === 'sales_operations');
      expect(canEditOrder(r, st('Completed', 'x'))).toBe(r === 'administrator');
      expect(canEditOrder(r, st('Cancelled'))).toBe(r === 'administrator');
    }
  });
});
