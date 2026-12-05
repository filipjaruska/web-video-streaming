import { currentDocument } from "@/lib/env";

/**
 * What the pipeline measured about one packaged ladder, in the form a player can use. Built by the
 * backend from the packaged files and the stored scores (`backend/Analysis/LadderHints.cs`).
 */
export interface LadderHints {
  transcodeId: string;
  /** Nominal segment length the ladder was packaged at, seconds. */
  segmentSec: number;
  /** Every segment's real duration, seconds, in order. The same in every rung. */
  segmentsSec: number[];
  /** Average bitrate of the shared audio track, which shares the link with the video. */
  audioAvgBps: number | null;
  /** Ascending by declared bandwidth. */
  rungs: LadderHintsRung[];
}

export interface LadderHintsRung {
  label: string;
  height: number;
  /** The bandwidth the manifests declare: the video's peak segment rate plus audio. */
  declaredBps: number | null;
  /** Measured average bitrate of the video stream. */
  avgBps: number | null;
  /** Harmonic mean VMAF of the whole rung. */
  vmaf: number | null;
  segments: LadderHintsSegment[];
}

export interface LadderHintsSegment {
  /** Size of the HLS media segment, bytes, video only. Null when the files could not be matched. */
  hlsBytes: number | null;
  dashBytes: number | null;
  /** Harmonic mean VMAF over the frames of this segment. */
  vmaf: number | null;
}

/**
 * Hints already loaded on this page, keyed by API, video and ladder. A scored ladder's hints never
 * change, so once loaded they are kept: a benchmark sweep loads every ladder's before its first run,
 * and the player then has them before its first request, which an informed rule opens by.
 */
const loaded = new Map<string, LadderHints>();
const cacheKey = (apiUrl: string, routeId: string, transcodeId: string) =>
  `${apiUrl}|${routeId}|${transcodeId.replace(/-/g, "").toLowerCase()}`;

/** True once every rung and segment is scored, after which the hints are final. */
function isComplete(hints: LadderHints): boolean {
  return (
    hints.rungs.length > 0 &&
    hints.rungs.every((rung) => rung.vmaf !== null && rung.segments.every((s) => s.vmaf !== null))
  );
}

/** The hints of a ladder this page has already loaded, or null. */
export function cachedLadderHints(
  apiUrl: string,
  routeId: string,
  transcodeId: string,
): LadderHints | null {
  return loaded.get(cacheKey(apiUrl, routeId, transcodeId)) ?? null;
}

export async function getLadderHints(
  apiUrl: string,
  routeId: string,
  transcodeId: string,
): Promise<LadderHints> {
  const cached = cachedLadderHints(apiUrl, routeId, transcodeId);
  if (cached) {
    return cached;
  }

  const res = await fetch(
    `${apiUrl}/api/videos/${routeId}/transcodes/${transcodeId}/hints`,
    currentDocument(),
  );

  if (!res.ok) {
    throw new Error(`Failed to load ladder hints: ${res.status}`);
  }

  const hints = (await res.json()) as LadderHints;
  if (isComplete(hints)) {
    loaded.set(cacheKey(apiUrl, routeId, transcodeId), hints);
  }
  return hints;
}

/** Start of each segment on the media timeline, seconds, plus the end of the last one. */
export function segmentBoundaries(hints: Pick<LadderHints, "segmentsSec">): number[] {
  const boundaries = [0];
  for (const duration of hints.segmentsSec) {
    boundaries.push(boundaries[boundaries.length - 1] + duration);
  }
  return boundaries;
}

/**
 * The segment on screen at a media time: the last one that starts at or before it. Times past the
 * end land on the last segment, since the final frame stays on screen when playback ends.
 */
export function segmentAt(boundaries: number[], playbackSec: number): number {
  const count = boundaries.length - 1;
  if (count <= 0) {
    return -1;
  }

  let index = 0;
  while (index + 1 < count && boundaries[index + 1] <= playbackSec) {
    index++;
  }
  return index;
}
