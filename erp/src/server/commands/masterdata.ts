import "server-only";
import { z } from "zod";
import type { PricingRule } from "@/domain/costing";
import { DomainError } from "@/domain/errors";
import { opt, zCurrency, zId, zNonNegative, zPercent, zPositive, zText } from "../schemas";
import { define } from "./define";

const partyCollection = { customer: "customers", supplier: "suppliers" } as const;

export const masterdata = {
  "party.create": define(
    "parties.manage",
    z.object({
      kind: z.enum(["customer", "supplier"]), name: zText, nameAr: opt(zText), currency: zCurrency, segment: opt(zText), taxNumber: opt(zText),
      phone: opt(zText), email: opt(z.email()), address: opt(zText),
      paymentTermsDays: z.coerce.number().int().min(0).max(365).default(0),
      creditLimitEgp: opt(zNonNegative), creditLimitUsd: opt(zNonNegative),
    }),
    async (c, { kind, ...i }) => {
      const id = c.newId();
      const number = await c.nextNumber(kind === "customer" ? "CUS" : "SUP");
      c.create(`${partyCollection[kind]}/${id}`, { ...i, number, active: true, ...c.stamp() });
      return { id, number };
    },
  ),
  "product.create": define(
    "products.manage",
    z.object({
      sku: zText.transform((s) => s.toUpperCase()), nameEn: zText, nameAr: opt(zText), brand: opt(zText), category: opt(zText), model: opt(zText), barcode: opt(zText),
      type: z.enum(["stock", "installation", "maintenance", "engineering"]).default("stock"), unit: zText.default("pcs"),
      weightGrams: z.coerce.number().int().min(0).default(0), volumeCm3: z.coerce.number().int().min(0).default(0),
      minStock: z.coerce.number().min(0).default(0), replacementCostUsd: opt(zNonNegative),
    }),
    async (c, { replacementCostUsd, ...i }) => {
      const key = `uniqueKeys/sku_${encodeURIComponent(i.sku)}`;
      if (await c.find(key)) throw new DomainError("DUPLICATE_SKU", `SKU ${i.sku} already exists`);
      const id = c.newId();
      c.create(key, { productId: id });
      c.create(`products/${id}`, { ...i, replacementCostUsdMinor: replacementCostUsd ?? null, pricing: null, active: true, ...c.stamp() });
      return { id };
    },
  ),
  "product.setPricing": define(
    "products.manage",
    z.object({
      productId: zId, method: z.enum(["fixed_egp", "fixed_usd", "usd_linked", "cost_plus", "target_margin"]),
      price: opt(zPositive), percent: opt(zPercent), replacementCostUsd: opt(zNonNegative),
    }),
    async (c, i) => {
      const p = await c.get(`products/${i.productId}`, "product");
      let pricing: PricingRule;
      if (i.method === "cost_plus" || i.method === "target_margin") {
        if (i.percent === undefined) throw new DomainError("PERCENT_REQUIRED", "Enter the percentage");
        if (i.method === "target_margin" && i.percent >= 100_00) throw new DomainError("MARGIN_INVALID", "The target margin must be below 100%");
        pricing = i.method === "cost_plus" ? { method: i.method, markupBps: i.percent } : { method: i.method, targetMarginBps: i.percent };
      } else {
        if (i.price === undefined) throw new DomainError("PRICE_REQUIRED", "Enter the price");
        pricing = { method: i.method, priceMinor: i.price };
      }
      c.set(`products/${i.productId}`, { ...p, pricing, replacementCostUsdMinor: i.replacementCostUsd ?? p.replacementCostUsdMinor ?? null, priceUpdatedAt: c.now, priceUpdatedBy: c.actor.uid });
      return { id: i.productId };
    },
  ),
  "warehouse.create": define(
    "warehouses.manage",
    z.object({ name: zText, type: z.enum(["main", "showroom", "project_site", "vehicle", "returns", "damaged", "transit", "demo"]) }),
    async (c, i) => {
      const id = c.newId();
      c.create(`warehouses/${id}`, { ...i, active: true, ...c.stamp() });
      return { id };
    },
  ),
};
