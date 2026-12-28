import { createClient } from "@supabase/supabase-js";
import { expect, type Browser, type Page } from "@playwright/test";
import pg from "pg";

export const PASSWORD = "Local-tests-only-1";
const ROLES: [name: string, role: string][] = [["accountant", "accountant"], ["cfo", "cfo"], ["director", "managing_director"], ["buyer", "purchasing_manager"], ["store", "warehouse_manager"], ["sales", "sales_manager"], ["rep", "sales_executive"]];
const email = (name: string) => `${name}@example.test`;

/** Local stack only: sign-in accounts without any ERP access. "owner" is the first administrator named in the settings. */
export default async function seed() {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, ERP_FIRST_ADMIN_UID } = process.env;
  if (!SUPABASE_URL?.startsWith("http://127.0.0.1:")) throw new Error("End-to-end tests only run against the local Supabase stack");
  const { admin } = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY!, { auth: { persistSession: false } }).auth;
  const { data } = await admin.listUsers({ perPage: 1000 });
  await Promise.all(data.users.filter((u) => u.email?.endsWith("@example.test")).map((u) => admin.deleteUser(u.id)));
  for (const name of ["owner", "stranger", ...ROLES.map(([n]) => n)]) {
    const { error } = await admin.createUser({ ...(name === "owner" && { id: ERP_FIRST_ADMIN_UID }), email: email(name), password: PASSWORD, email_confirm: true });
    if (error) throw error;
  }
}

export async function signIn(browser: Browser, who: string, password = PASSWORD): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (e) => { throw e; });
  await submitSignIn(page, who, password);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  return page;
}
export async function submitSignIn(page: Page, who: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email(who));
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** The owner's first sign-in sets the company up; then every role gets its account. */
export async function openCompany(browser: Browser) {
  await signIn(browser, "owner");
  const db = new pg.Client({ connectionString: process.env.POSTGRES_URL });
  await db.connect();
  for (const [name, role] of ROLES)
    await db.query(`insert into erp.users (org_id, id, name, email, roles, active, created_by, created_at) select $1, id, $2, email, $3, true, 'test', now() from auth.users where email = $4 on conflict do nothing`, [process.env.ERP_ORG_ID, name, JSON.stringify([role]), email(name)]);
  await db.end();
}
