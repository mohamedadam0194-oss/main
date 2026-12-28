import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import pg from "pg";
import { DomainError } from "@/domain/errors";
import { SUPABASE_CA } from "./supabase-ca";

export type Doc = Record<string, any>;
export type Row = Doc & { id: string };
type Client = Pick<pg.Pool, "query">;

const { builtins } = pg.types;
const parsers: Record<number, (v: string) => unknown> = {
  [builtins.INT8]: (v) => {
    const n = Number(v);
    if (!Number.isSafeInteger(n)) throw new Error("A stored amount is outside the supported range");
    return n;
  },
  [builtins.DATE]: (v) => v,
  [builtins.TIMESTAMPTZ]: (v) => new Date(v).toISOString(),
};

let shared: pg.Pool | undefined;
export function pool(): pg.Pool {
  if (shared) return shared;
  if (!process.env.POSTGRES_URL) throw new Error("POSTGRES_URL is not set. See .env.example.");
  const url = new URL(process.env.POSTGRES_URL);
  const local = ["127.0.0.1", "localhost"].includes(url.hostname);
  // "sslmode" in the address would replace the setting below, which also checks who we are talking to.
  url.search = "";
  shared = new pg.Pool({
    connectionString: url.href, max: 3, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10_000,
    ssl: local ? false : { ca: SUPABASE_CA },
    types: { getTypeParser: ((oid: number, format?: "text") => parsers[oid] ?? pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser },
  });
  shared.on("error", (e) => console.error("idle database connection lost", e.message));
  attachDatabasePool(shared);
  return shared;
}

// Records use camelCase in the code and snake_case in the database. Names come from the code, never from a request.
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const ident = (s: string) => {
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(s)) throw new Error(`Invalid name ${s}`);
  return `"${snake(s)}"`;
};
const encode = (v: unknown) => (v === undefined ? null : v !== null && typeof v === "object" ? JSON.stringify(v) : v);
const decode = (r: Doc): Row => Object.fromEntries(Object.entries(r).filter(([k, v]) => k !== "org_id" && v !== null).map(([k, v]) => [camel(k), v])) as Row;

/** A read of one table of one company. Empty columns are left out of the records it returns. */
export class Query {
  private readonly conditions = ["org_id = $1"];
  private readonly values: unknown[];
  private tail = "";
  constructor(orgId: string, private readonly table: string) { this.values = [orgId]; }
  where(field: string, op: "=" | "<=" | ">=" | ">" | "in", value: unknown) {
    this.values.push(value);
    this.conditions.push(op === "in" ? `${ident(field)} = any($${this.values.length})` : `${ident(field)} ${op} $${this.values.length}`);
    return this;
  }
  orderBy(field: string, direction: "asc" | "desc" = "asc") {
    this.tail += ` order by ${ident(field)} ${direction}`;
    return this;
  }
  limit(n: number) {
    this.tail += ` limit ${Math.trunc(n)}`;
    return this;
  }
  async run(client: Client = pool()): Promise<Row[]> {
    return (await client.query(`select * from erp.${ident(this.table)} where ${this.conditions.join(" and ")}${this.tail}`, this.values)).rows.map(decode);
  }
}

const split = (path: string) => {
  const i = path.indexOf("/");
  return { table: path.slice(0, i), id: path.slice(i + 1) };
};
export async function readRow(client: Client, orgId: string, path: string): Promise<{ row: Row | undefined; columns: string[] }> {
  const { table, id } = split(path);
  const r = await client.query(`select * from erp.${ident(table)} where org_id = $1 and id = $2`, [orgId, id]);
  return { row: r.rows[0] && decode(r.rows[0]), columns: r.fields.map((f) => camel(f.name)).filter((c) => c !== "orgId" && c !== "id") };
}
export async function insertRow(client: Client, orgId: string, path: string, data: Doc) {
  const { table, id } = split(path);
  const keys = Object.keys(data).filter((k) => data[k] !== undefined && data[k] !== null);
  await client.query(
    `insert into erp.${ident(table)} (org_id, id, ${keys.map(ident).join(", ")}) values ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(", ")})`,
    [orgId, id, ...keys.map((k) => encode(data[k]))],
  );
}
/** Replaces the whole record: a column that `data` leaves out becomes empty. */
export async function updateRow(client: Client, orgId: string, path: string, data: Doc, columns: string[]) {
  const { table, id } = split(path);
  const unknown = Object.keys(data).filter((k) => !columns.includes(k));
  if (unknown.length) throw new Error(`${table} has no column for ${unknown.join(", ")}`);
  await client.query(`update erp.${ident(table)} set ${columns.map((c, i) => `${ident(c)} = $${i + 3}`).join(", ")} where org_id = $1 and id = $2`, [orgId, id, ...columns.map((c) => encode(data[c]))]);
}

const CONSTRAINTS: Record<string, [code: string, message: string]> = {
  products_sku_key: ["DUPLICATE_SKU", "This SKU already exists"],
  vendor_bills_supplier_invoice_key: ["DUPLICATE_BILL", "This invoice from this supplier was already entered"],
};

/** Runs all changes of one company one after another, so balances and document numbers never race. All or nothing. */
export async function transaction<T>(orgId: string, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  let broken: Error | undefined;
  try {
    await client.query("begin");
    await client.query("set local lock_timeout = '15s'");
    const org = await client.query("select 1 from erp.organizations where id = $1 for update", [orgId]);
    if (!org.rowCount) throw new Error(`The company ${orgId} has not been set up`);
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (e) {
    await client.query("rollback").catch((x: Error) => { broken = x; });
    const { code, constraint } = e as { code?: string; constraint?: string };
    if (code === "55P03") throw new DomainError("BUSY", "Another change is still being saved. Try again.", 503);
    const known = code === "23505" && constraint ? CONSTRAINTS[constraint] : undefined;
    throw known ? new DomainError(...known) : e;
  } finally {
    client.release(broken);
  }
}

/** Several reads that must all describe the same moment. */
export async function snapshot<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  let broken: Error | undefined;
  try {
    await client.query("begin isolation level repeatable read read only");
    return await work(client);
  } finally {
    await client.query("rollback").catch((x: Error) => { broken = x; });
    client.release(broken);
  }
}
