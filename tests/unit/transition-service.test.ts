import { describe, it, expect } from 'vitest';
import { transitionOrder, TransitionError, type RpcClient } from '../../src/server/transition-service';

const ok = { order_id: 'o', command: 'register', order_status: 'New', replayed: false };
const base = { orderId: '11111111-1111-4111-8111-111111111111', command: 'register' as const, idempotencyKey: 'key-12345678' };
const client = (res: { data: unknown; error: { code?: string; message: string } | null }, seen: unknown[] = []): RpcClient => ({ rpc: async (fn, args) => { seen.push({ fn, args }); return res; } });

describe('transition service boundary', () => {
  it('passes the server-derived actor and validated args to the single DB function', async () => {
    const seen: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await transitionOrder(client({ data: ok, error: null }, seen), 'actor-1', base);
    expect(r.order_status).toBe('New');
    expect(seen[0].fn).toBe('transition_order'); expect(seen[0].args.p_actor_id).toBe('actor-1'); expect(seen[0].args.p_command).toBe('register');
  });
  it('rejects bad input before touching the database', async () => {
    const seen: unknown[] = [];
    await expect(transitionOrder(client({ data: ok, error: null }, seen), 'a', { ...base, orderId: 'nope' })).rejects.toMatchObject({ kind: 'validation', status: 422 });
    await expect(transitionOrder(client({ data: ok, error: null }, seen), 'a', { ...base, command: 'cancel' })).rejects.toMatchObject({ kind: 'validation' });   // reason required
    await expect(transitionOrder(client({ data: ok, error: null }, seen), 'a', { ...base, command: 'teleport' as never })).rejects.toBeInstanceOf(TransitionError);
    expect(seen).toEqual([]);
  });
  it.each([['SO001', 'invalid_transition', 409], ['SO002', 'stale_version', 409], ['SO003', 'forbidden', 403], ['SO004', 'validation', 422], ['SO005', 'idempotency_conflict', 409]])('maps %s', async (code, kind, status) => {
    await expect(transitionOrder(client({ data: null, error: { code, message: 'm' } }), 'a', base)).rejects.toMatchObject({ kind, status });
  });
  it('hides unexpected database errors', async () => {
    let e: TransitionError | undefined;
    try { await transitionOrder(client({ data: null, error: { code: 'XX000', message: 'relation "orders" secret detail' } }), 'a', base); } catch (x) { e = x as TransitionError; }
    expect(e?.kind).toBe('unexpected'); expect(e?.status).toBe(500); expect(e?.message).not.toContain('secret');
  });
});
