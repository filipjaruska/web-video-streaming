import { getTranslations } from "next-intl/server";

import { ErrorBanner } from "@/components/error-banner";
import { VideoStreamingClient } from "@/components/video-streaming-client";
import { SavedRunsSummary } from "@/feature/video/saved-runs-summary";
import { loadVideoBenchmarks, perRequest } from "@/lib/serverCache";
import type { VideoBenchmarksResponse } from "@/lib/videoBenchmarksApi";

type BenchmarkPageProps = {
  params: Promise<{ video: string }>;
};

export default async function BenchmarkPage({ params }: BenchmarkPageProps) {
  const { video } = await params;
  const t = await getTranslations("SavedRuns");

  let saved: VideoBenchmarksResponse | null = null;
  let error: string | null = null;
  try {
    saved = await loadVideoBenchmarks(video);
  } catch (err) {
    error = await perRequest(err instanceof Error ? err.message : t("loadFailed"));
  }

  return (
    <div className="space-y-12">
      <VideoStreamingClient routeId={video} mode="benchmark" />
      <section className="border-t pt-8">
        {error && <ErrorBanner title={t("unavailable")} message={error} />}
        {saved && <SavedRunsSummary routeId={video} runs={saved.runs} />}
      </section>
    </div>
  );
}
