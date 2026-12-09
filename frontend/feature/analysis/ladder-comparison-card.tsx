"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  CartesianGrid,
  Legend,
  ReferenceArea,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
  ZAxis,
  type TooltipContentProps,
} from "recharts";

import { ChartTooltipBox } from "@/components/chart-tooltip-box";
import { EmptyState } from "@/components/empty-state";
import { ExportCsvButton } from "@/components/export-csv-button";
import { Figure } from "@/components/figure";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { ladderColor } from "@/lib/analysisFormat";
import { logDomain, logTicks } from "@/lib/chartScale";
import { slugFilename } from "@/lib/csvExport";
import type { LadderComparisonDocument, LadderComparisonPoint } from "@/lib/videoAnalysisApi";

/**
 * Curve points for one ladder, ordered for a joined line. The backend builds them from a
 * dictionary of renditions and does not sort, so as-is they would zigzag.
 */
function toCurve(points: LadderComparisonPoint[]) {
  return points
    .toSorted((a, b) => a.bitrateBps - b.bitrateBps)
    .map((point) => ({
      mbps: point.bitrateBps / 1_000_000,
      vmaf: point.vmafHarmonicMean,
      label: point.label,
      cambi: point.cambi,
    }));
}

/** Rendered by Recharts as an element, so it is a component of its own and may use hooks. */
function RungTooltip({ active, payload }: Partial<TooltipContentProps>) {
  const fmt = useFormat();
  const point = payload?.[0]?.payload as ReturnType<typeof toCurve>[number] | undefined;
  if (!active || !point) {
    return null;
  }
  return (
    <ChartTooltipBox title={`${payload?.[0]?.name ?? ""} · ${point.label}`}>
      <div>
        {fmt.toFixed(point.mbps, 2)} Mb/s · VMAF {fmt.number(point.vmaf)}
      </div>
      {point.cambi != null && <div>CAMBI {fmt.number(point.cambi)}</div>}
    </ChartTooltipBox>
  );
}

/** The derived ladders against the static one: BD-rate and BD-VMAF first, then the curves. */
export function LadderComparisonCard({ comparison }: { comparison?: LadderComparisonDocument }) {
  const t = useTranslations("LadderComparison");
  const common = useTranslations("Common");
  const fmt = useFormat();
  const labels = useLabels();
  const curves = React.useMemo(
    () => [
      { kind: "static", data: toCurve(comparison?.staticPoints ?? []) },
      ...(comparison?.ladders ?? [])
        .filter((entry) => entry.points?.length)
        .map((entry) => ({ kind: entry.ladderKind, data: toCurve(entry.points) })),
    ],
    [comparison],
  );

  const exportRows = React.useMemo(
    () =>
      [
        { kind: "static", points: comparison?.staticPoints ?? [] },
        ...(comparison?.ladders ?? []).map((entry) => ({
          kind: entry.ladderKind,
          points: entry.points ?? [],
        })),
      ].flatMap(({ kind, points }) =>
        points.map((point) => [
          kind,
          point.label,
          point.bitrateBps,
          point.vmafHarmonicMean,
          point.vmafMean,
          point.cambi ?? "",
        ]),
      ),
    [comparison],
  );

  if (!comparison || comparison.ladders.length === 0) {
    return <EmptyState title={common("notCompared")}>{t("emptyBody")}</EmptyState>;
  }

  // The band BD-rate was integrated over. All entries share the static baseline, so the first one
  // that reports a band stands for all of them.
  const banded = comparison.ladders.find((entry) => !entry.error);
  const vmafs = curves.flatMap((curve) => curve.data.map((point) => point.vmaf));
  const xDomain = logDomain(curves.flatMap((curve) => curve.data.map((point) => point.mbps)));
  const yMin = vmafs.length ? Math.max(0, Math.floor((Math.min(...vmafs) - 5) / 10) * 10) : 0;
  const config: ChartConfig = Object.fromEntries(
    curves.map((curve) => [
      curve.kind,
      { label: labels.ladder(curve.kind), color: ladderColor(curve.kind) },
    ]),
  );

  return (
    <>
      <Figure title={common("derivedAgainstStatic")} note={t("note")}>
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("ladder")}</DataHead>
              <DataHead numeric>BD-rate (%)</DataHead>
              <DataHead numeric>{t("vmafRange")}</DataHead>
              <DataHead numeric>{t("bdRateHigh")}</DataHead>
              <DataHead numeric>BD-VMAF</DataHead>
              <DataHead numeric>{t("bitrateAtEqual")}</DataHead>
              <DataHead numeric>{t("vmafAtEqual")}</DataHead>
            </tr>
          }
        >
          {comparison.ladders.map((entry) => (
            <DataRow key={entry.ladderKind}>
              <DataCell mono={false} className="font-medium whitespace-nowrap">
                {labels.ladder(entry.ladderKind)}
              </DataCell>
              {entry.error ? (
                <DataCell colSpan={6} mono={false} className="text-muted-foreground">
                  {entry.error}
                </DataCell>
              ) : (
                <>
                  <DataCell numeric>{fmt.table.signed(entry.bdRatePercent)}</DataCell>
                  <DataCell numeric>
                    {fmt.toFixed(entry.overlapLowVmaf, 1)}–{fmt.toFixed(entry.overlapHighVmaf, 1)}
                  </DataCell>
                  <DataCell numeric>{fmt.table.signed(entry.bdRateHighBandPercent)}</DataCell>
                  <DataCell numeric>{fmt.table.signed(entry.bdVmaf)}</DataCell>
                  <DataCell numeric>{fmt.table.signed(entry.bitrateSavingPercent)}</DataCell>
                  <DataCell numeric>{fmt.table.signed(entry.vmafGainAtEqualBitrate)}</DataCell>
                </>
              )}
            </DataRow>
          ))}
        </DataTable>
      </Figure>

      {curves.length > 1 && curves[0].data.length > 0 && (
        <Figure
          title={t("curvesTitle")}
          note={t("curvesNote")}
          actions={
            <ExportCsvButton
              filename={slugFilename(["ladder-comparison"])}
              headers={[
                "ladder",
                "rung",
                "bitrate_bps",
                "vmaf_harmonic_mean",
                "vmaf_mean",
                "cambi",
              ]}
              rows={exportRows}
            />
          }
        >
          <ChartContainer config={config} className="aspect-auto h-80 w-full">
            <ScatterChart margin={{ top: 8, right: 16, bottom: 20, left: 4 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis
                type="number"
                dataKey="mbps"
                name={common("bitrate")}
                scale="log"
                domain={xDomain}
                ticks={logTicks(xDomain)}
                allowDataOverflow
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                fontSize={12}
                tickFormatter={(value: number) => fmt.mbpsTick(value)}
                label={{
                  value: common("logScale"),
                  position: "insideBottom",
                  offset: -12,
                  fontSize: 12,
                }}
              />
              <YAxis
                type="number"
                dataKey="vmaf"
                name={common("harmonicVmaf")}
                domain={[yMin, 100]}
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                fontSize={12}
                width={36}
              />
              <ZAxis range={[48, 48]} />
              {banded && (
                <ReferenceArea
                  y1={banded.overlapLowVmaf}
                  y2={banded.overlapHighVmaf}
                  fill="var(--muted)"
                  fillOpacity={0.5}
                  stroke="none"
                />
              )}
              <ChartTooltip cursor={false} content={<RungTooltip />} />
              <Legend
                verticalAlign="top"
                height={28}
                iconType="circle"
                wrapperStyle={{ fontSize: 12 }}
              />
              {curves.map((curve) => (
                <Scatter
                  key={curve.kind}
                  name={labels.ladder(curve.kind)}
                  data={curve.data}
                  fill={ladderColor(curve.kind)}
                  line={{ stroke: ladderColor(curve.kind), strokeWidth: 1.5 }}
                  lineType="joint"
                  isAnimationActive={false}
                />
              ))}
            </ScatterChart>
          </ChartContainer>
        </Figure>
      )}
    </>
  );
}
