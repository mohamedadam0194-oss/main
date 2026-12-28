import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { permissionsFor, type Permission, type Role } from "@/domain/permissions";
import { DomainError } from "@/domain/errors";
import type { Actor } from "./context";
import { pool } from "./db";
import { one } from "./reports";

const COOKIE = "erp_session";
const SESSION_S = 8 * 60 * 60;
export const orgId = () => process.env.ERP_ORG_ID || "riwaq-smart";

/** The access record decides what a signed-in person may do. Signing in alone grants nothing. */
export async function loadActor(uid: string): Promise<Actor | null> {
  const user = await one(orgId(), `users/${uid}`);
  if (!user?.active) return null;
  const roles = user.roles as Role[];
  return { uid, name: user.name, email: user.email, orgId: orgId(), roles, permissions: permissionsFor(roles) };
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** The browser holds a random value; the database holds only its hash, so a copy of the table opens nothing. */
export async function startSession(uid: string) {
  const token = randomBytes(32).toString("base64url");
  await pool().query("delete from erp.sessions where org_id = $1 and expires_at < now()", [orgId()]);
  await pool().query("insert into erp.sessions (org_id, id, uid, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))", [orgId(), sha(token), uid, SESSION_S]);
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: SESSION_S });
}
export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await pool().query("delete from erp.sessions where org_id = $1 and id = $2", [orgId(), sha(token)]);
  jar.delete(COOKIE);
}
export const endAllSessions = (uid: string) => pool().query("delete from erp.sessions where org_id = $1 and uid = $2", [orgId(), uid]);
export async function sessionUser(token: string): Promise<string | null> {
  const r = await pool().query("select uid from erp.sessions where org_id = $1 and id = $2 and expires_at > now()", [orgId(), sha(token)]);
  return r.rows[0]?.uid ?? null;
}

export const getActor = cache(async (): Promise<Actor | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  const uid = token && (await sessionUser(token));
  return uid ? loadActor(uid) : null;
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
  // Behind a proxy the Host header can be an internal name, so the public address counts too.
  if (!host || (host !== request.headers.get("host") && host !== hostOf(process.env.APP_URL))) throw new DomainError("CROSS_ORIGIN", "Request refused", 403);
}
const hostOf = (url: string | null | undefined) => (url && URL.canParse(url) ? new URL(url).host : null);
