import { randomUUID } from "node:crypto";
import { db } from "@/server/firebase";
import { runCommand } from "@/server/commands";
import { setupOrganization } from "@/server/setup";
import { permissionsFor, type Role } from "@/domain/permissions";
import type { Actor } from "@/server/context";

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Integration tests only run against the Firestore emulator");

export function actor(orgId: string, uid: string, ...roles: Role[]): Actor {
  return { uid, name: uid, email: `${uid}@example.test`, orgId, roles, permissions: permissionsFor(roles) };
}

/** Every test file gets its own organization, so files can run in parallel. */
export async function newOrg() {
  const orgId = `org-${randomUUID().slice(0, 8)}`;
  await setupOrganization(orgId, { fiscalYear: 2026 });
  const finance = actor(orgId, "accountant", "accountant");
  const cfo = actor(orgId, "cfo", "cfo");
  const buyer = actor(orgId, "buyer", "purchasing_manager");
  const boss = actor(orgId, "md", "managing_director");
  const store = actor(orgId, "store", "warehouse_manager");
  const sales = actor(orgId, "sales", "sales_manager");
  const run = <T = Record<string, unknown>>(who: Actor, name: string, input: unknown, key: string = randomUUID()) =>
    runCommand(who, name, input, key) as Promise<T & { id: string }>;
  const approveRate = async (date: string, rate: string, extra = {}) => {
    const r = await run(finance, "rate.create", { effectiveDate: date, accountingRate: rate, source: "Test", ...extra });
    await run(cfo, "rate.approve", { rateId: r.id });
    return r.id;
  };
  const doc = async (path: string) => (await db().doc(`organizations/${orgId}/${path}`).get()).data() as Record<string, any> | undefined;
  const list = async (col: string) =>
    (await db().collection(`organizations/${orgId}/${col}`).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>);
  return { orgId, finance, cfo, buyer, boss, store, sales, run, approveRate, doc, list };
}
export type Org = Awaited<ReturnType<typeof newOrg>>;

/** Master data used by the trading scenarios. All amounts are synthetic. */
export async function masterData(o: Org, funding = "5000000") {
  const supplier = await o.run(o.buyer, "party.create", { kind: "supplier", name: "Test Lock Supplier", currency: "USD" });
  const customer = await o.run(o.sales, "party.create", { kind: "customer", name: "Test Customer", currency: "EGP" });
  const product = await o.run(o.buyer, "product.create", { sku: "LOCK-1", nameEn: "Test smart lock", nameAr: "قفل ذكي", type: "stock", unit: "pcs" });
  const warehouse = await o.run(o.store, "warehouse.create", { name: "Main", type: "main" });
  const egpBank = await o.run(o.finance, "treasury.createAccount", { name: "EGP bank", kind: "bank", currency: "EGP" });
  const usdBank = await o.run(o.finance, "treasury.createAccount", { name: "USD bank", kind: "bank", currency: "USD" });
  await o.run(o.finance, "journal.post", {
    date: "2026-01-01", memo: "Synthetic share capital",
    lines: [
      { accountCode: "1130", debit: funding, credit: "0", treasuryAccountId: egpBank.id },
      { accountCode: "3100", debit: "0", credit: funding },
    ],
  });
  return { supplier: supplier.id, customer: customer.id, product: product.id, warehouse: warehouse.id, egpBank: egpBank.id, usdBank: usdBank.id };
}
export type Master = Awaited<ReturnType<typeof masterData>>;

export async function purchase(o: Org, m: Master, a: { date: string; qty: string; price: string; billNo: string; currency?: string }) {
  const po = await o.run(o.buyer, "po.create", { supplierId: m.supplier, currency: a.currency ?? "USD", date: a.date, lines: [{ productId: m.product, qty: a.qty, unitPrice: a.price }] });
  await o.run(o.boss, "po.approve", { purchaseOrderId: po.id });
  const receipt = await o.run(o.store, "receipt.post", { purchaseOrderId: po.id, warehouseId: m.warehouse, date: a.date, lines: [{ lineIndex: 0, qty: a.qty }] });
  const bill = await o.run(o.finance, "bill.post", { purchaseOrderId: po.id, supplierInvoiceNo: a.billNo, date: a.date, lines: [{ lineIndex: 0, qty: a.qty, unitPrice: a.price }] });
  return { po: po.id, receipt: receipt.id, bill: bill.id };
}

export async function sell(o: Org, m: Master, a: { date: string; qty: string; price: string; currency?: string }) {
  const so = await o.run(o.sales, "order.create", { customerId: m.customer, currency: a.currency ?? "EGP", date: a.date, lines: [{ productId: m.product, qty: a.qty, unitPrice: a.price }] });
  await o.run(o.sales, "order.confirm", { salesOrderId: so.id, warehouseId: m.warehouse });
  const delivery = await o.run(o.store, "delivery.post", { salesOrderId: so.id, date: a.date, lines: [{ lineIndex: 0, qty: a.qty }] });
  const invoice = await o.run(o.finance, "invoice.post", { salesOrderId: so.id, date: a.date, lines: [{ lineIndex: 0, qty: a.qty }] });
  return { so: so.id, delivery: delivery.id, invoice: invoice.id };
}

export async function payBill(o: Org, a: { account: string; date: string; amount: string; bill: string; applied: string }, key?: string) {
  const p = await o.run(o.finance, "payment.create", { direction: "out", treasuryAccountId: a.account, date: a.date, amount: a.amount, allocations: [{ documentId: a.bill, amount: a.applied }] }, key);
  await o.run(o.cfo, "payment.approve", { paymentId: p.id });
  return p.id;
}
