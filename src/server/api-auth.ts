import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { getSessionProfile, type SessionProfile } from './session';
import type { Role } from '@/domain/status';

export const jsonError = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status });

/** Verified session + same-origin check for state-changing requests + role allow-list. Returns the profile or a ready response. */
export async function authorizeApi(request: NextRequest, roles: readonly Role[], opts: { mutating?: boolean } = {}): Promise<SessionProfile | NextResponse> {
  if (opts.mutating) {
    const origin = request.headers.get('origin');
    if (!origin || origin !== request.nextUrl.origin) return jsonError(403, 'bad_origin', 'Cross-site requests are not accepted.');
  }
  const me = await getSessionProfile();
  if (!me) return jsonError(401, 'unauthenticated', 'Please sign in again.');
  if (!roles.includes(me.role)) return jsonError(403, 'forbidden', 'Your role may not do this.');
  return me;
}
