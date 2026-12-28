import { runCommand } from "@/server/commands";
import { readJson, respond } from "@/server/http";
import { requireApi } from "@/server/session";

export const maxDuration = 60;

export const POST = (request: Request, { params }: { params: Promise<{ name: string }> }) =>
  respond(async () => {
    const actor = await requireApi(request);
    return runCommand(actor, (await params).name, await readJson(request), request.headers.get("idempotency-key") ?? "");
  });
