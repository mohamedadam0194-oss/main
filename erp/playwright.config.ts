import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { defineConfig } from "@playwright/test";

// Every run uses the local Supabase stack and a new, empty company. Test workers inherit these values.
if (!process.env.E2E_READY) {
  const local = JSON.parse(execFileSync("npx", ["supabase", "status", "--output-format", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })) as Record<string, string>;
  Object.assign(process.env, {
    E2E_READY: "1", ERP_ORG_ID: `e2e-${Date.now()}`, ERP_FIRST_ADMIN_UID: randomUUID(),
    POSTGRES_URL: local.DB_URL, SUPABASE_URL: local.API_URL, SUPABASE_PUBLISHABLE_KEY: local.PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: local.SECRET_KEY,
  });
}

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/seed.ts",
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://localhost:3100", viewport: { width: 1360, height: 900 }, screenshot: "only-on-failure", launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined } },
  webServer: { command: "npx next build && npx next start -p 3100", url: "http://localhost:3100/login", timeout: 120_000 },
});
