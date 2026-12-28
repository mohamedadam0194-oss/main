import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { DomainError } from "@/domain/errors";
import type { Permission, Role } from "@/domain/permissions";
import { insertRow, Query, readRow, updateRow, type Doc } from "./db";

export interface Actor {
  uid: string;
  name: string;
  email: string;
  orgId: string;
  roles: Role[];
  permissions: Permission[];
}

export type Found<T> = T & { id: string };

/** One database transaction. Reads see earlier writes of the same command; writes are collected and sent at the end. */
export class Command {
  private readonly cache = new Map<string, Doc | undefined>();
  private readonly columns = new Map<string, string[]>();
  private readonly dirty = new Set<string>();
  readonly now = new Date().toISOString();
  readonly today = cairoDate(new Date());

  constructor(private readonly client: PoolClient, readonly actor: Actor) {}

  newId = () => randomUUID();
  table = (name: string) => new Query(this.actor.orgId, name);

  async find<T extends Doc = Doc>(path: string): Promise<Found<T> | undefined> {
    if (!this.cache.has(path)) await this.load(path);
    const data = this.cache.get(path);
    return data && ({ ...structuredClone(data), id: path.slice(path.indexOf("/") + 1) } as unknown as Found<T>);
  }
  private async load(path: string) {
    const { row, columns } = await readRow(this.client, this.actor.orgId, path);
    this.cache.set(path, row);
    if (row) this.columns.set(path, columns);
  }
  async get<T extends Doc = Doc>(path: string, label = "record"): Promise<Found<T>> {
    const d = await this.find<T>(path);
    if (!d) throw new DomainError("NOT_FOUND", `The ${label} was not found`, 404);
    return d;
  }
  /** Runs a query inside the transaction. It does not see writes collected by this command. */
  async query<T extends Doc = Doc>(q: Query): Promise<Found<T>[]> {
    return (await q.run(this.client)) as unknown as Found<T>[];
  }
  create(path: string, data: Doc) {
    this.cache.set(path, strip(data));
    this.dirty.add(path);
  }
  /** Replaces the record, or creates it when it is new. */
  async set(path: string, data: Doc) {
    if (!this.cache.has(path)) await this.load(path);
    this.create(path, data);
  }
  async flush() {
    for (const path of this.dirty) {
      const columns = this.columns.get(path);
      const data = this.cache.get(path)!;
      await (columns ? updateRow(this.client, this.actor.orgId, path, data, columns) : insertRow(this.client, this.actor.orgId, path, data));
    }
  }

  can = (p: Permission) => this.actor.permissions.includes(p);
  /** Segregation of duties: the creator may not approve, unless explicitly allowed. */
  assertNotSelf(createdBy: string) {
    if (createdBy === this.actor.uid && !this.can("approvals.self"))
      throw new DomainError("SELF_APPROVAL", "Someone other than the person who created this must approve it", 403);
  }
  async nextNumber(prefix: string): Promise<string> {
    const p = `documentSequences/${prefix}`;
    const next = ((await this.find<{ next: number }>(p))?.next ?? 0) + 1;
    await this.set(p, { next });
    return `${prefix}-${String(next).padStart(6, "0")}`;
  }
  stamp = () => ({ createdBy: this.actor.uid, createdByName: this.actor.name, createdAt: this.now });
}

function strip(data: Doc): Doc {
  const { id: _id, ...rest } = data;
  return rest;
}

export const cairoDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
