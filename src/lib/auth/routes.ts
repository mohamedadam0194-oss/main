// Pure route-guard map (no framework imports) so it is unit-testable.
// The proxy uses it for OPTIMISTIC redirects only; the authoritative check is in src/server/session.ts.
export const ROLES = ['administrator', 'sales_operations', 'sales', 'warehouse', 'finance'] as const;
export type Role = (typeof ROLES)[number];

export const PUBLIC_PATHS = ['/login', '/auth/signout'] as const;

/** Path prefix -> roles allowed. First longest match wins; unlisted app paths need any active profile. */
export const ROUTE_ROLES: Record<string, readonly Role[]> = {
  '/admin': ['administrator'],
};

export function isPublicPath(path: string): boolean {
  return PUBLIC_PATHS.some((p) => path === p || path.startsWith(p + '/'));
}

export function allowedRolesFor(path: string): readonly Role[] | null {
  const hit = Object.keys(ROUTE_ROLES)
    .filter((p) => path === p || path.startsWith(p + '/'))
    .sort((a, b) => b.length - a.length)[0];
  return hit ? ROUTE_ROLES[hit] : null;
}

export function canAccess(path: string, role: Role | null): boolean {
  if (isPublicPath(path)) return true;
  if (!role) return false;
  const allowed = allowedRolesFor(path);
  return allowed ? allowed.includes(role) : true;
}

/** Only same-origin relative paths may be used as post-login redirect targets (prevents open redirect). */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\u0000-\u001f]/.test(next)) return '/dashboard';
  return next;
}

/** "Back to list" targets come from the URL: same-origin relative paths only, otherwise the fallback. */
export function safeBack(back: string | null | undefined, fallback = '/orders'): string {
  if (!back || !back.startsWith('/') || back.startsWith('//') || back.includes('\\') || /[\u0000-\u001f]/.test(back)) return fallback;
  return back;
}

/** API routes answer 401 JSON instead of redirecting to the login page. */
export const isApiPath = (path: string) => path === '/api' || path.startsWith('/api/');
