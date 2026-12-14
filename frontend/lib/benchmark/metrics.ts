import { segmentAt } from "@/lib/ladderHintsApi";

import type {
  BenchmarkEvent,
  BenchmarkMetrics,
  BenchmarkSample,
  BenchmarkTrace,
  LadderQuality,
  LadderRung,
} from "./types";

/**
 * Derives every playback metric the benchmark reports from one trace.
 *
 * Pure and player-agnostic on purpose. These definitions decide whether a difference between two
 * configurations is real, so they are fixed in one place and tested against hand-computed traces
 * rather than being spread across the collection code.
 */

/**
 * Samples a rung must hold before recovery counts as achieved.
 *
 * Without a dwell requirement a single optimistic switch back — immediately abandoned — would be
 * recorded as a full recovery, which flatters exactly the oscillating behaviour the measurement is
 * meant to expose.
 */
const RECOVERY_DWELL_SAMPLES = 3;

/** Longest media-time step credited to one sample; a larger jump is a seek, not playback. */
const MAX_SAMPLE_STEP_SEC = 5;

/**
 * How close to the end of the video the last sample must have played and buffered for a wait that
 * follows it to be the end of the video, seconds.
 */
export const END_OF_MEDIA_SLACK_SEC = 1;

/**
 * When a run's final wait was the end of the video rather than a stall, the moment it began; null
 * when it was a stall or the run ended normally.
 *
 * About one DASH run in ten never received "ended": the whole video had played or was buffered, the
 * buffer drained in the last second, the element fired "waiting", and the runner waited until its
 * timeout. Recorded as a stall, that wait is a minute the viewer never sat through. It is told apart
 * from a real stall by three things together: it is still open when the run ends, the run has no
 * "ended" event, and the last sample before it had played and buffered the media to within
 * {@link END_OF_MEDIA_SLACK_SEC} of the video's end.
 *
 * @param mediaEndSec The video's length. Without it no wait is reclassified.
 */
export function endOfMediaAt(trace: BenchmarkTrace, mediaEndSec?: number | null): number | null {
  if (mediaEndSec == null || !Number.isFinite(mediaEndSec)) {
    return null;
  }
  if (trace.events.some((event) => event.kind === "ended")) {
    return null;
  }

  let openedAt: number | null = null;
  for (const event of trace.events) {
    if (event.kind === "rebufferStart" && openedAt === null) {
      openedAt = event.atMs;
    } else if (event.kind === "rebufferEnd") {
      openedAt = null;
    }
  }
  if (openedAt === null) {
    return null;
  }

  const before = trace.samples.filter((sample) => sample.atMs <= openedAt);
  const last = before[before.length - 1];
  return last && last.playbackSec + last.bufferSec >= mediaEndSec - END_OF_MEDIA_SLACK_SEC
    ? openedAt
    : null;
}

/** Below this position, seconds, a jump from the end of the video is a jump back to its start. */
export const RESTART_BELOW_SEC = 1;

/**
 * When a run played the video again from the start after reaching its end, the moment of the first
 * sample after the jump; null when it did not.
 *
 * In some DASH runs the player reached the end, jumped back to the start and played the video
 * again, two or three times before the run ended. dash.js seeks to the end of the stream when
 * playback stalls just before it, and the player library takes a seek that lands there for a
 * request to play, which on media at its end starts it over. A jump is a sample whose position
 * falls from within {@link END_OF_MEDIA_SLACK_SEC} of the video's end to below
 * {@link RESTART_BELOW_SEC}.
 *
 * @param mediaEndSec The video's length. Without it no run is cut.
 */
export function restartAt(trace: BenchmarkTrace, mediaEndSec?: number | null): number | null {
  if (mediaEndSec == null || !Number.isFinite(mediaEndSec)) {
    return null;
  }
  const jump = trace.samples.findIndex(
    (sample, index) =>
      index > 0 &&
      trace.samples[index - 1].playbackSec >= mediaEndSec - END_OF_MEDIA_SLACK_SEC &&
      sample.playbackSec < RESTART_BELOW_SEC,
  );
  return jump < 0 ? null : trace.samples[jump].atMs;
}

/**
 * The trace up to a jump back to the start, when there was one. Samples and events from the jump on
 * are dropped, and so is the end of a stall that only the jump ended: a wait at the end of the video
 * then reads as one still open, which {@link endOfMediaAt} takes for the end of the video.
 */
function cutAtRestart(trace: BenchmarkTrace, mediaEndSec?: number | null): BenchmarkTrace {
  const cutAt = restartAt(trace, mediaEndSec);
  if (cutAt === null) {
    return trace;
  }
  const samples = trace.samples.filter((sample) => sample.atMs < cutAt);
  const lastSampleAt = samples.at(-1)?.atMs ?? 0;
  return {
    samples,
    events: trace.events.filter(
      (event) => event.atMs < cutAt && !(event.kind === "rebufferEnd" && event.atMs > lastSampleAt),
    ),
    durationMs: cutAt,
  };
}

/**
 * The trace as it should have ended. A run that started the video over is cut where it did, and
 * when its final wait was the end of the video, the run ends where that wait began and the wait is
 * dropped. Otherwise the trace as recorded.
 */
function endedAtMedia(recorded: BenchmarkTrace, mediaEndSec?: number | null): BenchmarkTrace {
  const trace = cutAtRestart(recorded, mediaEndSec);
  const endAt = endOfMediaAt(trace, mediaEndSec);
  if (endAt === null) {
    return trace;
  }
  return {
    samples: trace.samples.filter((sample) => sample.atMs <= endAt),
    events: trace.events.filter((event) => event.atMs < endAt || event.kind !== "rebufferStart"),
    durationMs: endAt,
  };
}

function firstEvent<K extends BenchmarkEvent["kind"]>(
  events: BenchmarkEvent[],
  kind: K,
): Extract<BenchmarkEvent, { kind: K }> | undefined {
  return events.find((event): event is Extract<BenchmarkEvent, { kind: K }> => event.kind === kind);
}

/**
 * Total stalled time after the first frame, and how many stalls made it up.
 *
 * Anything before the startup event is the initial buffering, which is already reported as startup
 * time; counting it again here would charge one delay to two metrics.
 */
function measureRebuffering(
  events: BenchmarkEvent[],
  startupMs: number,
  durationMs: number,
): { count: number; totalMs: number } {
  let count = 0;
  let totalMs = 0;
  let openedAt: number | null = null;

  for (const event of events) {
    if (event.kind === "rebufferStart" && openedAt === null) {
      openedAt = event.atMs;
      continue;
    }

    if (event.kind === "rebufferEnd" && openedAt !== null) {
      const start = Math.max(openedAt, startupMs);
      if (event.atMs > start) {
        count++;
        totalMs += event.atMs - start;
      }

      openedAt = null;
    }
  }

  // A stall still open when the run ended is real and must be charged to the run, otherwise a
  // configuration that stalls permanently would score a perfect buffering ratio.
  if (openedAt !== null) {
    const start = Math.max(openedAt, startupMs);
    if (durationMs > start) {
      count++;
      totalMs += durationMs - start;
    }
  }

  return { count, totalMs };
}

function mean(values: number[]): number {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

/**
 * Mean forward buffer while playing, seconds. Samples are only taken during playback, so a stall
 * does not pull it toward the empty buffer that caused it — that is what the buffering ratio is for.
 */
function averageBuffer(samples: BenchmarkSample[], startupMs: number): number {
  return mean(
    samples.filter((sample) => sample.atMs >= startupMs).map((sample) => sample.bufferSec),
  );
}

/**
 * Mean of the throughput estimate the player reports, bits per second, over the samples that had
 * one. Each player estimates its own way — hls.js an exponentially weighted mean, dash.js a mean of
 * recent segments, HTTP Range from resource timing — so it describes the link, not the algorithm.
 */
function averageThroughput(samples: BenchmarkSample[], startupMs: number): number {
  return mean(
    samples
      .filter((sample) => sample.atMs >= startupMs && sample.bandwidthBps > 0)
      .map((sample) => sample.bandwidthBps),
  );
}

/** Rung indices in sample order, restricted to playback and to samples that reported a rung. */
function rungSeries(samples: BenchmarkSample[], startupMs: number): number[] {
  return samples
    .filter((sample) => sample.atMs >= startupMs && sample.rungIndex >= 0)
    .map((sample) => sample.rungIndex);
}

/** Every change in rung, as +1 for a step up and -1 for a step down. */
function switchDirections(rungs: number[]): number[] {
  const directions: number[] = [];

  for (let i = 1; i < rungs.length; i++) {
    if (rungs[i] !== rungs[i - 1]) {
      directions.push(rungs[i] > rungs[i - 1] ? 1 : -1);
    }
  }

  return directions;
}

/**
 * The rung a sample was played on: by height, and among rungs that share a height by the declared
 * bandwidth the player reports for the level. Undefined when the ladder is unknown or the sample
 * cannot be placed.
 */
export function rungOf(sample: BenchmarkSample, ladder?: LadderQuality): LadderRung | undefined {
  if (!ladder || !sample.height) {
    return undefined;
  }

  const candidates = ladder.rungs.filter((rung) => rung.height === sample.height);
  if (candidates.length <= 1) {
    return candidates[0];
  }

  if (sample.bitrateBps <= 0) {
    return undefined;
  }

  const distance = (rung: LadderRung) => Math.abs(Math.log(rung.declaredBps / sample.bitrateBps));
  return candidates.reduce((best, rung) => (distance(rung) < distance(best) ? rung : best));
}

/**
 * Mean bitrate weighted by how long each rung was actually held.
 *
 * An unweighted mean over samples would let a rung that lasted one second count as much as one that
 * lasted a minute, which is not what "the quality the viewer got" means.
 *
 * Each rung counts at its measured average video bitrate when the ladder's analysis provides it. The
 * players only know the declared bandwidth — the peak segment rate plus audio — which overstates what
 * a rung actually costs, by about 15 % on the ladders here.
 */
function timeWeightedBitrate(
  samples: BenchmarkSample[],
  durationMs: number,
  ladder?: LadderQuality,
): number {
  let weighted = 0;
  let total = 0;

  for (let i = 0; i < samples.length; i++) {
    const until = i + 1 < samples.length ? samples[i + 1].atMs : durationMs;
    const dt = until - samples[i].atMs;
    if (dt <= 0) {
      continue;
    }

    const measured = rungOf(samples[i], ladder)?.bitrateBps;
    weighted += (measured ?? samples[i].bitrateBps) * dt;
    total += dt;
  }

  return total > 0 ? weighted / total : 0;
}

/**
 * Share of the played media time spent at each rendition height.
 *
 * Weighted by how far the media clock advanced from one sample to the next rather than by wall
 * time. A wall-clock gap that spans a stall would otherwise charge the stalled seconds to whichever
 * rung happened to be on screen, and a stalling configuration would look as if it had held its rung.
 * The last sample has no successor and is credited with the median step.
 */
function resolutionShare(samples: BenchmarkSample[], startupMs: number): Record<number, number> {
  const share = mediaTimeShare(samples, startupMs, (sample) => sample.height);
  return Object.fromEntries(share);
}

/**
 * Share of the played media time spent on each rung, keyed by label — the per-rung counterpart of
 * {@link resolutionShare}, since a ladder may repeat a resolution. Null when a played sample cannot
 * be placed on a rung, since a share over part of the run would describe nobody's session.
 */
function rungShare(
  samples: BenchmarkSample[],
  startupMs: number,
  ladder: LadderQuality,
): Map<string, number> | null {
  const unplaced = samples.some(
    (sample) => sample.atMs >= startupMs && sample.height > 0 && !rungOf(sample, ladder),
  );
  return unplaced
    ? null
    : mediaTimeShare(samples, startupMs, (sample) => rungOf(sample, ladder)!.label);
}

/**
 * The samples taken while playing, each with the media time it is credited with: the step to the
 * next sample, zero for a seek, and the median step for the last one.
 */
function playingSteps(
  samples: BenchmarkSample[],
  startupMs: number,
): Array<{ sample: BenchmarkSample; step: number }> {
  const playing = samples.filter((sample) => sample.atMs >= startupMs && sample.height > 0);

  const steps: number[] = [];
  for (let i = 0; i + 1 < playing.length; i++) {
    const step = playing[i + 1].playbackSec - playing[i].playbackSec;
    steps.push(step > 0 && step <= MAX_SAMPLE_STEP_SEC ? step : 0);
  }

  const ordered = steps.filter((step) => step > 0).toSorted((a, b) => a - b);
  const typicalStep = ordered.length > 0 ? ordered[Math.floor(ordered.length / 2)] : 1;

  return playing.map((sample, index) => ({
    sample,
    step: index < steps.length ? steps[index] : typicalStep,
  }));
}

/** Media-time share of the playing samples by a key, as described on {@link resolutionShare}. */
function mediaTimeShare<K>(
  samples: BenchmarkSample[],
  startupMs: number,
  keyOf: (sample: BenchmarkSample) => K,
): Map<K, number> {
  const playing = playingSteps(samples, startupMs);
  if (playing.length === 0) {
    return new Map();
  }

  const seconds = new Map<K, number>();
  for (const { sample, step } of playing) {
    const key = keyOf(sample);
    seconds.set(key, (seconds.get(key) ?? 0) + step);
  }

  const total = Array.from(seconds.values()).reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    return new Map();
  }

  return new Map(Array.from(seconds, ([key, value]) => [key, value / total]));
}

/**
 * Harmonic VMAF of each rung played, weighted by its share of played media time: the quality the
 * viewer actually received.
 *
 * Needed because time-weighted bitrate cannot compare ladders: a more efficient ladder reaches the
 * same quality at a lower bitrate and would score worse on it. Null when the ladder's scores are
 * unknown, or when a rung that was played has no measured score — averaging over only part of the
 * run would report a quality nobody measured. Two rungs of one resolution count at their own scores.
 */
function deliveredVmaf(byRung: Map<string, number> | null, ladder?: LadderQuality): number | null {
  if (!ladder || !byRung || byRung.size === 0) {
    return null;
  }

  let total = 0;
  for (const [label, fraction] of byRung) {
    const vmaf = ladder.rungs.find((rung) => rung.label === label)?.vmaf;
    if (vmaf === undefined) {
      return null;
    }

    total += fraction * vmaf;
  }

  return total;
}

/** True when the ladder's hints give every rung a score per segment. */
function scoredBySegment(
  ladder?: LadderQuality,
): ladder is LadderQuality & { segmentBoundaries: number[] } {
  return (
    !!ladder?.segmentBoundaries &&
    ladder.segmentBoundaries.length > 1 &&
    ladder.rungs.every((rung) => rung.segmentVmaf?.length === ladder.segmentBoundaries!.length - 1)
  );
}

/**
 * Delivered VMAF read per segment: each played second is credited with the score of the segment that
 * was on screen, at the rung it was played at, weighted by media time like the per-rung form.
 *
 * A rung's mean hides how quality moves along the video. A rule that picks a rung per segment can only
 * be judged this way, since it may play a cheap rung exactly where that rung scores well. Null when a
 * played sample cannot be placed on a rung or its segment has no score.
 */
function deliveredVmafBySegment(
  samples: BenchmarkSample[],
  startupMs: number,
  ladder: LadderQuality & { segmentBoundaries: number[] },
): number | null {
  const playing = playingSteps(samples, startupMs);
  let weighted = 0;
  let total = 0;

  for (const { sample, step } of playing) {
    const rung = rungOf(sample, ladder);
    const vmaf = rung?.segmentVmaf?.[segmentAt(ladder.segmentBoundaries, sample.playbackSec)];
    if (vmaf === undefined || vmaf === null) {
      return null;
    }

    weighted += vmaf * step;
    total += step;
  }

  return total > 0 ? weighted / total : null;
}

/** Share of played media time on the ladder's top rung — the highest-bitrate one. */
function topRungShare(byRung: Map<string, number> | null, ladder?: LadderQuality): number | null {
  if (!ladder || !byRung || byRung.size === 0) {
    return null;
  }

  const top = ladder.rungs.reduce((best, rung) =>
    rung.declaredBps > best.declaredBps ? rung : best,
  );
  return byRung.get(top.label) ?? 0;
}

/**
 * Time from the first marked network change to sustained recovery of the pre-change rung.
 *
 * Returns null when nothing was marked, and also when quality never actually fell after the change —
 * there is no recovery to time if nothing was lost, and reporting zero there would be indistinguishable
 * from an instant recovery.
 */
function measureRecovery(samples: BenchmarkSample[], events: BenchmarkEvent[]): number | null {
  const transition = firstEvent(events, "networkTransition");
  if (!transition) {
    return null;
  }

  const before = samples.filter((sample) => sample.atMs < transition.atMs && sample.rungIndex >= 0);
  const after = samples.filter((sample) => sample.atMs >= transition.atMs && sample.rungIndex >= 0);
  if (before.length === 0 || after.length === 0) {
    return null;
  }

  const baseline = before[before.length - 1].rungIndex;
  const dropAt = after.findIndex((sample) => sample.rungIndex < baseline);
  if (dropAt < 0) {
    return null;
  }

  for (let i = dropAt; i <= after.length - RECOVERY_DWELL_SAMPLES; i++) {
    const held = after
      .slice(i, i + RECOVERY_DWELL_SAMPLES)
      .every((sample) => sample.rungIndex >= baseline);

    if (held) {
      return after[i].atMs - transition.atMs;
    }
  }

  return null;
}

/**
 * @param ladder Top rung and measured VMAF of the ladder that was played. Without it the resolution
 * share is still reported, but the top-rung share and the delivered VMAF cannot be.
 * @param mediaEndSec The video's length. With it, a final wait that was the end of the video ends
 * the run where it began, for every metric (see {@link endOfMediaAt}).
 */
export function computeMetrics(
  trace: BenchmarkTrace,
  ladder?: LadderQuality,
  mediaEndSec?: number | null,
): BenchmarkMetrics {
  const { samples, events, durationMs } = endedAtMedia(trace, mediaEndSec);
  const startup = firstEvent(events, "startup");
  const startupMs = startup?.atMs ?? null;

  const empty: BenchmarkMetrics = {
    startupMs,
    sessionMs: durationMs,
    rebufferCount: 0,
    rebufferMs: 0,
    bufferingRatio: 0,
    avgBufferSec: 0,
    qualitySwitches: 0,
    oscillations: 0,
    timeWeightedBitrateBps: 0,
    avgThroughputBps: 0,
    resolutionShare: {},
    topRungShare: null,
    timeWeightedVmaf: null,
    droppedFrameRatio: 0,
    recoveryMs: null,
  };

  // Nothing ever rendered, so there is no playback to describe. Startup stays null rather than
  // being reported as zero, which would read as instantaneous rather than as never.
  if (startupMs === null) {
    return empty;
  }

  const rebuffering = measureRebuffering(events, startupMs, durationMs);
  const playingWindowMs = Math.max(0, durationMs - startupMs);
  const rungs = rungSeries(samples, startupMs);
  const directions = switchDirections(rungs);
  const share = resolutionShare(samples, startupMs);
  const byRung = ladder ? rungShare(samples, startupMs, ladder) : null;

  let oscillations = 0;
  for (let i = 1; i < directions.length; i++) {
    if (directions[i] !== directions[i - 1]) {
      oscillations++;
    }
  }

  const last = samples[samples.length - 1];

  return {
    startupMs,
    sessionMs: durationMs,
    rebufferCount: rebuffering.count,
    rebufferMs: rebuffering.totalMs,
    bufferingRatio: playingWindowMs > 0 ? rebuffering.totalMs / playingWindowMs : 0,
    avgBufferSec: averageBuffer(samples, startupMs),
    qualitySwitches: directions.length,
    oscillations,
    timeWeightedBitrateBps: timeWeightedBitrate(samples, durationMs, ladder),
    avgThroughputBps: averageThroughput(samples, startupMs),
    resolutionShare: share,
    topRungShare: topRungShare(byRung, ladder),
    timeWeightedVmaf: scoredBySegment(ladder)
      ? deliveredVmafBySegment(samples, startupMs, ladder)
      : deliveredVmaf(byRung, ladder),
    droppedFrameRatio: last && last.totalFrames > 0 ? last.droppedFrames / last.totalFrames : 0,
    recoveryMs: measureRecovery(samples, events),
  };
}

/**
 * Delivered VMAF in steady state: the same media-time-weighted quality as `timeWeightedVmaf`, over
 * the samples from `fromSec` of media time onwards.
 *
 * The first segment's rung is the player's opening guess, set by the declared bitrates and the
 * initial throughput estimate rather than by the adaptation under test. On ~30 s videos with 6 s
 * segments it is a fifth of the session, so the whole-session figure largely reflects that guess.
 * Null when the run never started, the ladder is unknown, or nothing played past `fromSec`.
 */
export function steadyStateVmaf(
  trace: BenchmarkTrace,
  ladder: LadderQuality | undefined,
  fromSec: number,
): number | null {
  const startup = firstEvent(trace.events, "startup");
  if (!startup || !ladder) {
    return null;
  }

  const tail = trace.samples.filter((sample) => sample.playbackSec >= fromSec);
  if (scoredBySegment(ladder)) {
    return deliveredVmafBySegment(tail, startup.atMs, ladder);
  }

  return deliveredVmaf(rungShare(tail, startup.atMs, ladder), ladder);
}

/**
 * Mean and sample standard deviation, which is what the results tables print per cell.
 *
 * Sample (n−1) rather than population (÷n) because repetitions of a cell are a sample of the runs
 * that could have happened. SI/TI in `feature/analysis/siti-chart.tsx` uses the population form for
 * the opposite reason — it covers every frame of the video. The two are meant to differ.
 */
export function summarize(values: number[]): { mean: number; stdDev: number } {
  const usable = values.filter((value) => Number.isFinite(value));
  if (usable.length === 0) {
    return { mean: 0, stdDev: 0 };
  }

  const average = usable.reduce((sum, value) => sum + value, 0) / usable.length;
  if (usable.length < 2) {
    return { mean: average, stdDev: 0 };
  }

  // Sample standard deviation (n−1): these repetitions are a sample of possible runs, not the
  // entire population of them.
  const variance =
    usable.reduce((sum, value) => sum + (value - average) ** 2, 0) / (usable.length - 1);

  return { mean: average, stdDev: Math.sqrt(variance) };
}

/** Mean of several runs' resolution shares; a height one run never played counts as zero for it. */
export function meanResolutionShare(
  shares: Array<Record<number | string, number>>,
): Record<string, number> {
  const usable = shares.filter((share) => Object.keys(share).length > 0);
  if (usable.length === 0) {
    return {};
  }

  const heights = new Set(usable.flatMap((share) => Object.keys(share)));
  return Object.fromEntries(
    Array.from(heights, (height) => [
      height,
      usable.reduce((sum, share) => sum + (share[height] ?? 0), 0) / usable.length,
    ]),
  );
}

/** "1080p 71 % · 720p 20 % · 480p 9 %", highest first; shares under half a percent are left out. */
export function describeResolutionShare(
  share: Record<number | string, number> | null | undefined,
): string {
  const parts = Object.entries(share ?? {})
    .map(([height, fraction]) => [Number(height), fraction] as const)
    .filter(([height, fraction]) => Number.isFinite(height) && fraction >= 0.005)
    .toSorted((a, b) => b[0] - a[0])
    .map(([height, fraction]) => `${height}p ${Math.round(fraction * 100)} %`);

  return parts.length > 0 ? parts.join(" · ") : "—";
}

/** CSV form, highest first: "1080:0.7123;720:0.2011". */
export function encodeResolutionShare(
  share: Record<number | string, number> | null | undefined,
): string {
  return Object.entries(share ?? {})
    .toSorted((a, b) => Number(b[0]) - Number(a[0]))
    .map(([height, fraction]) => `${height}:${fraction.toFixed(4)}`)
    .join(";");
}
