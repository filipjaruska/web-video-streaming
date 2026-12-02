"use client";

import type { ReactNode } from "react";
import { Area, ComposedChart, Line, ReferenceArea, ReferenceLine, XAxis, YAxis } from "recharts";

import { rungIndex } from "@/components/playback-ladder";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { StallInterval, StatsSnapshot, VideoQuality } from "@/types/streaming";

/** How much of the session the timeline keeps in view, seconds. */
const WINDOW_SEC = 120;
/** The narrowest the axis gets, so the first seconds are not stretched across the panel. */
const MIN_SPAN_SEC = 30;

const ACCENT = "var(--chart-1)";
const NEUTRAL = "var(--muted-foreground)";

interface Point {
  t: number;
  rung: number | null;
  buffer: number;
  throughput: number | null;
  rungMbps: number | null;
}

const rungConfig = { rung: { label: "Rung", color: ACCENT } } satisfies ChartConfig;
const bufferConfig = { buffer: { label: "Buffer ahead", color: NEUTRAL } } satisfies ChartConfig;
const networkConfig = {
  throughput: { label: "Throughput estimate", color: NEUTRAL },
  rungMbps: { label: "Rung bitrate", color: ACCENT },
} satisfies ChartConfig;

function Lane({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-4 text-xs text-muted-foreground">
        {label}
      </div>
      {children}
    </div>
  );
}

/** A short line in a series' colour, for the lane label that names it. */
function Swatch({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <span
      aria-hidden
      className="mr-1.5 inline-block w-3 border-t-2 align-middle"
      style={{ borderColor: color, borderStyle: dashed ? "dashed" : "solid" }}
    />
  );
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

/** A lane's hover: the time, then each series by its configured name, formatted with its unit. */
function laneTooltip(config: ChartConfig, format: (value: number) => string) {
  return (
    <ChartTooltip
      cursor={{ stroke: "var(--border)" }}
      content={
        <ChartTooltipContent
          labelFormatter={timeOfPoint}
          formatter={(value, name) => (
            <TooltipRow label={config[String(name)]?.label} value={format(Number(value))} />
          )}
        />
      }
    />
  );
}

const formatSec = (value: number) => `${value.toFixed(1)} s`;
const formatMbpsValue = (value: number) => `${value.toPrecision(3)} Mb/s`;

/**
 * The session over time in three lanes on one time axis: which rung played, how much was buffered
 * ahead, and the throughput estimate against the playing rung's bitrate. Stalls are shaded across
 * all three. Wall-clock time, so a stall takes up the room it took; the last two minutes in view.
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
  // Recomputed on every render: the history is one array the stats hook appends to, so a memo keyed
  // on it would never see a new sample.
  const { points, from, to, shaded } = (() => {
    const origin = history[0]?.timestamp ?? 0;
    const all: Point[] = history.map((snapshot) => {
      const index = ladder ? rungIndex(ladder, snapshot.quality) : -1;
      return {
        t: (snapshot.timestamp - origin) / 1000,
        rung: index >= 0 ? index : null,
        buffer: snapshot.bufferLevel,
        throughput: snapshot.bandwidth > 0 ? snapshot.bandwidth : null,
        rungMbps:
          snapshot.quality && snapshot.quality.bitrate > 0 ? snapshot.quality.bitrate / 1e6 : null,
      };
    });
    const last = all.at(-1)?.t ?? 0;
    const start = Math.max(0, last - WINDOW_SEC);
    const end = Math.max(start + MIN_SPAN_SEC, last);
    return {
      points: all.filter((point) => point.t >= start),
      from: start,
      to: end,
      shaded: stalls
        .map((stall) => ({
          x1: Math.max(start, (stall.startMs - origin) / 1000),
          x2: Math.min(end, (stall.endMs - origin) / 1000),
        }))
        .filter((stall) => stall.x2 > stall.x1),
    };
  })();

  const now = points.at(-1);
  const bufferTop = Math.max(targetBufferSec * 1.15, ...points.map((point) => point.buffer));
  const stallAreas = shaded.map((stall) => (
    <ReferenceArea
      key={`${stall.x1}-${stall.x2}`}
      x1={stall.x1}
      x2={stall.x2}
      fill="var(--warning)"
      fillOpacity={0.18}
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

  return (
    <div className="space-y-4">
      {ladder && ladder.length > 0 && (
        <Lane label={<span>Rung</span>}>
          <ChartContainer
            config={rungConfig}
            className="aspect-auto w-full"
            style={{ height: 24 + ladder.length * 14 }}
          >
            <ComposedChart
              data={points}
              syncId="playback"
              margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
            >
              {stallAreas}
              {xAxis(false)}
              <YAxis
                type="number"
                domain={[0, ladder.length - 1]}
                ticks={ladder.map((_, index) => index)}
                tickFormatter={(index: number) => ladder[index]?.label ?? ""}
                tickLine={false}
                axisLine={false}
                width={44}
                fontSize={11}
                interval={0}
              />
              {laneTooltip(rungConfig, (value) => ladder[value]?.label ?? "—")}
              <Line
                dataKey="rung"
                type="stepAfter"
                stroke="var(--color-rung)"
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            </ComposedChart>
          </ChartContainer>
        </Lane>
      )}

      <Lane
        label={
          <>
            <span>
              Buffer ahead
              {now ? (
                <span className="ml-1 text-foreground tabular">{now.buffer.toFixed(1)} s</span>
              ) : null}
            </span>
            <span>
              <Swatch color={NEUTRAL} dashed />
              target {targetBufferSec} s
            </span>
          </>
        }
      >
        <ChartContainer config={bufferConfig} className="aspect-auto h-21 w-full">
          <ComposedChart
            data={points}
            syncId="playback"
            margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
          >
            {stallAreas}
            {xAxis(false)}
            <YAxis
              domain={[0, Math.ceil(bufferTop)]}
              tickLine={false}
              axisLine={false}
              width={44}
              fontSize={11}
              tickCount={3}
              tickFormatter={(value: number) => `${value} s`}
            />
            <ReferenceLine
              y={targetBufferSec}
              stroke={NEUTRAL}
              strokeDasharray="4 4"
              ifOverflow="extendDomain"
            />
            {laneTooltip(bufferConfig, formatSec)}
            <Area
              dataKey="buffer"
              type="linear"
              stroke="var(--color-buffer)"
              fill="var(--color-buffer)"
              fillOpacity={0.12}
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ChartContainer>
      </Lane>

      <Lane
        label={
          <>
            <span>
              <Swatch color={NEUTRAL} />
              Throughput estimate
              {now?.throughput != null && (
                <span className="ml-1 text-foreground tabular">
                  {now.throughput.toPrecision(3)} Mb/s
                </span>
              )}
            </span>
            <span>
              <Swatch color={ACCENT} />
              Rung bitrate
            </span>
            <span>log scale</span>
          </>
        }
      >
        <ChartContainer config={networkConfig} className="aspect-auto h-27.5 w-full">
          <ComposedChart
            data={points}
            syncId="playback"
            margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
          >
            {stallAreas}
            {xAxis(true)}
            <YAxis
              scale="log"
              domain={["auto", "auto"]}
              allowDataOverflow
              tickLine={false}
              axisLine={false}
              width={44}
              fontSize={11}
              tickCount={4}
              tickFormatter={(value: number) =>
                value >= 10 ? value.toFixed(0) : value.toPrecision(2)
              }
            />
            {laneTooltip(networkConfig, formatMbpsValue)}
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
      </Lane>

      {shaded.length > 0 && (
        <p className="text-xs text-muted-foreground">
          <span
            aria-hidden
            className="mr-1.5 inline-block size-2.5 rounded-sm bg-warning/30 align-middle"
          />
          Shaded: playback stalled.
        </p>
      )}
    </div>
  );
}
