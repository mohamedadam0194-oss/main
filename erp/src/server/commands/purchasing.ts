import "server-only";
import { z } from "zod";
import { ACC, payableAccount } from "@/domain/accounts";
import { landedCostSplit } from "@/domain/costing";
import { DomainError } from "@/domain/errors";
import { addDays } from "@/domain/fx";
import { signedLine, type JournalLineDraft } from "@/domain/journal";
import { allocate, applyBps, lineTotal, proportion, toBase, type CurrencyCode } from "@/domain/money";
import type { Command } from "../context";
import { postJournal, rateFor, type TreasuryAccount, type UsedRate } from "../ledger";
import { opt, zCurrency, zDate, zId, zNonNegative, zPercent, zPositive, zQty, zText } from "../schemas";
import { define } from "./define";
import { revalueStock, stockIn, valuation } from "./stock";

export interface OrderLine {
  productId: string;
  description: string;
  type: string;
  qtyMilli: number;
  unitPriceMinor: number;
  discountBps: number;
  netMinor: number;
}
export interface PurchaseLine extends OrderLine {
  receivedMilli: number;
  billedMilli: number;
  /** EGP value received but not yet billed. */
  grniMinor: number;
}

/** Value of the next `qty` units. Cumulative, so the parts of an order always add up to its total. */
export const nextShare = (total: number, already: number, qty: number, ordered: number) => proportion(total, already + qty, ordered) - proportion(total, already, ordered);

export const zOrderLines = z.array(z.object({ productId: zId, qty: zQty, unitPrice: zNonNegative, discount: opt(zPercent) })).min(1, "Add at least one line").max(200);
export async function orderLines(c: Command, input: z.output<typeof zOrderLines>): Promise<OrderLine[]> {
  const out: OrderLine[] = [];
  for (const l of input) {
    const p = await c.get(`products/${l.productId}`, "product");
    const gross = lineTotal(l.qty, l.unitPrice);
    const discountBps = l.discount ?? 0;
    out.push({ productId: l.productId, description: p.nameEn, type: p.type, qtyMilli: l.qty, unitPriceMinor: l.unitPrice, discountBps, netMinor: gross - applyBps(gross, discountBps) });
  }
  return out;
}

export const zDocLines = z.array(z.object({ lineIndex: z.coerce.number().int().min(0), qty: zQty })).min(1, "Add at least one line").max(200)
  .refine((ls) => new Set(ls.map((l) => l.lineIndex)).size === ls.length, "Each order line can appear only once");

export const at = <T>(lines: T[], i: number): T => {
  const l = lines[i];
  if (!l) throw new DomainError("LINE_NOT_FOUND", `The order has no line ${i + 1}`);
  return l;
};

export async function taxOn(c: Command, taxCodeId: string | undefined, netMinor: number) {
  if (!taxCodeId) return { taxMinor: 0, taxRateBps: 0, taxCodeId: null };
  const t = await c.get(`taxCodes/${taxCodeId}`, "tax code");
  return { taxMinor: applyBps(netMinor, t.rateBps), taxRateBps: t.rateBps as number, taxCodeId };
}

/** A supplier document that must be paid. */
function openPayable(c: Command, id: string, d: { number: string; supplierId: string; supplierName: string; supplierInvoiceNo: string; date: string; dueDate: string; currency: CurrencyCode; netMinor: number; taxMinor: number; totalMinor: number; totalBaseMinor: number; rate: UsedRate; entryId: string; extra: object }) {
  const { rate, extra, supplierId, supplierName, ...rest } = d;
  c.create(`vendorBills/${id}`, {
    ...rest, ...rate, ...extra, partyType: "supplier", partyId: supplierId, partyName: supplierName, documentStatus: "posted", paymentStatus: "unpaid",
    outstandingMinor: d.totalMinor, outstandingBaseMinor: d.totalBaseMinor, ...c.stamp(),
  });
}

async function claimSupplierInvoice(c: Command, supplierId: string, supplierInvoiceNo: string, billId: string) {
  const key = `uniqueKeys/bill_${supplierId}_${encodeURIComponent(supplierInvoiceNo.trim().toUpperCase())}`;
  if (await c.find(key)) throw new DomainError("DUPLICATE_BILL", `Invoice ${supplierInvoiceNo.trim()} from this supplier was already entered`);
  c.create(key, { billId });
}

export const purchasing = {
  "po.create": define(
    "purchases.create",
    z.object({ supplierId: zId, currency: zCurrency, date: zDate, expectedDate: opt(zDate), paymentTerms: opt(zText), projectReference: opt(zText), lines: zOrderLines }),
    async (c, i) => {
      const supplier = await c.get(`suppliers/${i.supplierId}`, "supplier");
      const lines = (await orderLines(c, i.lines)).map((l): PurchaseLine => {
        if (l.type !== "stock") throw new DomainError("NOT_STOCKED", `${l.description} is a service. Purchase orders currently cover stock items only.`);
        return { ...l, receivedMilli: 0, billedMilli: 0, grniMinor: 0 };
      });
      const id = c.newId();
      const number = await c.nextNumber("PO");
      const totalMinor = lines.reduce((s, l) => s + l.netMinor, 0);
      c.create(`purchaseOrders/${id}`, { ...i, number, supplierName: supplier.name, lines, totalMinor, status: "draft", ...c.stamp() });
      return { id, number, totalMinor };
    },
  ),
  "po.approve": define("purchases.approve", z.object({ purchaseOrderId: zId }), async (c, i) => {
    const po = await c.get(`purchaseOrders/${i.purchaseOrderId}`, "purchase order");
    if (po.status !== "draft") throw new DomainError("STATUS", "Only a draft purchase order can be approved");
    c.assertNotSelf(po.createdBy);
    c.set(`purchaseOrders/${po.id}`, { ...po, status: "approved", approvedBy: c.actor.uid, approvedByName: c.actor.name, approvedAt: c.now });
    return { id: po.id, status: "approved" };
  }),
  "receipt.post": define("stock.receive", z.object({ purchaseOrderId: zId, warehouseId: zId, date: zDate, lines: zDocLines }), async (c, i) => {
    const po = await c.get(`purchaseOrders/${i.purchaseOrderId}`, "purchase order");
    if (!["approved", "partially_received"].includes(po.status)) throw new DomainError("STATUS", "The purchase order must be approved and still open");
    const rate = await rateFor(c, po.currency, i.date);
    const id = c.newId();
    const number = await c.nextNumber("GRN");
    const lines = po.lines as PurchaseLine[];
    const journal: JournalLineDraft[] = [];
    const received = [];
    let total = 0;
    for (const r of i.lines) {
      const l = at(lines, r.lineIndex);
      if (l.receivedMilli + r.qty > l.qtyMilli) throw new DomainError("OVER_RECEIPT", `${l.description}: more than the quantity ordered`);
      const netMinor = nextShare(l.netMinor, l.receivedMilli, r.qty, l.qtyMilli);
      const base = toBase(netMinor, po.currency, rate.exchangeRate);
      await stockIn(c, { type: "receipt", productId: l.productId, warehouseId: i.warehouseId, date: i.date, sourceType: "receipt", sourceId: id }, r.qty, base);
      l.receivedMilli += r.qty;
      l.grniMinor += base;
      total += base;
      journal.push(signedLine(ACC.inventory, base, { productId: l.productId }));
      received.push({ lineIndex: r.lineIndex, productId: l.productId, description: l.description, qtyMilli: r.qty, netMinor, baseMinor: base });
      const p = await c.get(`products/${l.productId}`, "product");
      c.set(`products/${l.productId}`, { ...p, lastPurchase: { currency: po.currency, unitPriceMinor: l.unitPriceMinor, date: i.date, exchangeRate: rate.exchangeRate } });
    }
    const entry = total === 0 ? null : await postJournal(c, { date: i.date, memo: `${number} for ${po.number}`, sourceType: "receipt", sourceId: id, lines: [...journal, signedLine(ACC.grni, -total)] });
    c.set(`purchaseOrders/${po.id}`, { ...po, lines, status: lines.every((l) => l.receivedMilli === l.qtyMilli) ? "received" : "partially_received" });
    c.create(`goodsReceipts/${id}`, { number, purchaseOrderId: po.id, purchaseOrderNumber: po.number, supplierName: po.supplierName, warehouseId: i.warehouseId, date: i.date, currency: po.currency, ...rate, lines: received, totalBaseMinor: total, entryId: entry?.id ?? null, ...c.stamp() });
    return { id, number };
  }),
  "bill.post": define(
    "bills.post",
    z.object({
      purchaseOrderId: zId, supplierInvoiceNo: zText, date: zDate, dueDate: opt(zDate), taxCodeId: opt(zId),
      lines: z.array(z.object({ lineIndex: z.coerce.number().int().min(0), qty: zQty, unitPrice: zNonNegative })).min(1).max(200).refine((ls) => new Set(ls.map((l) => l.lineIndex)).size === ls.length, "Each order line can appear only once"),
    }),
    async (c, i) => {
      const po = await c.get(`purchaseOrders/${i.purchaseOrderId}`, "purchase order");
      const supplier = await c.get(`suppliers/${po.supplierId}`, "supplier");
      const id = c.newId();
      await claimSupplierInvoice(c, po.supplierId, i.supplierInvoiceNo, id);
      const lines = po.lines as PurchaseLine[];
      let net = 0;
      let grni = 0;
      const billed = [];
      // Three-way match: ordered price, received quantity, billed quantity and price.
      for (const b of i.lines) {
        const l = at(lines, b.lineIndex);
        if (l.billedMilli + b.qty > l.receivedMilli) throw new DomainError("MATCH_QUANTITY", `${l.description}: the bill has more than was received and not yet billed`);
        if (b.unitPrice !== l.unitPriceMinor) throw new DomainError("MATCH_PRICE", `${l.description}: the billed price differs from the purchase order`);
        const netMinor = nextShare(l.netMinor, l.billedMilli, b.qty, l.qtyMilli);
        const relief = proportion(l.grniMinor, b.qty, l.receivedMilli - l.billedMilli);
        l.billedMilli += b.qty;
        l.grniMinor -= relief;
        net += netMinor;
        grni += relief;
        billed.push({ lineIndex: b.lineIndex, productId: l.productId, description: l.description, qtyMilli: b.qty, unitPriceMinor: b.unitPrice, netMinor });
      }
      const tax = await taxOn(c, i.taxCodeId, net);
      const rate = await rateFor(c, po.currency, i.date);
      const totalMinor = net + tax.taxMinor;
      const totalBaseMinor = toBase(totalMinor, po.currency, rate.exchangeRate);
      const taxBase = toBase(tax.taxMinor, po.currency, rate.exchangeRate);
      const difference = totalBaseMinor - taxBase - grni; // rate moved between receipt and bill
      const number = await c.nextNumber("BILL");
      const entry = await postJournal(c, {
        date: i.date, memo: `${number} ${supplier.name} ${i.supplierInvoiceNo}`, sourceType: "bill", sourceId: id,
        lines: [
          signedLine(ACC.grni, grni),
          signedLine(ACC.recoverableTax, taxBase, { currency: po.currency, originalMinor: tax.taxMinor, exchangeRate: rate.exchangeRate }),
          signedLine(difference > 0 ? ACC.fxLoss : ACC.fxGain, difference),
          signedLine(payableAccount(po.currency), -totalBaseMinor, { currency: po.currency, originalMinor: -totalMinor, exchangeRate: rate.exchangeRate, partyType: "supplier", partyId: po.supplierId }),
        ],
      });
      c.set(`purchaseOrders/${po.id}`, { ...po, lines });
      openPayable(c, id, {
        number, supplierId: po.supplierId, supplierName: supplier.name, supplierInvoiceNo: i.supplierInvoiceNo, date: i.date, dueDate: i.dueDate ?? addDays(i.date, supplier.paymentTermsDays ?? 0),
        currency: po.currency, netMinor: net, taxMinor: tax.taxMinor, totalMinor, totalBaseMinor, rate, entryId: entry.id,
        extra: { kind: "goods", purchaseOrderId: po.id, purchaseOrderNumber: po.number, lines: billed, taxCodeId: tax.taxCodeId, rateDifferenceMinor: difference },
      });
      return { id, number, totalMinor, totalBaseMinor };
    },
  ),
  "landedCost.post": define(
    "bills.post",
    z.object({
      receiptId: zId, date: zDate, method: z.enum(["quantity", "value", "weight", "volume", "manual"]),
      manualWeights: z.array(z.coerce.number().min(0)).optional(),
      components: z.array(z.object({ description: zText, currency: zCurrency, amount: zPositive, treasuryAccountId: opt(zId), supplierId: opt(zId), supplierInvoiceNo: opt(zText) })
        .refine((x) => Boolean(x.treasuryAccountId) !== Boolean(x.supplierId), "Choose either the account it was paid from or the supplier to pay later")
        .refine((x) => !x.supplierId || x.supplierInvoiceNo, "Enter the supplier's invoice number")).min(1).max(50),
    }),
    async (c, i) => {
      const receipt = await c.get(`goodsReceipts/${i.receiptId}`, "goods receipt");
      const id = c.newId();
      const number = await c.nextNumber("LC");
      const weights: number[] = [];
      for (const [k, l] of receipt.lines.entries()) {
        const p = i.method === "weight" || i.method === "volume" ? await c.get(`products/${l.productId}`, "product") : null;
        weights.push({ quantity: l.qtyMilli, value: l.baseMinor, weight: (p?.weightGrams ?? 0) * l.qtyMilli, volume: (p?.volumeCm3 ?? 0) * l.qtyMilli, manual: i.manualWeights?.[k] ?? 0 }[i.method] as number);
      }
      const credits: JournalLineDraft[] = [];
      const components = [];
      const payables: (() => void)[] = [];
      let total = 0;
      let entryId = "";
      for (const x of i.components) {
        const rate = await rateFor(c, x.currency, i.date);
        const base = toBase(x.amount, x.currency, rate.exchangeRate);
        total += base;
        const money = { currency: x.currency, originalMinor: -x.amount, exchangeRate: rate.exchangeRate, memo: x.description };
        components.push({ ...x, ...rate, baseMinor: base });
        if (x.treasuryAccountId) {
          const t = await c.get<TreasuryAccount>(`treasuryAccounts/${x.treasuryAccountId}`, "bank or cash account");
          if (t.currency !== x.currency) throw new DomainError("CURRENCY_MISMATCH", `${t.name} is in ${t.currency}, but the cost is in ${x.currency}`);
          credits.push(signedLine(t.accountCode, -base, { ...money, treasuryAccountId: t.id }));
        } else {
          const s = await c.get(`suppliers/${x.supplierId}`, "supplier");
          const billId = c.newId();
          await claimSupplierInvoice(c, s.id, x.supplierInvoiceNo!, billId);
          const billNumber = await c.nextNumber("BILL");
          credits.push(signedLine(payableAccount(x.currency), -base, { ...money, partyType: "supplier", partyId: s.id }));
          payables.push(() => openPayable(c, billId, {
            number: billNumber, supplierId: s.id, supplierName: s.name, supplierInvoiceNo: x.supplierInvoiceNo!, date: i.date, dueDate: addDays(i.date, s.paymentTermsDays ?? 0), currency: x.currency,
            netMinor: x.amount, taxMinor: 0, totalMinor: x.amount, totalBaseMinor: base, rate, entryId, extra: { kind: "landed_cost", landedCostId: id, lines: [{ description: x.description, netMinor: x.amount }] },
          }));
        }
      }
      const shares = allocate(total, weights);
      const debits: JournalLineDraft[] = [];
      const allocations = [];
      for (const [k, l] of receipt.lines.entries()) {
        const onHand = (await valuation(c, l.productId)).qtyMilli;
        const split = landedCostSplit(shares[k]!, l.qtyMilli, onHand);
        if (split.inventoryMinor) await revalueStock(c, { type: "landed_cost", productId: l.productId, warehouseId: receipt.warehouseId, date: i.date, sourceType: "landed_cost", sourceId: id }, split.inventoryMinor);
        debits.push(signedLine(ACC.inventory, split.inventoryMinor, { productId: l.productId }), signedLine(ACC.productCost, split.cogsMinor, { productId: l.productId }));
        allocations.push({ productId: l.productId, description: l.description, totalMinor: shares[k]!, ...split });
      }
      const entry = await postJournal(c, { date: i.date, memo: `${number} landed cost for ${receipt.number}`, sourceType: "landed_cost", sourceId: id, lines: [...debits, ...credits] });
      entryId = entry.id;
      payables.forEach((f) => f());
      c.create(`landedCosts/${id}`, { number, receiptId: receipt.id, receiptNumber: receipt.number, date: i.date, method: i.method, components, allocations, totalBaseMinor: total, entryId, ...c.stamp() });
      return { id, number, totalBaseMinor: total };
    },
  ),
};
