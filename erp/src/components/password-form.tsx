"use client";
import { useState } from "react";
import { translateError } from "@/lib/i18n";
import { post } from "@/lib/post";
import { useLocale, useT } from "./i18n";

export function PasswordForm({ minLength }: { minLength: number }) {
  const t = useT();
  const locale = useLocale();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("repeat")) return setError(t("The two passwords are different"));
    setBusy(true);
    const r = await post("/api/password", { token: location.hash.slice(1), password: f.get("password") }, "");
    if (r.ok) return void location.replace("/login");
    setError(translateError(locale, r.error));
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="grid gap-4">
      <label className="grid gap-1 font-medium">{t("New password")}<input name="password" type="password" required minLength={minLength} autoComplete="new-password" dir="ltr" className="field font-normal" /></label>
      <label className="grid gap-1 font-medium">{t("Repeat the password")}<input name="repeat" type="password" required autoComplete="new-password" dir="ltr" className="field font-normal" /></label>
      <p className="text-muted">{t("Use at least {n} characters.", { n: minLength })}</p>
      {error && <p role="alert" className="text-bad">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>{t("Save password")}</button>
    </form>
  );
}
