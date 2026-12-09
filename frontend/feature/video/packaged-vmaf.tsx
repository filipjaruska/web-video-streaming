"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VmafChart } from "@/feature/analysis/vmaf-chart";
import { useFormat, useLabels } from "@/hooks/useFormat";
import {
  collectVmafEntries,
  pickPackagedWithVmaf,
  type FormatKey,
  type VmafEntry,
} from "@/lib/analysisTargets";
import { getVmafFrames } from "@/lib/results/vmafFramesAction";
import type { AnalysisTarget, VmafSeriesData } from "@/lib/videoAnalysisApi";

/**
 * The rung's per-frame series. The server-rendered analysis carries only the summaries, so the
 * scores of the charted rung are loaded on their own, once per rung.
 */
function useFrameSeries(
  routeId: string,
  targetId: string | undefined,
  entry: VmafEntry | undefined,
): VmafSeriesData | undefined {
  const [loaded, setLoaded] = useState<Record<string, VmafSeriesData>>({});
  const requested = useRef(new Set<string>());
  const key = targetId && entry ? `${targetId}/${entry.format}/${entry.label}` : null;
  const missing = !!entry && entry.data.scores.length === 0;

  useEffect(() => {
    if (!key || !targetId || !entry || !missing || requested.current.has(key)) {
      return;
    }
    requested.current.add(key);
    const keep = (frames: Partial<VmafSeriesData> | null) =>
      setLoaded((previous) => ({ ...previous, [key]: { ...entry.data, ...frames } }));
    // Failing leaves the summary without a series, which the chart shows as such.
    getVmafFrames(routeId, targetId, entry.format, entry.label).then(keep, () => keep(null));
  }, [routeId, targetId, entry, key, missing]);

  if (!entry) {
    return undefined;
  }
  return missing && key ? loaded[key] : entry.data;
}

/** Measured quality of every packaged rung, per ladder and format, with the per-frame series. */
export function PackagedVmaf({
  routeId,
  targets,
  durationSec,
}: {
  routeId: string;
  targets: AnalysisTarget[];
  durationSec?: number | null;
}) {
  const t = useTranslations("PackagedVmaf");
  const common = useTranslations("Common");
  const fmt = useFormat();
  const labels = useLabels();
  const packaged = pickPackagedWithVmaf(targets);
  const [ladderId, setLadderId] = useState<string | null>(null);
  const [format, setFormat] = useState<FormatKey | null>(null);
  const [rung, setRung] = useState<string | null>(null);

  const ladder = packaged.find((target) => target.id === ladderId) ?? packaged[0];
  const entries = collectVmafEntries(ladder?.series.vmafByFormat);
  const formats = Array.from(new Set(entries.map((entry) => entry.format)));
  const activeFormat = format && formats.includes(format) ? format : (formats[0] ?? "hls");
  const rungs = entries.filter((entry) => entry.format === activeFormat);
  const activeRung = rungs.find((entry) => entry.label === rung) ?? rungs[0];
  const frames = useFrameSeries(routeId, ladder?.id, activeRung);

  if (!ladder || entries.length === 0) {
    return <EmptyState title={t("emptyTitle")}>{t("emptyBody")}</EmptyState>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        {packaged.length > 1 && (
          <ToggleGroup
            type="single"
            value={ladder.id}
            onValueChange={(value) => value && setLadderId(value)}
          >
            {packaged.map((target) => (
              <ToggleGroupItem key={target.id} value={target.id}>
                {labels.ladder(target.ladderKind)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        {formats.length > 1 && (
          <ToggleGroup
            type="single"
            value={activeFormat}
            onValueChange={(value) => value && setFormat(value as FormatKey)}
          >
            {formats.map((item) => (
              <ToggleGroupItem key={item} value={item}>
                {item.toUpperCase()}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>

      <DataTable
        head={
          <tr className="border-b border-foreground/20">
            <DataHead>{common("rung")}</DataHead>
            {[
              common("bitrate"),
              t("meanVmaf"),
              common("harmonicVmaf"),
              t("minVmaf"),
              t("negHarmonic"),
              "CAMBI",
            ].map((header) => (
              <DataHead key={header} numeric>
                {header}
              </DataHead>
            ))}
          </tr>
        }
      >
        {rungs.map((entry) => {
          const summary = entry.data.summary;
          return (
            <DataRow key={entry.label}>
              <DataCell>{entry.label}</DataCell>
              <DataCell numeric>{fmt.bitrate(summary.bitrateBps)}</DataCell>
              <DataCell numeric>{fmt.number(summary.mean)}</DataCell>
              <DataCell numeric>{fmt.number(summary.harmonicMean)}</DataCell>
              <DataCell numeric>{fmt.number(summary.min)}</DataCell>
              <DataCell numeric>
                {fmt.number(entry.data.summaryByModel?.neg?.harmonicMean)}
              </DataCell>
              <DataCell numeric last>
                {fmt.number(summary.cambi)}
              </DataCell>
            </DataRow>
          );
        })}
      </DataTable>

      {activeRung && (
        <div className="space-y-3">
          <ToggleGroup
            type="single"
            value={activeRung.label}
            onValueChange={(value) => value && setRung(value)}
            aria-label={common("rung")}
          >
            {rungs.map((entry) => (
              <ToggleGroupItem key={entry.label} value={entry.label}>
                {entry.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {frames ? (
            <VmafChart
              data={frames}
              label={activeRung.label}
              format={activeFormat}
              durationSec={durationSec}
            />
          ) : (
            <Skeleton className="h-80 w-full" />
          )}
        </div>
      )}
    </div>
  );
}
