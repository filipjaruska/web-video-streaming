"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { ExportCsvButton } from "@/components/export-csv-button";
import { Figure } from "@/components/figure";
import { MetricTile, MetricTileGrid } from "@/components/metric-tiles";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { slugFilename } from "@/lib/csvExport";
import type { Format } from "@/lib/localeFormat";
import { PIPELINE_PHASES } from "@/lib/pipelineSteps";
import type { OverheadRow } from "@/lib/results/report";
import type { StageTiming } from "@/lib/videoAnalysisApi";

function formatDuration(ms: number, fmt: Format): string {
  const seconds = ms / 1000;
  if (seconds < 90) {
    return `${fmt.toFixed(seconds, 1)} s`;
  }
  // Rounded before splitting, so 119.6 s reads "2 min 00 s" rather than "1 min 60 s".
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)} min ${(whole % 60).toString().padStart(2, "0")} s`;
}

/**
 * Where the processing time went: the multiples of the main phases, then every step. Multiples are of
 * encoding and packaging the static ladder, the cost of a fixed ladder.
 */
export function PipelineCostCard({
  timings,
  overhead,
  sourceDurationSec,
}: {
  timings?: Record<string, StageTiming>;
  overhead?: OverheadRow;
  sourceDurationSec?: number | null;
}) {
  const t = useTranslations("PipelineCost");
  const common = useTranslations("Common");
  const tp = useTranslations("Pipeline");
  const labels = useLabels();
  const fmt = useFormat();
  const base = (timings?.StaticEncode?.durationMs ?? 0) + (timings?.StaticPackage?.durationMs ?? 0);

  const rows = React.useMemo(
    () =>
      PIPELINE_PHASES.flatMap((phase) =>
        phase.steps.flatMap((step) => {
          const timing = timings?.[step.key];
          return timing ? [{ phase: phase.id, key: step.key, name: step.name, timing }] : [];
        }),
      ),
    [timings],
  );

  if (!timings || rows.length === 0) {
    return <EmptyState title={t("emptyTitle")}>{t("emptyBody")}</EmptyState>;
  }

  const totalMs = rows.reduce((sum, row) => sum + row.timing.durationMs, 0);

  return (
    <>
      <MetricTileGrid columns={5}>
        <MetricTile
          value={fmt.table.multiple(overhead?.defaultGrid)}
          label={common("defaultGrid")}
        />
        <MetricTile value={fmt.table.multiple(overhead?.tunedGrid)} label={common("tunedGrid")} />
        <MetricTile
          value={fmt.table.multiple(overhead?.ladderEncode)}
          label={common("ladderEncode")}
          title={t("ladderEncodeHint")}
        />
        <MetricTile
          value={fmt.table.multiple(overhead?.productionPath)}
          label={common("productionPath")}
          title={t("productionPathHint")}
        />
        <MetricTile
          value={sourceDurationSec ? `${(totalMs / 1000 / sourceDurationSec).toFixed(0)}×` : "—"}
          label={t("allSteps")}
        />
      </MetricTileGrid>

      <Figure
        title={t("title")}
        note={t("note", { base: formatDuration(base, fmt) })}
        actions={
          <ExportCsvButton
            filename={slugFilename(["pipeline-steps"])}
            headers={["phase", "step", "duration_ms", "count", "frames"]}
            rows={rows.map((row) => [
              row.phase,
              row.key,
              row.timing.durationMs,
              row.timing.count ?? "",
              row.timing.frames ?? "",
            ])}
          />
        }
      >
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{t("phase")}</DataHead>
              <DataHead>{t("step")}</DataHead>
              <DataHead numeric>{t("duration")}</DataHead>
              <DataHead numeric>{t("timesStatic")}</DataHead>
              <DataHead numeric>{t("count")}</DataHead>
            </tr>
          }
        >
          {rows.map((row, index) => (
            <DataRow key={row.key}>
              <DataCell mono={false} className="font-medium whitespace-nowrap">
                {index === 0 || rows[index - 1].phase !== row.phase
                  ? row.phase === "static" || row.phase === "dynamic" || row.phase === "animation"
                    ? labels.ladderLong(row.phase)
                    : tp(`phase.${row.phase}`)
                  : ""}
              </DataCell>
              <DataCell mono={false}>{tp(`step.${row.name}`)}</DataCell>
              <DataCell numeric>{formatDuration(row.timing.durationMs, fmt)}</DataCell>
              <DataCell numeric>
                {base > 0 ? fmt.table.multiple(row.timing.durationMs / base) : "—"}
              </DataCell>
              <DataCell numeric last>
                {row.timing.count ?? ""}
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    </>
  );
}
