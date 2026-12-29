import { z } from "zod";
import { passwordLink } from "@/server/auth";
import { runCommand } from "@/server/commands";
import { readJson, respond } from "@/server/http";
import { requireApi } from "@/server/session";

/** A new one-time link for someone who forgot their password. The command checks the permission and keeps an audit record. */
export const POST = (request: Request) =>
  respond(async () => {
    const actor = await requireApi(request);
    const { uid } = z.object({ uid: z.string() }).parse(await readJson(request));
    const { id, email } = await runCommand(actor, "user.resetPassword", { uid }, request.headers.get("idempotency-key") ?? "");
    return { id, notice: await passwordLink(String(email), request.headers.get("origin")!) };
  });
