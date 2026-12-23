import { NextResponse, type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/proxy';
import { isDevUiPath, devUiEnabled } from '@/lib/dev-ui';

export async function proxy(request: NextRequest) {
  if (isDevUiPath(request.nextUrl.pathname)) {
    // Sample screens: open in development only; in a production build they do not exist (404, no sign-in redirect).
    return devUiEnabled() ? NextResponse.next() : new NextResponse('Not found', { status: 404 });
  }
  return updateSession(request);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
