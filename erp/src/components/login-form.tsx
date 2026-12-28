"use client";
import { initializeApp, getApps } from "firebase/app";
import { browserSessionPersistence, connectAuthEmulator, getAuth, setPersistence, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { useState } from "react";
import { translateError } from "@/lib/i18n";
import { useLocale, useT } from "./i18n";

function client() {
  const existing = getApps()[0];
  if (existing) return getAuth(existing);
  const auth = getAuth(initializeApp({ apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY, authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID }));
  if (process.env.NEXT_PUBLIC_AUTH_EMULATOR_URL) connectAuthEmulator(auth, process.env.NEXT_PUBLIC_AUTH_EMULATOR_URL, { disableWarnings: true });
  return auth;
}

export function LoginForm() {
  const t = useT();
  const locale = useLocale();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const auth = client();
      await setPersistence(auth, browserSessionPersistence);
      const cred = await signInWithEmailAndPassword(auth, String(f.get("email")), String(f.get("password")));
      const r = await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken: await cred.user.getIdToken() }) });
      await signOut(auth); // the server session cookie is what counts from here
      if (r.ok) return void (location.href = "/");
      setError(translateError(locale, await r.json()));
    } catch (x) {
      const code = (x as { code?: string }).code ?? "";
      setError(/invalid-credential|user-not-found|wrong-password|invalid-email/.test(code) ? t("Wrong email or password") : t("Sign-in is unavailable. Try again shortly."));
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
