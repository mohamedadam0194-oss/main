import { cookies } from "next/headers";
import { DomainError } from "@/domain/errors";
import { auth } from "@/server/firebase";
import { readJson, respond } from "@/server/http";
import { assertSameOrigin, getActor, loadActor, SESSION_COOKIE, SESSION_MS } from "@/server/session";

export const POST = (request: Request) =>
  respond(async () => {
    assertSameOrigin(request);
    const { idToken } = await readJson(request);
    const token = await auth().verifyIdToken(String(idToken), true).catch(() => null);
    if (!token || Date.now() / 1000 - token.auth_time > 300) throw new DomainError("UNAUTHENTICATED", "Please sign in again", 401);
    if (!(await loadActor(token.uid))) throw new DomainError("NO_ACCESS", "This account has no access to the ERP. Ask an administrator.", 403);
    const session = await auth().createSessionCookie(idToken, { expiresIn: SESSION_MS });
    (await cookies()).set(SESSION_COOKIE, session, { httpOnly: true, secure: process.env.NODE_ENV === "production" && !process.env.FIREBASE_AUTH_EMULATOR_HOST, sameSite: "lax", path: "/", maxAge: SESSION_MS / 1000 });
    return { ok: true };
  });

export const DELETE = (request: Request) =>
  respond(async () => {
    assertSameOrigin(request);
    const actor = await getActor();
    if (actor) await auth().revokeRefreshTokens(actor.uid);
    (await cookies()).delete(SESSION_COOKIE);
    return { ok: true };
  });
