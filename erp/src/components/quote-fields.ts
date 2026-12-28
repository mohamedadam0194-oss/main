import type { Field, Option } from "./command";
import { fieldsFor } from "@/lib/fields";
import type { T } from "@/lib/i18n";

export const saleLines = (t: T, products: Option[]): Field => {
  const f = fieldsFor(t);
  return f.lines("lines", "Items", [f.select("productId", "Product or service", products), f.amount("qty", "Quantity"), f.amount("unitPrice", "Unit price"), f.amount("discount", "Discount %", false)]);
};
export const quoteFields = (t: T, customers: Option[], products: Option[]): Field[] => {
  const f = fieldsFor(t);
  return [
    f.select("customerId", "Customer", customers), f.currency("currency", "Contract currency"), f.date(), f.date("validUntil", "Valid until"),
    { ...f.text("showSecondary", "Also show the other currency, for information"), type: "checkbox", wide: true },
    saleLines(t, products), f.text("paymentTerms", "Payment terms"), f.text("deliveryTerms", "Delivery terms"), f.text("warranty", "Warranty"), { ...f.text("notes", "Notes"), type: "textarea" },
  ];
};
