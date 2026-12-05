import type { BufferedRung } from "@/types/streaming";

/** One video segment as it reached the buffer: its media range and the rung it was fetched at. */
export interface BufferedSegment {
  startSec: number;
  endSec: number;
  bitrate: number;
  label: string;
}

/** Two segments starting closer than this are the same segment, fetched again. */
const SAME_SEGMENT_SEC = 0.5;

/**
 * The list with a newly buffered segment in it. A segment fetched again at another rung replaces the
 * earlier copy, which is what the buffer then holds. Kept in media order.
 */
export function recordSegment(
  segments: readonly BufferedSegment[],
  segment: BufferedSegment,
): BufferedSegment[] {
  return [
    ...segments.filter((item) => Math.abs(item.startSec - segment.startSec) >= SAME_SEGMENT_SEC),
    segment,
  ].toSorted((a, b) => a.startSec - b.startSec);
}

/**
 * How many seconds of the buffer ahead of the playhead, from `fromSec` to `toSec`, were fetched at
 * each rung, lowest bitrate first. Rungs with nothing buffered are left out.
 */
export function bufferedByRung(
  segments: readonly BufferedSegment[],
  fromSec: number,
  toSec: number,
): BufferedRung[] {
  const byBitrate = new Map<number, BufferedRung>();
  for (const segment of segments) {
    const seconds = Math.min(segment.endSec, toSec) - Math.max(segment.startSec, fromSec);
    if (seconds <= 0) {
      continue;
    }
    const entry = byBitrate.get(segment.bitrate);
    if (entry) {
      entry.seconds += seconds;
    } else {
      byBitrate.set(segment.bitrate, { bitrate: segment.bitrate, label: segment.label, seconds });
    }
  }
  return [...byBitrate.values()].toSorted((a, b) => a.bitrate - b.bitrate);
}
