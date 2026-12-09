import { getTranslations } from "next-intl/server";

import { ErrorBanner } from "@/components/error-banner";
import { errorText } from "@/lib/errorText";
import { Section } from "@/components/section";
import { SectionIndex } from "@/components/section-index";
import { SavedBenchmarks } from "@/feature/video/saved-benchmarks";
import { VideoRaw } from "@/feature/video/video-raw";
import { loadVideoBenchmarks, perRequest } from "@/lib/serverCache";
import type { VideoBenchmarksResponse } from "@/lib/videoBenchmarksApi";
import { isProcessing } from "@/lib/videoLookup";

type VideoRawPageProps = {
  params: Promise<{ video: string }>;
};

export default async function VideoRawPage({ params }: VideoRawPageProps) {
  const { video } = await params;
  const t = await getTranslations("RawData");
  const common = await getTranslations("Common");
  const sections = [
    { id: "source", title: t("source") },
    { id: "packaging", title: t("packaging") },
    { id: "benchmarks", title: common("benchmark") },
  ];

  let saved: VideoBenchmarksResponse | null = null;
  let error: string | null = null;
  try {
    saved = await loadVideoBenchmarks(video);
  } catch (err) {
    error = await perRequest(errorText(err));
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10 xl:grid-cols-[15rem_minmax(0,1fr)]">
      <SectionIndex sections={sections} />
      <div>
        <VideoRaw routeId={video} poll={await isProcessing(video)} />
        <Section id="benchmarks" title={common("benchmark")}>
          {error && <ErrorBanner message={error} />}
          {saved && <SavedBenchmarks aggregates={saved.aggregates} runs={saved.runs} />}
        </Section>
      </div>
    </div>
  );
}
