import { expect, test } from "@playwright/test";
import { signIn, submitSignIn } from "./seed";

test("first administrator, new user with a one-time link, forgotten password, and sign-out", async ({ browser, page, request }) => {
  await submitSignIn(page, "stranger");
  await expect(page.getByRole("alert").filter({ hasText: "no access" })).toBeVisible();
  const owner = await signIn(browser, "owner");
  await submitSignIn(page, "stranger");
  await expect(page.getByRole("alert").filter({ hasText: "no access" })).toBeVisible();

  await owner.goto("/settings");
  await owner.getByRole("button", { name: "New user" }).click();
  const dialog = owner.locator("dialog[open]");
  await dialog.getByLabel("Name").fill("Nour");
  await dialog.getByLabel("Email").fill("nour@example.test");
  await dialog.getByLabel("Accountant").check();
  await dialog.getByRole("button", { name: "Create user" }).click();
  const link = await dialog.locator("textarea").inputValue();
  expect(link).toContain("http://localhost:3100/set-password#");
  await dialog.getByRole("button", { name: "Close" }).last().click();

  const choose = async (url: string, password: string, repeat = password) => {
    await page.goto("about:blank");
    await page.goto(url);
    await page.getByLabel("New password").fill(password);
    await page.getByLabel("Repeat the password").fill(repeat);
    await page.getByRole("button", { name: "Save password" }).click();
  };
  await choose(link, "first-password-1", "something-else");
  await expect(page.getByRole("alert").filter({ hasText: "different" })).toBeVisible();
  await choose(link, "first-password-1");
  await page.waitForURL("**/login");
  await choose(link, "stolen-password-1");
  await expect(page.getByRole("alert").filter({ hasText: "already used" })).toBeVisible();
  await submitSignIn(page, "nour", "wrong-password-1");
  await expect(page.getByRole("alert").filter({ hasText: "Wrong email or password" })).toBeVisible();
  const nour = await signIn(browser, "nour", "first-password-1");

  // A new password ends every session that was open with the old one.
  const row = owner.getByRole("row", { name: /Nour/ });
  await owner.reload();
  await row.getByRole("button", { name: "Password link" }).click();
  await owner.locator("dialog[open]").getByRole("button", { name: "Create a new link" }).click();
  await choose(await owner.locator("dialog[open] textarea").inputValue(), "second-password-2");
  await page.waitForURL("**/login");
  await nour.goto("/accounts");
  await expect(nour).toHaveURL(/login/);
  await submitSignIn(page, "nour", "first-password-1");
  await expect(page.getByRole("alert").filter({ hasText: "Wrong email or password" })).toBeVisible();

  // Signing out ends the session on the server, not only in the browser.
  const again = await signIn(browser, "nour", "second-password-2");
  const [cookie] = (await again.context().cookies()).filter((c) => c.name === "erp_session");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", secure: true });
  await again.getByRole("button", { name: "Sign out" }).click();
  await again.waitForURL("**/login");
  await again.context().addCookies([cookie!]);
  await again.goto("/accounts");
  await expect(again).toHaveURL(/login/);

  // Supabase's own web API gives nothing from the ERP, even to the server key.
  for (const key of [process.env.SUPABASE_PUBLISHABLE_KEY!, process.env.SUPABASE_SECRET_KEY!]) {
    const r = await request.get(`${process.env.SUPABASE_URL}/rest/v1/journal_lines`, { headers: { apikey: key, "accept-profile": "erp" } });
    expect(r.ok()).toBe(false);
  }
  const signUp = await request.post(`${process.env.SUPABASE_URL}/auth/v1/signup`, { headers: { apikey: process.env.SUPABASE_PUBLISHABLE_KEY! }, data: { email: "new@example.test", password: "whatever-pass-1" } });
  expect(signUp.ok()).toBe(false);
});
