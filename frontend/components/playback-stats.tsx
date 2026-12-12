import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { PlaybackTimeline, rungIndex } from "@/components/playback-timeline";
import { useFormat, useLabels } from "@/hooks/useFormat";
import type { Format } from "@/lib/localeFormat";
import type {
  AbrAlgorithm,
  StatsSnapshot,
  StreamingMethod,
  VideoQuality,
  VideoStats,
} from "@/types/streaming";

function formatCodec(codec?: string): string | null {
  if (!codec) return null;
  const lower = codec.toLowerCase();
  if (lower.includes("avc") || lower.includes("h264")) return "H.264";
  if (lower.includes("hev") || lower.includes("hvc") || lower.includes("h265")) return "H.265";
  if (lower.includes("vp09") || lower.includes("vp9")) return "VP9";
  if (lower.includes("av01") || lower.includes("av1")) return "AV1";
  return codec;
}

/**
 * "1280×720 · H.264 · 4.50 Mb/s". Parts not known yet are left out rather than guessed. The bitrate
 * is the one the stream declares (HLS/DASH: the rung's peak including audio; source: the file's
 * average).
 */
function describeRendition(quality: VideoQuality, fmt: Format): string {
  return [
    `${quality.width}×${quality.height}`,
    formatCodec(quality.codec),
    quality.bitrate > 0 ? fmt.bitrate(quality.bitrate) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

/** A unit after its number, in the number's weight but muted. */
function Unit({ children }: { children: ReactNode }) {
  return <span className="ml-1 text-muted-foreground">{children}</span>;
}

function Values({ title, rows }: { title: string; rows: Array<[string, ReactNode]> }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h3>
      <dl className="text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 border-b py-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right tabular">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The playback under the player: the session over time in two charts, then the live and the
 * session values as plain label and value rows.
 */
export function PlaybackStats({
  stats,
  history,
  method,
  abr,
  targetBufferSec,
}: {
  stats: VideoStats;
  /** The per-sample series, read through `getSnapshots()`; re-read on every stats update. */
  history: readonly StatsSnapshot[];
  method: StreamingMethod;
  abr: AbrAlgorithm;
  targetBufferSec: number;
}) {
  const t = useTranslations("PlaybackStats");
  const common = useTranslations("Common");
  const fmt = useFormat();
  const labels = useLabels();
  const { current, average } = stats;
  const ladder = method === "source" ? undefined : current.ladder;
  const playing = ladder ? rungIndex(ladder, current.quality) : -1;
  // Before the first sample every value would read as a measured zero, so each shows a dash.
  const started = history.length > 0 || average.totalPlaybackTime > 0;
  const measured = (value: ReactNode) => (started ? value : "—");

  const now: Array<[string, ReactNode]> = [
    [
      common("rendition"),
      current.quality ? (
        <>
          {current.quality.label}
          <Unit>{describeRendition(current.quality, fmt)}</Unit>
        </>
      ) : (
        "—"
      ),
    ],
    [
      common("rung"),
      ladder && playing >= 0
        ? t("rungOf", { rung: playing + 1, count: ladder.length })
        : method === "source"
          ? t("sourceFile")
          : "—",
    ],
    [
      common("bufferAhead"),
      measured(
        <>
          {fmt.toFixed(current.bufferLevel, 1)}
          <Unit>s</Unit>
        </>,
      ),
    ],
    [
      common("throughput"),
      measured(
        <>
          {fmt.toFixed(current.bandwidth, 2)}
          <Unit>Mb/s</Unit>
        </>,
      ),
    ],
    [
      t("droppedFrames"),
      measured(
        <>
          {current.droppedFrames}
          <Unit>{t("ofFrames", { total: current.totalFrames })}</Unit>
        </>,
      ),
    ],
  ];

  const session: Array<[string, ReactNode]> = [
    [t("mostPlayed"), average.avgQuality?.label ?? "—"],
    [
      t("meanBuffer"),
      measured(
        <>
          {fmt.toFixed(average.avgBufferLevel, 1)}
          <Unit>s</Unit>
        </>,
      ),
    ],
    [
      t("meanThroughput"),
      measured(
        <>
          {fmt.toFixed(average.avgBandwidth, 2)}
          <Unit>Mb/s</Unit>
        </>,
      ),
    ],
    [
      t("droppedFrames"),
      measured(
        <>
          {fmt.toFixed(average.avgDroppedFramesRate, 2)}
          <Unit>%</Unit>
        </>,
      ),
    ],
    [
      t("stalls"),
      measured(
        t("stallsValue", {
          count: average.totalRebufferingEvents,
          seconds: fmt.toFixed(average.totalRebufferingDuration, 1),
        }),
      ),
    ],
    [t("played"), measured(formatTime(average.totalPlaybackTime))],
  ];

  return (
    <section className="space-y-6" aria-label={t("title")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-sm font-medium">{t("title")}</h2>
        <p className="text-sm text-muted-foreground">
          {method === "source" ? t("progressive") : method.toUpperCase()}
          {method !== "source" && ` · ${labels.abr(abr)}`}
        </p>
      </div>

      {/* Mounted from the start and empty until the first sample, so nothing moves when playback
          begins, and a restart only clears the values. */}
      <PlaybackTimeline
        history={history}
        ladder={ladder}
        stalls={stats.stalls}
        targetBufferSec={targetBufferSec}
      />

      <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
        <Values title={t("now")} rows={now} />
        <Values title={common("thisSession")} rows={session} />
      </div>
    </section>
  );
}
