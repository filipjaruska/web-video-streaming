import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { UploadSessionPage } from "@/components/upload-session-page";
import { getApiUrl } from "@/lib/env";
import { getUploadSession } from "@/lib/videoApi";

type UploadPageProps = {
  params: Promise<{ uuid: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("UploadPage");
  return { title: t("eyebrow"), description: t("metaDescription") };
}

export default async function UploadPage({ params }: UploadPageProps) {
  const { uuid } = await params;
  const session = await getUploadSession(getApiUrl(), uuid).catch(() => notFound());

  // The page renders its own header: the title and description follow the form as it is edited.
  return <UploadSessionPage initialSession={session} />;
}
