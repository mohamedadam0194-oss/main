import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { serialize } from "@/domain/einvoice";
import { runCommand } from "@/server/commands";
import { pool } from "@/server/db";
import { cancelEInvoice, eInvoiceText, refreshEInvoice, submitEInvoice } from "@/server/einvoice";
import { etaClient, type Http } from "@/server/eta";
import { masterData, newOrg, purchase, type Master, type Org } from "./helpers";

const address = { country: "EG", governate: "Giza", regionCity: "Dokki", street: "Test street", buildingNumber: "1" };
const flat = { country: "EG", governate: "Giza", regionCity: "Dokki", street: "Test street", buildingNumber: "1" };
let o: Org, m: Master, tax: string;

/** Stands in for the Tax Authority. It keeps what it accepted and answers as the published API describes. */
function authority() {
  const s = { logins: 0, received: [] as any[], status: "Submitted", steps: [] as object[], cancelRequested: undefined as string | undefined, next: undefined as undefined | (() => { status: number; body?: object; headers?: Record<string, string> }), loseAnswer: false };
  const http: Http = async (r) => {
    const reply = (status: number, body: object = {}, headers: Record<string, string> = {}) => ({ status, headers, body: JSON.stringify(body) });
    if (r.url.endsWith("/connect/token")) { s.logins++; return reply(200, { access_token: "t", expires_in: 3600 }); }
    expect(r.headers.Authorization).toBe("Bearer t");
    if (s.next) { const answer = s.next; s.next = undefined; const n = answer(); return reply(n.status, n.body, n.headers); }
    if (r.method === "POST") {
      const doc = JSON.parse(r.body!).documents[0];
      s.received.push(doc);
      if (s.loseAnswer) throw new Error("socket hang up");
      return reply(202, { submissionUUID: "SUB1", acceptedDocuments: [{ uuid: "UUID1", longId: "LONG1", internalId: doc.internalID }], rejectedDocuments: [] });
    }
    if (r.method === "PUT") { s.cancelRequested = JSON.parse(r.body!).reason; return reply(200); }
    if (r.url.includes("/documents/search")) return reply(200, { result: s.received.filter((d) => r.url.includes(`internalID=${d.internalID}`)).map((d) => ({ uuid: "UUID1", submissionUUID: "SUB1", longId: "LONG1", internalId: d.internalID, status: s.status })), metadata: {} });
    return reply(200, { submissionUUID: "SUB1", longId: "LONG1", status: s.status, validationResults: { status: s.status, validationSteps: s.steps } });
  };
  return { s, client: etaClient({ environment: "preprod", clientId: randomUUID(), clientSecret: "s" }, http) };
}
let eta: ReturnType<typeof authority>;
beforeEach(() => { eta = authority(); });

const dir = mkdtempSync(join(tmpdir(), "seal-"));
/** A real CAdES signature from a throwaway key, made on the spot. */
function seal(text: string): string {
  writeFileSync(join(dir, "text"), text);
  return execFileSync("openssl", ["cms", "-sign", "-cades", "-binary", "-md", "sha256", "-econtent_type", "1.2.840.113549.1.7.5", "-in", join(dir, "text"), "-signer", join(dir, "cert"), "-inkey", join(dir, "key"), "-outform", "DER"]).toString("base64");
}

beforeAll(async () => {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=Test only", "-days", "2", "-keyout", join(dir, "key"), "-out", join(dir, "cert")], { stdio: "ignore" });
  o = await newOrg();
  await o.approveRate("2026-06-01", "50");
  m = await masterData(o);
  await purchase(o, m, { date: "2026-06-01", qty: "50", price: "100", billNo: "B1" });
  tax = (await o.run(o.cfo, "taxCode.create", { name: "VAT", rate: "14" })).id;
});
async function invoice(price = "9000") {
  const so = await o.run(o.sales, "order.create", { customerId: m.customer, currency: "EGP", date: "2026-06-02", lines: [{ productId: m.product, qty: "1", unitPrice: price }] });
  await o.run(o.sales, "order.confirm", { salesOrderId: so.id, warehouseId: m.warehouse });
  await o.run(o.store, "delivery.post", { salesOrderId: so.id, date: "2026-06-02", lines: [{ lineIndex: 0, qty: "1" }] });
  return (await o.run(o.finance, "invoice.post", { salesOrderId: so.id, date: "2026-06-02", taxCodeId: tax, lines: [{ lineIndex: 0, qty: "1" }] })).id;
}
const prepare = async (inv?: string) => (await o.run(o.finance, "eInvoice.prepare", { invoiceId: inv ?? (await invoice()) })).id;
const sign = async (id: string) => o.run(o.finance, "eInvoice.sign", { eInvoiceId: id, signature: seal(await eInvoiceText(o.orgId, id)) });
const signed = async (inv?: string) => { const id = await prepare(inv); await sign(id); return id; };
const row = (id: string) => o.doc(`eInvoices/${id}`);
/** Moves the moment of sending into the past, as if time had gone by. */
const wait = (id: string, minutes: number) => pool().query("update erp.e_invoices set sent_at = sent_at - make_interval(mins => $3) where org_id = $1 and id = $2", [o.orgId, id, minutes]);

test("an invoice cannot be prepared until the tax details are complete", async () => {
  const inv = await invoice();
  await expect(prepare(inv)).rejects.toMatchObject({ code: "EINVOICE_INCOMPLETE" });
  await o.run(o.cfo, "eInvoice.settings", { registrationNumber: "123456789", name: "Test issuer", branchId: "0", activityCode: "4321", documentVersion: "1.0", personIdThreshold: "25000", ...flat });
  await o.run(o.sales, "customer.setTax", { customerId: m.customer, etaType: "B", taxNumber: "987654321", ...flat });
  await o.run(o.buyer, "product.setEta", { productId: m.product, itemType: "EGS", itemCode: "EG-123456789-LOCK1", unit: "EA" });
  await o.run(o.cfo, "taxCode.setEta", { taxCodeId: tax, subtype: "V009" });
  const e = await row(await prepare(inv));
  expect(e).toMatchObject({ status: "prepared", invoiceId: inv, totalAmount: "10260" });
  expect(JSON.parse(e!.document)).toMatchObject({ issuer: { id: "123456789", address: { ...address, branchID: "0" } }, receiver: { id: "987654321" }, dateTimeIssued: "2026-06-02T10:00:00Z", totalAmount: 10260 });
});

describe("signing", () => {
  test("accepts a seal made over this invoice's text", async () => {
    const id = await signed();
    expect(await row(id)).toMatchObject({ status: "signed", signedBy: "accountant" });
    expect(await eInvoiceText(o.orgId, id)).toBe(serialize(JSON.parse((await row(id))!.document)));
  });
  test("refuses a seal made for another invoice, and text that is not a signature", async () => {
    const [a, b] = [await prepare(), await prepare()];
    await expect(o.run(o.finance, "eInvoice.sign", { eInvoiceId: a, signature: seal(await eInvoiceText(o.orgId, b)) })).rejects.toMatchObject({ code: "SIGNATURE_INVALID" });
    const digestOnly = createHash("sha256").update(await eInvoiceText(o.orgId, a)).digest("base64");
    await expect(o.run(o.finance, "eInvoice.sign", { eInvoiceId: a, signature: digestOnly })).rejects.toMatchObject({ code: "SIGNATURE_INVALID" });
  });
});

describe("sending", () => {
  test("sends exactly what was signed, once", async () => {
    const id = await signed();
    await submitEInvoice(o.finance, id, eta.client);
    expect(await row(id)).toMatchObject({ status: "submitted", uuid: "UUID1", longId: "LONG1", submissionUuid: "SUB1", environment: "preprod", sentBy: "accountant" });
    const { signatures, ...doc } = eta.s.received[0];
    expect(JSON.stringify(doc)).toBe((await row(id))!.document);
    expect(signatures[0].signatureType).toBe("I");
    await expect(submitEInvoice(o.finance, id, eta.client)).rejects.toMatchObject({ code: "STATUS" });
    expect(eta.s.received).toHaveLength(1);
  });
  test("an unsigned invoice cannot be sent", async () => {
    await expect(submitEInvoice(o.finance, await prepare(), eta.client)).rejects.toMatchObject({ code: "NOT_SIGNED" });
  });
  test("two people sending at once send it once", async () => {
    const id = await signed();
    const r = await Promise.allSettled([submitEInvoice(o.finance, id, eta.client), submitEInvoice(o.cfo, id, eta.client)]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(eta.s.received).toHaveLength(1);
  });
  test("signs in once for several calls", async () => {
    await submitEInvoice(o.finance, await signed(), eta.client);
    await submitEInvoice(o.finance, await signed(), eta.client);
    expect(eta.s.logins).toBe(1);
  });
  test("a document the authority refuses is kept with the reason, and the invoice can be prepared again", async () => {
    const inv = await invoice();
    const id = await signed(inv);
    eta.s.next = () => ({ status: 202, body: { submissionUUID: null, acceptedDocuments: [], rejectedDocuments: [{ internalId: "x", error: { code: "Error", message: "Validation Error", details: [{ message: "Unknown item code", target: "itemCode" }] } }] } });
    await submitEInvoice(o.finance, id, eta.client);
    expect(await row(id)).toMatchObject({ status: "refused", problem: "Validation Error; itemCode: Unknown item code" });
    await expect(prepare(inv)).resolves.toBeTruthy();
  });
  test("when the authority is busy nothing was sent, and it can be sent again", async () => {
    const id = await signed();
    eta.s.next = () => ({ status: 429, headers: { "retry-after": "5" } });
    await expect(submitEInvoice(o.finance, id, eta.client)).rejects.toMatchObject({ code: "ETA_BUSY" });
    expect((await row(id))!.status).toBe("signed");
    await submitEInvoice(o.finance, id, eta.client);
    expect((await row(id))!.status).toBe("submitted");
  });
  test("a lost answer is never sent again blindly: checking finds the document", async () => {
    const id = await signed();
    eta.s.loseAnswer = true;
    await expect(submitEInvoice(o.finance, id, eta.client)).rejects.toMatchObject({ code: "ETA_UNKNOWN" });
    expect((await row(id))!.status).toBe("sending");
    await expect(submitEInvoice(o.finance, id, eta.client)).rejects.toMatchObject({ code: "STATUS" });
    await refreshEInvoice(o.finance, id, eta.client);
    expect(await row(id)).toMatchObject({ status: "submitted", uuid: "UUID1" });
  });
  test("after a lost answer, an earlier invalid attempt for the same invoice is not mistaken for the new one", async () => {
    const inv = await invoice();
    const first = await signed(inv);
    await submitEInvoice(o.finance, first, eta.client);
    eta.s.status = "Invalid";
    await refreshEInvoice(o.finance, first, eta.client);
    const second = await signed(inv);
    eta.s.next = () => { throw new Error("connection reset"); };
    await expect(submitEInvoice(o.finance, second, eta.client)).rejects.toMatchObject({ code: "ETA_UNKNOWN" });
    await expect(refreshEInvoice(o.finance, second, eta.client)).rejects.toMatchObject({ code: "ETA_WAIT" });
  });
  test("a document that never arrived is released only after the authority's ten-minute window", async () => {
    const id = await signed();
    eta.s.next = () => { throw new Error("connection reset"); };
    await expect(submitEInvoice(o.finance, id, eta.client)).rejects.toMatchObject({ code: "ETA_UNKNOWN" });
    await expect(refreshEInvoice(o.finance, id, eta.client)).rejects.toMatchObject({ code: "ETA_WAIT" });
    await wait(id, 11);
    await refreshEInvoice(o.finance, id, eta.client);
    expect((await row(id))!.status).toBe("signed");
  });
  test("a sales person may not send", async () => {
    await expect(submitEInvoice(o.sales, await signed(), eta.client)).rejects.toMatchObject({ status: 403 });
  });
  test("nobody can write the authority's answer by hand", async () => {
    await expect(runCommand(o.cfo, "eInvoice.record", { eInvoiceId: await signed(), from: "signed", status: "valid", uuid: "x" }, randomUUID())).rejects.toMatchObject({ code: "UNKNOWN_COMMAND" });
  });
});

describe("after sending", () => {
  const sent = async (inv?: string) => { const id = await signed(inv); await submitEInvoice(o.finance, id, eta.client); return id; };
  test("reads valid", async () => {
    const id = await sent();
    eta.s.status = "Valid";
    await refreshEInvoice(o.finance, id, eta.client);
    expect((await row(id))!.status).toBe("valid");
  });
  test("reads invalid with the reasons", async () => {
    const id = await sent();
    Object.assign(eta.s, { status: "Invalid", steps: [{ name: "Core Fields", status: "Valid" }, { name: "Code Validator", status: "Invalid", error: { message: "Unit type not found", details: null } }] });
    await refreshEInvoice(o.finance, id, eta.client);
    expect(await row(id)).toMatchObject({ status: "invalid", problem: "Code Validator: Unit type not found" });
  });
  test("an invoice the authority holds cannot be reversed until the cancellation is final", async () => {
    const inv = await invoice();
    const id = await sent(inv);
    const reverse = () => o.run(o.cfo, "invoice.reverse", { invoiceId: inv, date: "2026-06-03", reason: "Wrong price" });
    eta.s.status = "Valid";
    await refreshEInvoice(o.finance, id, eta.client);
    await expect(reverse()).rejects.toMatchObject({ code: "EINVOICE_ACTIVE" });
    await expect(cancelEInvoice(o.finance, id, "Wrong invoice details", eta.client)).rejects.toMatchObject({ status: 403 });
    await cancelEInvoice(o.cfo, id, "Wrong invoice details", eta.client);
    expect(eta.s.cancelRequested).toBe("Wrong invoice details");
    expect(await row(id)).toMatchObject({ status: "valid", cancelReason: "Wrong invoice details" });
    await expect(reverse()).rejects.toMatchObject({ code: "EINVOICE_ACTIVE" });
    eta.s.status = "Cancelled";
    await refreshEInvoice(o.finance, id, eta.client);
    await expect(reverse()).resolves.toBeTruthy();
  });
  test("a cancellation that comes too late is explained", async () => {
    const id = await sent();
    eta.s.next = () => ({ status: 400, body: { error: { code: "OperationPeriodOver", message: "Period over" } } });
    await expect(cancelEInvoice(o.cfo, id, "Wrong invoice details", eta.client)).rejects.toMatchObject({ code: "ETA_CANCEL_LATE" });
  });
  test("what was sent cannot be changed in the database", async () => {
    const id = await sent();
    for (const set of ["document = 'x'", "signature = 'x'", "uuid = 'x'"]) await expect(pool().query(`update erp.e_invoices set ${set} where org_id = $1 and id = $2`, [o.orgId, id])).rejects.toThrow("permanent");
  });
});

test("reversing an invoice that was only prepared discards the draft e-invoice", async () => {
  const inv = await invoice();
  const id = await prepare(inv);
  await o.run(o.cfo, "invoice.reverse", { invoiceId: inv, date: "2026-06-03", reason: "Wrong price" });
  expect((await row(id))!.status).toBe("discarded");
  await expect(prepare(inv)).rejects.toMatchObject({ code: "STATUS" });
});
test("a draft can be discarded and prepared again, but there is never more than one", async () => {
  const inv = await invoice();
  const id = await prepare(inv);
  await expect(prepare(inv)).rejects.toMatchObject({ code: "EINVOICE_EXISTS" });
  await o.run(o.finance, "eInvoice.discard", { eInvoiceId: id });
  await expect(prepare(inv)).resolves.toBeTruthy();
});
test("the unsigned test version is only for the Tax Authority's test system", async () => {
  const settings = { registrationNumber: "123456789", name: "Test issuer", branchId: "0", activityCode: "4321", personIdThreshold: "25000", ...flat };
  await o.run(o.cfo, "eInvoice.settings", { ...settings, documentVersion: "0.9" });
  const id = await prepare();
  const production = etaClient({ environment: "production", clientId: randomUUID(), clientSecret: "s" }, async () => { throw new Error("must not be called"); });
  await expect(submitEInvoice(o.finance, id, production)).rejects.toMatchObject({ code: "NOT_SIGNED" });
  await submitEInvoice(o.finance, id, eta.client);
  expect(eta.s.received[0].signatures).toBeUndefined();
  await o.run(o.cfo, "eInvoice.settings", { ...settings, documentVersion: "1.0" });
});
