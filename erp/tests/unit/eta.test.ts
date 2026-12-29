import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { etaConfig, httpsSend, problemText } from "@/server/eta";

let server: Server, url: string, cert: string;
beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "tls-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=Test only", "-addext", "subjectAltName=IP:127.0.0.1", "-days", "2", "-keyout", join(dir, "key"), "-out", join(dir, "cert")], { stdio: "ignore" });
  cert = readFileSync(join(dir, "cert"), "utf8");
  server = createServer({ key: readFileSync(join(dir, "key")), cert }, (req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; }).on("end", () => res.writeHead(202, { "x-test": "1" }).end(`${req.method} ${body}`));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => server.close());

test("sends the body unchanged and reads the answer", async () => {
  expect(await httpsSend(cert)({ method: "POST", url, headers: {}, body: "قفل ذكي" })).toMatchObject({ status: 202, headers: { "x-test": "1" }, body: "POST قفل ذكي" });
});
test("refuses a server whose certificate it does not know", async () => {
  await expect(httpsSend()({ method: "GET", url, headers: {} })).rejects.toThrow(/certificate/);
});

const names = ["ETA_CLIENT_ID", "ETA_CLIENT_SECRET", "ETA_ENVIRONMENT"];
afterEach(() => { for (const n of names) delete process.env[n]; });
test("is not connected without credentials, and uses the test system unless production is named", () => {
  expect(etaConfig()).toBeNull();
  Object.assign(process.env, { ETA_CLIENT_ID: "a", ETA_CLIENT_SECRET: "b" });
  expect(etaConfig()?.environment).toBe("preprod");
  process.env.ETA_ENVIRONMENT = "live";
  expect(() => etaConfig()).toThrow("preprod or production");
});
test("explains an error record that says nothing", () => expect(problemText({ code: null, details: [] })).toBe("No reason was given"));
