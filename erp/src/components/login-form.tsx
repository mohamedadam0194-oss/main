"use client";
import { useState } from "react";
import { translateError } from "@/lib/i18n";
import { useLocale, useT } from "./i18n";

/** The password goes from the browser straight to Supabase Auth; our server only sees the resulting token. */
export function LoginForm({ url, publishableKey }: { url: string; publishableKey: string }) {
  const t = useT();
  const locale = useLocale();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = (to: string, body: object, headers = {}) => fetch(to, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const signIn = await send(`${url}/auth/v1/token?grant_type=password`, { email: f.get("email"), password: f.get("password") }, { apikey: publishableKey });
      if (signIn.ok) {
        const r = await send("/api/session", { accessToken: (await signIn.json()).access_token });
        if (r.ok) return void (location.href = "/");
        setError(translateError(locale, await r.json()));
      } else if (signIn.status === 429) setError(t("Too many attempts. Wait a few minutes and try again."));
      else setError(signIn.status === 400 ? t("Wrong email or password") : t("Sign-in is unavailable. Try again shortly."));
    } catch {
      setError(t("Sign-in is unavailable. Try again shortly."));
    }
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="grid gap-4">
      <label className="grid gap-1 font-medium">{t("Email")}<input name="email" type="email" required autoComplete="username" dir="ltr" className="field font-normal" /></label>
      <label className="grid gap-1 font-medium">{t("Password")}<input name="password" type="password" required autoComplete="current-password" dir="ltr" className="field font-normal" /></label>
      {error && <p role="alert" className="text-bad">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>{busy ? t("Signing in…") : t("Sign in")}</button>
    </form>
  );
}
