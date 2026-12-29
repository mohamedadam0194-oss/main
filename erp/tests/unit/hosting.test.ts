import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { assertSameOrigin } from "@/server/session";

const post = (origin: string | null, host: string) => new Request("http://internal/api", { method: "POST", headers: { host, ...(origin ? { origin } : {}) } });

describe("requests that change data must come from our own pages", () => {
  const before = process.env.APP_URL;
  beforeEach(() => { delete process.env.APP_URL; });
  afterEach(() => { if (before === undefined) delete process.env.APP_URL; else process.env.APP_URL = before; });

  test("accepts the address the page was opened on", () => expect(() => assertSameOrigin(post("https://erp.test", "erp.test"))).not.toThrow());
  test("behind a proxy, accepts the public address in APP_URL", () => {
    process.env.APP_URL = "https://erp.test";
    expect(() => assertSameOrigin(post("https://erp.test", "internal.example"))).not.toThrow();
  });
  test("refuses other sites, unreadable and missing origins", () => {
    process.env.APP_URL = "https://erp.test";
    for (const o of ["https://evil.test", "https://erp.test.evil.test", "null", null]) expect(() => assertSameOrigin(post(o, "internal.example"))).toThrow("Request refused");
  });
});
