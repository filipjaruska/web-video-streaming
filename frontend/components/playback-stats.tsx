import { formatMbps, PlaybackLadder, rungIndex } from "@/components/playback-ladder";
import { PlaybackTimeline } from "@/components/playback-timeline";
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
 * "720p · 1280×720 · H.264 · 4.50 Mb/s", the rendition on screen in one line. Parts not known yet
 * are left out rather than guessed. The bitrate is the one the stream declares (HLS/DASH: the rung's
 * peak including audio; source: the file's average).
 */
function describeRendition(quality: VideoQuality): string {
  return [
    quality.label,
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

/** "Played 1:32 · 2 stalls, 3.4 s · 0.1 % of frames dropped · mostly 1080p". */
function describeSession(stats: VideoStats): string {
  const { average, current } = stats;
  const stalls =
    average.totalRebufferingEvents === 0
      ? "no stalls"
      : `${average.totalRebufferingEvents} ${average.totalRebufferingEvents === 1 ? "stall" : "stalls"}, ${average.totalRebufferingDuration.toFixed(1)} s`;
  return [
    `Played ${formatTime(average.totalPlaybackTime)}`,
    stalls,
    current.totalFrames > 0
      ? `${average.avgDroppedFramesRate.toFixed(1)} % of frames dropped`
      : null,
    average.avgQuality ? `mostly ${average.avgQuality.label}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The playback under the player: what is on screen and where it sits in its ladder, the session over
 * time, and the session's totals in one line.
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
  const { current } = stats;
  const ladder = method === "source" ? undefined : current.ladder;
  const playing = ladder ? rungIndex(ladder, current.quality) : -1;

  return (
    <section className="space-y-6 rounded-lg border p-5" aria-label="Playback">
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="text-sm">
          {current.quality ? (
            <>
              <span className="font-medium">Playing</span>{" "}
              <span className="tabular">{describeRendition(current.quality)}</span>
              {ladder && playing >= 0 && (
                <span className="ml-2 text-muted-foreground tabular">
                  rung {playing + 1} of {ladder.length}
                </span>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">Waiting for playback to start.</span>
          )}
        </p>
        <p className="text-sm text-muted-foreground">
          {METHOD_LABEL[method]}
          {method !== "source" && ` · ${getAbrLabel(abr)}`}
        </p>
      </header>

      {ladder && ladder.length > 0 ? (
        <div className="space-y-1">
          <h3 className="text-xs text-muted-foreground">Ladder, Mb/s on a log scale</h3>
          <PlaybackLadder
            ladder={ladder}
            current={current.quality}
            throughputMbps={current.bandwidth}
          />
        </div>
      ) : method === "source" ? (
        <p className="text-sm text-muted-foreground">
          The source file over byte ranges: one quality, nothing to adapt.
        </p>
      ) : null}

      {history.length > 0 && (
        <PlaybackTimeline
          history={history}
          ladder={ladder}
          stalls={stats.stalls}
          targetBufferSec={targetBufferSec}
        />
      )}

      <p className="border-t pt-4 text-sm text-muted-foreground tabular">
        {describeSession(stats)}
      </p>
    </section>
  );
}
