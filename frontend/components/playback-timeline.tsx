"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Area, ComposedChart, Line, ReferenceArea, ReferenceLine, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { useFormat } from "@/hooks/useFormat";
import { niceTicks } from "@/lib/chartScale";
import type { StallInterval, StatsSnapshot, VideoQuality } from "@/types/streaming";

/** How much of the session the timeline keeps in view, seconds. */
const WINDOW_SEC = 120;
/** The narrowest the axis gets, so the first seconds are not stretched across the panel. */
const MIN_SPAN_SEC = 30;

const ACCENT = "var(--chart-1)";
const NEUTRAL = "var(--muted-foreground)";

/** The rung chart's plot height in pixels (`h-36` less its top margin). */
const RUNG_CHART_HEIGHT = 138;
/** The least vertical room, in pixels, between two rung labels on the bitrate axis. */
const RUNG_LABEL_GAP = 13;

/** Index of the playing rung in the ladder, or -1 when it cannot be matched. */
export function rungIndex(ladder: readonly VideoQuality[], quality: VideoQuality | null): number {
  if (!quality) return -1;
  const exact = ladder.findIndex(
    (rung) => rung.bitrate === quality.bitrate && rung.height === quality.height,
  );
  return exact >= 0 ? exact : ladder.findIndex((rung) => rung.height === quality.height);
}

interface Point {
  t: number;
  buffer: number;
  throughput: number | null;
  rungMbps: number | null;
  /** Seconds of the buffer fetched at each rung, keyed `r0`, `r1`… by position in the ladder. */
  [rung: `r${number}`]: number;
}

/** Fill opacity of a rung's share of the buffer: the lowest rung lightest, the top rung darkest. */
function rungOpacity(index: number, count: number): number {
  return count <= 1 ? 0.6 : 0.12 + (0.68 * index) / (count - 1);
}

function TooltipRow({ label, value }: { label: ReactNode; value: string }) {
  return (
    <div className="flex w-full items-center justify-between gap-4 leading-none">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono font-medium text-foreground tabular-nums">{value}</span>
    </div>
  );
}

function timeOfPoint(_: unknown, payload: readonly unknown[]): string | null {
  const t = (payload[0] as { payload?: Point } | undefined)?.payload?.t;
  return t == null ? null : `${t.toFixed(0)} s`;
}

/** A chart's hover: the time, then each series by its configured name, formatted with its unit. */
function chartTooltip(config: ChartConfig, format: (value: number) => string) {
  return (
    <ChartTooltip
      cursor={{ stroke: "var(--border)" }}
      content={
        <ChartTooltipContent
          labelFormatter={timeOfPoint}
          formatter={(value, name) =>
            // A rung with nothing in the buffer is left out of the hover.
            String(name).startsWith("r") && Number(value) <= 0 ? null : (
              <TooltipRow label={config[String(name)]?.label} value={format(Number(value))} />
            )
          }
        />
      }
    />
  );
}

/** A short line in a series' colour, naming it in the caption above the chart. */
function Key({
  color,
  dashed,
  children,
}: {
  color: string;
  dashed?: boolean;
  children: ReactNode;
}) {
  return (
    <span>
      <span
        aria-hidden
        className="mr-1.5 inline-block w-3 border-t-2 align-middle"
        style={{ borderColor: color, borderStyle: dashed ? "dashed" : "solid" }}
      />
      {children}
    </span>
  );
}

/**
 * The session over time in two charts on one time axis. The first is in Mb/s on a log scale, with
 * the ladder's rungs as its gridlines, the playing rung as a step line on them and the throughput
 * estimate against them. The second is the buffer against its target. Stalls are shaded in both.
 * Wall-clock time, so a stall takes up the room it took, and the last two minutes stay in view.
 */
export function PlaybackTimeline({
  history,
  ladder,
  stalls,
  targetBufferSec,
}: {
  history: readonly StatsSnapshot[];
  ladder: readonly VideoQuality[] | undefined;
  stalls: readonly StallInterval[];
  targetBufferSec: number;
}) {
  const t = useTranslations("PlaybackTimeline");
  const common = useTranslations("Common");
  const fmt = useFormat();
  const bitrateConfig = {
    rungMbps: { label: t("playingRung"), color: ACCENT },
    throughput: { label: t("throughputEstimate"), color: NEUTRAL },
  } satisfies ChartConfig;
  const bufferConfig = {
    buffer: { label: common("bufferAhead"), color: NEUTRAL },
  } satisfies ChartConfig;
  const formatSec = (value: number) => `${fmt.toFixed(value, 1)} s`;
  const formatMbpsValue = (value: number) => `${fmt.toPrecision(value, 3)} Mb/s`;

  // Recomputed on every render: the history is one array the stats hook appends to, so a memo keyed
  // on it would never see a new sample.
  const origin = history[0]?.timestamp ?? 0;
  const rungs = ladder ?? [];
  const all: Point[] = history.map((snapshot) => {
    const point: Point = {
      t: (snapshot.timestamp - origin) / 1000,
      buffer: snapshot.bufferLevel,
      throughput: snapshot.bandwidth > 0 ? snapshot.bandwidth : null,
      rungMbps:
        snapshot.quality && snapshot.quality.bitrate > 0 ? snapshot.quality.bitrate / 1e6 : null,
    };
    // Every rung present, at zero where nothing of it is buffered, so the stack has no gaps.
    rungs.forEach((_, index) => {
      point[`r${index}`] = 0;
    });
    for (const part of snapshot.bufferedByRung ?? []) {
      const index = rungs.findIndex((rung) => rung.bitrate === part.bitrate);
      if (index >= 0) {
        point[`r${index}`] = (point[`r${index}`] ?? 0) + part.seconds;
      }
    }
    return point;
  });
  // The buffer is drawn split by rung once the player reports which rung each segment came at.
  const byRung = rungs.length > 0 && history.some((snapshot) => snapshot.bufferedByRung);
  const bufferedConfig: ChartConfig = {
    ...bufferConfig,
    ...Object.fromEntries(
      rungs.map((rung, index) => [`r${index}`, { label: rung.label, color: ACCENT }]),
    ),
  };
  const last = all.at(-1)?.t ?? 0;
  const from = Math.max(0, last - WINDOW_SEC);
  const to = Math.max(from + MIN_SPAN_SEC, last);
  const points = all.filter((point) => point.t >= from);
  const shaded = stalls
    .map((stall) => ({
      x1: Math.max(from, (stall.startMs - origin) / 1000),
      x2: Math.min(to, (stall.endMs - origin) / 1000),
    }))
    .filter((stall) => stall.x2 > stall.x1);

  // The ladder sets the bitrate scale, with some room above and below. A throughput estimate far
  // above the top rung (an unshaped local link) runs off the top rather than flattening the rungs.
  const rungsMbps = (ladder ?? []).map((rung) => rung.bitrate / 1e6);
  const scaleFrom =
    rungsMbps.length > 0 ? rungsMbps[0] : points.find((point) => point.rungMbps)?.rungMbps;
  const scaleTo = rungsMbps.length > 0 ? rungsMbps.at(-1) : scaleFrom;
  // Before the ladder and the first sample are known the chart is drawn empty, on a span wide
  // enough for any ladder, since a log scale has no automatic domain without data.
  const bitrateDomain: [number, number] =
    scaleFrom && scaleTo ? [scaleFrom / 1.6, scaleTo * 2.5] : [0.1, 20];
  const offTop = points.some(
    (point) => point.throughput != null && point.throughput > bitrateDomain[1],
  );
  const bufferAxis = niceTicks(
    0,
    Math.max(targetBufferSec * 1.15, ...points.map((point) => point.buffer)),
    3,
  );
  // On a log axis the low rungs crowd together. A rung is named only where its label clears the
  // one above by a line's height; its gridline stays either way.
  const span = Math.log(bitrateDomain[1]) - Math.log(bitrateDomain[0]);
  const named = new Set<number>();
  let lastY = -Infinity;
  for (const mbps of rungsMbps.toReversed()) {
    const y = ((Math.log(bitrateDomain[1]) - Math.log(mbps)) / span) * RUNG_CHART_HEIGHT;
    if (y - lastY >= RUNG_LABEL_GAP) {
      named.add(mbps);
      lastY = y;
    }
  }

  const stallAreas = shaded.map((stall) => (
    <ReferenceArea
      key={`${stall.x1}-${stall.x2}`}
      x1={stall.x1}
      x2={stall.x2}
      fill="var(--warning)"
      fillOpacity={0.15}
      ifOverflow="hidden"
    />
  ));
  const xAxis = (visible: boolean) => (
    <XAxis
      dataKey="t"
      type="number"
      domain={[from, to]}
      allowDataOverflow
      hide={!visible}
      tickLine={false}
      axisLine={false}
      tickMargin={6}
      minTickGap={40}
      fontSize={11}
      tickFormatter={(value: number) => `${Math.round(value)} s`}
    />
  );
  const margin = { top: 6, right: 8, bottom: 0, left: 0 };

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
          <Key color={ACCENT}>{t("playingRung")}</Key>
          <Key color={NEUTRAL}>{t("throughputEstimate")}</Key>
          <span>{offTop ? t("logScaleCut") : common("logScale")}</span>
        </div>
        <ChartContainer config={bitrateConfig} className="aspect-auto h-36 w-full">
          <ComposedChart data={points} syncId="playback" margin={margin}>
            {stallAreas}
            {xAxis(false)}
            <YAxis
              scale="log"
              domain={bitrateDomain}
              allowDataOverflow
              ticks={rungsMbps.length > 0 || points.length === 0 ? rungsMbps : undefined}
              tickFormatter={(value: number) => {
                const index = rungsMbps.indexOf(value);
                if (index >= 0 && ladder) {
                  return named.has(value)
                    ? `${ladder[index].label} ${fmt.toPrecision(value, 3)}`
                    : "";
                }
                return fmt.toPrecision(value, 2);
              }}
              interval={0}
              tickLine={false}
              axisLine={false}
              width={76}
              fontSize={11}
            />
            {rungsMbps.map((mbps) => (
              <ReferenceLine key={mbps} y={mbps} stroke="var(--border)" />
            ))}
            {chartTooltip(bitrateConfig, formatMbpsValue)}
            <Line
              dataKey="throughput"
              type="linear"
              stroke="var(--color-throughput)"
              strokeWidth={1.5}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
            <Line
              dataKey="rungMbps"
              type="stepAfter"
              stroke="var(--color-rungMbps)"
              strokeWidth={2}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          </ComposedChart>
        </ChartContainer>
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
          <Key color={NEUTRAL}>{common("bufferAhead")}</Key>
          {byRung && (
            <span>
              <span
                aria-hidden
                className="mr-1.5 inline-block h-2.5 w-6 rounded-sm align-middle"
                style={{
                  background: `linear-gradient(to right, color-mix(in oklab, ${ACCENT} 12%, transparent), ${ACCENT})`,
                }}
              />
              {t("shadedByRung")}
            </span>
          )}
          <Key color={NEUTRAL} dashed>
            {t("target", { seconds: targetBufferSec })}
          </Key>
          {shaded.length > 0 && (
            <span>
              <span
                aria-hidden
                className="mr-1.5 inline-block size-2.5 rounded-sm bg-warning/30 align-middle"
              />
              {t("stalled")}
            </span>
          )}
        </div>
        <ChartContainer config={bufferedConfig} className="aspect-auto h-24 w-full">
          <ComposedChart data={points} syncId="playback" margin={margin}>
            {stallAreas}
            {xAxis(true)}
            <YAxis
              domain={bufferAxis.domain}
              ticks={bufferAxis.ticks}
              tickLine={false}
              axisLine={false}
              width={76}
              fontSize={11}
              tickFormatter={(value: number) => `${value} s`}
            />
            <ReferenceLine
              y={targetBufferSec}
              stroke={NEUTRAL}
              strokeDasharray="4 4"
              ifOverflow="extendDomain"
            />
            {chartTooltip(bufferedConfig, formatSec)}
            {byRung &&
              rungs.map((rung, index) => (
                <Area
                  key={rung.bitrate}
                  dataKey={`r${index}`}
                  stackId="buffered"
                  type="linear"
                  stroke="none"
                  fill={ACCENT}
                  fillOpacity={rungOpacity(index, rungs.length)}
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                />
              ))}
            <Area
              dataKey="buffer"
              type="linear"
              stroke="var(--color-buffer)"
              fill="var(--color-buffer)"
              fillOpacity={byRung ? 0 : 0.1}
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ChartContainer>
      </div>
    </div>
  );
}
