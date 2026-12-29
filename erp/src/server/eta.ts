import "server-only";
import { request } from "node:https";
import { rootCertificates } from "node:tls";
import { DomainError } from "@/domain/errors";
import { ETA_PREPROD_CA } from "./eta-ca";

/** The e-invoicing API of the Egyptian Tax Authority, sdk.invoicing.eta.gov.eg/einvoicingapi. */
const HOSTS = {
  preprod: { id: "https://id.preprod.eta.gov.eg", api: "https://api.preprod.invoicing.eta.gov.eg" },
  production: { id: "https://id.eta.gov.eg", api: "https://api.invoicing.eta.gov.eg" },
} as const;
export type EtaEnvironment = keyof typeof HOSTS;
export interface EtaConfig { environment: EtaEnvironment; clientId: string; clientSecret: string }
interface Answer { status: number; headers: Record<string, string | string[] | undefined>; body: string }
export type Http = (r: { method: string; url: string; headers: Record<string, string>; body?: string }) => Promise<Answer>;

/** Credentials live only in the server settings. The test system is used unless production is named. */
export function etaConfig(): EtaConfig | null {
  const { ETA_CLIENT_ID: clientId, ETA_CLIENT_SECRET: clientSecret, ETA_ENVIRONMENT: environment = "preprod" } = process.env;
  if (!clientId || !clientSecret) return null;
  if (environment !== "preprod" && environment !== "production") throw new Error("ETA_ENVIRONMENT must be preprod or production");
  return { environment, clientId, clientSecret };
}

/** `ca` adds certificate authorities to trust; the server's certificate is always checked. */
export const httpsSend = (ca?: string): Http => ({ method, url, headers, body }) =>
  new Promise((resolve, reject) => {
    const req = request(url, { method, ca: ca && [...rootCertificates, ca], headers: { ...headers, ...(body !== undefined && { "Content-Length": String(Buffer.byteLength(body)) }) }, timeout: 20_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end(body);
  });

export type EtaStatus = "submitted" | "valid" | "invalid" | "rejected" | "cancelled";
export interface EtaDocument { uuid: string; submissionUuid?: string; longId?: string }
export type SubmitResult = ({ accepted: true } & EtaDocument) | { accepted: false; problem: string };

const STATUSES: readonly string[] = ["submitted", "valid", "invalid", "rejected", "cancelled"] satisfies EtaStatus[];
const statusOf = (s: unknown): EtaStatus => {
  const v = String(s).toLowerCase();
  if (!STATUSES.includes(v)) throw unknown();
  return v as EtaStatus;
};
/** Flattens the authority's nested error records into one readable line. */
export function problemText(e: any): string {
  if (!e || typeof e !== "object") return "No reason was given";
  const inner = [...(Array.isArray(e.details) ? e.details : []), ...(Array.isArray(e.innerError) ? e.innerError : [])];
  const own = e.message ?? e.error ?? e.code ?? "";
  return [[e.target ?? e.propertyPath, own].filter(Boolean).join(": "), ...inner.map(problemText)].filter(Boolean).join("; ").slice(0, 2000) || "No reason was given";
}
const unknown = () => new DomainError("ETA_UNKNOWN", "The Tax Authority did not answer clearly. Use Check status before doing anything else.", 502);

const tokens = new Map<string, { value: string; until: number }>();

export interface EtaClient {
  environment: EtaEnvironment;
  /** Throws ETA_UNKNOWN when the document may or may not have arrived, any other error when it certainly did not. */
  submit(documentText: string): Promise<SubmitResult>;
  /** `known` are earlier attempts for the same invoice, which must not be mistaken for this one. */
  find(internalId: string, from: Date, to: Date, known: string[]): Promise<(EtaDocument & { status: EtaStatus }) | null>;
  details(uuid: string): Promise<{ status: EtaStatus; problem?: string }>;
  cancel(uuid: string, reason: string): Promise<void>;
}

export function etaClient(config: EtaConfig, http: Http = httpsSend(config.environment === "preprod" ? ETA_PREPROD_CA : undefined)): EtaClient {
  const host = HOSTS[config.environment];
  const key = `${config.environment}:${config.clientId}`;

  async function token(): Promise<string> {
    const known = tokens.get(key);
    if (known && known.until > Date.now()) return known.value;
    let r: Answer;
    try {
      r = await http({
        method: "POST", url: `${host.id}/connect/token`, body: "grant_type=client_credentials&scope=InvoicingAPI",
        headers: { Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      });
    } catch (e) {
      console.error("ETA sign-in failed", e instanceof Error ? e.message : "unknown error");
      throw new DomainError("ETA_UNREACHABLE", "The Tax Authority's system could not be reached. Nothing was sent.", 502);
    }
    if (r.status === 429 || r.status >= 500) throw busy();
    const t = r.status === 200 ? json(r) : null;
    if (!t?.access_token) throw new DomainError("ETA_LOGIN", "The Tax Authority refused the ERP's sign-in details. Nothing was sent.", 502);
    tokens.set(key, { value: t.access_token, until: Date.now() + (Number(t.expires_in ?? 0) - 120) * 1000 });
    return t.access_token;
  }
  /** Any answer that proves the request was not carried out becomes its own error; a broken connection stays unknown. */
  async function call(method: string, path: string, body?: string): Promise<Answer> {
    const headers = { Authorization: `Bearer ${await token()}`, Accept: "application/json", "Accept-Language": "en", ...(body !== undefined && { "Content-Type": "application/json" }) };
    let r: Answer;
    try {
      r = await http({ method, url: host.api + path, headers, body });
    } catch (e) {
      console.error("ETA request failed", method, e instanceof Error ? e.message : "unknown error");
      throw unknown();
    }
    if (r.status === 401) {
      tokens.delete(key);
      throw new DomainError("ETA_LOGIN", "The Tax Authority refused the ERP's sign-in details. Nothing was sent.", 502);
    }
    if (r.status === 429 || r.status === 503) throw busy();
    return r;
  }

  return {
    environment: config.environment,
    async submit(documentText) {
      const r = await call("POST", "/api/v1.0/documentsubmissions/", `{"documents":[${documentText}]}`);
      const body = json(r);
      if (r.status >= 200 && r.status < 300) {
        const ok = body?.acceptedDocuments?.[0];
        if (ok?.uuid) return { accepted: true, uuid: ok.uuid, longId: ok.longId, submissionUuid: body.submissionUUID ?? body.submissionId };
        const no = body?.rejectedDocuments?.[0];
        if (no) return { accepted: false, problem: problemText(no.error) };
        throw unknown();
      }
      // 422 means the same document arrived in the last ten minutes, so it may well be registered.
      if (r.status >= 500 || r.status === 422) throw unknown();
      return { accepted: false, problem: problemText(body?.error ?? body) };
    },
    async find(internalId, from, to, known) {
      const stamp = (d: Date) => d.toISOString().slice(0, 19);
      const r = await call("GET", `/api/v1.0/documents/search?${new URLSearchParams({ submissionDateFrom: stamp(from), submissionDateTo: stamp(to), direction: "Sent", pageSize: "100", internalID: internalId })}`);
      const result = r.status === 200 ? json(r)?.result : null;
      if (!Array.isArray(result)) throw unknown();
      const d = result.find((x: any) => (x.internalId ?? x.internalID) === internalId && !known.includes(x.uuid));
      return d ? { uuid: d.uuid, submissionUuid: d.submissionUUID, longId: d.longId, status: statusOf(d.status) } : null;
    },
    async details(uuid) {
      const r = await call("GET", `/api/v1.0/documents/${encodeURIComponent(uuid)}/details`);
      const body = r.status === 200 ? json(r) : null;
      if (!body) throw unknown();
      const status = statusOf(body.status);
      if (status !== "invalid") return { status };
      const failed = (body.validationResults?.validationSteps ?? []).filter((s: any) => String(s.status).toLowerCase() === "invalid");
      return { status, problem: failed.map((s: any) => `${s.name ?? s.stepName}: ${problemText(s.error)}`).join("; ").slice(0, 2000) || "No reason was given" };
    },
    async cancel(uuid, reason) {
      const r = await call("PUT", `/api/v1.0/documents/state/${encodeURIComponent(uuid)}/state`, JSON.stringify({ status: "cancelled", reason }));
      if (r.status >= 200 && r.status < 300) return;
      if (r.status >= 500) throw unknown();
      const error = json(r)?.error;
      if (JSON.stringify(error ?? "").includes("OperationPeriodOver")) throw new DomainError("ETA_CANCEL_LATE", "The Tax Authority's cancellation period is over. This invoice needs a credit note.");
      throw new DomainError("ETA_REFUSED", `The Tax Authority refused: ${problemText(error)}`);
    },
  };
}
const busy = () => new DomainError("ETA_BUSY", "The Tax Authority's system is busy. Nothing was sent; try again in a minute.", 503);
function json(r: Answer): any {
  try {
    return JSON.parse(r.body);
  } catch {
    return null;
  }
}
