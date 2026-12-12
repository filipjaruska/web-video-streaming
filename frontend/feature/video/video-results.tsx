"use client";

import { useMemo, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { ErrorBanner } from "@/components/error-banner";
import { Section } from "@/components/section";
import { SectionIndex } from "@/components/section-index";
import { Skeleton } from "@/components/ui/skeleton";
import { ContentCharacteristicsCard } from "@/feature/analysis/content-characteristics-card";
import { DerivedLadderTable } from "@/feature/analysis/derived-ladder-table";
import { LadderComparisonCard } from "@/feature/analysis/ladder-comparison-card";
import { PipelineCostCard } from "@/feature/analysis/pipeline-cost-card";
import { RdScatterChart } from "@/feature/analysis/rd-scatter-chart";
import { SitiChart } from "@/feature/analysis/siti-chart";
import { TuningComparisonCard } from "@/feature/analysis/tuning-comparison-card";
import { useLabels } from "@/hooks/useFormat";
import { useScrollToHash } from "@/hooks/useScrollToHash";
import { useVideoAnalysis } from "@/hooks/useVideoAnalysis";
import { pickPreviewRung, pickSourceTarget, pickStaticTranscode } from "@/lib/analysisTargets";
import type { ResultsReport } from "@/lib/results/report";
import { splitSourceAnalysisTree } from "@/lib/analysisTree";
import { getPublicApiUrl } from "@/lib/env";
import { getHlsVariantUrl } from "@/lib/streamingLabels";
import type { VideoAnalysisResponse } from "@/lib/videoAnalysisApi";

import { PackagedVmaf } from "./packaged-vmaf";

/** The tab's sections in order; their titles are the `VideoResults.section` messages. */
const SECTION_IDS = ["content", "ladder", "tuning", "vmaf", "playback", "cost"] as const;

/** The tab's layout while its data loads: the section index, then the first section's shape. */
export function VideoResultsSkeleton() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10 xl:grid-cols-[15rem_minmax(0,1fr)]">
      <div className="hidden space-y-3 xl:block">
        {SECTION_IDS.map((id) => (
          <Skeleton key={id} className="h-5 w-32" />
        ))}
      </div>
      <div className="space-y-6">
        <Skeleton className="h-7 w-40" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-14" />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    </div>
  );
}

/** One video's results: content, ladders, tuning, cost and playback, in that order. */
export function VideoResults({
  routeId,
  poll,
  initial,
  report,
  playback,
}: {
  routeId: string;
  /** Keep refreshing: the video is still being processed. */
  poll: boolean;
  /** The analysis reduced on the server; `null` leaves it to the browser. */
  initial: VideoAnalysisResponse | null;
  /** This video's rows of the results report, reduced on the server. */
  report: ResultsReport | null;
  /** The playback tables, rendered on the server from the same report. */
  playback: ReactNode;
}) {
  const t = useTranslations("VideoResults");
  const common = useTranslations("Common");
  const labels = useLabels();
  const sections = useMemo(() => SECTION_IDS.map((id) => ({ id, title: t(`section.${id}`) })), [t]);
  const { data, error, loading, isPolling } = useVideoAnalysis(routeId, { poll, initial });
  // The sections render only once the analysis is in, after the browser has looked for the hash.
  useScrollToHash(data !== null);

  const targets = useMemo(() => data?.targets ?? [], [data]);
  const source = pickSourceTarget(targets);
  const staticRun = pickStaticTranscode(targets);
  const { sitiNode } = useMemo(
    () =>
      source
        ? splitSourceAnalysisTree(source.tree.children)
        : { mediaNodes: [], sitiNode: undefined },
    [source],
  );
  const durationSec = source?.series.siti?.timeSec?.at(-1) ?? null;
  // From the static ladder, which exists first and whose rungs never change; a derived ladder may
  // have dropped 360p, which the helper steps down from.
  const previewRung = pickPreviewRung(staticRun);
  const previewSrc = getHlsVariantUrl(
    getPublicApiUrl(),
    routeId,
    previewRung,
    staticRun?.transcodeId,
  );

  if (loading && !data) {
    return <VideoResultsSkeleton />;
  }
  if (error) {
    return <ErrorBanner message={error} />;
  }

  const series = staticRun?.series;
  const encodeGrid = series?.encodeGrid ?? [];
  const animationGrid = series?.encodeGridAnimation ?? [];
  // Default-setting samples taken while refining the pooled ladder count towards the grid's cost
  // but are not the tune, so the animation scatter leaves them out.
  const tunedSamples = animationGrid.filter((point) => point.setting !== "default");
  const achievedPoints = (kind: string) =>
    series?.ladderComparison?.ladders.find((entry) => entry.ladderKind === kind)?.points;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10 xl:grid-cols-[15rem_minmax(0,1fr)]">
      <SectionIndex sections={sections} />
      <div>
        {isPolling && <p className="mb-4 text-sm text-muted-foreground">{t("stillProcessing")}</p>}

        <Section id="content" title={t("section.content")}>
          {source ? (
            <>
              <ContentCharacteristicsCard series={source.series} durationSec={durationSec} />
              {(source.series.siti?.si.length || sitiNode) && (
                <SitiChart
                  data={source.series.siti}
                  stats={sitiNode}
                  showStats={false}
                  videoSrc={previewSrc}
                  videoLabel={`HLS ${previewRung}`}
                />
              )}
            </>
          ) : (
            <EmptyState title={t("notAnalysed")} />
          )}
        </Section>

        <Section id="ladder" title={t("section.ladder")} description={t("laddersDescription")}>
          {encodeGrid.length > 0 || series?.derivedLadder ? (
            <>
              <RdScatterChart
                encodeGrid={encodeGrid}
                derivedLadder={series?.derivedLadder}
                crossoverBps={series?.derivedLadder?.crossoverBps}
                title={t("defaultGridTitle")}
              />
              <DerivedLadderTable
                ladder={series?.derivedLadder}
                title={labels.ladderLong("dynamic")}
                achieved={achievedPoints("dynamic")}
              />
              {tunedSamples.length > 0 && (
                <RdScatterChart
                  encodeGrid={tunedSamples}
                  pooledGrid={[
                    ...encodeGrid,
                    ...animationGrid.filter((point) => point.setting === "default"),
                  ]}
                  derivedLadder={series?.animationLadder}
                  crossoverBps={series?.animationLadder?.crossoverBps}
                  title={t("animationGridTitle")}
                  note={t("animationGridNote")}
                />
              )}
              <DerivedLadderTable
                ladder={series?.animationLadder}
                title={labels.ladderLong("animation")}
                achieved={achievedPoints("animation")}
                sensitivity={series?.animationLadderSensitivity}
              />
            </>
          ) : (
            <EmptyState title={common("noGrid")}>{t("noGridBody")}</EmptyState>
          )}
          <LadderComparisonCard comparison={series?.ladderComparison} />
        </Section>

        <Section id="tuning" title={t("section.tuning")}>
          <TuningComparisonCard tuning={series?.tuningComparison} byCrf={report?.tuningByCrf[0]} />
        </Section>

        <Section id="vmaf" title={t("section.vmaf")}>
          <PackagedVmaf routeId={routeId} targets={targets} durationSec={durationSec} />
        </Section>

        <Section id="playback" title={t("section.playback")}>
          {playback ?? <EmptyState title={common("error")} />}
        </Section>

        <Section id="cost" title={t("section.cost")}>
          <PipelineCostCard
            timings={source?.series.stageTimings}
            overhead={report?.overhead[0]}
            sourceDurationSec={durationSec}
          />
        </Section>
      </div>
    </div>
  );
}
