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

/** How close to the end of the buffered media the playhead must be for a wait to be the end, seconds: six frames. */
export const END_OF_MEDIA_TOLERANCE_SEC = 0.25;

/**
 * Whether a "waiting" is the end of the video rather than a stall: the last segment is in, and the
 * playhead has reached the end of the last buffered range.
 *
 * The end is read from the buffer, not from the duration the player reports. dash.js reports a
 * duration a little longer than the media it buffers, so on some videos the playhead stopped more
 * than six frames short of it with nothing left to play, and the wait was recorded as a stall until
 * the runner's timeout. The last segment is in when the furthest buffered segment ends within half a
 * segment of that duration, since any segment still to come would reach a whole segment past it.
 * Without segments, as for the source file, the buffered media must reach the duration itself.
 */
export function reachedEndOfMedia({
  currentSec,
  bufferedEndSec,
  lastSegmentEndSec,
  durationSec,
  segmentSec,
}: {
  currentSec: number;
  bufferedEndSec: number;
  /** End of the furthest segment buffered, or the buffered end where there are no segments. */
  lastSegmentEndSec: number;
  durationSec: number;
  /** Segment length; 0 where there are no segments. */
  segmentSec: number;
}): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return false;
  }
  const lastSegmentIn =
    lastSegmentEndSec >= durationSec - Math.max(segmentSec / 2, END_OF_MEDIA_TOLERANCE_SEC);
  return lastSegmentIn && currentSec >= bufferedEndSec - END_OF_MEDIA_TOLERANCE_SEC;
}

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
