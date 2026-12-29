import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { buildInvoice, missing, serialize, withSignature, type InvoiceSource } from "@/domain/einvoice";

const address = { country: "EG", governate: "Giza", regionCity: "Dokki", street: "Test street", buildingNumber: "1" };
const source = (x: Partial<InvoiceSource> = {}, line: object = {}): InvoiceSource => ({
  issuer: { registrationNumber: "123456789", name: "Test issuer", branchId: "0", activityCode: "4321", address, documentVersion: "1.0", personIdThresholdMinor: 25_000_00 },
  customer: { name: "Test buyer", etaType: "B", taxNumber: "987654321", etaAddress: address },
  invoice: { number: "INV-000001", salesOrderNumber: "SO-000001", issuedAt: "2026-12-29T10:20:30Z", currency: "EGP", exchangeRate: "1", totalBaseMinor: 1140_00 },
  tax: { rateBps: 1400, etaSubtype: "V009" },
  lines: [{ description: "Smart lock", qtyMilli: 2000, unitPriceMinor: 500_00, discountBps: 0, sku: "LOCK-1", itemType: "EGS", itemCode: "EG-123456789-LOCK1", unit: "EA", ...line }],
  ...x,
});
const codes = (s: InvoiceSource) => missing(s).map((m) => m.what);

describe("the text that is signed", () => {
  // JSON.parse would turn 947.00 into 947; the reviver keeps each number exactly as the sample writes it.
  const parse = JSON.parse as (s: string, r: (k: string, v: unknown, c: { source?: string }) => unknown) => object;
  test("matches the Tax Authority's own published example", () => {
    const doc = parse(readFileSync("tests/fixtures/eta/one-doc.json", "utf8"), (_, v, c) => (typeof v === "number" ? c.source : v));
    expect(serialize(doc)).toBe(readFileSync("tests/fixtures/eta/one-doc-serialized.txt", "utf8"));
  });
  test("writes numbers exactly as the submitted JSON does", () => expect(serialize({ rate: 14, amount: 0.00001 })).toBe('"RATE""14""AMOUNT""0.00001"'));
  test("keeps an escaped quotation mark as the submitted JSON writes it", () => expect(serialize({ description: 'Lock 3" Ø' })).toBe('"DESCRIPTION""Lock 3\\" Ø"'));
});

describe("an EGP invoice", () => {
  const doc = buildInvoice(source({ invoice: { ...source().invoice, totalBaseMinor: 1026_00 } }, { discountBps: 1000 }));
  test("carries quantity, price, discount and tax for each line", () => expect(doc.invoiceLines[0]).toEqual({
    description: "Smart lock", itemType: "EGS", itemCode: "EG-123456789-LOCK1", unitType: "EA", quantity: 2, internalCode: "LOCK-1",
    salesTotal: 1000, total: 1026, valueDifference: 0, totalTaxableFees: 0, netTotal: 900, itemsDiscount: 0,
    unitValue: { currencySold: "EGP", amountEGP: 500 }, discount: { rate: 10, amount: 100 }, taxableItems: [{ taxType: "T1", amount: 126, subType: "V009", rate: 14 }],
  }));
  test("adds up at document level", () => expect(doc).toMatchObject({ totalSalesAmount: 1000, totalDiscountAmount: 100, netAmount: 900, taxTotals: [{ taxType: "T1", amount: 126 }], totalAmount: 1026, extraDiscountAmount: 0, totalItemsDiscountAmount: 0 }));
  test("names both parties and the document", () => expect(doc).toMatchObject({
    issuer: { type: "B", id: "123456789", name: "Test issuer", address: { branchID: "0", country: "EG" } }, receiver: { type: "B", id: "987654321", name: "Test buyer" },
    documentType: "I", documentTypeVersion: "1.0", dateTimeIssued: "2026-12-29T10:20:30Z", taxpayerActivityCode: "4321", internalID: "INV-000001", salesOrderReference: "SO-000001",
  }));
});

test("a USD invoice gives the USD price, the rate and the EGP value", () => {
  const doc = buildInvoice(source({ invoice: { ...source().invoice, currency: "USD", exchangeRate: "50.12345", totalBaseMinor: 11428_15 } }, { unitPriceMinor: 100_00 }));
  expect(doc.invoiceLines[0]!.unitValue).toEqual({ currencySold: "USD", amountEGP: 5012.345, amountSold: 100, currencyExchangeRate: 50.12345 });
  expect(doc.totalAmount).toBe(11428.1466);
});
test("an exempt invoice reports a zero tax with its reason", () => {
  const doc = buildInvoice(source({ tax: { rateBps: 0, etaSubtype: "V003" }, invoice: { ...source().invoice, totalBaseMinor: 1000_00 } }));
  expect(doc.taxTotals).toEqual([{ taxType: "T1", amount: 0 }]);
  expect(doc.invoiceLines[0]!.taxableItems).toEqual([{ taxType: "T1", amount: 0, subType: "V003", rate: 0 }]);
});
test("refuses when the document does not agree with the books", () => {
  expect(() => buildInvoice(source({ invoice: { ...source().invoice, totalBaseMinor: 1141_00 } }))).toThrow("does not agree");
});
test("refuses to build while information is missing", () => expect(() => buildInvoice(source({ tax: null }))).toThrow("missing"));

describe("what is still missing", () => {
  test("nothing for a complete invoice", () => expect(missing(source())).toEqual([]));
  test("the issuer's registration", () => expect(codes(source({ issuer: null }))).toEqual(["issuer"]));
  test("the item code of each product, by name", () => expect(missing(source({}, { itemCode: undefined }))).toEqual([{ what: "item", subject: "Smart lock" }]));
  test("the tax code and its Tax Authority type", () => {
    expect(codes(source({ tax: null }))).toEqual(["tax"]);
    expect(codes(source({ tax: { rateBps: 1400 } }))).toEqual(["taxType"]);
  });
  test("a company needs a nine-digit registration number and an address", () => {
    expect(codes(source({ customer: { name: "x", etaType: "B", taxNumber: "12", etaAddress: address } }))).toEqual(["registration"]);
    expect(codes(source({ customer: { name: "x", etaType: "B", taxNumber: "987654321" } }))).toEqual(["address"]);
    expect(codes(source({ customer: { name: "x" } }))).toEqual(["buyerType"]);
  });
  test("an issuer cannot invoice itself", () => expect(codes(source({ customer: { name: "x", etaType: "B", taxNumber: "123456789", etaAddress: address } }))).toEqual(["sameParty"]));
  const person = (totalBaseMinor: number, x: object = {}) => source({ customer: { name: "Test person", etaType: "P", ...x }, invoice: { ...source().invoice, totalBaseMinor } });
  test("a person's national ID is needed from the limit upwards", () => {
    expect(codes(person(24_999_99))).toEqual([]);
    expect(codes(person(25_000_00))).toEqual(["nationalId", "address"]);
    expect(codes(person(100, { taxNumber: "123" }))).toEqual(["nationalId"]);
  });
  test("a small sale to a person leaves out what is not known", () => expect(buildInvoice(person(1140_00)).receiver).toEqual({ type: "P", name: "Test person" }));
});

test("the signature is added without touching the signed content", () => {
  const text = JSON.stringify(buildInvoice(source()));
  const signed = withSignature(text, "QUJD");
  expect(signed.startsWith(text.slice(0, -1))).toBe(true);
  expect(JSON.parse(signed).signatures).toEqual([{ signatureType: "I", value: "QUJD" }]);
  expect(withSignature(text, null)).toBe(text);
});
