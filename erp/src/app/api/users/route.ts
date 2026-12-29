import { randomBytes } from "node:crypto";
import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { ensureAccount, passwordLink } from "@/server/auth";
import { runCommand } from "@/server/commands";
import { readJson, respond } from "@/server/http";
import { requireApi } from "@/server/session";

const newUser = z.object({ name: z.string().trim().min(1).max(200), email: z.email().toLowerCase(), roles: z.array(z.string()).min(1) });

/** Creates the sign-in account, grants the roles, and returns a one-time link so the person sets their own password. */
export const POST = (request: Request) =>
  respond(async () => {
    const actor = await requireApi(request);
    if (!actor.permissions.includes("users.manage")) throw new DomainError("FORBIDDEN", "You do not have permission to do this", 403);
    const i = newUser.parse(await readJson(request));
    const uid = await ensureAccount(i.email, randomBytes(24).toString("base64url"));
    await runCommand(actor, "user.save", { uid, ...i, active: true }, request.headers.get("idempotency-key") ?? "");
    return { id: uid, notice: await passwordLink(i.email, request.headers.get("origin")!) };
  });
