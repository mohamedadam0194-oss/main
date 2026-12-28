import "server-only";
import { randomUUID } from "node:crypto";
import { setupDocuments } from "@/domain/setup";
import { cairoDate } from "./context";
import { insertRow, pool, Query, readRow, transaction } from "./db";

/** Safe to run again: existing records are never overwritten. */
export async function setupOrganization(orgId: string, opts: { fiscalYear: number }) {
  const docs = setupDocuments(opts.fiscalYear);
  await pool().query("insert into erp.organizations (id) values ($1) on conflict do nothing", [orgId]);
  await transaction(orgId, async (client) => {
    for (const d of docs) {
      const path = `${d.collection}/${d.id}`;
      if (!(await readRow(client, orgId, path)).row) await insertRow(client, orgId, path, d.data);
    }
  });
}

/**
 * Makes the one account named in ERP_FIRST_ADMIN_UID the administrator of a company that has no users yet.
 * The server settings name the account by its id, which nobody can choose or claim by signing up.
 */
export async function claimFirstAdmin(orgId: string, person: { uid: string; email: string }): Promise<void> {
  const allowed = process.env.ERP_FIRST_ADMIN_UID;
  if (!allowed || person.uid !== allowed) return;
  const users = new Query(orgId, "users").limit(1);
  if ((await users.run()).length) return;
  await setupOrganization(orgId, { fiscalYear: Number(cairoDate(new Date()).slice(0, 4)) });
  await transaction(orgId, async (client) => {
    if ((await users.run(client)).length) return;
    const at = new Date().toISOString();
    await insertRow(client, orgId, `users/${person.uid}`, { name: person.email, email: person.email, roles: ["super_admin"], active: true, createdBy: "setup", createdAt: at });
    await insertRow(client, orgId, `auditLogs/${randomUUID()}`, { command: "setup.firstAdmin", entityId: person.uid, actorId: person.uid, actorName: person.email, roles: ["super_admin"], at, input: "{}", result: { id: person.uid }, correlationId: "setup" });
  });
}
