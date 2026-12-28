"use client";
import { useT } from "@/components/i18n";
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  const t = useT();
  return <div role="alert"><h1>{t("This page could not be loaded")}</h1><p className="my-3 text-muted">{t("No data was changed. Try again, and check the system connection if it continues.")}</p><button className="btn btn-primary" onClick={reset}>{t("Try again")}</button></div>;
}
