import "server-only";
import { DomainError } from "@/domain/errors";
import { issueCost } from "@/domain/costing";
import type { Command } from "../context";

interface Move {
  type: string;
  productId: string;
  warehouseId: string;
  date: string;
  sourceType: string;
  sourceId: string;
}
type Balance = { onHandMilli: number; reservedMilli: number };
const balancePath = (m: { productId: string; warehouseId: string }) => `stockBalances/${m.warehouseId}_${m.productId}`;

export const stockBalance = async (c: Command, m: { productId: string; warehouseId: string }): Promise<Balance> =>
  (await c.find<Balance>(balancePath(m))) ?? { onHandMilli: 0, reservedMilli: 0 };

export const valuation = async (c: Command, productId: string) =>
  (await c.find<{ qtyMilli: number; valueMinor: number }>(`stockValuations/${productId}`)) ?? { qtyMilli: 0, valueMinor: 0 };

async function setBalance(c: Command, m: { productId: string; warehouseId: string }, b: Balance) {
  await c.set(balancePath(m), { productId: m.productId, warehouseId: m.warehouseId, onHandMilli: b.onHandMilli, reservedMilli: b.reservedMilli });
}
function record(c: Command, m: Move, qtyMilli: number, valueMinor: number) {
  c.create(`stockMovements/${c.newId()}`, { ...m, qtyMilli, valueMinor, ...c.stamp() });
}

export async function stockIn(c: Command, m: Move, qtyMilli: number, valueMinor: number) {
  await c.get(`warehouses/${m.warehouseId}`, "warehouse");
  const b = await stockBalance(c, m);
  const v = await valuation(c, m.productId);
  await setBalance(c, m, { ...b, onHandMilli: b.onHandMilli + qtyMilli });
  await c.set(`stockValuations/${m.productId}`, { productId: m.productId, qtyMilli: v.qtyMilli + qtyMilli, valueMinor: v.valueMinor + valueMinor });
  record(c, m, qtyMilli, valueMinor);
}

/** Issues stock at weighted average cost. `fromReservation` is the part of the quantity that this document had reserved. */
export async function stockOut(c: Command, m: Move, qtyMilli: number, fromReservation = 0): Promise<number> {
  const b = await stockBalance(c, m);
  if (qtyMilli - fromReservation > b.onHandMilli - b.reservedMilli) throw new DomainError("STOCK_INSUFFICIENT", "There is not enough available stock in this warehouse");
  const v = await valuation(c, m.productId);
  const cost = issueCost(v, qtyMilli);
  await setBalance(c, m, { onHandMilli: b.onHandMilli - qtyMilli, reservedMilli: b.reservedMilli - fromReservation });
  await c.set(`stockValuations/${m.productId}`, { productId: m.productId, qtyMilli: v.qtyMilli - qtyMilli, valueMinor: v.valueMinor - cost });
  record(c, m, -qtyMilli, -cost);
  return cost;
}

/** Reserves what is available now and returns the reserved quantity. */
export async function reserve(c: Command, m: { productId: string; warehouseId: string }, qtyMilli: number): Promise<number> {
  const b = await stockBalance(c, m);
  const take = Math.max(0, Math.min(qtyMilli, b.onHandMilli - b.reservedMilli));
  if (take) await setBalance(c, m, { ...b, reservedMilli: b.reservedMilli + take });
  return take;
}

/** Value-only change, used when landed cost arrives after the goods. */
export async function revalueStock(c: Command, m: Move, valueMinor: number) {
  const v = await valuation(c, m.productId);
  await c.set(`stockValuations/${m.productId}`, { productId: m.productId, qtyMilli: v.qtyMilli, valueMinor: v.valueMinor + valueMinor });
  record(c, m, 0, valueMinor);
}

export async function moveStock(c: Command, m: Move, toWarehouseId: string, qtyMilli: number) {
  if (m.warehouseId === toWarehouseId) throw new DomainError("SAME_WAREHOUSE", "Choose two different warehouses");
  await c.get(`warehouses/${toWarehouseId}`, "warehouse");
  const from = await stockBalance(c, m);
  if (qtyMilli > from.onHandMilli - from.reservedMilli) throw new DomainError("STOCK_INSUFFICIENT", "There is not enough available stock in this warehouse");
  const target = { productId: m.productId, warehouseId: toWarehouseId };
  const to = await stockBalance(c, target);
  await setBalance(c, m, { ...from, onHandMilli: from.onHandMilli - qtyMilli });
  await setBalance(c, target, { ...to, onHandMilli: to.onHandMilli + qtyMilli });
  record(c, m, -qtyMilli, 0);
  record(c, { ...m, warehouseId: toWarehouseId }, qtyMilli, 0);
}
