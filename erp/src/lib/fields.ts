import type { Field, Option } from "@/components/command";
import type { T } from "./i18n";

/** Short builders for the fields that most forms share. */
export const fieldsFor = (t: T) => ({
  text: (name: string, label: string, required = false, x: Partial<Field> = {}): Field => ({ name, label: t(label), required, ...x }),
  date: (name = "date", label = "Date", required = true): Field => ({ name, label: t(label), type: "date", required }),
  amount: (name: string, label: string, required = true, x: Partial<Field> = {}): Field => ({ name, label: t(label), type: "decimal", required, ...x }),
  select: (name: string, label: string, options: Option[], required = true, x: Partial<Field> = {}): Field => ({ name, label: t(label), type: "select", options, required, ...x }),
  currency: (name = "currency", label = "Currency"): Field => ({ name, label: t(label), type: "select", required: true, options: [{ value: "EGP", label: "EGP" }, { value: "USD", label: "USD" }] }),
  reason: (): Field => ({ name: "reason", label: t("Reason"), type: "textarea", required: true }),
  lines: (name: string, label: string, fields: Field[], fixed = false): Field => ({ name, label: t(label), type: "lines", fields, fixed }),
});
export const choices = (t: T, map: Record<string, string>): Option[] => Object.entries(map).map(([value, label]) => ({ value, label: t(label) }));

export const PRICING = { target_margin: "Target margin on landed cost", cost_plus: "Markup on landed cost", usd_linked: "USD-linked EGP price", fixed_egp: "Fixed EGP price", fixed_usd: "Fixed USD price" };
export const PRODUCT_TYPES = { stock: "Stock item", installation: "Installation service", maintenance: "Maintenance service", engineering: "Engineering service" };
export const WAREHOUSE_TYPES = { main: "Main warehouse", showroom: "Showroom", project_site: "Project site", vehicle: "Technician vehicle", returns: "Returns warehouse", damaged: "Damaged stock", transit: "Goods in transit", demo: "Demonstration stock" };
export const ACCOUNT_TYPES = { asset: "Assets", liability: "Liabilities", equity: "Equity", revenue: "Revenue", cogs: "Cost of sales", expense: "Operating expenses", other_income: "Other income", other_expense: "Other expenses" };
export const ROLE_LABELS = { super_admin: "Super admin", managing_director: "Managing director", ceo: "CEO", cfo: "CFO", accountant: "Accountant", finance_officer: "Finance officer", sales_manager: "Sales manager", sales_executive: "Sales executive", purchasing_manager: "Purchasing manager", purchasing_officer: "Purchasing officer", warehouse_manager: "Warehouse manager", warehouse_employee: "Warehouse employee", project_manager: "Project manager", technical_engineer: "Technical engineer", technician: "Technician", customer_service: "Customer service", ecommerce_manager: "E-commerce manager", hr_manager: "HR manager", auditor: "Auditor" };
