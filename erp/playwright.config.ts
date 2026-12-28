import { defineConfig } from "@playwright/test";

const env = {
  APP_ENV: "test", ERP_ORG_ID: "e2e", GCLOUD_PROJECT: "demo-riwaq-erp", FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080", FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
  NEXT_PUBLIC_FIREBASE_API_KEY: "demo-key", NEXT_PUBLIC_FIREBASE_PROJECT_ID: "demo-riwaq-erp", NEXT_PUBLIC_AUTH_EMULATOR_URL: "http://127.0.0.1:9099",
};
Object.assign(process.env, env);

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/seed.ts",
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://localhost:3100", viewport: { width: 1360, height: 900 }, screenshot: "only-on-failure", launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined } },
  webServer: { command: "npx next build && npx next start -p 3100", url: "http://localhost:3100/login", timeout: 120_000, env },
});
