import "server-only";
import { createClient } from "@supabase/supabase-js";
import { DomainError } from "@/domain/errors";

export const MIN_PASSWORD = 10;
const SIGN_IN_WINDOW_S = 300;

/** Supabase Auth keeps the passwords. A client never remembers a session, so requests cannot mix up people. */
function client(key: "SUPABASE_SECRET_KEY" | "SUPABASE_PUBLISHABLE_KEY") {
  const { SUPABASE_URL, [key]: value } = process.env;
  if (!SUPABASE_URL || !value) throw new Error(`SUPABASE_URL and ${key} are not set. See .env.example.`);
  return createClient(SUPABASE_URL, value, { auth: { persistSession: false, autoRefreshToken: false } }).auth;
}
const denied = () => new DomainError("UNAUTHENTICATED", "Please sign in again", 401);

/** Accepts a password sign-in made moments ago, then ends it at Supabase so that the token cannot be used again. */
export async function takeSignIn(accessToken: string): Promise<{ uid: string; email: string }> {
  const auth = client("SUPABASE_SECRET_KEY");
  const { data, error } = await auth.getUser(accessToken);
  if (error || !data.user) {
    if (error && (error.status ?? 500) >= 500) throw error;
    throw denied();
  }
  const { amr } = JSON.parse(Buffer.from(accessToken.split(".")[1]!, "base64url").toString()) as { amr?: { method: string; timestamp: number }[] };
  if (!amr?.some((m) => m.method === "password" && Date.now() / 1000 - m.timestamp < SIGN_IN_WINDOW_S)) throw denied();
  const ended = await auth.admin.signOut(accessToken, "local");
  if (ended.error) throw ended.error;
  return { uid: data.user.id, email: data.user.email ?? "" };
}

/** Creates the sign-in account when the email is new. Nobody learns the random password; the person sets their own. */
export async function ensureAccount(email: string, randomPassword: string): Promise<string> {
  const auth = client("SUPABASE_SECRET_KEY");
  const { data, error } = await auth.admin.createUser({ email, password: randomPassword, email_confirm: true });
  if (data.user) return data.user.id;
  if (error?.code !== "email_exists") throw error;
  return (await recovery(email)).uid;
}
async function recovery(email: string) {
  const { data, error } = await client("SUPABASE_SECRET_KEY").admin.generateLink({ type: "recovery", email });
  if (error) throw error;
  return { uid: data.user.id, token: data.properties.hashed_token };
}
/** One-time link to choose a password. The secret is after "#", so it never reaches a server log. */
export const passwordLink = async (email: string, origin: string) => `${origin}/set-password#${(await recovery(email)).token}`;

/** Uses up a one-time link and sets the password. Returns whose password it was. */
export async function setPassword(token: string, password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new DomainError("PASSWORD_SHORT", `Use at least ${MIN_PASSWORD} characters`);
  const { data, error } = await client("SUPABASE_PUBLISHABLE_KEY").verifyOtp({ type: "recovery", token_hash: token });
  if (error || !data.user || !data.session) {
    if (error && (error.status ?? 500) >= 500) throw error;
    throw new DomainError("LINK_USED", "This link has expired or was already used. Ask an administrator for a new one.");
  }
  const auth = client("SUPABASE_SECRET_KEY");
  const changed = await auth.admin.updateUserById(data.user.id, { password });
  if (changed.error) throw changed.error;
  await auth.admin.signOut(data.session.access_token, "global");
  return data.user.id;
}
