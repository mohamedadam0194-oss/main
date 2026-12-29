import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { CURRENCIES, parseMoney, parseQty, parseRate } from "@/domain/money";

/** Turns a domain parser into a zod transform that reports problems on the field. */
const via = <T>(parse: (s: string) => T) =>
  z.string().trim().min(1, "Required").transform((s, ctx) => {
    try {
      return parse(s);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: e instanceof DomainError ? e.message : "Invalid value" });
      return z.NEVER;
    }
  });

export const zMoney = via(parseMoney);
export const zPositive = zMoney.refine((n) => n > 0, "Must be greater than zero");
export const zNonNegative = zMoney.refine((n) => n >= 0, "Cannot be negative");
export const zQty = via(parseQty);
export const zRate = via(parseRate);
export const zCurrency = z.enum(CURRENCIES);
export const zId = z.string().trim().min(1, "Required").max(128).regex(/^[^/]+$/, "Invalid reference");
export const zText = z.string().trim().min(1, "Required").max(500);
const blank = (v: unknown) => (v === "" || v === null ? undefined : v);
export const opt = <S extends z.ZodType>(s: S) => z.preprocess(blank, s.optional());
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD").refine((s) => {
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
}, "This date does not exist");
/** Percent with two decimals, stored in basis points. */
export const zPercent = via((s) => parseMoney(s)).refine((n) => n >= 0 && n <= 100_00, "Must be between 0 and 100");
