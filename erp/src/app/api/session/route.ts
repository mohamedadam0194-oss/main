import { DomainError } from "@/domain/errors";
import { takeSignIn } from "@/server/auth";
import { readJson, respond } from "@/server/http";
import { assertSameOrigin, endSession, loadActor, orgId, startSession } from "@/server/session";
import { claimFirstAdmin } from "@/server/setup";

export const POST = (request: Request) =>
  respond(async () => {
    assertSameOrigin(request);
    const person = await takeSignIn(String((await readJson(request)).accessToken));
    await claimFirstAdmin(orgId(), person);
    if (!(await loadActor(person.uid))) throw new DomainError("NO_ACCESS", "This account has no access to the ERP. Ask an administrator.", 403);
    await startSession(person.uid);
    return { ok: true };
  });

export const DELETE = (request: Request) =>
  respond(async () => {
    assertSameOrigin(request);
    await endSession();
    return { ok: true };
  });
