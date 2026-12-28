import "server-only";
import type { DocumentData, Query, Transaction, CollectionReference } from "firebase-admin/firestore";
import { DomainError } from "@/domain/errors";
import type { Permission, Role } from "@/domain/permissions";
import { db } from "./firebase";

export interface Actor {
  uid: string;
  name: string;
  email: string;
  orgId: string;
  roles: Role[];
  permissions: Permission[];
}

type Doc = DocumentData;
export type Found<T> = T & { id: string };

/**
 * One Firestore transaction. Reads are cached and see earlier writes of the same command;
 * writes are buffered and sent at the end, because Firestore needs all reads before writes.
 */
export class Command {
  private readonly cache = new Map<string, Doc | undefined>();
  private readonly dirty = new Map<string, "create" | "set">();
  readonly now = new Date().toISOString();
  readonly today = cairoDate(new Date());

  constructor(readonly tx: Transaction, readonly actor: Actor) {}

  path = (relative: string) => `organizations/${this.actor.orgId}/${relative}`;
  col = (name: string) => db().collection(this.path(name)) as CollectionReference;
  newId = () => db().collection("_").doc().id;

  async find<T extends Doc = Doc>(relative: string): Promise<Found<T> | undefined> {
    if (!this.cache.has(relative)) this.cache.set(relative, (await this.tx.get(db().doc(this.path(relative)))).data());
    const data = this.cache.get(relative);
    return data && ({ ...structuredClone(data), id: relative.split("/").pop()! } as unknown as Found<T>);
  }
  async get<T extends Doc = Doc>(relative: string, label = "record"): Promise<Found<T>> {
    const d = await this.find<T>(relative);
    if (!d) throw new DomainError("NOT_FOUND", `The ${label} was not found`, 404);
    return d;
  }
  /** Runs a query inside the transaction. It does not see writes buffered by this command. */
  async query<T extends Doc = Doc>(q: Query): Promise<Found<T>[]> {
    return (await this.tx.get(q)).docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as Found<T>);
  }
  create(relative: string, data: Doc) {
    this.cache.set(relative, strip(data));
    this.dirty.set(relative, "create");
  }
  set(relative: string, data: Doc) {
    this.cache.set(relative, strip(data));
    if (!this.dirty.has(relative)) this.dirty.set(relative, "set");
  }
  flush() {
    for (const [relative, mode] of this.dirty) this.tx[mode](db().doc(this.path(relative)), this.cache.get(relative)!);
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
    this.set(p, { next });
    return `${prefix}-${String(next).padStart(6, "0")}`;
  }
  stamp = () => ({ createdBy: this.actor.uid, createdByName: this.actor.name, createdAt: this.now });
}

function strip(data: Doc): Doc {
  const { id: _id, ...rest } = data;
  return rest;
}

export const cairoDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
