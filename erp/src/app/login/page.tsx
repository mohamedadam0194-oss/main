import Image from "next/image";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { translator } from "@/lib/i18n";
import { getPrefs } from "@/lib/prefs";
import { getActor } from "@/server/session";

export default async function LoginPage() {
  if (await getActor()) redirect("/");
  const t = translator((await getPrefs()).locale);
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="w-full max-w-sm">
        <Image src="/riwaq-wordmark.png" alt="RiwaQ" width={180} height={39} priority className="mb-8 dark:brightness-0 dark:invert" />
        <h1 className="mb-6">{t("Sign in to the ERP")}</h1>
        <LoginForm url={process.env.SUPABASE_URL ?? ""} publishableKey={process.env.SUPABASE_PUBLISHABLE_KEY ?? ""} />
      </div>
    </main>
  );
}
