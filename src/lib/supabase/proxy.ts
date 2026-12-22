import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { publicEnv, isSupabaseConfigured } from './env';
import { isPublicPath, isApiPath } from '@/lib/auth/routes';

/** Refreshes the session cookie and redirects anonymous visitors to /login. Optimistic only: pages re-verify via getSessionProfile(). */
export async function updateSession(request: NextRequest) {
  const path = request.nextUrl.pathname;
  let response = NextResponse.next({ request });
  if (!isSupabaseConfigured()) {
    // Fail closed: without auth configuration nothing but the login page (which reports the problem) is served.
    if (isApiPath(path)) return NextResponse.json({ error: { code: 'unconfigured', message: 'Authentication is not configured.' } }, { status: 503 });
    return isPublicPath(path) ? response : NextResponse.redirect(new URL('/login?error=config', request.url));
  }
  const { url, anonKey } = publicEnv();
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims && isApiPath(path)) return NextResponse.json({ error: { code: 'unauthenticated', message: 'Please sign in again.' } }, { status: 401 });
  if (!data?.claims && !isPublicPath(path)) {
    const to = new URL('/login', request.url);
    if (path !== '/') to.searchParams.set('next', path + request.nextUrl.search);   // keep the query so filters survive sign-in (safeNext still only allows same-origin relative paths)
    return NextResponse.redirect(to);
  }
  return response;
}
