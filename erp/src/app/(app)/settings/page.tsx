import { CommandDialog, CommandForm } from "@/components/command";
import { Card, PageHead, Status, Table } from "@/components/ui";
import { minorToDecimal } from "@/domain/money";
import { choices, fieldsFor, ROLE_LABELS } from "@/lib/fields";
import { page } from "@/server/page";
import { one } from "@/server/reports";

export default async function Settings() {
  const { t, can, org, all } = await page("settings.manage");
  const [s, users] = await Promise.all([one(org, "settings/accounting"), can("users.manage") ? all("users") : []]);
  const f = fieldsFor(t);
  const roles = choices(t, ROLE_LABELS);
  return (
    <>
      <PageHead title={t("Settings")} />
      <div className="grid gap-4">
        <Card title={t("Accounting controls")}>
          <CommandForm command="settings.update" submit={t("Save")} values={{ rateMaxAgeDays: String(s?.rateMaxAgeDays ?? 3), maxSettlementRateDeviation: minorToDecimal(s?.maxSettlementRateDeviationBps ?? 500), minMargin: minorToDecimal(s?.minMarginBps ?? 0) }} fields={[
            { ...f.text("rateMaxAgeDays", "Days a USD rate stays valid"), type: "number", hint: t("After this, USD posting stops until a new rate is approved.") },
            f.amount("maxSettlementRateDeviation", "Allowed difference from the approved rate, %", true, { hint: t("Payments and exchanges beyond this are refused as likely typing errors.") }),
            f.amount("minMargin", "Minimum gross margin, %", true, { hint: t("Orders below this need a sales manager.") }),
          ]} />
        </Card>
        {can("users.manage") && <Card title={t("Users")} action={<CommandDialog command="" endpoint="/api/users" label={t("New user")} submit={t("Create user")} primary fields={[f.text("name", "Name", true), { ...f.text("email", "Email", true), type: "email" }, { name: "roles", label: t("Roles"), type: "multi", options: roles }]} />}>
          <Table head={[[t("Name")], [t("Email")], [t("Roles")], [t("Status")], [""]]} rows={users.map((u) => [u.name, <span dir="ltr">{u.email}</span>, u.roles.map((r: keyof typeof ROLE_LABELS) => t(ROLE_LABELS[r])).join(", "), <Status value={u.active ? "active" : "inactive"} t={t} />, <div className="flex justify-end gap-2"><CommandDialog command="" endpoint="/api/users/password" hidden={{ uid: u.id }} label={t("Password link")} title={`${t("Password link")}: ${u.name}`} submit={t("Create a new link")} fields={[]} /><CommandDialog command="user.save" hidden={{ uid: u.id, email: u.email }} label={t("Edit")} title={u.name} submit={t("Save")} values={{ name: u.name, roles: u.roles, active: u.active }} fields={[f.text("name", "Name", true), { ...f.text("active", "Can sign in"), type: "checkbox" }, { name: "roles", label: t("Roles"), type: "multi", options: roles }]} /></div>])} />
        </Card>}
      </div>
    </>
  );
}
