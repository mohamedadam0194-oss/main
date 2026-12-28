import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { webConfig } from "@/lib/web-config";
import { assertSameOrigin } from "@/server/session";

const post = (origin: string | null, host: string) => new Request("http://internal/api", { method: "POST", headers: { host, ...(origin ? { origin } : {}) } });

describe("requests that change data must come from our own pages", () => {
  const before = process.env.APP_URL;
  beforeEach(() => { delete process.env.APP_URL; });
  afterEach(() => { if (before === undefined) delete process.env.APP_URL; else process.env.APP_URL = before; });

  test("accepts the address the page was opened on", () => expect(() => assertSameOrigin(post("https://erp.test", "erp.test"))).not.toThrow());
  test("behind a proxy, accepts the public address in APP_URL", () => {
    process.env.APP_URL = "https://erp.test";
    expect(() => assertSameOrigin(post("https://erp.test", "internal-service.run.app"))).not.toThrow();
  });
  test("refuses other sites, unreadable and missing origins", () => {
    process.env.APP_URL = "https://erp.test";
    for (const o of ["https://evil.test", "https://erp.test.evil.test", "null", null]) expect(() => assertSameOrigin(post(o, "internal-service.run.app"))).toThrow("Request refused");
  });
});

describe("browser sign-in settings", () => {
  const hosted = JSON.stringify({ apiKey: "k", authDomain: "a.test", projectId: "p" });
  test("come from the hosting service when not set by hand", () =>
    expect(webConfig({ FIREBASE_WEBAPP_CONFIG: hosted })).toEqual({ NEXT_PUBLIC_FIREBASE_API_KEY: "k", NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "a.test", NEXT_PUBLIC_FIREBASE_PROJECT_ID: "p" }));
  test("values set by hand win; without either nothing is invented", () => {
    expect(webConfig({ FIREBASE_WEBAPP_CONFIG: hosted, NEXT_PUBLIC_FIREBASE_API_KEY: "mine" }).NEXT_PUBLIC_FIREBASE_API_KEY).toBe("mine");
    expect(webConfig({})).toEqual({});
  });
});
