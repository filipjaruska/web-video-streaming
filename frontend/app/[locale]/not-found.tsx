import { useTranslations } from "next-intl";

import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

export default function NotFound() {
  const t = useTranslations("NotFound");

  return (
    <PageShell title={t("title")} description={t("description")}>
      <div className="flex gap-2">
        <Button asChild>
          <Link href="/">{t("allVideos")}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/results">{t("results")}</Link>
        </Button>
      </div>
    </PageShell>
  );
}
