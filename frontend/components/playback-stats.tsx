import type { ReactNode } from "react";

import { formatMbps, PlaybackTimeline, rungIndex } from "@/components/playback-timeline";
import { getAbrLabel } from "@/lib/streamingLabels";
import type {
  AbrAlgorithm,
  StatsSnapshot,
  StreamingMethod,
  VideoQuality,
  VideoStats,
} from "@/types/streaming";

const METHOD_LABEL: Record<StreamingMethod, string> = {
  hls: "HLS",
  dash: "DASH",
  source: "Progressive",
};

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
function describeRendition(quality: VideoQuality): string {
  return [
    `${quality.width}×${quality.height}`,
    formatCodec(quality.codec),
    quality.bitrate > 0 ? `${formatMbps(quality.bitrate)} Mb/s` : null,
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
  const { current, average } = stats;
  const ladder = method === "source" ? undefined : current.ladder;
  const playing = ladder ? rungIndex(ladder, current.quality) : -1;

  const now: Array<[string, ReactNode]> = [
    [
      "Rendition",
      current.quality ? (
        <>
          {current.quality.label}
          <Unit>{describeRendition(current.quality)}</Unit>
        </>
      ) : (
        "—"
      ),
    ],
    [
      "Rung",
      ladder && playing >= 0
        ? `${playing + 1} of ${ladder.length}`
        : method === "source"
          ? "source file"
          : "—",
    ],
    [
      "Buffer ahead",
      <>
        {current.bufferLevel.toFixed(1)}
        <Unit>s</Unit>
      </>,
    ],
    [
      "Throughput",
      <>
        {current.bandwidth.toFixed(2)}
        <Unit>Mb/s</Unit>
      </>,
    ],
    [
      "Dropped frames",
      <>
        {current.droppedFrames}
        <Unit>of {current.totalFrames}</Unit>
      </>,
    ],
  ];

  const session: Array<[string, ReactNode]> = [
    ["Most played", average.avgQuality?.label ?? "—"],
    [
      "Mean buffer",
      <>
        {average.avgBufferLevel.toFixed(1)}
        <Unit>s</Unit>
      </>,
    ],
    [
      "Mean throughput",
      <>
        {average.avgBandwidth.toFixed(2)}
        <Unit>Mb/s</Unit>
      </>,
    ],
    [
      "Dropped frames",
      <>
        {average.avgDroppedFramesRate.toFixed(2)}
        <Unit>%</Unit>
      </>,
    ],
    [
      "Stalls",
      <>
        {average.totalRebufferingEvents}
        <Unit>{average.totalRebufferingDuration.toFixed(1)} s</Unit>
      </>,
    ],
    ["Played", formatTime(average.totalPlaybackTime)],
  ];

  return (
    <section className="space-y-6" aria-label="Playback">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-sm font-medium">Playback</h2>
        <p className="text-sm text-muted-foreground">
          {METHOD_LABEL[method]}
          {method !== "source" && ` · ${getAbrLabel(abr)}`}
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
        <Values title="Now" rows={now} />
        <Values title="This session" rows={session} />
      </div>
    </section>
  );
}
