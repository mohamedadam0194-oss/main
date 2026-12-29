import "server-only";
import { randomUUID } from "node:crypto";
import { serialize, withSignature } from "@/domain/einvoice";
import { DomainError } from "@/domain/errors";
import type { Actor } from "./context";
import { execute } from "./commands";
import { etaSteps } from "./commands/einvoicing";
import { etaClient, etaConfig, type EtaClient } from "./eta";
import { col, one, rows } from "./reports";

/**
 * Talks to the Tax Authority between two short database transactions, never inside one:
 * "sending" is saved first, so an answer that gets lost can never lead to a second invoice.
 */
const step = (actor: Actor, name: keyof typeof etaSteps, input: object) => execute(actor, `eInvoice.${name}`, etaSteps[name], input, randomUUID());

export function connectedEta(): EtaClient {
  const config = etaConfig();
  if (!config) throw new DomainError("ETA_NOT_CONNECTED", "The ERP is not connected to the Tax Authority yet", 503);
  return etaClient(config);
}
async function load(orgId: string, id: string) {
  const e = await one(orgId, `eInvoices/${id}`);
  if (!e) throw new DomainError("NOT_FOUND", "The e-invoice was not found", 404);
  return e;
}
/** What the company seal signs, letter for letter. */
export const eInvoiceText = async (orgId: string, id: string) => serialize(JSON.parse((await load(orgId, id)).document));

export async function submitEInvoice(actor: Actor, id: string, eta: EtaClient) {
  await step(actor, "send", { eInvoiceId: id, environment: eta.environment });
  const e = await load(actor.orgId, id);
  const record = (x: object) => step(actor, "record", { eInvoiceId: id, from: "sending", ...x });
  let r;
  try {
    r = await eta.submit(withSignature(e.document, e.signature ?? null));
  } catch (x) {
    if (x instanceof DomainError && x.code !== "ETA_UNKNOWN") await record({ status: "unsent" });
    throw x;
  }
  return r.accepted ? record({ status: "submitted", uuid: r.uuid, submissionUuid: r.submissionUuid, longId: r.longId }) : record({ status: "refused", problem: r.problem });
}

/** The authority recognises a repeated document for ten minutes, so a document it cannot find is only released after that. */
const WINDOW_MS = 10 * 60_000;

export async function refreshEInvoice(actor: Actor, id: string, eta: EtaClient) {
  if (!actor.permissions.includes("einvoices.submit")) throw new DomainError("FORBIDDEN", "You do not have permission to do this", 403);
  const e = await load(actor.orgId, id);
  if (!["sending", "submitted", "valid"].includes(e.status)) throw new DomainError("STATUS", "There is nothing to check for this e-invoice");
  if (e.environment !== eta.environment) throw new DomainError("ETA_ENVIRONMENT", "This e-invoice was sent to the Tax Authority's other system");
  const record = (x: object) => step(actor, "record", { eInvoiceId: id, from: e.status, ...x });
  let uuid = e.uuid as string | undefined;
  let found = {};
  if (e.status === "sending") {
    const sent = Date.parse(e.sentAt);
    const known = (await rows(col(actor.orgId, "eInvoices").where("invoiceId", "=", e.invoiceId))).flatMap((x) => x.uuid ?? []);
    const d = await eta.find(e.invoiceNumber, new Date(sent - 60 * 60_000), new Date(Math.min(Date.now(), sent + 24 * 60 * 60_000) + 60_000), known);
    if (!d) {
      if (Date.now() - sent < WINDOW_MS) throw new DomainError("ETA_WAIT", "The Tax Authority does not show this e-invoice yet. Check again ten minutes after sending.");
      return record({ status: "unsent" });
    }
    ({ uuid } = d);
    found = { uuid: d.uuid, submissionUuid: d.submissionUuid, longId: d.longId };
  }
  const { status, problem } = await eta.details(uuid!);
  return record({ ...found, status, problem });
}

export async function cancelEInvoice(actor: Actor, id: string, reason: string, eta: EtaClient) {
  if (!actor.permissions.includes("invoices.reverse")) throw new DomainError("FORBIDDEN", "You do not have permission to do this", 403);
  const e = await load(actor.orgId, id);
  if (e.status !== "submitted" && e.status !== "valid") throw new DomainError("STATUS", "Only an e-invoice the Tax Authority holds can be cancelled");
  if (e.environment !== eta.environment) throw new DomainError("ETA_ENVIRONMENT", "This e-invoice was sent to the Tax Authority's other system");
  await eta.cancel(e.uuid, reason);
  // The buyer may still object, so the status only changes when the authority reports it.
  return step(actor, "cancel", { eInvoiceId: id, reason });
}
