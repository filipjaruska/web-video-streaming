"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { ExportCsvButton } from "@/components/export-csv-button";
import { Figure } from "@/components/figure";
import { MetricTile, MetricTileGrid, toneForGain, toneForSaving } from "@/components/metric-tiles";
import { DataCell, DataRow, DataTable } from "@/components/ui/data-table";
import { RICH } from "@/components/rich-text";
import { TuningByCrfChart } from "@/feature/results/results-charts";
import { useFormat } from "@/hooks/useFormat";
import { slugFilename } from "@/lib/csvExport";
import type { TuningCrfSeries } from "@/lib/results/report";
import type { TuningComparisonDocument } from "@/lib/videoAnalysisApi";

/**
 * Default x264 against `-tune animation` on this video: the paired averages, the change at each CRF,
 * and the matched samples behind them. A pair shares resolution and CRF, so only the settings differ.
 */
export function TuningComparisonCard({
  tuning,
  byCrf,
}: {
  tuning?: TuningComparisonDocument;
  /** Per-CRF means over resolutions, as on the results page. */
  byCrf?: TuningCrfSeries;
}) {
  const t = useTranslations("Tuning");
  const common = useTranslations("Common");
  const fmt = useFormat();
  const signed = fmt.table.signed;
  const pairs = React.useMemo(() => tuning?.pairs ?? [], [tuning]);

  const exportRows = React.useMemo(
    () =>
      pairs.map((pair) => [
        pair.label,
        pair.height,
        pair.crf,
        pair.baseVmaf,
        pair.tunedVmaf,
        pair.vmafDelta,
        pair.baseCambi ?? "",
        pair.tunedCambi ?? "",
        pair.baseCambi != null && pair.tunedCambi != null ? pair.tunedCambi - pair.baseCambi : "",
        pair.baseBitrateBps,
        pair.tunedBitrateBps,
      ]),
    [pairs],
  );

  if (!tuning || tuning.error || pairs.length === 0) {
    return <EmptyState title={common("notCompared")}>{tuning?.error ?? t("emptyBody")}</EmptyState>;
  }

  const perResolution = Object.entries(tuning.bdRateByResolution ?? {}).toSorted(
    ([a], [b]) => Number.parseInt(b, 10) - Number.parseInt(a, 10),
  );
  const series = byCrf && byCrf.points.length > 0 ? [byCrf] : [];

  return (
    <>
      <div className="space-y-3">
        <MetricTileGrid columns={4}>
          <MetricTile value={pairs.length} label={t("pairs")} />
          <MetricTile
            value={signed(tuning.meanVmafDelta, 3)}
            label={t("meanVmaf")}
            tone={toneForGain(tuning.meanVmafDelta)}
          />
          <MetricTile
            value={signed(tuning.meanCambiDelta, 3)}
            label={t("meanCambi")}
            tone={toneForSaving(tuning.meanCambiDelta)}
            title={t("meanCambiHint")}
          />
          <MetricTile
            value={signed(tuning.bdRatePercent)}
            unit="%"
            label={t("bdRate")}
            tone={toneForSaving(tuning.bdRatePercent)}
          />
        </MetricTileGrid>
        {perResolution.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t.rich(tuning.decimate ? "perResolutionDecimate" : "perResolution", {
              values: perResolution
                .map(([label, value]) => `${label} ${signed(value)}`)
                .join(" · "),
              tune: tuning.tune ?? "",
              ...RICH,
            })}
          </p>
        )}
      </div>

      {series.length > 0 && (
        <div className="grid gap-8 lg:grid-cols-2">
          <Figure title={t("vmafByCrf")} note={t("vmafByCrfNote")}>
            <TuningByCrfChart series={series} metric="vmafDelta" />
          </Figure>
          <Figure title={t("cambiByCrf")} note={t("cambiByCrfNote")}>
            <TuningByCrfChart series={series} metric="cambiDelta" />
          </Figure>
        </div>
      )}

      <details className="group">
        <summary className="cursor-pointer text-sm font-medium select-none">
          {t("samples", { count: pairs.length })}
        </summary>
        <div className="mt-4">
          <Figure
            title={t("samplesTitle")}
            actions={
              <ExportCsvButton
                filename={slugFilename(["tuning", tuning.tune ?? "animation"])}
                headers={[
                  "rung",
                  "height",
                  "crf",
                  "base_vmaf",
                  "tuned_vmaf",
                  "vmaf_delta",
                  "base_cambi",
                  "tuned_cambi",
                  "cambi_delta",
                  "base_bitrate_bps",
                  "tuned_bitrate_bps",
                ]}
                rows={exportRows}
              />
            }
          >
            <DataTable
              headers={[
                common("rung"),
                "CRF",
                t("defaultVmaf"),
                t("tunedVmaf"),
                "ΔVMAF",
                "ΔCAMBI",
                t("defaultBitrate"),
                t("tunedBitrate"),
              ]}
            >
              {pairs.map((pair) => (
                <DataRow key={`${pair.label}-${pair.crf}`}>
                  <DataCell>{pair.label}</DataCell>
                  <DataCell>{pair.crf}</DataCell>
                  <DataCell numeric>{fmt.number(pair.baseVmaf)}</DataCell>
                  <DataCell numeric>{fmt.number(pair.tunedVmaf)}</DataCell>
                  <DataCell numeric>{signed(pair.vmafDelta)}</DataCell>
                  <DataCell numeric>
                    {pair.baseCambi != null && pair.tunedCambi != null
                      ? signed(pair.tunedCambi - pair.baseCambi)
                      : "—"}
                  </DataCell>
                  <DataCell numeric>{fmt.bitrate(pair.baseBitrateBps)}</DataCell>
                  <DataCell numeric last>
                    {fmt.bitrate(pair.tunedBitrateBps)}
                  </DataCell>
                </DataRow>
              ))}
            </DataTable>
          </Figure>
        </div>
      </details>
    </>
  );
}
