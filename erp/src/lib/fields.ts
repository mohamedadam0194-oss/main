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
/** The address parts the Tax Authority asks for. */
export const addressFields = (t: T, required = true): Field[] => {
  const f = fieldsFor(t);
  return [f.text("country", "Country code", required), f.text("governate", "Governorate", required), f.text("regionCity", "City or district", required), f.text("street", "Street", required), f.text("buildingNumber", "Building number", required)];
};
export const choices = (t: T, map: Record<string, string>): Option[] => Object.entries(map).map(([value, label]) => ({ value, label: t(label) }));

export const PRICING = { target_margin: "Target margin on landed cost", cost_plus: "Markup on landed cost", usd_linked: "USD-linked EGP price", fixed_egp: "Fixed EGP price", fixed_usd: "Fixed USD price" };
export const PRODUCT_TYPES = { stock: "Stock item", installation: "Installation service", maintenance: "Maintenance service", engineering: "Engineering service" };
export const WAREHOUSE_TYPES = { main: "Main warehouse", showroom: "Showroom", project_site: "Project site", vehicle: "Technician vehicle", returns: "Returns warehouse", damaged: "Damaged stock", transit: "Goods in transit", demo: "Demonstration stock" };
export const ACCOUNT_TYPES = { asset: "Assets", liability: "Liabilities", equity: "Equity", revenue: "Revenue", cogs: "Cost of sales", expense: "Operating expenses", other_income: "Other income", other_expense: "Other expenses" };
export const ROLE_LABELS = { super_admin: "Super admin", managing_director: "Managing director", ceo: "CEO", cfo: "CFO", accountant: "Accountant", finance_officer: "Finance officer", sales_manager: "Sales manager", sales_executive: "Sales executive", purchasing_manager: "Purchasing manager", purchasing_officer: "Purchasing officer", warehouse_manager: "Warehouse manager", warehouse_employee: "Warehouse employee", project_manager: "Project manager", technical_engineer: "Technical engineer", technician: "Technician", customer_service: "Customer service", ecommerce_manager: "E-commerce manager", hr_manager: "HR manager", auditor: "Auditor" };

export const BUYER_TYPE_LABELS = { B: "Company in Egypt", P: "Person", F: "Foreign company" };
export const ITEM_TYPE_LABELS = { EGS: "EGS, the company's own code registered with the Tax Authority", GS1: "GS1, the international barcode system" };
export const UNIT_LABELS = { EA: "Each", SET: "Set", PR: "Pair", BOX: "Box", PK: "Pack", M: "Metre", MTK: "Square metre", HUR: "Hour", DAY: "Day", MON: "Month", JOB: "Job" };
export const VAT_LABELS = { V009: "V009 General sale", V010: "V010 Other rates", V001: "V001 Export", V002: "V002 Export to free zones", V003: "V003 Exempt goods or services", V004: "V004 Goods or services not subject to VAT", V005: "V005 Diplomats, consulates and embassies", V006: "V006 Defence and national security", V007: "V007 Exempt by agreement", V008: "V008 Special exemption or other reason" };
export const DOCUMENT_VERSIONS = { "1.0": "1.0 Signed with the company seal", "0.9": "0.9 Unsigned, for the test system only" };
export const CANCEL_REASONS = { "Wrong invoice details": "Wrong invoice details", "Wrong buyer details": "Wrong buyer details" };
export const EINVOICE_GAPS = {
  issuer: "Your company's tax registration (Settings, E-invoicing)", buyerType: "Whether the customer is a company or a person (Customers, Tax details)", registration: "The customer's tax registration number (Customers, Tax details)",
  sameParty: "The customer has the same tax registration number as your company", nationalId: "The customer's 14-digit national ID (Customers, Tax details)", address: "The customer's full address (Customers, Tax details)",
  tax: "A tax code on the invoice. Reverse it and invoice again with a tax code, using a 0% code when it is exempt.", taxType: "The Tax Authority type of the tax code (Chart of accounts, Tax codes)", item: "Item code and unit of {item} (Products, E-invoice code)",
};
