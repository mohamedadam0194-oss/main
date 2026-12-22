import { describe, it, expect, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ NextResponse: class { constructor(public body: unknown, public init?: unknown) {} static json(b: unknown, i?: unknown) { return { body: b, init: i }; } } }));
vi.mock('@/lib/supabase/admin', () => ({ adminRpc: () => ({ rpc: async () => ({ data: { allowed: true }, error: null }) }) }));
import { concatFetchers, type Fetcher } from '@/server/export-service';

const list = (name: string, n: number, size: number, calls: string[]): Fetcher => async (page) => {
  calls.push(`${name}:${page}`);
  const all = Array.from({ length: n }, (_, i) => ({ id: `${name}${i + 1}` })); const from = (page - 1) * size;
  return { rows: all.slice(from, from + size), total: n, error: false };
};
const collect = async (f: Fetcher, size: number) => { const first = await f(1); const pages = Math.ceil(first.total / size); const out = [...first.rows]; for (let p = 2; p <= pages; p++) out.push(...(await f(p)).rows); return { out, total: first.total }; };

describe('export across pagination: concatenated lists', () => {
  it.each([[3, 7, 5], [3, 6, 3], [3, 0, 4], [3, 4, 0], [3, 1, 1], [5, 12, 13], [2, 5, 5], [1, 3, 2]])('page size %s, lists of %s and %s rows come out complete, in order, exactly once', async (size, a, b) => {
    const calls: string[] = []; const f = concatFetchers([list('p', a, size, calls), list('c', b, size, calls)], size);
    const { out, total } = await collect(f, size);
    expect(total).toBe(a + b);
    expect(out.map((r) => r.id)).toEqual([...Array.from({ length: a }, (_, i) => `p${i + 1}`), ...Array.from({ length: b }, (_, i) => `c${i + 1}`)]);
    expect(new Set(out.map((r) => r.id)).size).toBe(a + b);
  });
  it('does not refetch the same underlying page twice', async () => {
    const calls: string[] = []; const f = concatFetchers([list('p', 7, 3, calls), list('c', 5, 3, calls)], 3); await collect(f, 3);
    expect(new Set(calls).size).toBe(calls.length);
  });
  it('an error in either list fails the whole export instead of producing a short file', async () => {
    const bad: Fetcher = async () => ({ rows: [], total: 0, error: true });
    expect((await concatFetchers([list('p', 3, 3, []), bad], 3)(1)).error).toBe(true);
    const flaky: Fetcher = async (p) => (p === 2 ? { rows: [], total: 6, error: true } : { rows: [{ id: 1 }, { id: 2 }, { id: 3 }], total: 6, error: false });
    expect((await concatFetchers([flaky], 3)(2)).error).toBe(true);
  });
});
