import { DomainError } from "@/domain/errors";
import { translator } from "@/lib/i18n";
import { getPrefs } from "@/lib/prefs";
import { toCsv, toXlsx } from "@/server/export";
import { respond } from "@/server/http";
import { buildReport, reportParams, REPORTS } from "@/server/report-tables";
import { today } from "@/server/reports";
import { requireApi } from "@/server/session";

export const GET = (request: Request, { params }: { params: Promise<{ report: string }> }) =>
  respond(async () => {
    const actor = await requireApi(request);
    if (!actor.permissions.includes("reports.view")) throw new DomainError("FORBIDDEN", "You do not have permission to do this", 403);
    const { report } = await params;
    if (!Object.hasOwn(REPORTS, report)) throw new DomainError("NOT_FOUND", "The report was not found", 404);
    const q = Object.fromEntries(new URL(request.url).searchParams);
    const p = reportParams({ ...q, r: report }, today());
    const { locale } = await getPrefs();
    const table = await buildReport(actor.orgId, p, translator(locale), (x) => (locale === "ar" && x.nameAr) || x.nameEn || x.name || "");
    const csv = q.format === "csv";
    const body = csv ? toCsv(table) : new Uint8Array(await toXlsx(table, locale === "ar"));
    return new Response(body, { headers: { "Content-Type": csv ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="riwaq-${report}-${p.to}.${csv ? "csv" : "xlsx"}"`, "Cache-Control": "no-store" } });
  });
