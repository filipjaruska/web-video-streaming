import { useTranslations } from "next-intl";

import { PageShell } from "@/components/page-shell";
import { VideoListSkeleton } from "@/components/video-list-skeleton";

export default function Loading() {
  const t = useTranslations("Home");
  return (
    <PageShell title={t("title")} description={t("description")}>
      <VideoListSkeleton />
    </PageShell>
  );
}
