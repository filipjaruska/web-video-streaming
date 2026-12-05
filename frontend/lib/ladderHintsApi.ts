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

export async function getLadderHints(
  apiUrl: string,
  routeId: string,
  transcodeId: string,
): Promise<LadderHints> {
  const res = await fetch(
    `${apiUrl}/api/videos/${routeId}/transcodes/${transcodeId}/hints`,
    currentDocument(),
  );

  if (!res.ok) {
    throw new Error(`Failed to load ladder hints: ${res.status}`);
  }

  return res.json() as Promise<LadderHints>;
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
