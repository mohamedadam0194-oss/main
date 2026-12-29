import Decimal from "decimal.js";
import { DomainError } from "./errors";
import type { CurrencyCode } from "./money";

/**
 * Invoice v1.0 of the Egyptian Tax Authority (ETA), sdk.invoicing.eta.gov.eg/documents/invoice-v1-0.
 * Amounts are decimals with at most five places, as the ETA requires. The ledger stays in piastres and is never changed from here.
 */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
const five = (d: Decimal) => d.toDecimalPlaces(5);
const sum = (list: Decimal[]) => list.reduce((a, b) => a.plus(b), new D(0));

/** VAT subtypes that can apply to a sale, sdk.invoicing.eta.gov.eg/codes/tax-types. */
export const VAT_SUBTYPES = ["V001", "V002", "V003", "V004", "V005", "V006", "V007", "V008", "V009", "V010"] as const;
export const BUYER_TYPES = ["B", "P", "F"] as const;
export const ITEM_TYPES = ["EGS", "GS1"] as const;
/** The unit codes this company needs, out of sdk.invoicing.eta.gov.eg/codes/unit-types. */
export const UNIT_CODES = ["EA", "SET", "PR", "BOX", "PK", "M", "MTK", "HUR", "DAY", "MON", "JOB"] as const;

export interface EtaAddress { country: string; governate: string; regionCity: string; street: string; buildingNumber: string }
export interface Issuer { registrationNumber: string; name: string; branchId: string; activityCode: string; address: EtaAddress; documentVersion: "1.0" | "0.9"; personIdThresholdMinor: number }
export interface InvoiceSource {
  issuer: Issuer | null;
  customer: { name: string; etaType?: (typeof BUYER_TYPES)[number]; taxNumber?: string; etaAddress?: EtaAddress };
  invoice: { number: string; salesOrderNumber: string; issuedAt: string; currency: CurrencyCode; exchangeRate: string; totalBaseMinor: number };
  tax: { rateBps: number; etaSubtype?: string } | null;
  lines: { description: string; qtyMilli: number; unitPriceMinor: number; discountBps: number; sku: string; itemType?: string; itemCode?: string; unit?: string }[];
}

export type Gap = "issuer" | "buyerType" | "registration" | "sameParty" | "nationalId" | "address" | "tax" | "taxType" | "item";
/** Everything a person still has to fill in before this invoice can be reported. */
export function missing({ issuer, customer, invoice, tax, lines }: InvoiceSource): { what: Gap; subject?: string }[] {
  const out: { what: Gap; subject?: string }[] = [];
  const id = customer.taxNumber;
  if (!issuer) out.push({ what: "issuer" });
  if (!customer.etaType) out.push({ what: "buyerType" });
  else if (customer.etaType === "P") {
    const required = invoice.totalBaseMinor >= (issuer?.personIdThresholdMinor ?? 0);
    if (id ? !/^\d{14}$/.test(id) : required) out.push({ what: "nationalId" });
    if (required && !customer.etaAddress) out.push({ what: "address" });
  } else {
    if (customer.etaType === "B" ? !/^\d{9}$/.test(id ?? "") : !id) out.push({ what: "registration" });
    else if (id === issuer?.registrationNumber) out.push({ what: "sameParty" });
    if (!customer.etaAddress) out.push({ what: "address" });
  }
  if (!tax) out.push({ what: "tax" });
  else if (!tax.etaSubtype) out.push({ what: "taxType" });
  for (const l of lines) if (!l.itemType || !l.itemCode || !l.unit) out.push({ what: "item", subject: l.description });
  return out;
}

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f\s]+/g, " ").replace(/\\/g, "/").trim();

export function buildInvoice(source: InvoiceSource) {
  if (missing(source).length) throw new DomainError("EINVOICE_INCOMPLETE", "Some information the Tax Authority needs is missing");
  const { customer, invoice } = source;
  const issuer = source.issuer!;
  const tax = source.tax!;
  const foreign = invoice.currency !== "EGP";
  const rate = five(new D(invoice.exchangeRate));
  const taxRate = new D(tax.rateBps).div(100);

  const lines = source.lines.map((l) => {
    const quantity = new D(l.qtyMilli).div(1000);
    const sold = new D(l.unitPriceMinor).div(100);
    const amountEGP = five(sold.times(rate));
    const salesTotal = five(quantity.times(amountEGP));
    const discountRate = new D(l.discountBps).div(100);
    const discount = five(salesTotal.times(discountRate).div(100));
    const net = salesTotal.minus(discount);
    const vat = five(net.times(taxRate).div(100));
    return {
      amounts: { salesTotal, discount, net, vat, total: net.plus(vat) },
      json: {
        description: clean(l.description), itemType: l.itemType!, itemCode: l.itemCode!, unitType: l.unit!, quantity: quantity.toNumber(), internalCode: clean(l.sku),
        salesTotal: salesTotal.toNumber(), total: net.plus(vat).toNumber(), valueDifference: 0, totalTaxableFees: 0, netTotal: net.toNumber(), itemsDiscount: 0,
        unitValue: { currencySold: invoice.currency, amountEGP: amountEGP.toNumber(), ...(foreign && { amountSold: sold.toNumber(), currencyExchangeRate: rate.toNumber() }) },
        ...(l.discountBps > 0 && { discount: { rate: discountRate.toNumber(), amount: discount.toNumber() } }),
        taxableItems: [{ taxType: "T1", amount: vat.toNumber(), subType: tax.etaSubtype!, rate: taxRate.toNumber() }],
      },
    };
  });
  const total = (k: keyof (typeof lines)[number]["amounts"]) => sum(lines.map((l) => l.amounts[k]));

  // The books round each line to a cent, this document to five places. Anything beyond that rounding is a real difference.
  const rounding = new D(lines.length + 2).times(Decimal.max(1, rate)).div(100);
  if (total("total").minus(new D(invoice.totalBaseMinor).div(100)).abs().gt(rounding))
    throw new DomainError("EINVOICE_TOTAL", "The e-invoice total does not agree with the invoice in the books. Nothing was prepared.");

  return {
    issuer: { address: { branchID: issuer.branchId, ...addressOf(issuer.address) }, type: "B", id: issuer.registrationNumber, name: clean(issuer.name) },
    receiver: { ...(customer.etaAddress && { address: addressOf(customer.etaAddress) }), type: customer.etaType!, ...(customer.taxNumber && { id: customer.taxNumber }), name: clean(customer.name) },
    documentType: "I", documentTypeVersion: issuer.documentVersion, dateTimeIssued: invoice.issuedAt, taxpayerActivityCode: issuer.activityCode,
    internalID: invoice.number, salesOrderReference: invoice.salesOrderNumber,
    invoiceLines: lines.map((l) => l.json),
    totalDiscountAmount: total("discount").toNumber(), totalSalesAmount: total("salesTotal").toNumber(), netAmount: total("net").toNumber(),
    taxTotals: [{ taxType: "T1", amount: total("vat").toNumber() }],
    totalAmount: total("total").toNumber(), extraDiscountAmount: 0, totalItemsDiscountAmount: 0,
  };
}
const addressOf = (a: EtaAddress) => ({ country: a.country, governate: clean(a.governate), regionCity: clean(a.regionCity), street: clean(a.street), buildingNumber: clean(a.buildingNumber) });

/** The text the ETA hashes and the company seal signs, sdk.invoicing.eta.gov.eg/document-serialization-approach. */
export function serialize(value: unknown): string {
  if (value === null || typeof value !== "object") return typeof value === "string" ? JSON.stringify(value) : `"${value}"`;
  return Object.entries(value).map(([name, v]) => {
    const key = `"${name.toUpperCase()}"`;
    return key + (Array.isArray(v) ? v.map((x) => key + serialize(x)).join("") : serialize(v));
  }).join("");
}

/** Works on the stored text, so what is sent is letter for letter what was signed. */
export const withSignature = (documentText: string, signature: string | null): string =>
  signature ? `${documentText.slice(0, -1)},"signatures":[{"signatureType":"I","value":${JSON.stringify(signature)}}]}` : documentText;
