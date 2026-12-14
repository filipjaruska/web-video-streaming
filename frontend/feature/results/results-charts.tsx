"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { ladderColor } from "@/lib/analysisFormat";
import { logDomain, logTicks, niceTicks } from "@/lib/chartScale";
import type {
  ContentRow,
  Ladder,
  RateQualityPanel,
  SavingPoint,
  SessionPoint,
  SessionRule,
  SetupProfile,
  TuningCrfSeries,
} from "@/lib/results/report";

import { VideoLink } from "./results-cells";

// Kept here rather than imported, so the report module stays out of the browser bundle.
const LADDERS: Ladder[] = ["static", "dynamic", "animation"];
const SETUP_PROFILES: SetupProfile[] = ["fourG", "threeG", "variable"];
const SESSION_RULES: SessionRule[] = ["throughput", "hybrid"];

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

/** One point of a rate–quality panel: a packaged rung, or a delivered session when `rung` is null. */
interface RatePlotPoint {
  ladder: Ladder;
  rung: string | null;
  mbps: number;
  vmaf: number;
}

function RateTooltip({ active, payload }: TooltipContentProps) {
  const t = useTranslations("ResultsCharts");
  const fmt = useFormat().table;
  const labels = useLabels();
  const point = payload?.[0]?.payload as RatePlotPoint | undefined;
  if (!active || !point) {
    return null;
  }
  return (
    <ChartTooltipBox title={labels.ladder(point.ladder)}>
      <div>{point.rung ?? t("session")}</div>
      <div>
        {fmt.fixed(point.mbps)} Mb/s · VMAF {fmt.fixed(point.vmaf)}
      </div>
    </ChartTooltipBox>
  );
}

/** A delivered session: larger than a rung's dot, with a ring of the page's colour around it. */
function SessionMarker({ cx, cy, fill }: { cx?: number; cy?: number; fill?: unknown }) {
  return cx == null || cy == null ? null : (
    <circle
      cx={cx}
      cy={cy}
      r={7}
      fill={typeof fill === "string" ? fill : undefined}
      stroke="var(--background)"
      strokeWidth={2}
    />
  );
}

/** A delivered session as a plot point, or none where it was not measured. */
function sessionPoint(ladder: Ladder, session: SessionPoint): RatePlotPoint[] {
  return session.bitrateBps == null || session.vmaf == null
    ? []
    : [{ ladder, rung: null, mbps: session.bitrateBps / 1_000_000, vmaf: session.vmaf }];
}

function RatePanel({
  panel,
  profile,
  rule,
  config,
}: {
  panel: RateQualityPanel;
  profile: SetupProfile;
  rule: SessionRule;
  config: ChartConfig;
}) {
  const common = useTranslations("Common");
  const fmt = useFormat();
  const labels = useLabels();
  const curves = LADDERS.map((ladder) => ({
    ladder,
    data: panel.curves[ladder].map((point): RatePlotPoint => ({
      ladder,
      rung: point.label,
      mbps: point.bitrateBps / 1_000_000,
      vmaf: point.vmaf,
    })),
  }));
  // The axes cover every session of the panel, so they hold still while the toggles change.
  const everySession = SETUP_PROFILES.flatMap((item) =>
    SESSION_RULES.flatMap((itemRule) =>
      LADDERS.flatMap((ladder) => sessionPoint(ladder, panel.sessions[item][itemRule][ladder])),
    ),
  );
  const all = [...curves.flatMap(({ data }) => data), ...everySession];
  const xDomain = logDomain(all.map((point) => point.mbps));
  const yMin =
    all.length > 0
      ? Math.max(0, Math.floor(Math.min(...all.map((point) => point.vmaf)) / 10) * 10)
      : 0;
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-xs">
        <VideoLink routeId={panel.routeId} title={panel.title} />
      </p>
      <ChartContainer config={config} className="aspect-auto h-60 w-full">
        <ScatterChart margin={{ top: 8, right: 12, bottom: 20, left: 4 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis
            type="number"
            dataKey="mbps"
            name={common("bitrate")}
            scale="log"
            domain={xDomain}
            ticks={logTicks(xDomain)}
            allowDataOverflow
            {...AXIS}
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
            width={36}
            {...AXIS}
          />
          <ZAxis range={[36, 36]} />
          <ChartTooltip cursor={false} content={RateTooltip} />
          {curves.map(({ ladder, data }) => (
            <Scatter
              key={ladder}
              name={labels.ladder(ladder)}
              data={data}
              fill={ladderColor(ladder)}
              line={{ stroke: ladderColor(ladder), strokeWidth: 2 }}
              lineType="joint"
              isAnimationActive={false}
            />
          ))}
          {LADDERS.map((ladder) => (
            <Scatter
              key={`${ladder}-session`}
              data={sessionPoint(ladder, panel.sessions[profile][rule][ladder])}
              fill={ladderColor(ladder)}
              shape={SessionMarker}
              isAnimationActive={false}
            />
          ))}
        </ScatterChart>
      </ChartContainer>
    </div>
  );
}

/**
 * Per video, each ladder's packaged rungs as a rate–quality curve, and the session it delivered on
 * the chosen network under the chosen rule as a larger marker.
 */
export function RateQualityPanels({ panels }: { panels: RateQualityPanel[] }) {
  const t = useTranslations("ResultsCharts");
  const common = useTranslations("Common");
  const labels = useLabels();
  const [profile, setProfile] = useState<SetupProfile>("variable");
  const [rule, setRule] = useState<SessionRule>("throughput");
  const config: ChartConfig = Object.fromEntries(
    LADDERS.map((ladder) => [ladder, { label: labels.ladder(ladder), color: ladderColor(ladder) }]),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <ToggleGroup
          type="single"
          value={profile}
          onValueChange={(value) => value && setProfile(value as SetupProfile)}
          aria-label={common("network")}
        >
          {SETUP_PROFILES.map((item) => (
            <ToggleGroupItem key={item} value={item}>
              {labels.profile(item)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup
          type="single"
          value={rule}
          onValueChange={(value) => value && setRule(value as SessionRule)}
          aria-label={common("abrRule")}
        >
          {SESSION_RULES.map((item) => (
            <ToggleGroupItem key={item} value={item}>
              {labels.abr(item)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {LADDERS.map((ladder) => (
          <li key={ladder} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-2.5 rounded-full"
              style={{ background: ladderColor(ladder) }}
            />
            {labels.ladder(ladder)}
          </li>
        ))}
        <li className="flex items-center gap-1.5 text-muted-foreground">
          <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground" />
          {t("rung")}
        </li>
        <li className="flex items-center gap-1.5 text-muted-foreground">
          <span aria-hidden className="size-3 rounded-full bg-muted-foreground" />
          {t("session")}
        </li>
      </ul>
      <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {panels.map((panel) => (
          <RatePanel
            key={panel.routeId}
            panel={panel}
            profile={profile}
            rule={rule}
            config={config}
          />
        ))}
      </div>
    </div>
  );
}
