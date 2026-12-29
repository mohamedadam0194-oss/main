export const PERMISSIONS = [
  "rates.view", "rates.create", "rates.approve",
  "ledger.view", "journal.post", "journal.reverse", "periods.manage", "accounts.manage",
  "treasury.view", "treasury.manage", "treasury.convert", "treasury.disburse",
  "payments.create", "payments.approve", "payments.reverse",
  "revaluation.prepare", "revaluation.post",
  "parties.view", "parties.manage", "products.view", "products.manage", "costs.view",
  "purchases.view", "purchases.create", "purchases.approve", "bills.post",
  "stock.view", "stock.receive", "stock.deliver", "stock.adjust", "warehouses.manage",
  "sales.view", "sales.create", "sales.confirm", "sales.overrideMargin", "sales.overrideCredit",
  "invoices.view", "invoices.post", "invoices.reverse", "einvoices.submit",
  "reports.view", "audit.view", "users.manage", "settings.manage", "approvals.self",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const VIEW: Permission[] = ["rates.view", "products.view", "stock.view"];
const FINANCE_VIEW: Permission[] = [...VIEW, "ledger.view", "treasury.view", "parties.view", "purchases.view", "sales.view", "invoices.view", "reports.view", "costs.view"];
const FINANCE_OPS: Permission[] = [...FINANCE_VIEW, "rates.create", "payments.create", "bills.post", "invoices.post", "parties.manage", "treasury.convert", "treasury.disburse"];
const ACCOUNTANT: Permission[] = [...FINANCE_OPS, "journal.post", "treasury.manage", "revaluation.prepare", "einvoices.submit"];
const CFO: Permission[] = [...ACCOUNTANT, "rates.approve", "journal.reverse", "periods.manage", "accounts.manage", "payments.approve", "payments.reverse", "revaluation.post", "invoices.reverse", "purchases.approve", "audit.view", "settings.manage"];
const DIRECTOR: Permission[] = [...FINANCE_VIEW, "rates.approve", "payments.approve", "purchases.approve", "sales.create", "sales.confirm", "sales.overrideMargin", "sales.overrideCredit", "audit.view"];
const SALES: Permission[] = [...VIEW, "parties.view", "parties.manage", "sales.view", "sales.create", "sales.confirm", "invoices.view"];
const PURCHASING: Permission[] = [...VIEW, "parties.view", "parties.manage", "purchases.view", "purchases.create", "costs.view", "products.manage"];
const WAREHOUSE: Permission[] = [...VIEW, "purchases.view", "sales.view", "stock.receive", "stock.deliver"];

/** Proposed role matrix. Subject to management approval, see docs/ACCOUNTING_RULES.md. */
export const ROLES = {
  super_admin: [...PERMISSIONS],
  managing_director: DIRECTOR,
  ceo: DIRECTOR,
  cfo: CFO,
  accountant: ACCOUNTANT,
  finance_officer: FINANCE_OPS,
  sales_manager: [...SALES, "sales.overrideMargin", "sales.overrideCredit", "costs.view"],
  sales_executive: SALES,
  purchasing_manager: PURCHASING,
  purchasing_officer: PURCHASING,
  warehouse_manager: [...WAREHOUSE, "stock.adjust", "warehouses.manage"],
  warehouse_employee: WAREHOUSE,
  project_manager: [...VIEW, "sales.view", "purchases.view", "parties.view"],
  technical_engineer: VIEW,
  technician: ["products.view", "stock.view"],
  customer_service: [...VIEW, "parties.view", "sales.view", "invoices.view"],
  ecommerce_manager: [...VIEW, "products.manage", "sales.view"],
  hr_manager: [],
  auditor: [...FINANCE_VIEW, "audit.view"],
} as const satisfies Record<string, readonly Permission[]>;
export type Role = keyof typeof ROLES;

export const permissionsFor = (roles: readonly Role[]): Permission[] => [...new Set(roles.flatMap((r) => (ROLES[r] ?? []) as readonly Permission[]))];
