"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { MetricTile, MetricTileGrid } from "@/components/metric-tiles";
import { useFormat } from "@/hooks/useFormat";
import { populationStdDev } from "@/lib/results/report";
import type { AnalysisSeriesDocument } from "@/lib/videoAnalysisApi";

/** TI below which a frame counts as a repeat. Mirrors `SitiAnalyzer.DuplicateTiThreshold`. */
const DUPLICATE_TI_THRESHOLD = 2;

function mean(values: number[] | undefined): number | null {
  if (!values || values.length === 0) {
    return null;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** The video's content row: SI and TI with their spread, repeats and source banding. */
export function ContentCharacteristicsCard({
  series,
  durationSec,
}: {
  series?: AnalysisSeriesDocument;
  durationSec?: number | null;
}) {
  const t = useTranslations("Content");
  const common = useTranslations("Common");
  const fmt = useFormat();
  const siti = series?.siti;
  const figures = React.useMemo(
    () => ({
      siMean: mean(siti?.si),
      siSd: siti?.si?.length ? populationStdDev(siti.si) : null,
      tiMean: mean(siti?.ti),
      tiSd: siti?.ti?.length ? populationStdDev(siti.ti) : null,
    }),
    [siti],
  );

  const frames = siti?.si?.length ?? 0;
  const duplicateShare = series?.duplicateFrameShare;
  const sourceCambi = series?.sourceCambi;

  return (
    <div className="space-y-3">
      <MetricTileGrid columns={3} className="lg:grid-cols-6">
        <MetricTile
          value={fmt.number(figures.siMean)}
          label={common("meanSi")}
          title={t("meanSiHint")}
        />
        <MetricTile value={fmt.number(figures.siSd)} label={common("siSd")} />
        <MetricTile
          value={fmt.number(figures.tiMean)}
          label={common("meanTi")}
          title={t("meanTiHint")}
        />
        <MetricTile value={fmt.number(figures.tiSd)} label={common("tiSd")} />
        <MetricTile
          value={duplicateShare != null ? fmt.percent(duplicateShare) : "—"}
          label={common("duplicates")}
          title={t("duplicatesHint", { threshold: DUPLICATE_TI_THRESHOLD })}
        />
        <MetricTile
          value={fmt.table.small(sourceCambi)}
          label={common("sourceCambi")}
          title={
            series?.sourceCambiMax != null
              ? t("sourceCambiWorst", { worst: fmt.table.small(series.sourceCambiMax) })
              : t("sourceCambiHint")
          }
        />
      </MetricTileGrid>
      <p className="text-xs text-muted-foreground">
        {durationSec != null
          ? t("measuredOver", { frames, duration: fmt.toFixed(durationSec, 1) })
          : t("measured", { frames })}
      </p>
    </div>
  );
}
