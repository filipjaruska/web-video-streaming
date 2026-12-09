"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { ErrorBanner } from "@/components/error-banner";
import { Section } from "@/components/section";
import { Skeleton } from "@/components/ui/skeleton";
import { AnalysisTree } from "@/feature/analysis/analysis-tree";
import { TranscodeAnalysisCard } from "@/feature/analysis/transcode-analysis-card";
import { useScrollToHash } from "@/hooks/useScrollToHash";
import { useVideoAnalysis } from "@/hooks/useVideoAnalysis";
import { pickPreviewRung, pickSourceTarget, pickTranscodeTargets } from "@/lib/analysisTargets";
import { splitSourceAnalysisTree } from "@/lib/analysisTree";
import { getPublicApiUrl } from "@/lib/env";
import { getHlsVariantUrl } from "@/lib/streamingLabels";

/** Probe metadata of the source and every packaging run, as the backend recorded it. */
export function VideoRaw({ routeId, poll }: { routeId: string; poll: boolean }) {
  const t = useTranslations("RawData");
  const { data, error, loading } = useVideoAnalysis(routeId, { poll });
  // The sections render only once the analysis is in, after the browser has looked for the hash.
  useScrollToHash(data !== null);
  const targets = useMemo(() => data?.targets ?? [], [data]);
  const source = pickSourceTarget(targets);
  const transcodes = pickTranscodeTargets(targets);
  const { mediaNodes } = useMemo(
    () =>
      source
        ? splitSourceAnalysisTree(source.tree.children)
        : { mediaNodes: [], sitiNode: undefined },
    [source],
  );

  if (loading && !data) {
    return <Skeleton className="h-72 w-full" />;
  }
  if (error) {
    return <ErrorBanner title={t("unavailable")} message={error} />;
  }

  return (
    <div>
      <Section id="source" title={t("source")} description={t("sourceDescription")}>
        {source ? <AnalysisTree nodes={mediaNodes} /> : <EmptyState title={t("notProbed")} />}
      </Section>
      <Section id="packaging" title={t("packaging")}>
        {transcodes.length === 0 ? (
          <EmptyState title={t("nothingPackaged")} />
        ) : (
          transcodes.map((target, index) => (
            <TranscodeAnalysisCard
              key={target.id}
              target={target}
              transcodeNumber={index + 1}
              previewRung={pickPreviewRung(target)}
              videoSrc={getHlsVariantUrl(
                getPublicApiUrl(),
                routeId,
                pickPreviewRung(target),
                target.transcodeId,
              )}
            />
          ))
        )}
      </Section>
    </div>
  );
}
