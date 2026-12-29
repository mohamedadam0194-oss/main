import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { cancelEInvoice, connectedEta, eInvoiceText, refreshEInvoice, submitEInvoice } from "@/server/einvoice";
import { readJson, respond } from "@/server/http";
import { zText } from "@/server/schemas";
import { requireApi } from "@/server/session";

export const maxDuration = 120;
type Context = { params: Promise<{ id: string; action: string }> };

export const POST = (request: Request, { params }: Context) =>
  respond(async () => {
    const actor = await requireApi(request);
    const { id, action } = await params;
    if (action === "submit") return submitEInvoice(actor, id, connectedEta());
    if (action === "refresh") return refreshEInvoice(actor, id, connectedEta());
    if (action === "cancel") return cancelEInvoice(actor, id, z.object({ reason: zText }).parse(await readJson(request)).reason, connectedEta());
    throw new DomainError("NOT_FOUND", "Not found", 404);
  });

/** The exact text to sign with the company seal. */
export const GET = (request: Request, { params }: Context) =>
  respond(async () => {
    const actor = await requireApi(request);
    const { id, action } = await params;
    if (action !== "text") throw new DomainError("NOT_FOUND", "Not found", 404);
    if (!actor.permissions.includes("invoices.post")) throw new DomainError("FORBIDDEN", "You do not have permission to do this", 403);
    return new Response(await eInvoiceText(actor.orgId, id), { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="e-invoice-${id}.txt"`, "Cache-Control": "no-store" } });
  });
