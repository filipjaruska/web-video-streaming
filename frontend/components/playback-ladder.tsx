import { cn } from "@/lib/utils";
import type { VideoQuality } from "@/types/streaming";

/** Mb/s to three significant digits: 7.80, 0.365, 12.4. */
export function formatMbps(bps: number): string {
  return (bps / 1_000_000).toPrecision(3);
}

function isSameRung(a: VideoQuality, b: VideoQuality | null): boolean {
  return b !== null && a.bitrate === b.bitrate && a.height === b.height;
}

/** Index of the playing rung in the ladder, or -1 when it cannot be matched. */
export function rungIndex(ladder: readonly VideoQuality[], quality: VideoQuality | null): number {
  if (!quality) return -1;
  const exact = ladder.findIndex((rung) => isSameRung(rung, quality));
  return exact >= 0 ? exact : ladder.findIndex((rung) => rung.height === quality.height);
}

/**
 * The playing ladder on a log-bitrate axis, so equal ratios get equal room: every rung as a tick
 * with its resolution above and its bitrate below, the one on screen in the accent colour, and the
 * player's throughput estimate as a caret on the same scale. What the ABR rule had to choose from,
 * and where the network stood, in one row.
 */
export function PlaybackLadder({
  ladder,
  current,
  throughputMbps,
}: {
  ladder: readonly VideoQuality[];
  current: VideoQuality | null;
  throughputMbps: number;
}) {
  const playing = rungIndex(ladder, current);
  const low = Math.log2(ladder[0].bitrate / 1.4);
  const high = Math.log2(ladder[ladder.length - 1].bitrate * 1.4);
  const position = (bps: number) =>
    Math.min(100, Math.max(0, ((Math.log2(bps) - low) / (high - low)) * 100));

  const estimateBps = throughputMbps * 1_000_000;
  const estimateAt = estimateBps > 0 ? position(estimateBps) : null;
  const beyond = estimateBps > 0 && Math.log2(estimateBps) > high;

  return (
    <div className="space-y-1">
      <div className="relative h-20" role="list" aria-label="Rungs of the playing ladder">
        {/* The axis: a hairline across the row. */}
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-px bg-border" />
        {ladder.map((rung, index) => {
          const active = index === playing;
          return (
            <div
              key={`${rung.height}-${rung.bitrate}`}
              role="listitem"
              aria-current={active ? "true" : undefined}
              className="absolute top-0 flex h-full -translate-x-1/2 flex-col items-center justify-between"
              style={{ left: `${position(rung.bitrate)}%` }}
            >
              <span
                className={cn(
                  "text-xs tabular",
                  active ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {rung.label}
              </span>
              <span
                className={cn(
                  "size-2.5 rounded-full border-2 border-background",
                  active ? "size-3.5 bg-chart-1" : "bg-muted-foreground/50",
                )}
              />
              <span
                className={cn(
                  "text-xs tabular",
                  active ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {formatMbps(rung.bitrate)}
              </span>
            </div>
          );
        })}
      </div>
      <div className="relative h-5 text-xs text-muted-foreground tabular">
        {estimateAt !== null && (
          <span
            className={cn(
              "absolute top-0 whitespace-nowrap",
              estimateAt > 70 ? "-translate-x-full" : "-translate-x-1",
            )}
            style={{ left: `${estimateAt}%` }}
          >
            {estimateAt > 70
              ? `estimate ${throughputMbps.toPrecision(3)} Mb/s${beyond ? " →" : ""} ▲`
              : `▲ estimate ${throughputMbps.toPrecision(3)} Mb/s`}
          </span>
        )}
      </div>
    </div>
  );
}
