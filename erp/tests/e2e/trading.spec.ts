import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openCompany, signIn } from "./seed";

const SHOTS = process.env.SHOTS_DIR;
const shot = async (p: Page, name: string) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

test.beforeAll(async ({ browser }) => openCompany(browser));

type Values = Record<string, string>;
/** Opens a dialog, fills it by label, submits, and waits for it to close. */
async function act(page: Page, button: string, values: Values, submit: string, lines: Values[] = [], error?: string) {
  await page.getByRole("button", { name: button, exact: true }).first().click();
  const dialog = page.locator("dialog[open]");
  const fill = async (scope: ReturnType<Page["locator"]>, label: string, value: string) => {
    const field = scope.getByLabel(label, { exact: false }).first();
    if ((await field.evaluate((e) => e.tagName)) === "SELECT") {
      const option = field.locator("option", { hasText: value }).first();
      await field.selectOption(await option.evaluate((o: HTMLOptionElement) => o.value));
    } else await field.fill(value);
  };
  for (const [l, v] of Object.entries(values)) await fill(dialog.locator("form"), l, v);
  for (const [i, line] of lines.entries()) for (const [l, v] of Object.entries(line)) await fill(dialog.locator("tbody tr").nth(i), l, v);
  await dialog.locator("form").getByRole("button", { name: submit, exact: true }).click();
  if (error) {
    await expect(dialog.getByRole("alert")).toContainText(error);
    await dialog.getByRole("button", { name: "Close" }).click();
  } else await expect(dialog).toHaveCount(0);
}

test("import in USD, sell in EGP, settle at a higher rate, through the screens", async ({ browser }) => {
  const [accountant, cfo, director, buyer, store, sales] = await Promise.all(["accountant", "cfo", "director", "buyer", "store", "sales"].map((u) => signIn(browser, u)));
  const go = (p: Page, path: string) => p.goto(path);

  await test.step("set up rates and master data", async () => {
    await go(accountant!, "/rates");
    await act(accountant!, "New rate", { "EGP for 1 USD": "50", Source: "Illustrative test rate" }, "Send for approval");
    await expect(accountant!.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await go(cfo!, "/rates");
    await act(cfo!, "Approve", {}, "Approve rate");
    await expect(cfo!.getByRole("banner")).toContainText("1 USD = 50 EGP");
    await go(buyer!, "/suppliers");
    await act(buyer!, "New supplier", { "Name": "Test Lock Supplier", "Default currency": "USD" }, "Save");
    await go(buyer!, "/products");
    await act(buyer!, "New product", { SKU: "LOCK-1", "English name": "Smart lock", "Arabic name": "قفل ذكي", "Replacement cost, USD": "100" }, "Save");
    await go(store!, "/inventory");
    await act(store!, "New warehouse", { Name: "Main", Type: "Main warehouse" }, "Save");
    await go(sales!, "/customers");
    await act(sales!, "New customer", { Name: "Test Customer", "Default currency": "EGP" }, "Save");
    await go(accountant!, "/treasury");
    await act(accountant!, "New account", { Name: "EGP bank", Type: "Bank account", Currency: "EGP" }, "Save");
    await go(accountant!, "/journal");
    await act(accountant!, "New journal entry", { Description: "Synthetic share capital" }, "Post entry", [{ Account: "1130", "Bank or cash account": "EGP bank", Debit: "2000000" }, { Account: "3100", Credit: "2000000" }]);
  });

  await test.step("buy 100 locks for USD 10,000 and add 50,000 EGP landed cost", async () => {
    await go(buyer!, "/purchases");
    await act(buyer!, "New purchase order", { Supplier: "Test Lock Supplier", Currency: "USD" }, "Create order", [{ Product: "LOCK-1", Quantity: "100", "Unit price": "100" }]);
    await expect(buyer!).toHaveURL(/purchases\/\w+/);
    const po = new URL(buyer!.url()).pathname;
    await expect(buyer!.getByText("USD 10,000.00").first()).toBeVisible();
    await go(director!, po);
    await act(director!, "Approve", {}, "Approve order");
    await go(store!, po);
    await act(store!, "Receive goods", { Warehouse: "Main" }, "Post receipt");
    await expect(store!.locator("main")).not.toContainText("USD 1");
    await go(accountant!, po);
    await act(accountant!, "Enter supplier bill", { "Supplier invoice number": "INV-1" }, "Post bill");
    await act(accountant!, "Add landed cost", {}, "Post landed cost", [{ Description: "Customs and freight", Currency: "EGP", Amount: "50000", "Paid from": "EGP bank" }]);
    await expect(accountant!.locator("main")).toContainText("EGP 5,500.00");
    await shot(accountant!, "purchase-order");
  });

  await test.step("sell 40 at 8,000 EGP", async () => {
    await go(sales!, "/sales");
    await act(sales!, "New sales order", { Customer: "Test Customer", Currency: "EGP" }, "Create order", [{ "Product or service": "LOCK-1", Quantity: "40", "Unit price": "8000" }]);
    await expect(sales!).toHaveURL(/sales\/\w+/);
    const so = new URL(sales!.url()).pathname;
    await act(sales!, "Confirm and reserve", { "Deliver from": "Main" }, "Confirm order");
    await go(store!, so);
    await act(store!, "Deliver", {}, "Post delivery");
    await go(accountant!, so);
    await act(accountant!, "Invoice", {}, "Post invoice");
  });

  await test.step("pay the supplier at 52 and collect 200,000 EGP", async () => {
    await go(accountant!, "/rates");
    await act(accountant!, "New rate", { "Effective time": "00:01", "EGP for 1 USD": "52", Source: "Illustrative test rate" }, "Send for approval");
    await go(cfo!, "/rates");
    await act(cfo!, "Approve", {}, "Approve rate");
    await go(accountant!, "/payments");
    await act(accountant!, "Pay supplier", { "Bank or cash account": "EGP bank", "Amount, in the account's currency": "5200000" }, "Send for approval", [{ Document: "BILL-", "Amount, in the document's currency": "10000" }], "too far from the approved rate");
    await act(accountant!, "Pay supplier", { "Bank or cash account": "EGP bank", "Amount, in the account's currency": "520000" }, "Send for approval", [{ Document: "BILL-", "Amount, in the document's currency": "10000" }]);
    await expect(accountant!.locator("main")).toContainText("Awaiting approval");
    await go(cfo!, "/payments");
    await act(cfo!, "Approve", {}, "Approve and post");
    await go(accountant!, "/payments");
    await act(accountant!, "Receive from customer", { "Bank or cash account": "EGP bank", "Amount, in the account's currency": "200000" }, "Post receipt of money", [{ Document: "INV-", "Amount, in the document's currency": "200000" }]);
  });

  await test.step("the reports show the expected results", async () => {
    await go(accountant!, "/reports?r=pl");
    for (const x of ["EGP 320,000.00", "EGP 220,000.00", "EGP 100,000.00", "31.25%", "EGP 20,000.00", "EGP 80,000.00"]) await expect(accountant!.locator("main")).toContainText(x);
    await go(accountant!, "/reports?r=stock");
    await expect(accountant!.locator("main")).toContainText("EGP 330,000.00");
    await go(accountant!, "/reports?r=ar");
    await expect(accountant!.locator("main")).toContainText("EGP 120,000.00");
    await go(accountant!, "/reports?r=check");
    await expect(accountant!.locator("main")).toContainText("No differences.");
    for (const r of ["bs", "tb", "cf", "gl", "ap", "fx", "usd"]) {
      const res = await accountant!.goto(`/reports?r=${r}`);
      expect(res!.status(), r).toBe(200);
      await expect(accountant!.locator("main table"), r).toBeVisible();
    }
    const file = await accountant!.request.get("/api/export/pl?format=xlsx");
    expect(file.status()).toBe(200);
    expect((await file.body()).subarray(0, 2).toString()).toBe("PK");
  });

  await test.step("currency view, dark mode and Arabic", async () => {
    await go(accountant!, "/");
    await shot(accountant!, "dashboard-en");
    await accountant!.getByRole("button", { name: "Both", exact: true }).click();
    await expect(accountant!.locator("main")).toContainText("USD 6,153.85"); // 320,000 EGP at the latest approved rate of the posting day, 52
    await shot(accountant!, "dashboard-both");
    await accountant!.getByRole("button", { name: "Dark mode" }).click();
    await expect(accountant!.locator("html")).toHaveAttribute("data-theme", "dark");
    await shot(accountant!, "dashboard-dark");
    await accountant!.getByRole("button", { name: "Light mode" }).click();
    await accountant!.getByRole("button", { name: "العربية" }).click();
    await expect(accountant!.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(accountant!.getByRole("heading", { level: 1 })).toHaveText("لوحة المتابعة");
    await shot(accountant!, "dashboard-ar");
    await go(accountant!, "/simulator");
    await shot(accountant!, "simulator-ar");
    await accountant!.setViewportSize({ width: 390, height: 844 });
    for (const [path, name] of [["/", "phone-dashboard-ar"], ["/journal", "phone-journal-ar"]] as const) {
      await go(accountant!, path);
      expect(await accountant!.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} must not scroll sideways`).toBeLessThanOrEqual(0);
      await shot(accountant!, name);
    }
  });
});

test("a product without a replacement cost works on the price list and in the rate simulator", async ({ browser }) => {
  const [buyer, director] = await Promise.all([signIn(browser, "buyer"), signIn(browser, "director")]);
  const row = (p: Page, sku: string) => p.locator("tbody tr", { hasText: sku });
  await buyer.goto("/products");
  for (const [sku, method, value] of [["NOCOST-FIXED", "fixed_egp", "750"], ["NOCOST-PLUS", "cost_plus", "20"]] as const) {
    await act(buyer, "New product", { SKU: sku, "English name": sku }, "Save");
    await row(buyer, sku).getByRole("button", { name: "Set price" }).click();
    const dialog = buyer.locator("dialog[open]");
    await dialog.getByLabel("Pricing method").selectOption(method);
    await dialog.getByLabel(method === "cost_plus" ? "Percentage" : "Price in the method's currency").fill(value);
    await dialog.getByRole("button", { name: "Save price rule" }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(row(buyer, "NOCOST-FIXED")).toContainText("EGP 750.00");
  await expect(row(buyer, "NOCOST-PLUS")).not.toContainText("EGP");
  await director.goto("/simulator");
  await expect(row(director, "NOCOST-FIXED")).toContainText("EGP 750.00");
  await expect(row(director, "NOCOST-PLUS")).toHaveCount(0); // no cost yet, so there is no price to simulate
});

test("roles limit what a person can see and do", async ({ browser }) => {
  const rep = await signIn(browser, "rep");
  await expect(rep.getByRole("link", { name: "Journal" })).toHaveCount(0);
  await rep.goto("/journal");
  await expect(rep).toHaveURL(/denied=1/);
  await rep.goto("/products");
  await expect(rep.locator("main")).not.toContainText("Average cost");
  const direct = await rep.request.post("/api/commands/journal.post", { headers: { origin: "http://localhost:3100", "idempotency-key": "direct-call-1" }, data: {} });
  expect(direct.status()).toBe(403);
  const cross = await rep.request.post("/api/commands/party.create", { headers: { origin: "https://evil.example", "idempotency-key": "direct-call-2" }, data: {} });
  expect((await cross.json()).code).toBe("CROSS_ORIGIN");
  expect((await rep.request.get("/api/export/pl")).status()).toBe(403);
});

test("a signed-out visitor only reaches the sign-in page", async ({ page, request }) => {
  await page.goto("/reports");
  await expect(page).toHaveURL(/login/);
  expect((await request.post("/api/commands/rate.create", { headers: { origin: "http://localhost:3100" }, data: {} })).status()).toBe(401);
});

test("an invoice becomes a signed e-invoice, ready for the Tax Authority", async ({ browser }) => {
  const [accountant, cfo, buyer, store, sales] = await Promise.all(["accountant", "cfo", "buyer", "store", "sales"].map((u) => signIn(browser, u)));
  const address = { Governorate: "Giza", "City or district": "Dokki", Street: "Test street", "Building number": "1" };
  await buyer!.goto("/products");
  await act(buyer!, "New product", { SKU: "A-SERVICE", Type: "Installation service", "English name": "Installation" }, "Save");
  await store!.goto("/inventory");
  await act(store!, "New warehouse", { Name: "Service", Type: "Main warehouse" }, "Save");
  await cfo!.goto("/accounts");
  await act(cfo!, "New tax code", { Name: "VAT test", "Rate %": "14" }, "Save");
  await sales!.goto("/customers");
  await act(sales!, "New customer", { Name: "E-invoice Customer", "Default currency": "EGP" }, "Save");
  await sales!.goto("/sales");
  await act(sales!, "New sales order", { Customer: "E-invoice Customer", Currency: "EGP" }, "Create order", [{ "Product or service": "A-SERVICE", Quantity: "2", "Unit price": "1500" }]);
  await expect(sales!).toHaveURL(/sales\/\w+/);
  await act(sales!, "Confirm and reserve", { "Deliver from": "Service" }, "Confirm order");
  await accountant!.goto(new URL(sales!.url()).pathname);
  await act(accountant!, "Invoice", { Tax: "VAT test" }, "Post invoice");
  await accountant!.locator("main").getByRole("link", { name: /^INV-/ }).click();
  await expect(accountant!.locator("main")).toContainText("Before the e-invoice can be prepared, fill in:");
  await shot(accountant!, "einvoice-missing");

  await cfo!.goto("/settings");
  await expect(cfo!.locator("main")).toContainText("Not connected to the Tax Authority");
  const settings = cfo!.locator("section", { hasText: "Not connected to the Tax Authority" });
  for (const [l, v] of Object.entries({ "Tax registration number": "123456789", "Registered company name": "Test issuer", "Activity code": "4321", ...address })) await settings.getByLabel(l).fill(v);
  const saved = cfo!.waitForResponse("**/api/commands/eInvoice.settings");
  await settings.getByRole("button", { name: "Save" }).click();
  expect((await saved).status()).toBe(200);
  await expect(settings.getByRole("button", { name: "Save" })).toBeEnabled();
  await expect(settings.getByLabel("Tax registration number")).toHaveValue("123456789");
  await cfo!.reload();
  await expect(settings.getByLabel("Tax registration number")).toHaveValue("123456789");
  await shot(cfo!, "einvoice-settings");
  await cfo!.goto("/accounts");
  await act(cfo!, "Choose", { Type: "V009" }, "Save");
  const row = (p: Page, text: string) => p.locator("tbody tr", { hasText: text });
  await sales!.goto("/customers");
  await row(sales!, "E-invoice Customer").getByRole("button", { name: "Add" }).click();
  const tax = sales!.locator("dialog[open]");
  await tax.getByLabel("Customer is a").selectOption("B");
  for (const [l, v] of Object.entries({ "Tax registration number": "987654321", ...address })) await tax.getByLabel(l).fill(v);
  await tax.getByRole("button", { name: "Save" }).click();
  await expect(tax).toHaveCount(0);
  await buyer!.goto("/products");
  await row(buyer!, "A-SERVICE").getByRole("button", { name: "E-invoice code" }).click();
  const code = buyer!.locator("dialog[open]");
  await code.getByLabel("Coding system").selectOption("EGS");
  await code.getByLabel("Item code").fill("EG-123456789-INSTALL");
  await code.getByLabel("Unit").selectOption("JOB");
  await code.getByRole("button", { name: "Save" }).click();
  await expect(code).toHaveCount(0);

  await accountant!.reload();
  await act(accountant!, "Prepare e-invoice", {}, "Prepare e-invoice");
  await act(accountant!, "Add signature", { Signature: "bm90IGEgc2lnbmF0dXJl" }, "Save signature", [], "not a signature of this invoice");
  const href = await accountant!.getByRole("link", { name: "Download text to sign" }).getAttribute("href");
  const dir = mkdtempSync(join(tmpdir(), "seal-"));
  writeFileSync(join(dir, "text"), await (await accountant!.request.get(href!)).body());
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=Test only", "-days", "2", "-keyout", join(dir, "key"), "-out", join(dir, "cert")], { stdio: "ignore" });
  const signature = execFileSync("openssl", ["cms", "-sign", "-cades", "-binary", "-md", "sha256", "-econtent_type", "1.2.840.113549.1.7.5", "-in", join(dir, "text"), "-signer", join(dir, "cert"), "-inkey", join(dir, "key"), "-outform", "DER"]).toString("base64");
  await act(accountant!, "Add signature", { Signature: signature }, "Save signature");
  await expect(accountant!.locator("main")).toContainText("not connected to the Tax Authority yet");
  await expect(accountant!.getByRole("button", { name: "Send to the Tax Authority" })).toHaveCount(0);
  await shot(accountant!, "einvoice-signed");
  await accountant!.getByRole("button", { name: "العربية" }).click();
  await expect(accountant!.locator("html")).toHaveAttribute("dir", "rtl");
  await shot(accountant!, "einvoice-signed-ar");
  await accountant!.goto("/invoices");
  await expect(accountant!.locator("main")).toContainText("موقّعة");
  expect((await sales!.request.get(href!)).status()).toBe(403);
});
