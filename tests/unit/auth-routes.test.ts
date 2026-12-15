import { describe, it, expect } from 'vitest';
import { canAccess, safeNext, isPublicPath, allowedRolesFor, ROLES } from '@/lib/auth/routes';
import { createUserSchema } from '@/server/admin-users';

describe('route guard', () => {
  it('login is public, everything else needs a role', () => {
    expect(isPublicPath('/login')).toBe(true);
    expect(canAccess('/login', null)).toBe(true);
    expect(canAccess('/dashboard', null)).toBe(false);
  });
  it('admin area is administrator-only', () => {
    expect(allowedRolesFor('/admin/users')).toEqual(['administrator']);
    for (const r of ROLES) expect(canAccess('/admin/users', r)).toBe(r === 'administrator');
    expect(canAccess('/adminx', 'sales')).toBe(true); // prefix match is path-segment aware
  });
  it('any authenticated role reaches ordinary pages', () => {
    for (const r of ROLES) expect(canAccess('/dashboard', r)).toBe(true);
  });
  it('safeNext blocks open redirects', () => {
    expect(safeNext('/orders?x=1')).toBe('/orders?x=1');
    for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', 'javascript:alert(1)', '', null, undefined, '/a\nb']) expect(safeNext(bad as string)).toBe('/dashboard');
  });
});

describe('createUserSchema', () => {
  const ok = { email: ' A@B.com ', fullName: 'Test', role: 'sales', password: 'x'.repeat(12) };
  it('normalises and accepts valid input', () => { expect(createUserSchema.parse(ok).email).toBe('a@b.com'); });
  it.each([{ role: 'root' }, { password: 'short' }, { email: 'nope' }, { fullName: '  ' }, { departmentId: 'not-a-uuid' }])('rejects %j', (o) => {
    expect(createUserSchema.safeParse({ ...ok, ...o }).success).toBe(false);
  });
});
