import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { insertRow, pool } from "@/server/db";
import { col, rows } from "@/server/reports";
import { claimFirstAdmin, setupOrganization } from "@/server/setup";

describe("the first administrator of a new company", () => {
  let org: string;
  const owner = { uid: "uid-owner", email: "owner@example.test" };
  const all = (table: string) => rows(col(org, table));
  beforeEach(() => { org = `org-${randomUUID().slice(0, 8)}`; process.env.ERP_FIRST_ADMIN_UID = owner.uid; });
  afterEach(() => { delete process.env.ERP_FIRST_ADMIN_UID; });

  test("the named account becomes administrator, with chart of accounts, open periods and an audit record", async () => {
    await claimFirstAdmin(org, owner);
    expect(await all("users")).toEqual([expect.objectContaining({ id: owner.uid, email: owner.email, roles: ["super_admin"], active: true })]);
    expect(await all("fiscalPeriods")).toHaveLength(12);
    expect((await all("chartOfAccounts")).length).toBeGreaterThan(40);
    expect(await all("auditLogs")).toEqual([expect.objectContaining({ command: "setup.firstAdmin", actorId: owner.uid })]);
  });
  test("any other account gets nothing", async () => {
    await claimFirstAdmin(org, { uid: "uid-stranger", email: owner.email });
    expect(await all("users")).toEqual([]);
  });
  test("without the setting nobody gets anything", async () => {
    for (const value of [undefined, ""]) {
      if (value === undefined) delete process.env.ERP_FIRST_ADMIN_UID; else process.env.ERP_FIRST_ADMIN_UID = value;
      await claimFirstAdmin(org, owner);
      await claimFirstAdmin(org, { uid: "", email: "" });
    }
    expect(await all("users")).toEqual([]);
  });
  test("it works only while the company has no users, so it cannot restore a removed administrator", async () => {
    await setupOrganization(org, { fiscalYear: 2026 });
    const user = { name: "Owner", email: owner.email, roles: ["auditor"], active: false, createdBy: "test", createdAt: new Date().toISOString() };
    await insertRow(pool(), org, "users/someone", { ...user, active: true });
    await claimFirstAdmin(org, owner);
    expect((await all("users")).map((u) => u.id)).toEqual(["someone"]);
    await insertRow(pool(), org, `users/${owner.uid}`, user);
    await claimFirstAdmin(org, owner);
    expect((await all("users")).find((u) => u.id === owner.uid)).toMatchObject({ roles: ["auditor"], active: false });
  });
  test("two sign-ins at once create one administrator and one record", async () => {
    await Promise.all([claimFirstAdmin(org, owner), claimFirstAdmin(org, owner)]);
    expect(await all("users")).toHaveLength(1);
    expect(await all("auditLogs")).toHaveLength(1);
  });
});
