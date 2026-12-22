import { FAMILIES, FAMILY_IDS } from '@/lib/reports/families';
import { ExportLinks } from '@/components/ui/export-links';
import type { RawParams } from '@/lib/list-query';
import type { Role } from '@/domain/status';

/** One download pair per report family. Shown only to roles whose export permission covers the family; the server re-checks and audits every download. */
export function ReportExports({ role, raw }: { role: Role; raw: RawParams }) {
  const allowed = FAMILY_IDS.filter((id) => (FAMILIES[id].resource === 'finance' ? ['administrator', 'finance'] : ['administrator', 'sales_operations']).includes(role));
  if (allowed.length === 0) return <p className="text-sm text-gray-700">Your role has no report exports. Order lists can be exported from Delivered Orders, Pending Orders and Add &amp; Manage Orders.</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-700">Each export uses the period and filters in the form above and includes every matching order, not just a page. Excel has two sheets (Summary and Orders); CSV downloads one of them.</p>
      <ul className="space-y-3">{allowed.map((id) => <li key={id} className="rounded border border-gray-200 bg-white p-3"><h3 className="font-medium">{FAMILIES[id].title}</h3><p className="mb-2 text-xs text-gray-700">{FAMILIES[id].description}</p>
        <div className="space-y-2"><ExportLinks endpoint="/api/export/report" params={raw} extra={{ family: id, part: 'summary' }} /><p className="text-xs text-gray-600">CSV above = Summary sheet. For the order list as CSV:</p><ExportLinks endpoint="/api/export/report" params={raw} extra={{ family: id, part: 'orders' }} /></div></li>)}</ul>
    </div>
  );
}
