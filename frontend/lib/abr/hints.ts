import { segmentAt, segmentBoundaries, type LadderHints } from "@/lib/ladderHintsApi";

import type { AbrLevel } from "./rules";

/**
 * Joining a player's levels to what the pipeline measured about them.
 *
 * Players know a level by its height and the bandwidth the manifest declares, so that is the key, the
 * same one the benchmark metrics use to place a sample on a rung. Pure, so both protocols attach the
 * hints identically and the result can be tested without a player.
 */

/**
 * How far past a buffered end the next segment is looked for, seconds. A buffered range can end a
 * few milliseconds short of the segment boundary it reached.
 */
const BUFFERED_END_TOLERANCE_SEC = 0.1;

/** The hints rung a level plays: by height, and among rungs of one height by declared bandwidth. */
function rungFor(level: AbrLevel, hints: LadderHints) {
  const candidates = hints.rungs.filter((rung) => rung.height === level.height);
  if (candidates.length <= 1) {
    return candidates[0];
  }

  const distance = (declared: number | null) =>
    Math.abs(Math.log((declared ?? 1) / Math.max(level.bitrateBps, 1)));
  return candidates.reduce((best, rung) =>
    distance(rung.declaredBps) < distance(best.declaredBps) ? rung : best,
  );
}

/**
 * Each level with its measured average bitrate, quality and per-segment sizes and scores. A level
 * the hints do not describe is returned as it was, so a rule reading the new fields has to cope with
 * their absence, which is also the state of every player without hints.
 *
 * @param protocol Which packaging's segment files the player downloads.
 */
export function attachHints(
  levels: AbrLevel[],
  hints: LadderHints | null | undefined,
  protocol: "hls" | "dash",
): AbrLevel[] {
  if (!hints) {
    return levels;
  }

  return levels.map((level) => {
    const rung = rungFor(level, hints);
    if (!rung) {
      return level;
    }

    return {
      ...level,
      avgBps: rung.avgBps ?? undefined,
      quality: rung.vmaf ?? undefined,
      segmentBytes: rung.segments.map((segment) =>
        protocol === "hls" ? segment.hlsBytes : segment.dashBytes,
      ),
      segmentQuality: rung.segments.map((segment) => segment.vmaf),
    };
  });
}

/**
 * The segment the next request fetches: the one that starts where the buffer ends. Undefined
 * without hints, and once the buffer reaches the end of the video and nothing is left to fetch.
 */
export function nextSegmentIndex(
  hints: LadderHints | null | undefined,
  bufferedEndSec: number,
): number | undefined {
  if (!hints || hints.segmentsSec.length === 0) {
    return undefined;
  }

  const boundaries = segmentBoundaries(hints);
  const at = bufferedEndSec + BUFFERED_END_TOLERANCE_SEC;
  return at >= boundaries[boundaries.length - 1] ? undefined : segmentAt(boundaries, at);
}
