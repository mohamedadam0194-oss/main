import "server-only";
import { z } from "zod";
import { ACC, receivableAccount, REVENUE_ACCOUNT, type ProductType } from "@/domain/accounts";
import { margin } from "@/domain/costing";
import { DomainError } from "@/domain/errors";
import { addDays } from "@/domain/fx";
import { signedLine, type JournalLineDraft } from "@/domain/journal";
import { allocate, proportion, toBase, type CurrencyCode } from "@/domain/money";
import { postJournal, rateFor, reverseEntry, settings } from "../ledger";
import { opt, zCurrency, zDate, zId, zText } from "../schemas";
import type { Command } from "../context";
import { define } from "./define";
import { releaseEInvoice } from "./einvoicing";
import { at, nextShare, orderLines, taxOn, zDocLines, zOrderLines, type OrderLine } from "./purchasing";
import { reserve, stockOut, valuation } from "./stock";

export interface SalesLine extends OrderLine {
  reservedMilli: number;
  deliveredMilli: number;
  invoicedMilli: number;
}

const sum = (lines: OrderLine[]) => lines.reduce((s, l) => s + l.netMinor, 0);

function createOrder(c: Command, o: { number: string; customerId: string; customerName: string; currency: CurrencyCode; date: string; quotationId: string | null; lines: OrderLine[] }) {
  const id = c.newId();
  const lines: SalesLine[] = o.lines.map((l) => ({ ...l, reservedMilli: 0, deliveredMilli: 0, invoicedMilli: 0 }));
  c.create(`salesOrders/${id}`, { ...o, lines, totalMinor: sum(lines), status: "draft", deliveryStatus: "pending", warehouseId: null, ...c.stamp() });
  return { id, number: o.number, totalMinor: sum(lines) };
}

const zQuote = z.object({
  customerId: zId, currency: zCurrency, date: zDate, validUntil: zDate, showSecondary: z.coerce.boolean().default(false),
  paymentTerms: opt(zText), deliveryTerms: opt(zText), warranty: opt(zText), notes: opt(zText), lines: zOrderLines,
}).refine((q) => q.validUntil >= q.date, { path: ["validUntil"], message: "Validity must end after the quotation date" });

async function quoteContent(c: Command, i: z.output<typeof zQuote>) {
  const customer = await c.get(`customers/${i.customerId}`, "customer");
  const lines = await orderLines(c, i.lines);
  // A USD quotation, or one showing the other currency, records the rate it was prepared with.
  const rate = i.currency === "USD" || i.showSecondary ? await rateFor(c, "USD", i.date) : null;
  return { ...i, customerName: customer.name, lines, totalMinor: sum(lines), rate };
}

export const sales = {
  "quotation.create": define("sales.create", zQuote, async (c, i) => {
    const content = await quoteContent(c, i);
    const id = c.newId();
    const number = await c.nextNumber("QUO");
    c.create(`quotations/${id}`, { ...content, number, version: 1, status: "open", ...c.stamp() });
    return { id, number };
  }),
  "quotation.revise": define("sales.create", z.object({ quotationId: zId, content: zQuote }), async (c, i) => {
    const q = await c.get(`quotations/${i.quotationId}`, "quotation");
    if (q.status !== "open") throw new DomainError("STATUS", "Only an open quotation can be revised");
    c.create(`quotationVersions/${q.id}_${q.version}`, { ...q, quotationId: q.id });
    const content = await quoteContent(c, i.content);
    await c.set(`quotations/${q.id}`, { ...content, number: q.number, version: q.version + 1, status: "open", createdBy: q.createdBy, createdByName: q.createdByName, createdAt: q.createdAt, revisedBy: c.actor.uid, revisedAt: c.now });
    return { id: q.id, version: q.version + 1 };
  }),
  "quotation.accept": define("sales.create", z.object({ quotationId: zId }), async (c, i) => {
    const q = await c.get(`quotations/${i.quotationId}`, "quotation");
    if (q.status !== "open") throw new DomainError("STATUS", "This quotation was already closed");
    if (q.validUntil < c.today) throw new DomainError("QUOTE_EXPIRED", "This quotation has expired. Revise it first.");
    const order = createOrder(c, { number: await c.nextNumber("SO"), customerId: q.customerId, customerName: q.customerName, currency: q.currency, date: c.today, quotationId: q.id, lines: q.lines });
    await c.set(`quotations/${q.id}`, { ...q, status: "accepted", salesOrderId: order.id, acceptedAt: c.now });
    return { ...order, salesOrderId: order.id };
  }),
  "order.create": define("sales.create", z.object({ customerId: zId, currency: zCurrency, date: zDate, lines: zOrderLines }), async (c, i) => {
    const customer = await c.get(`customers/${i.customerId}`, "customer");
    return createOrder(c, { number: await c.nextNumber("SO"), customerId: i.customerId, customerName: customer.name, currency: i.currency, date: i.date, quotationId: null, lines: await orderLines(c, i.lines) });
  }),
  "order.confirm": define("sales.confirm", z.object({ salesOrderId: zId, warehouseId: zId }), async (c, i) => {
    const so = await c.get(`salesOrders/${i.salesOrderId}`, "sales order");
    if (so.status !== "draft") throw new DomainError("STATUS", "Only a draft order can be confirmed");
    await c.get(`warehouses/${i.warehouseId}`, "warehouse");
    const customer = await c.get(`customers/${so.customerId}`, "customer");
    const lines = so.lines as SalesLine[];

    const limit = so.currency === "EGP" ? customer.creditLimitEgp : customer.creditLimitUsd;
    if (limit !== undefined && !c.can("sales.overrideCredit")) {
      const owed = (await c.find(`partyBalances/customer_${so.customerId}_${so.currency}`))?.originalMinor ?? 0;
      if (owed + so.totalMinor > limit) throw new DomainError("CREDIT_LIMIT", "This order exceeds the customer's credit limit. A sales manager must confirm it.");
    }

    const rate = await rateFor(c, so.currency, so.date);
    const { minMarginBps } = await settings(c);
    for (const l of lines) {
      if (l.type !== "stock") continue;
      const v = await valuation(c, l.productId);
      if (v.qtyMilli > 0 && !c.can("sales.overrideMargin")) {
        const m = margin(toBase(l.netMinor, so.currency, rate.exchangeRate), proportion(v.valueMinor, l.qtyMilli, v.qtyMilli));
        if (m.marginBps === null || m.marginBps < minMarginBps) throw new DomainError("MARGIN_TOO_LOW", `${l.description} is below the minimum margin. A sales manager must confirm this order.`);
      }
      l.reservedMilli = await reserve(c, { productId: l.productId, warehouseId: i.warehouseId }, l.qtyMilli);
    }
    await c.set(`salesOrders/${so.id}`, { ...so, lines, status: "confirmed", warehouseId: i.warehouseId, confirmedBy: c.actor.uid, confirmedAt: c.now });
    return { id: so.id, fullyReserved: lines.every((l) => l.type !== "stock" || l.reservedMilli === l.qtyMilli) };
  }),
  "delivery.post": define("stock.deliver", z.object({ salesOrderId: zId, date: zDate, lines: zDocLines }), async (c, i) => {
    const so = await c.get(`salesOrders/${i.salesOrderId}`, "sales order");
    if (so.status !== "confirmed") throw new DomainError("STATUS", "The sales order must be confirmed first");
    const lines = so.lines as SalesLine[];
    const id = c.newId();
    const number = await c.nextNumber("DN");
    const journal: JournalLineDraft[] = [];
    const delivered = [];
    let cost = 0;
    for (const d of i.lines) {
      const l = at(lines, d.lineIndex);
      if (l.type !== "stock") throw new DomainError("NOT_STOCKED", `${l.description} is a service and is not delivered from stock`);
      if (l.deliveredMilli + d.qty > l.qtyMilli) throw new DomainError("OVER_DELIVERY", `${l.description}: more than the quantity ordered`);
      const fromReservation = Math.min(l.reservedMilli, d.qty);
      const value = await stockOut(c, { type: "delivery", productId: l.productId, warehouseId: so.warehouseId, date: i.date, sourceType: "delivery", sourceId: id }, d.qty, fromReservation);
      l.reservedMilli -= fromReservation;
      l.deliveredMilli += d.qty;
      cost += value;
      journal.push(signedLine(ACC.productCost, value, { productId: l.productId }), signedLine(ACC.inventory, -value, { productId: l.productId }));
      delivered.push({ lineIndex: d.lineIndex, productId: l.productId, description: l.description, qtyMilli: d.qty, costMinor: value });
    }
    const entry = cost === 0 ? null : await postJournal(c, { date: i.date, memo: `${number} for ${so.number}`, sourceType: "delivery", sourceId: id, lines: journal });
    const done = lines.every((l) => l.type !== "stock" || l.deliveredMilli === l.qtyMilli);
    await c.set(`salesOrders/${so.id}`, { ...so, lines, deliveryStatus: done ? "delivered" : "partial" });
    c.create(`deliveryOrders/${id}`, { number, salesOrderId: so.id, salesOrderNumber: so.number, customerName: so.customerName, warehouseId: so.warehouseId, date: i.date, lines: delivered, costMinor: cost, entryId: entry?.id ?? null, ...c.stamp() });
    return { id, number };
  }),
  "invoice.post": define("invoices.post", z.object({ salesOrderId: zId, date: zDate, dueDate: opt(zDate), taxCodeId: opt(zId), lines: zDocLines }), async (c, i) => {
    const so = await c.get(`salesOrders/${i.salesOrderId}`, "sales order");
    if (so.status !== "confirmed") throw new DomainError("STATUS", "The sales order must be confirmed first");
    const customer = await c.get(`customers/${so.customerId}`, "customer");
    const lines = so.lines as SalesLine[];
    let net = 0;
    const invoiced = [];
    for (const x of i.lines) {
      const l = at(lines, x.lineIndex);
      const ready = l.type === "stock" ? l.deliveredMilli : l.qtyMilli;
      if (l.invoicedMilli + x.qty > ready) throw new DomainError("OVER_INVOICE", `${l.description}: more than was delivered and not yet invoiced`);
      const netMinor = nextShare(l.netMinor, l.invoicedMilli, x.qty, l.qtyMilli);
      l.invoicedMilli += x.qty;
      net += netMinor;
      invoiced.push({ lineIndex: x.lineIndex, productId: l.productId, description: l.description, type: l.type, qtyMilli: x.qty, unitPriceMinor: l.unitPriceMinor, discountBps: l.discountBps, netMinor });
    }
    if (net <= 0) throw new DomainError("INVOICE_EMPTY", "The invoice total must be greater than zero");
    const tax = await taxOn(c, i.taxCodeId, net);
    const rate = await rateFor(c, so.currency, i.date);
    const fx = { currency: so.currency as CurrencyCode, exchangeRate: rate.exchangeRate };
    const totalMinor = net + tax.taxMinor;
    const totalBaseMinor = toBase(totalMinor, so.currency, rate.exchangeRate);
    const taxBase = toBase(tax.taxMinor, so.currency, rate.exchangeRate);
    const revenue = allocate(totalBaseMinor - taxBase, invoiced.map((l) => l.netMinor));
    const id = c.newId();
    const number = await c.nextNumber("INV");
    const entry = await postJournal(c, {
      date: i.date, memo: `${number} ${customer.name}`, sourceType: "invoice", sourceId: id,
      lines: [
        signedLine(receivableAccount(so.currency), totalBaseMinor, { ...fx, originalMinor: totalMinor, partyType: "customer", partyId: so.customerId }),
        ...invoiced.map((l, k) => signedLine(REVENUE_ACCOUNT[l.type as ProductType], -revenue[k]!, { ...fx, originalMinor: -l.netMinor, productId: l.productId })),
        signedLine(ACC.vatPayable, -taxBase, { ...fx, originalMinor: -tax.taxMinor }),
      ],
    });
    await c.set(`salesOrders/${so.id}`, { ...so, lines });
    c.create(`invoices/${id}`, {
      number, salesOrderId: so.id, salesOrderNumber: so.number, partyType: "customer", partyId: so.customerId, partyName: customer.name, date: i.date, dueDate: i.dueDate ?? addDays(i.date, customer.paymentTermsDays ?? 0),
      currency: so.currency, ...rate, lines: invoiced, netMinor: net, ...tax, totalMinor, totalBaseMinor, outstandingMinor: totalMinor, outstandingBaseMinor: totalBaseMinor,
      documentStatus: "posted", paymentStatus: "unpaid", entryId: entry.id, ...c.stamp(),
    });
    return { id, number, totalMinor, totalBaseMinor };
  }),
  "invoice.reverse": define("invoices.reverse", z.object({ invoiceId: zId, date: zDate, reason: zText }), async (c, i) => {
    const inv = await c.get(`invoices/${i.invoiceId}`, "invoice");
    if (inv.documentStatus !== "posted") throw new DomainError("ALREADY_REVERSED", "This invoice was already reversed");
    if (inv.outstandingMinor !== inv.totalMinor) throw new DomainError("INVOICE_PAID", "Reverse the payments on this invoice first");
    await releaseEInvoice(c, inv.id);
    const r = await reverseEntry(c, inv.entryId, i.date, `Reversal of ${inv.number}: ${i.reason}`);
    const so = await c.get(`salesOrders/${inv.salesOrderId}`, "sales order");
    const lines = so.lines as SalesLine[];
    for (const l of inv.lines) at(lines, l.lineIndex).invoicedMilli -= l.qtyMilli;
    await c.set(`salesOrders/${so.id}`, { ...so, lines });
    await c.set(`invoices/${inv.id}`, { ...inv, documentStatus: "reversed", outstandingMinor: 0, outstandingBaseMinor: 0, reversalEntryId: r.id, reversedBy: c.actor.uid, reversedAt: c.now, reversalReason: i.reason });
    return { id: inv.id, entryId: r.id };
  }),
};
