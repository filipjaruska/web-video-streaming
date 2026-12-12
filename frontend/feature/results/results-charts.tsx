"use client";

import { useTranslations } from "next-intl";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
  ZAxis,
  type TooltipContentProps,
} from "recharts";

import { ChartTooltipBox } from "@/components/chart-tooltip-box";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { ladderColor } from "@/lib/analysisFormat";
import { niceTicks } from "@/lib/chartScale";
import type {
  ContentRow,
  SavingPoint,
  SteadyStatePoint,
  TuningCrfSeries,
} from "@/lib/results/report";

/** The colour of a video, by its position in the (title-ordered) list, the same in every graph. */
export function videoColor(index: number): string {
  return `var(--chart-${(index % 6) + 1})`;
}

const AXIS = { tickLine: false, axisLine: false, tickMargin: 8, fontSize: 12 } as const;

/** Where a point's name goes: beside it on one side, and nudged up or down off a neighbour's. */
interface LabelPlacement {
  side: "left" | "right";
  dy: number;
}

/**
 * Places the names of a few scattered points. A name goes on the side with room, away from the
 * plot's right edge, and two names on the same side whose points are close in height are pushed
 * apart vertically, so no name runs over another.
 */
function placeLabels(
  points: Array<{ x: number; y: number }>,
  xMax: number,
  yRange: number,
): LabelPlacement[] {
  const placements: LabelPlacement[] = points.map((point) => ({
    side: point.x > xMax * 0.6 ? "left" : "right",
    dy: 0,
  }));
  points.forEach((point, index) => {
    points.forEach((other, otherIndex) => {
      const close =
        otherIndex !== index &&
        placements[otherIndex].side === placements[index].side &&
        Math.abs(other.x - point.x) < xMax * 0.35 &&
        Math.abs(other.y - point.y) < yRange * 0.08;
      if (close) {
        placements[index].dy = point.y >= other.y ? -7 : 9;
      }
    });
  });
  return placements;
}

/**
 * A point's name as one line of text, never wrapped. Recharts' own label wraps to the width of
 * the dot it belongs to, which breaks a title over three or four lines.
 */
function pointLabel(placement: LabelPlacement) {
  return function PointLabel(props: {
    x?: number | string;
    y?: number | string;
    width?: number | string;
    height?: number | string;
    value?: unknown;
  }) {
    const x = Number(props.x ?? 0) + Number(props.width ?? 0) / 2;
    const y = Number(props.y ?? 0) + Number(props.height ?? 0) / 2;
    const left = placement.side === "left";
    return (
      <text
        x={left ? x - 9 : x + 9}
        y={y + placement.dy}
        dy={4}
        textAnchor={left ? "end" : "start"}
        fontSize={11}
        fill="var(--foreground)"
      >
        {typeof props.value === "string" || typeof props.value === "number" ? props.value : ""}
      </text>
    );
  };
}

// Tooltips are mounted by Recharts as components of their own, so they may use hooks.
function NamedPointTooltip({ active, payload }: TooltipContentProps) {
  const fmt = useFormat().table;
  const point = payload?.[0]?.payload as { title?: string; x?: number; y?: number } | undefined;
  if (!active || !point) {
    return null;
  }
  return (
    <ChartTooltipBox title={point.title}>
      {payload?.map((item) => (
        <div key={String(item.dataKey)}>
          {item.name}: {fmt.fixed(item.value as number)}
        </div>
      ))}
    </ChartTooltipBox>
  );
}

function CrfTooltip({ active, payload, label }: TooltipContentProps) {
  const fmt = useFormat().table;
  if (!active || !payload?.length) {
    return null;
  }
  return (
    <ChartTooltipBox title={`CRF ${label}`}>
      {payload.map((item) => (
        <div key={String(item.dataKey)}>
          {item.name}: {fmt.signed(item.value as number, 3)}
        </div>
      ))}
    </ChartTooltipBox>
  );
}

function DeltaTooltip({ active, payload, label }: TooltipContentProps) {
  const fmt = useFormat().table;
  if (!active || !payload?.length) {
    return null;
  }
  return (
    <ChartTooltipBox title={label}>
      {payload.map((item) => (
        <div key={String(item.dataKey)}>
          {item.name}: {fmt.signed(item.value as number)} VMAF
        </div>
      ))}
    </ChartTooltipBox>
  );
}

/** Each video's mean SI and TI, with the region given for live action in ITU-T P.910. */
export function SiTiPlaneChart({ rows }: { rows: ContentRow[] }) {
  const t = useTranslations("ResultsCharts");
  const common = useTranslations("Common");
  const points = rows.flatMap((row, index) =>
    row.siMean != null && row.tiMean != null
      ? [{ title: row.title, si: row.siMean, ti: row.tiMean, index }]
      : [],
  );
  const config: ChartConfig = { si: { label: "SI" }, ti: { label: "TI" } };
  const placements = placeLabels(
    points.map((point) => ({ x: point.si, y: point.ti })),
    120,
    60,
  );
  return (
    <ChartContainer config={config} className="aspect-auto h-80 w-full">
      <ScatterChart margin={{ top: 12, right: 16, bottom: 20, left: 4 }}>
        <CartesianGrid strokeDasharray="3 3" />
        <ReferenceArea
          x1={80}
          x2={120}
          y1={20}
          y2={60}
          fill="var(--muted-foreground)"
          fillOpacity={0.08}
          stroke="var(--muted-foreground)"
          strokeOpacity={0.3}
          strokeDasharray="4 4"
          label={{
            value: t("liveAction"),
            position: "insideTopRight",
            fontSize: 11,
            fill: "var(--muted-foreground)",
          }}
        />
        <XAxis
          type="number"
          dataKey="si"
          name={common("meanSi")}
          domain={[0, 120]}
          {...AXIS}
          label={{ value: common("meanSi"), position: "insideBottom", offset: -12, fontSize: 12 }}
        />
        <YAxis
          type="number"
          dataKey="ti"
          name={common("meanTi")}
          domain={[0, 60]}
          width={40}
          {...AXIS}
        />
        <ZAxis range={[90, 90]} />
        <ChartTooltip content={NamedPointTooltip} />
        {points.map((point, index) => (
          <Scatter
            key={point.title}
            name={point.title}
            data={[point]}
            fill={videoColor(point.index)}
            isAnimationActive={false}
          >
            <LabelList dataKey="title" content={pointLabel(placements[index])} />
          </Scatter>
        ))}
      </ScatterChart>
    </ChartContainer>
  );
}

/** The full-range BD-rate saving of both derived ladders against the video's mean TI. */
export function SavingsChart({ points }: { points: SavingPoint[] }) {
  const t = useTranslations("ResultsCharts");
  const common = useTranslations("Common");
  const labels = useLabels();
  const series = (["dynamic", "animation"] as const).map((ladder) => ({
    ladder,
    data: points.flatMap((point) => {
      const bdRate = point[ladder];
      return point.tiMean != null && bdRate != null
        ? [{ title: point.title, ti: point.tiMean, saving: -bdRate }]
        : [];
    }),
  }));
  const config: ChartConfig = Object.fromEntries(
    series.map(({ ladder }) => [
      ladder,
      { label: labels.ladder(ladder), color: ladderColor(ladder) },
    ]),
  );
  // Each video is named once, beside its animation-optimised point, the higher of its two.
  const named = series.find(({ ladder }) => ladder === "animation")?.data ?? [];
  const tiMax = Math.max(1, ...points.map((point) => point.tiMean ?? 0));
  const savingAxis = niceTicks(
    Math.min(0, ...series.flatMap(({ data }) => data.map((point) => point.saving))),
    Math.max(0, ...series.flatMap(({ data }) => data.map((point) => point.saving))),
  );
  const placements = placeLabels(
    named.map((point) => ({ x: point.ti, y: point.saving })),
    tiMax,
    savingAxis.domain[1] - savingAxis.domain[0],
  );
  return (
    <ChartContainer config={config} className="aspect-auto h-80 w-full">
      <ScatterChart margin={{ top: 12, right: 24, bottom: 20, left: 4 }}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis
          type="number"
          dataKey="ti"
          name={common("meanTi")}
          {...AXIS}
          label={{ value: common("meanTi"), position: "insideBottom", offset: -12, fontSize: 12 }}
        />
        <YAxis
          type="number"
          dataKey="saving"
          name={t("saving")}
          unit=" %"
          width={52}
          domain={savingAxis.domain}
          ticks={savingAxis.ticks}
          {...AXIS}
        />
        <ZAxis range={[80, 80]} />
        <ChartTooltip content={NamedPointTooltip} />
        <Legend verticalAlign="top" height={28} iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        {series.map(({ ladder, data }) => (
          <Scatter
            key={ladder}
            name={labels.ladder(ladder)}
            data={data}
            fill={ladderColor(ladder)}
            isAnimationActive={false}
          >
            {ladder === "animation" && (
              <LabelList
                dataKey="title"
                content={(
                  props: { index?: number } & Parameters<ReturnType<typeof pointLabel>>[0],
                ) => pointLabel(placements[props.index ?? 0] ?? { side: "right", dy: 0 })(props)}
              />
            )}
          </Scatter>
        ))}
      </ScatterChart>
    </ChartContainer>
  );
}

/** What tuning changes at each CRF, one line per video. */
export function TuningByCrfChart({
  series,
  metric,
}: {
  series: TuningCrfSeries[];
  metric: "vmafDelta" | "cambiDelta";
}) {
  const fmt = useFormat().table;
  const crfs = [
    ...new Set(series.flatMap((item) => item.points.map((point) => point.crf))),
  ].toSorted((a, b) => a - b);
  const data = crfs.map((crf) => ({
    crf,
    ...Object.fromEntries(
      series.map((item) => [
        item.routeId,
        item.points.find((point) => point.crf === crf)?.[metric] ?? null,
      ]),
    ),
  }));
  const config: ChartConfig = Object.fromEntries(
    series.map((item, index) => [item.routeId, { label: item.title, color: videoColor(index) }]),
  );
  const values = series.flatMap((item) =>
    item.points.map((point) => point[metric]).filter((value): value is number => value != null),
  );
  const axis = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const digits = axis.ticks.every((tick) => Number.isInteger(tick)) ? 0 : 1;
  return (
    <ChartContainer config={config} className="aspect-auto h-72 w-full">
      <LineChart data={data} margin={{ top: 12, right: 16, bottom: 20, left: 4 }}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis
          dataKey="crf"
          {...AXIS}
          label={{ value: "CRF", position: "insideBottom", offset: -12, fontSize: 12 }}
        />
        <YAxis
          width={44}
          domain={axis.domain}
          ticks={axis.ticks}
          {...AXIS}
          tickFormatter={(value: number) => fmt.signed(value, digits)}
        />
        <ReferenceLine y={0} stroke="var(--border)" />
        <ChartTooltip content={CrfTooltip} />
        {series.length > 1 && (
          <Legend
            verticalAlign="top"
            height={28}
            iconType="plainline"
            wrapperStyle={{ fontSize: 12 }}
          />
        )}
        {series.map((item, index) => (
          <Line
            key={item.routeId}
            dataKey={item.routeId}
            name={item.title}
            stroke={videoColor(index)}
            strokeWidth={2}
            dot={{ r: 3 }}
            connectNulls
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ChartContainer>
  );
}

/** Legend text in the page's colour: a pale bar's own colour is hard to read on the background. */
function legendText(value: string) {
  return <span className="text-foreground">{value}</span>;
}

/** A ladder's whole-session bar: its colour, paler than the steady-state bar beside it. */
function wholeSessionColor(ladder: "dynamic" | "animation"): string {
  return `color-mix(in oklab, ${ladderColor(ladder)} 50%, transparent)`;
}

/** The bars in order; their names are the `ResultsCharts.bar` messages. */
const STEADY_STATE_BARS = [
  { key: "dynamicWhole", fill: wholeSessionColor("dynamic") },
  { key: "dynamicSteady", fill: ladderColor("dynamic") },
  { key: "whole", fill: wholeSessionColor("animation") },
  { key: "steady", fill: ladderColor("animation") },
] as const;

/** Each derived ladder minus static, whole session against steady state. */
export function SteadyStateChart({ points }: { points: SteadyStatePoint[] }) {
  const t = useTranslations("ResultsCharts");
  const fmt = useFormat().table;
  const config: ChartConfig = Object.fromEntries(
    STEADY_STATE_BARS.map((bar) => [bar.key, { label: t(`bar.${bar.key}`), color: bar.fill }]),
  );
  return (
    <ChartContainer config={config} className="aspect-auto h-80 w-full">
      <BarChart data={points} margin={{ top: 12, right: 16, bottom: 8, left: 12 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="title" {...AXIS} />
        <YAxis
          width={52}
          {...AXIS}
          tickFormatter={(value: number) => fmt.signed(value, 0)}
          label={{
            value: t("deltaAxis"),
            angle: -90,
            position: "insideLeft",
            offset: 0,
            fontSize: 12,
            style: { textAnchor: "middle" },
          }}
        />
        <ReferenceLine y={0} stroke="var(--foreground)" strokeOpacity={0.4} />
        <ChartTooltip cursor={{ fill: "var(--muted)", fillOpacity: 0.4 }} content={DeltaTooltip} />
        <Legend
          verticalAlign="top"
          iconType="square"
          itemSorter={null}
          wrapperStyle={{ fontSize: 12 }}
          formatter={legendText}
        />
        {STEADY_STATE_BARS.map((bar) => (
          <Bar
            key={bar.key}
            dataKey={bar.key}
            name={t(`bar.${bar.key}`)}
            fill={bar.fill}
            radius={[2, 2, 0, 0]}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
