export type StreamingMethod = "source" | "hls" | "dash";

/**
 * A moment in a playback session that a measurement cares about but a 1 Hz sample cannot capture.
 *
 * Stalls and the first frame are edges, not levels: sampling the buffer once a second says nothing
 * about exactly when playback stopped or resumed, and a stall shorter than the sampling interval
 * would not appear at all.
 */
export type PlaybackEventKind =
  /** First frame rendered. Everything before it is startup, not rebuffering. */
  "startup" | "rebufferStart" | "rebufferEnd" | "ended" | "error";

export interface PlaybackEvent {
  kind: PlaybackEventKind;
  /** `performance.now()` at the moment it happened. */
  atMs: number;
  message?: string;
}

export type AbrAlgorithm = "throughput" | "buffer" | "hybrid" | "baseline";

/** Sentinel packaging-run id for original source progressive playback. */
export const SOURCE_RUN_ID = "source";

export function isSourceRun(transcodeId: string | null | undefined): boolean {
  return !transcodeId || transcodeId === SOURCE_RUN_ID;
}

export interface StreamingConfig {
  method: StreamingMethod;
  algorithm: AbrAlgorithm;
  apiUrl: string;
  routeId: string;
}

// Video Statistics Types
export interface VideoQuality {
  width: number;
  height: number;
  bitrate: number;
  label: string; // e.g., "1080p", "720p", "480p"
  codec?: string; // e.g., "avc1.64001f" (H.264), "hev1" (H.265), "vp9"
}

export interface CurrentStats {
  quality: VideoQuality | null;
  bufferLevel: number; // in seconds
  bandwidth: number; // in Mbps
  droppedFrames: number;
  totalFrames: number;
  playbackTime: number; // in seconds
  rebufferingEvents: number;
  rebufferingDuration: number; // in seconds
  /**
   * Every rung of the playing ladder, lowest bitrate first, with bitrates measured the way
   * `quality.bitrate` is (audio included). Absent for the progressive source, which has one.
   */
  ladder?: VideoQuality[];
  /**
   * The forward buffer split by the rung each part was fetched at, lowest bitrate first, with
   * bitrates measured as `ladder` measures them. Absent for the progressive source.
   */
  bufferedByRung?: BufferedRung[];
}

/** Seconds of the forward buffer that were fetched at one rung. */
export interface BufferedRung {
  bitrate: number;
  label: string;
  seconds: number;
}

/** A finished stall, on the wall clock (`Date.now()`), as the snapshots' timestamps are. */
export interface StallInterval {
  startMs: number;
  endMs: number;
}

export interface AverageStats {
  avgQuality: VideoQuality | null;
  avgBufferLevel: number;
  avgBandwidth: number;
  avgDroppedFramesRate: number; // percentage
  totalRebufferingEvents: number;
  totalRebufferingDuration: number;
  totalPlaybackTime: number;
}

export interface VideoStats {
  current: CurrentStats;
  average: AverageStats;
  /** The session's stalls so far, oldest first. */
  stalls: StallInterval[];
}

export interface StatsSnapshot {
  timestamp: number;
  quality: VideoQuality | null;
  bufferLevel: number;
  bandwidth: number;
  droppedFrames: number;
  totalFrames: number;
  /** Media time in seconds, which advances only while playing. */
  playbackTime: number;
  /** The forward buffer split by rung, as `CurrentStats.bufferedByRung`. */
  bufferedByRung?: BufferedRung[];
}
