import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { BUYER_TYPES, buildInvoice, ITEM_TYPES, serialize, UNIT_CODES, VAT_SUBTYPES, type InvoiceSource, type Issuer } from "@/domain/einvoice";
import { DomainError } from "@/domain/errors";
import { opt, zId, zNonNegative, zText } from "../schemas";
import { cairoDate, type Command, type Found } from "../context";
import type { Doc } from "../db";
import { define } from "./define";

export const ACTIVE = ["prepared", "signed", "sending", "submitted", "valid"];
const addressFields = { country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use the two-letter country code, for example EG"), governate: zText, regionCity: zText, street: zText, buildingNumber: zText };
const zCode = z.string().trim().min(1, "Required").max(100).regex(/^[\w.-]+$/, "Use letters, digits and dashes only");
const pickAddress = (i: { country: string; governate: string; regionCity: string; street: string; buildingNumber: string }) => ({ country: i.country, governate: i.governate, regionCity: i.regionCity, street: i.street, buildingNumber: i.buildingNumber });

export const activeEInvoice = async (c: Command, invoiceId: string) => (await c.query(c.table("eInvoices").where("invoiceId", "=", invoiceId).where("status", "in", ACTIVE)))[0];

/** The authority wants an exact time in UTC. An invoice entered for an earlier day has none, so it gets the middle of that day. */
export const issuedAt = (inv: { date: string; createdAt: string }) =>
  inv.date === cairoDate(new Date(inv.createdAt)) ? `${inv.createdAt.slice(0, 19)}Z` : `${inv.date}T10:00:00Z`;

/** Gathers what the document needs. The invoice page uses the same function to list what is missing. */
export async function sourceFor(read: (path: string) => Promise<Doc | null | undefined>, inv: Doc): Promise<InvoiceSource> {
  // One after another: inside a command these share one database connection.
  const settings = await read("eInvoiceSettings/issuer");
  const customer = await read(`customers/${inv.partyId}`);
  const tax = inv.taxCodeId ? await read(`taxCodes/${inv.taxCodeId}`) : null;
  const products: (Doc | null | undefined)[] = [];
  for (const l of inv.lines as Doc[]) products.push(await read(`products/${l.productId}`));
  return {
    issuer: (settings as Issuer | null | undefined) ?? null,
    customer: { name: customer!.name, etaType: customer!.etaType, taxNumber: customer!.taxNumber, etaAddress: customer!.etaAddress },
    invoice: { number: inv.number, salesOrderNumber: inv.salesOrderNumber, issuedAt: issuedAt(inv as { date: string; createdAt: string }), currency: inv.currency, exchangeRate: inv.exchangeRate, totalBaseMinor: inv.totalBaseMinor },
    tax: tax ? { rateBps: inv.taxRateBps, etaSubtype: tax.etaSubtype } : null,
    lines: (inv.lines as Doc[]).map((l, i) => ({ description: l.description, qtyMilli: l.qtyMilli, unitPriceMinor: l.unitPriceMinor, discountBps: l.discountBps, sku: products[i]!.sku, itemType: products[i]!.etaItemType, itemCode: products[i]!.etaItemCode, unit: products[i]!.etaUnit })),
  };
}

/** Catches a wrong or damaged file early. Whether the certificate itself is accepted is for the authority to decide. */
export function checkSignature(text: string, base64: string): string {
  const body = base64.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Buffer.from(body, "base64");
  const SIGNED_DATA = Buffer.from("06092a864886f70d010702", "hex");
  const digest = createHash("sha256").update(text, "utf8").digest();
  if (der.toString("base64") !== body || der[0] !== 0x30 || !der.subarray(0, 40).includes(SIGNED_DATA) || !der.includes(digest))
    throw new DomainError("SIGNATURE_INVALID", "This is not a signature of this invoice. Sign the downloaded text again.");
  return body;
}

export const einvoicing = {
  "eInvoice.settings": define(
    "settings.manage",
    z.object({
      registrationNumber: z.string().trim().regex(/^\d{9}$/, "The tax registration number has 9 digits"), name: zText, branchId: zCode, activityCode: z.string().trim().regex(/^\d{4}$/, "The activity code has 4 digits"),
      documentVersion: z.enum(["1.0", "0.9"]), personIdThreshold: zNonNegative, ...addressFields,
    }),
    async (c, i) => {
      await c.set("eInvoiceSettings/issuer", { registrationNumber: i.registrationNumber, name: i.name, branchId: i.branchId, activityCode: i.activityCode, documentVersion: i.documentVersion, personIdThresholdMinor: i.personIdThreshold, address: pickAddress(i), updatedBy: c.actor.uid, updatedAt: c.now });
      return { id: "issuer" };
    },
  ),
  "customer.setTax": define(
    "parties.manage",
    z.object({ customerId: zId, etaType: z.enum(BUYER_TYPES), taxNumber: opt(zText), country: opt(addressFields.country), governate: opt(zText), regionCity: opt(zText), street: opt(zText), buildingNumber: opt(zText) })
      .refine((i) => !i.taxNumber || i.etaType !== "B" || /^\d{9}$/.test(i.taxNumber), { path: ["taxNumber"], message: "The tax registration number has 9 digits" })
      .refine((i) => !i.taxNumber || i.etaType !== "P" || /^\d{14}$/.test(i.taxNumber), { path: ["taxNumber"], message: "The national ID has 14 digits" }),
    async (c, i) => {
      const customer = await c.get(`customers/${i.customerId}`, "customer");
      const address = z.object(addressFields).safeParse(i);
      if (!address.success && (i.governate || i.regionCity || i.street || i.buildingNumber)) throw new DomainError("ADDRESS_INCOMPLETE", "Fill in the whole address, or leave it empty");
      await c.set(`customers/${i.customerId}`, { ...customer, etaType: i.etaType, taxNumber: i.taxNumber, etaAddress: address.success ? address.data : undefined });
      return { id: i.customerId };
    },
  ),
  "product.setEta": define("products.manage", z.object({ productId: zId, itemType: z.enum(ITEM_TYPES), itemCode: zCode, unit: z.enum(UNIT_CODES) }), async (c, i) => {
    const p = await c.get(`products/${i.productId}`, "product");
    await c.set(`products/${i.productId}`, { ...p, etaItemType: i.itemType, etaItemCode: i.itemCode, etaUnit: i.unit });
    return { id: i.productId };
  }),
  "taxCode.setEta": define("settings.manage", z.object({ taxCodeId: zId, subtype: z.enum(VAT_SUBTYPES) }), async (c, i) => {
    const tax = await c.get(`taxCodes/${i.taxCodeId}`, "tax code");
    await c.set(`taxCodes/${i.taxCodeId}`, { ...tax, etaSubtype: i.subtype });
    return { id: i.taxCodeId };
  }),
  "eInvoice.prepare": define("invoices.post", z.object({ invoiceId: zId }), async (c, i) => {
    const inv = await c.get(`invoices/${i.invoiceId}`, "invoice");
    if (inv.documentStatus !== "posted") throw new DomainError("STATUS", "This invoice was reversed");
    if (await activeEInvoice(c, inv.id)) throw new DomainError("EINVOICE_EXISTS", "This invoice already has an e-invoice");
    if (inv.date > c.today) throw new DomainError("EINVOICE_FUTURE", "The Tax Authority does not accept a date in the future");
    const document = buildInvoice(await sourceFor((path) => c.find(path), inv));
    const id = c.newId();
    c.create(`eInvoices/${id}`, { invoiceId: inv.id, invoiceNumber: inv.number, document: JSON.stringify(document), documentVersion: document.documentTypeVersion, totalAmount: String(document.totalAmount), status: "prepared", ...c.stamp() });
    return { id };
  }),
  "eInvoice.sign": define("invoices.post", z.object({ eInvoiceId: zId, signature: z.string().trim().min(1, "Required").max(40_000) }), async (c, i) => {
    const e = await c.get(`eInvoices/${i.eInvoiceId}`, "e-invoice");
    if (e.status !== "prepared") throw new DomainError("STATUS", "Only a prepared e-invoice can be signed");
    const signature = checkSignature(serialize(JSON.parse(e.document)), i.signature);
    await c.set(`eInvoices/${e.id}`, { ...e, status: "signed", signature, signedBy: c.actor.uid, signedAt: c.now });
    return { id: e.id };
  }),
  "eInvoice.discard": define("invoices.post", z.object({ eInvoiceId: zId }), async (c, i) => {
    const e = await c.get(`eInvoices/${i.eInvoiceId}`, "e-invoice");
    await discard(c, e);
    return { id: e.id };
  }),
};

async function discard(c: Command, e: Found<Doc>) {
  if (e.status !== "prepared" && e.status !== "signed") throw new DomainError("EINVOICE_ACTIVE", "The Tax Authority may already have this invoice. Cancel its e-invoice first and wait until it shows Cancelled.");
  await c.set(`eInvoices/${e.id}`, { ...e, status: "discarded" });
}
/** The books and the authority must not disagree: an invoice the authority holds is cancelled there first. */
export async function releaseEInvoice(c: Command, invoiceId: string) {
  const e = await activeEInvoice(c, invoiceId);
  if (e) await discard(c, e);
}

/** Steps of server/einvoice.ts. They are not in the public list, because they record what the authority answered. */
export const etaSteps = {
  send: define("einvoices.submit", z.object({ eInvoiceId: zId, environment: z.enum(["preprod", "production"]) }), async (c, i) => {
    const e = await c.get(`eInvoices/${i.eInvoiceId}`, "e-invoice");
    const unsignedTest = e.status === "prepared" && e.documentVersion === "0.9" && i.environment === "preprod";
    if (e.status === "prepared" && !unsignedTest) throw new DomainError("NOT_SIGNED", "This e-invoice must be signed with the company seal first");
    if (e.status !== "signed" && !unsignedTest) throw new DomainError("STATUS", "This e-invoice was already sent");
    if (e.documentVersion === "0.9" && i.environment === "production") throw new DomainError("NOT_SIGNED", "This e-invoice must be signed with the company seal first");
    await c.set(`eInvoices/${e.id}`, { ...e, status: "sending", environment: i.environment, sentBy: c.actor.uid, sentAt: c.now });
    return { id: e.id };
  }),
  record: define(
    "einvoices.submit",
    z.object({ eInvoiceId: zId, from: z.string(), status: z.enum(["unsent", "submitted", "valid", "invalid", "refused", "rejected", "cancelled"]), uuid: z.string().optional(), submissionUuid: z.string().nullish(), longId: z.string().nullish(), problem: z.string().optional() }),
    async (c, i) => {
      const e = await c.get(`eInvoices/${i.eInvoiceId}`, "e-invoice");
      // Someone else recorded a newer answer meanwhile.
      if (e.status !== i.from) return { id: e.id, status: e.status };
      const status = i.status === "unsent" ? (e.signature ? "signed" : "prepared") : i.status;
      await c.set(`eInvoices/${e.id}`, { ...e, status, uuid: e.uuid ?? i.uuid, submissionUuid: e.submissionUuid ?? i.submissionUuid, longId: e.longId ?? i.longId, problem: i.problem ?? e.problem, checkedAt: c.now });
      return { id: e.id, status };
    },
  ),
  cancel: define("invoices.reverse", z.object({ eInvoiceId: zId, reason: zText }), async (c, i) => {
    const e = await c.get(`eInvoices/${i.eInvoiceId}`, "e-invoice");
    if (e.status !== "submitted" && e.status !== "valid") return { id: e.id };
    await c.set(`eInvoices/${e.id}`, { ...e, cancelReason: i.reason, cancelRequestedAt: c.now });
    return { id: e.id };
  }),
};
