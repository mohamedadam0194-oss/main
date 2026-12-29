import "server-only";
import { z } from "zod";
import { ACC } from "@/domain/accounts";
import { DomainError } from "@/domain/errors";
import { signedLine } from "@/domain/journal";
import { lineTotal } from "@/domain/money";
import { assertPostingDate, postJournal } from "../ledger";
import { opt, zDate, zId, zPositive, zQty, zText } from "../schemas";
import { define } from "./define";
import { moveStock, stockIn, stockOut } from "./stock";

export const inventory = {
  "stock.adjust": define(
    "stock.adjust",
    z.object({ productId: zId, warehouseId: zId, date: zDate, direction: z.enum(["increase", "decrease"]), qty: zQty, unitCost: opt(zPositive), reason: zText }),
    async (c, i) => {
      const p = await c.get(`products/${i.productId}`, "product");
      if (p.type !== "stock") throw new DomainError("NOT_STOCKED", "This product is not kept in stock");
      const id = c.newId();
      const number = await c.nextNumber("ADJ");
      const move = { type: "adjustment", productId: i.productId, warehouseId: i.warehouseId, date: i.date, sourceType: "stock_adjustment", sourceId: id };
      let value: number;
      if (i.direction === "increase") {
        if (i.unitCost === undefined) throw new DomainError("COST_REQUIRED", "Enter the unit cost in EGP for stock you add");
        value = lineTotal(i.qty, i.unitCost);
        await stockIn(c, move, i.qty, value);
      } else value = -(await stockOut(c, move, i.qty));
      const entry = value === 0 ? null : await postJournal(c, {
        date: i.date, memo: `${number}: ${i.reason}`, sourceType: "stock_adjustment", sourceId: id,
        lines: [signedLine(ACC.inventory, value, { productId: i.productId }), signedLine(ACC.stockAdjustment, -value, { productId: i.productId })],
      });
      if (!entry) await assertPostingDate(c, i.date);
      c.create(`stockAdjustments/${id}`, { ...i, number, valueMinor: value, entryId: entry?.id ?? null, ...c.stamp() });
      return { id, number, valueMinor: value };
    },
  ),
  "stock.transfer": define(
    "stock.adjust",
    z.object({ productId: zId, fromWarehouseId: zId, toWarehouseId: zId, date: zDate, qty: zQty }),
    async (c, i) => {
      await assertPostingDate(c, i.date);
      const id = c.newId();
      await moveStock(c, { type: "transfer", productId: i.productId, warehouseId: i.fromWarehouseId, date: i.date, sourceType: "stock_transfer", sourceId: id }, i.toWarehouseId, i.qty);
      return { id };
    },
  ),
};
