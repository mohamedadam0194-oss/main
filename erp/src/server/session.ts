import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { permissionsFor, type Permission, type Role } from "@/domain/permissions";
import { DomainError } from "@/domain/errors";
import type { Actor } from "./context";
import { auth, db } from "./firebase";

export const SESSION_COOKIE = "__session";
export const SESSION_MS = 8 * 60 * 60 * 1000;
export const orgId = () => process.env.ERP_ORG_ID || "riwaq-smart";

/** The access record decides what a signed-in person may do. Signing in alone grants nothing. */
export async function loadActor(uid: string): Promise<Actor | null> {
  const user = (await db().doc(`organizations/${orgId()}/users/${uid}`).get()).data();
  if (!user?.active) return null;
  const roles = user.roles as Role[];
  return { uid, name: user.name, email: user.email, orgId: orgId(), roles, permissions: permissionsFor(roles) };
}

export const getActor = cache(async (): Promise<Actor | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await auth().verifySessionCookie(token, true).catch(() => null);
  return session && loadActor(session.uid);
});

export async function requirePage(permission?: Permission): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect("/login");
  if (permission && !actor.permissions.includes(permission)) redirect("/?denied=1");
  return actor;
}

/** Cookies are sent automatically, so state changes are only accepted from our own pages. */
export async function requireApi(request: Request): Promise<Actor> {
  assertSameOrigin(request);
  const actor = await getActor();
  if (!actor) throw new DomainError("UNAUTHENTICATED", "Please sign in again", 401);
  return actor;
}
export function assertSameOrigin(request: Request) {
  if (request.method === "GET") return;
  const host = hostOf(request.headers.get("origin"));
  // Behind a hosting proxy the Host header can be an internal name, so the public address counts too.
  if (!host || (host !== request.headers.get("host") && host !== hostOf(process.env.APP_URL))) throw new DomainError("CROSS_ORIGIN", "Request refused", 403);
}
const hostOf = (url: string | null | undefined) => (url && URL.canParse(url) ? new URL(url).host : null);
