import "server-only";
import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { ROLES, type Role } from "@/domain/permissions";
import { zId, zPercent, zText } from "../schemas";
import { define } from "./define";

const roleNames = Object.keys(ROLES) as [Role, ...Role[]];

export const admin = {
  /** Access rights only. The sign-in account itself is created by the users API route. */
  "user.save": define("users.manage", z.object({ uid: zId, name: zText, email: z.email(), roles: z.array(z.enum(roleNames)).min(1, "Choose at least one role"), active: z.coerce.boolean() }), async (c, i) => {
    if (i.uid === c.actor.uid && (!i.active || !i.roles.includes("super_admin"))) throw new DomainError("SELF_LOCKOUT", "You cannot remove your own administrator access");
    const before = await c.find(`users/${i.uid}`);
    await c.set(`users/${i.uid}`, { ...(before ?? c.stamp()), name: i.name, email: i.email, roles: i.roles, active: i.active, updatedBy: c.actor.uid, updatedAt: c.now });
    return { id: i.uid };
  }),
  /** Records who asked for a new password link. The link itself is made by the API route and is not stored. */
  "user.resetPassword": define("users.manage", z.object({ uid: zId }), async (c, { uid }) => ({ id: uid, email: (await c.get(`users/${uid}`, "user")).email })),
  "settings.update": define(
    "settings.manage",
    z.object({ rateMaxAgeDays: z.coerce.number().int().min(0).max(31), maxSettlementRateDeviation: zPercent, minMargin: zPercent }),
    async (c, i) => {
      const s = await c.get("settings/accounting", "accounting settings");
      await c.set("settings/accounting", { ...s, rateMaxAgeDays: i.rateMaxAgeDays, maxSettlementRateDeviationBps: i.maxSettlementRateDeviation, minMarginBps: i.minMargin, updatedBy: c.actor.uid, updatedAt: c.now });
      return { id: "accounting" };
    },
  ),
};
