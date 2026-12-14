"use client";

import { useState, useSyncExternalStore } from "react";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { ladderColor } from "@/lib/analysisFormat";
import { niceTicks } from "@/lib/chartScale";
import type {
  ContentRow,
  DerivedAgainstStaticRow,
  DerivedCell,
  DerivedLadder,
  SavingPoint,
  SessionRule,
  SetupProfile,
  Span,
  TuningCrfSeries,
} from "@/lib/results/report";

// Kept here rather than imported, so the report module stays out of the browser bundle.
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

/** Whether the page is wide enough to set the two panels of a figure side by side. */
function useWide(query = "(min-width: 1024px)"): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}

const DERIVED: DerivedLadder[] = ["dynamic", "animation"];
const SPANS: Span[] = ["whole", "steady"];
/** The content-adaptive bars are lighter, so the animation-optimised ones lead. */
const DERIVED_OPACITY: Record<DerivedLadder, number> = { dynamic: 0.55, animation: 1 };
const TITLE_WIDTH = 200;
const NARROW_TITLE_WIDTH = 118;
const BAR_SIZE = 10;

type DeltaMetric = "vmaf" | "data";

interface DeltaDatum {
  title: string;
  cells: Record<DerivedLadder, DerivedCell>;
  dynamic: number | null;
  animation: number | null;
}

/**
 * Whole-number ticks over a domain that takes in zero. A negative bar's label sits inside the plot,
 * so the low end leaves room for it; a positive bar's label runs into the right margin.
 */
function deltaAxis(values: number[]): { domain: [number, number]; ticks: number[] } {
  const low = Math.min(0, ...values) * 1.25;
  const high = Math.max(0, ...values);
  const rough = Math.max(high - low, 1) / 5;
  const step = [1, 2, 5, 10, 20, 50, 100].find((candidate) => candidate >= rough) ?? 100;
  const from = Math.floor(low / step) * step;
  const to = Math.max(step, Math.ceil(high / step) * step);
  return {
    domain: [from, to],
    ticks: Array.from(
      { length: Math.round((to - from) / step) + 1 },
      (_, index) => from + index * step,
    ),
  };
}

/** A title in lines of at most `chars` characters, broken between words. */
function titleLines(title: string, chars: number): string[] {
  return title.split(" ").reduce<string[]>((lines, word) => {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= chars) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else {
      lines.push(word);
    }
    return lines;
  }, []);
}

/** A bar rounded at its data end only, which is the left end for a negative value. */
function roundedEnd(ladder: DerivedLadder) {
  return function RoundedEnd(props: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    fill?: unknown;
    payload?: DeltaDatum;
  }) {
    const { x = 0, y = 0, width = 0, height = 0 } = props;
    const value = props.payload?.[ladder];
    if (value == null || width === 0) {
      return null;
    }
    const left = Math.min(x, x + width);
    const length = Math.abs(width);
    const r = Math.min(4, length / 2, height / 2);
    const right = left + length;
    const path =
      value >= 0
        ? `M${left},${y}H${right - r}Q${right},${y} ${right},${y + r}V${y + height - r}Q${right},${y + height} ${right - r},${y + height}H${left}Z`
        : `M${right},${y}H${left + r}Q${left},${y} ${left},${y + r}V${y + height - r}Q${left},${y + height} ${left + r},${y + height}H${right}Z`;
    return <path d={path} fill={ladderColor(ladder)} fillOpacity={DERIVED_OPACITY[ladder]} />;
  };
}

/** A video's title at the left edge of the plot, wrapped where the column is narrow. */
function titleTick(chars: number) {
  return function TitleTick(props: { y?: number | string; payload?: { value?: string } }) {
    const lines = titleLines(props.payload?.value ?? "", chars);
    const y = Number(props.y ?? 0) - ((lines.length - 1) * 14) / 2;
    return (
      <text x={0} y={y} dy={4} fontSize={12} fill="var(--foreground)">
        {lines.map((line, index) => (
          <tspan key={line} x={0} dy={index === 0 ? 4 : 14}>
            {line}
          </tspan>
        ))}
      </text>
    );
  };
}

/** A bar's value just past its data end, in the text colour rather than the bar's. */
function valueLabel(text: (value: number, digits: number) => string) {
  return function ValueLabel(props: {
    x?: number | string;
    y?: number | string;
    width?: number | string;
    height?: number | string;
    value?: unknown;
  }) {
    if (typeof props.value !== "number") {
      return null;
    }
    const x = Number(props.x ?? 0);
    const width = Number(props.width ?? 0);
    const negative = props.value < 0;
    return (
      <text
        x={negative ? Math.min(x, x + width) - 6 : Math.max(x, x + width) + 6}
        y={Number(props.y ?? 0) + Number(props.height ?? 0) / 2}
        dy={4}
        textAnchor={negative ? "end" : "start"}
        fontSize={11}
        fill="var(--foreground)"
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {text(props.value, 1)}
      </text>
    );
  };
}

function DeltaTooltip({ active, payload }: TooltipContentProps) {
  const fmt = useFormat().table;
  const labels = useLabels();
  const item = payload?.[0];
  const datum = item?.payload as DeltaDatum | undefined;
  const ladder = item?.dataKey as DerivedLadder | undefined;
  if (!active || !datum || !ladder) {
    return null;
  }
  const cell = datum.cells[ladder];
  return (
    <ChartTooltipBox title={datum.title}>
      <div>
        {labels.ladder(ladder)}: {fmt.fixed(cell.vmaf, 1)} @ {fmt.mbps(cell.bitrateBps)} Mb/s
      </div>
      <div>
        {labels.ladder("static")}: {fmt.fixed(cell.staticVmaf, 1)} @{" "}
        {fmt.mbps(cell.staticBitrateBps)} Mb/s
      </div>
    </ChartTooltipBox>
  );
}

function DeltaPanel({
  data,
  metric,
  title,
  showTitles,
}: {
  data: DeltaDatum[];
  metric: DeltaMetric;
  title: string;
  showTitles: boolean;
}) {
  const fmt = useFormat().table;
  const labels = useLabels();
  const text = (value: number, digits: number) =>
    metric === "vmaf" ? fmt.signed(value, digits) : `${fmt.fixed(value, 0)} %`;
  const values = data.flatMap((datum) =>
    DERIVED.flatMap((ladder) => (datum[ladder] == null ? [] : [datum[ladder]])),
  );
  const axis = deltaAxis(values);
  const config: ChartConfig = Object.fromEntries(
    DERIVED.map((ladder) => [ladder, { label: labels.ladder(ladder), color: ladderColor(ladder) }]),
  );
  const roomy = useWide("(min-width: 640px)");
  const titleWidth = showTitles ? (roomy ? TITLE_WIDTH : NARROW_TITLE_WIDTH) : 0;
  const rows = data.length;
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-xs text-muted-foreground" style={{ paddingLeft: titleWidth }}>
        {title}
      </p>
      <ChartContainer
        config={config}
        className="aspect-auto w-full"
        style={{ height: data.length * 56 + 36 }}
      >
        <BarChart
          data={data}
          layout="vertical"
          barGap={3}
          barCategoryGap="28%"
          margin={{ top: 4, right: 40, bottom: 4, left: showTitles ? 0 : 20 }}
        >
          <CartesianGrid horizontal={false} strokeDasharray="3 3" strokeOpacity={0.6} />
          {/* A thin rule between the videos, over the plot. */}
          <CartesianGrid
            vertical={false}
            strokeOpacity={0.5}
            horizontalCoordinatesGenerator={({ offset }) =>
              Array.from(
                { length: rows - 1 },
                (_, index) => (offset.top ?? 0) + ((offset.height ?? 0) * (index + 1)) / rows,
              )
            }
          />
          <XAxis
            type="number"
            domain={axis.domain}
            ticks={axis.ticks}
            interval={0}
            {...AXIS}
            tickFormatter={(value: number) => text(value, 0)}
          />
          <YAxis
            type="category"
            dataKey="title"
            width={titleWidth}
            hide={!showTitles}
            tickLine={false}
            axisLine={false}
            tick={titleTick(roomy ? 40 : 16)}
          />
          <ReferenceLine x={0} stroke="var(--foreground)" strokeOpacity={0.5} />
          <ChartTooltip
            shared={false}
            cursor={{ fill: "var(--muted)", fillOpacity: 0.4 }}
            content={DeltaTooltip}
          />
          {DERIVED.map((ladder) => (
            <Bar
              key={ladder}
              dataKey={ladder}
              name={labels.ladder(ladder)}
              fill={ladderColor(ladder)}
              barSize={BAR_SIZE}
              shape={roundedEnd(ladder)}
              isAnimationActive={false}
            >
              <LabelList dataKey={ladder} content={valueLabel(text)} />
            </Bar>
          ))}
        </BarChart>
      </ChartContainer>
    </div>
  );
}

/**
 * Each derived ladder against the static one, quality on the left and data on the right, on the
 * network, rule and span the reader picks.
 */
export function DerivedAgainstStaticChart({ rows }: { rows: DerivedAgainstStaticRow[] }) {
  const t = useTranslations("ResultsCharts");
  const common = useTranslations("Common");
  const labels = useLabels();
  const wide = useWide();
  const [profile, setProfile] = useState<SetupProfile>("fourG");
  const [rule, setRule] = useState<SessionRule>("throughput");
  const [span, setSpan] = useState<Span>("whole");
  const data = (metric: DeltaMetric): DeltaDatum[] =>
    rows.map((row) => {
      const cells = row.cells[profile][rule][span];
      const read = (ladder: DerivedLadder) =>
        metric === "vmaf" ? cells[ladder].deltaVmaf : cells[ladder].dataSavedPercent;
      return { title: row.title, cells, dynamic: read("dynamic"), animation: read("animation") };
    });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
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
        <ToggleGroup
          type="single"
          value={span}
          onValueChange={(value) => value && setSpan(value as Span)}
          aria-label={t("span")}
        >
          {SPANS.map((item) => (
            <ToggleGroupItem key={item} value={item}>
              {t(`spans.${item}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {DERIVED.map((ladder) => (
          <li key={ladder} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-2.5 rounded-[2px]"
              style={{ background: ladderColor(ladder), opacity: DERIVED_OPACITY[ladder] }}
            />
            {labels.ladder(ladder)}
          </li>
        ))}
      </ul>
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <DeltaPanel data={data("vmaf")} metric="vmaf" title={t("vmafAgainstStatic")} showTitles />
        <DeltaPanel
          data={data("data")}
          metric="data"
          title={t("dataSavedAgainstStatic")}
          showTitles={!wide}
        />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{t(`derivedNote.${span}`)}</p>
    </div>
  );
}
