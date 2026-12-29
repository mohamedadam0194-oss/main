import "server-only";
import { createHash } from "node:crypto";
import { DomainError } from "@/domain/errors";
import { Command, type Actor } from "../context";
import { transaction } from "../db";
import type { CommandDef } from "./define";
import { currency } from "./currency";
import { masterdata } from "./masterdata";
import { accounting } from "./accounting";
import { purchasing } from "./purchasing";
import { inventory } from "./inventory";
import { sales } from "./sales";
import { treasury } from "./treasury";
import { admin } from "./admin";
import { einvoicing } from "./einvoicing";

export const COMMANDS: Record<string, CommandDef> = { ...currency, ...masterdata, ...accounting, ...purchasing, ...inventory, ...sales, ...treasury, ...admin, ...einvoicing };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Every change in the system goes through here: permission, validation, idempotency,
 * business logic and audit record commit together in one database transaction.
 */
export async function runCommand(actor: Actor, name: string, rawInput: unknown, idempotencyKey: string): Promise<{ id: string } & Record<string, unknown>> {
  const def = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!def) throw new DomainError("UNKNOWN_COMMAND", "Unknown command", 404);
  return execute(actor, name, def, rawInput, idempotencyKey);
}

export async function execute(actor: Actor, name: string, def: CommandDef, rawInput: unknown, idempotencyKey: string): Promise<{ id: string } & Record<string, unknown>> {
  if (!actor.permissions.includes(def.permission)) throw new DomainError("FORBIDDEN", "You do not have permission to do this", 403);
  if (!/^[\w-]{8,100}$/.test(idempotencyKey)) throw new DomainError("IDEMPOTENCY_KEY", "A valid idempotency key is required", 400);
  const input = def.schema.parse(rawInput);
  const fingerprint = sha(JSON.stringify([name, rawInput]));
  const keyPath = `idempotencyKeys/${sha(`${actor.uid}:${idempotencyKey}`)}`;

  return transaction(actor.orgId, async (client) => {
    const c = new Command(client, actor);
    const done = await c.find<{ fingerprint: string; result: { id: string } }>(keyPath);
    if (done) {
      if (done.fingerprint !== fingerprint) throw new DomainError("IDEMPOTENCY_CONFLICT", "This request key was already used for something else", 409);
      return done.result;
    }
    const result = JSON.parse(JSON.stringify(await def.handler(c, input))) as { id: string };
    c.create(keyPath, { fingerprint, result, command: name, at: c.now });
    c.create(`auditLogs/${c.newId()}`, {
      command: name, entityId: result.id, actorId: actor.uid, actorName: actor.name, roles: actor.roles, at: c.now,
      input: JSON.stringify(rawInput).slice(0, 20_000), result, correlationId: idempotencyKey,
    });
    await c.flush();
    return result;
  });
}
