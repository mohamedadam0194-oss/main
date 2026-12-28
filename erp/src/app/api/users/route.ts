import { randomBytes } from "node:crypto";
import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { runCommand } from "@/server/commands";
import { auth } from "@/server/firebase";
import { readJson, respond } from "@/server/http";
import { requireApi } from "@/server/session";

const schema = z.object({ name: z.string().trim().min(1).max(200), email: z.email(), roles: z.array(z.string()).min(1) });

/** Creates the sign-in account, grants the roles, and returns a one-time link so the person sets their own password. */
export const POST = (request: Request) =>
  respond(async () => {
    const actor = await requireApi(request);
    if (!actor.permissions.includes("users.manage")) throw new DomainError("FORBIDDEN", "You do not have permission to do this", 403);
    const i = schema.parse(await readJson(request));
    const existing = await auth().getUserByEmail(i.email).catch(() => null);
    const user = existing ?? (await auth().createUser({ email: i.email, displayName: i.name, password: randomBytes(24).toString("base64url") }));
    await runCommand(actor, "user.save", { uid: user.uid, name: i.name, email: i.email, roles: i.roles, active: true }, request.headers.get("idempotency-key") ?? "");
    return { id: user.uid, notice: await auth().generatePasswordResetLink(i.email) };
  });
