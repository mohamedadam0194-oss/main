import { setPassword } from "@/server/auth";
import { readJson, respond } from "@/server/http";
import { assertSameOrigin, endAllSessions } from "@/server/session";

/** The one-time link is the proof of identity here, so no sign-in is needed. */
export const POST = (request: Request) =>
  respond(async () => {
    assertSameOrigin(request);
    const { token, password } = await readJson(request);
    await endAllSessions(await setPassword(String(token), String(password)));
    return { ok: true };
  });
