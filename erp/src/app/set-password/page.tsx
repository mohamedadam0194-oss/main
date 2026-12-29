import Image from "next/image";
import { PasswordForm } from "@/components/password-form";
import { translator } from "@/lib/i18n";
import { getPrefs } from "@/lib/prefs";
import { MIN_PASSWORD } from "@/server/auth";

export default async function SetPasswordPage() {
  const t = translator((await getPrefs()).locale);
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="w-full max-w-sm">
        <Image src="/riwaq-wordmark.png" alt="RiwaQ" width={180} height={39} priority className="mb-8 dark:brightness-0 dark:invert" />
        <h1 className="mb-6">{t("Choose your password")}</h1>
        <PasswordForm minLength={MIN_PASSWORD} />
      </div>
    </main>
  );
}
