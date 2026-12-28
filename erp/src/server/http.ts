import "server-only";
import { z } from "zod";
import { DomainError } from "@/domain/errors";

export async function respond(work: () => Promise<unknown>): Promise<Response> {
  try {
    const result = await work();
    return result instanceof Response ? result : Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof DomainError) return Response.json({ code: e.code, message: e.message }, { status: e.status });
    if (e instanceof z.ZodError)
      return Response.json({ code: "INVALID", message: "Check the highlighted fields", fields: Object.fromEntries(e.issues.map((i) => [i.path.join("."), i.message])) }, { status: 400 });
    const correlationId = crypto.randomUUID();
    console.error("request failed", correlationId, e instanceof Error ? (e.stack ?? e.message) : "unknown error");
    return Response.json({ code: "INTERNAL", message: "Something went wrong. Nothing was saved.", correlationId }, { status: 500 });
  }
}
export async function readJson(request: Request): Promise<any> {
  try {
    return await request.json();
  } catch {
    throw new DomainError("BAD_REQUEST", "Invalid request", 400);
  }
}
