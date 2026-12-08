import {
  VARIABLE_NETWORK_SCHEDULE,
  type BenchmarkEvent,
  type BenchmarkSample,
  type BenchmarkTrace,
  type NetworkProfile,
} from "@/lib/benchmark/types";
import type { LadderHints } from "@/lib/ladderHintsApi";
import {
  INITIAL_BANDWIDTH_BPS,
  SEGMENT_SEC,
  TARGET_BUFFER_SEC,
  targetBufferFor,
} from "@/lib/streamingConfig";

import { createDecider, type AbrRuleName, type StateReader } from "./driver";
import type { AbrLevel } from "./rules";

/**
 * Plays a packaged ladder offline: the same decider the browser drives (`createDecider`), fed by a
 * model of the shaped link, the player's throughput estimate and its buffer.
 *
 * The rules are pure functions and the network a run is played under is a fixed schedule, so the
 * only parts a simulation has to model are what the server and the player do around the rules. Each
 * part follows the code it stands in for, and the model is checked against stored browser runs
 * before it is trusted. A run takes milliseconds, so rule constants and network rates can be swept
 * where the browser matrix can only sample.
 *
 * Checked against 653 stored runs on the fixed profiles (4G, 3G, unshaped), the simulated rung
 * matched the measured one on 97.6 % of segments, delivered VMAF differed by 0.14 at the median, and
 * 650 runs agreed on whether playback stalled. Throughput and hybrid agree on 94 to 99 % of segments
 * on every profile and protocol. The buffer rule on HLS agrees on 86 to 90 %: there the browser stays
 * on the low rung one segment longer, which fits hls.js reading the media element's buffer, bounded
 * by whichever of audio and video ends first, where the model downloads them as one.
 */

/** A network as the server shapes it: a rate, a round trip before each response, and a loss rate. */
export interface LinkShape {
  bitsPerSecond: number;
  roundTripSec: number;
  /** Share of packets lost, 0 to 1. */
  loss: number;
}

/** `NetworkShapingMiddleware.Shapes` in backend/Api/Streaming/NetworkShaping.cs. */
const SHAPES: Record<"fourG" | "threeG", LinkShape> = {
  fourG: { bitsPerSecond: 20_000_000, roundTripSec: 0.04, loss: 0.01 },
  threeG: { bitsPerSecond: 2_000_000, roundTripSec: 0.1, loss: 0.05 },
};

/**
 * The unshaped profile, served from a nearby backend. Its rate is not a property of the profile, so
 * results under it say only that the link is not the constraint.
 */
const UNSHAPED: LinkShape = { bitsPerSecond: 200_000_000, roundTripSec: 0.005, loss: 0 };

/** Bytes per chunk the server releases at once, and per packet loss is drawn for. */
const CHUNK_BYTES = 16 * 1024;
const PACKET_BYTES = 1448;

/** The link's shape `sinceStartSec` into a run, the variable profile following its schedule. */
export function shapeAt(profile: NetworkProfile, sinceStartSec: number): LinkShape {
  if (profile === "standard") {
    return UNSHAPED;
  }
  if (profile !== "variable") {
    return SHAPES[profile];
  }

  let current = VARIABLE_NETWORK_SCHEDULE[0].profile;
  for (const phase of VARIABLE_NETWORK_SCHEDULE) {
    if (sinceStartSec * 1000 >= phase.fromMs) {
      current = phase.profile;
    }
  }
  return current === "standard" ? UNSHAPED : SHAPES[current];
}

/**
 * How long a response waits at its end for a lost packet's retransmission, on average. The server
 * holds what follows a lost packet back by one round trip, so a response is late when a packet of
 * its last chunk was lost.
 */
function expectedTailHoldSec(shape: LinkShape): number {
  const packetsPerChunk = Math.ceil(CHUNK_BYTES / PACKET_BYTES);
  return shape.roundTripSec * (1 - (1 - shape.loss) ** packetsPerChunk);
}

/** An exponentially weighted mean with the start-up correction hls.js and dash.js both apply. */
class Ewma {
  private readonly alpha: number;
  private value = 0;
  private weight = 0;

  constructor(halfLifeSec: number) {
    this.alpha = Math.exp(Math.log(0.5) / halfLifeSec);
  }

  sample(weight: number, value: number): void {
    const adjusted = this.alpha ** weight;
    this.value = value * (1 - adjusted) + adjusted * this.value;
    this.weight += weight;
  }

  get totalWeight(): number {
    return this.weight;
  }

  estimate(): number {
    const zeroFactor = 1 - this.alpha ** this.weight;
    return zeroFactor > 0 ? this.value / zeroFactor : this.value;
  }
}

/** A player's throughput estimate, sampled once per downloaded video segment. */
export interface ThroughputEstimator {
  /**
   * @param totalSec From the request to the last byte.
   * @param firstByteSec From the request to the first byte.
   */
  sample(totalSec: number, firstByteSec: number, bytes: number): void;
  /** Bits per second, or 0 while nothing has been measured. */
  estimate(): number;
}

/**
 * hls.js's `EwmaBandWidthEstimator` with its VoD half-lives (fast 3 s, slow 9 s): each fragment's
 * bytes over its loading time, weighted by that time, the lower of the two means taken.
 *
 * Timed from the first byte by default. Against 327 stored HLS runs that put the simulated estimate
 * at 0.98 of the measured one on 3G, where timing from the request put it at 0.94 and agreed on
 * fewer segments.
 */
export function hlsEstimator(
  options: { fromFirstByte?: boolean } = { fromFirstByte: true },
): ThroughputEstimator {
  const fast = new Ewma(3);
  const slow = new Ewma(9);
  return {
    sample(totalSec, firstByteSec, bytes) {
      const seconds = Math.max(options.fromFirstByte ? totalSec - firstByteSec : totalSec, 0.05);
      const bps = (8 * bytes) / seconds;
      fast.sample(seconds, bps);
      slow.sample(seconds, bps);
    },
    estimate: () => (fast.totalWeight > 0 ? Math.min(fast.estimate(), slow.estimate()) : 0),
  };
}

/**
 * dash.js 5's EWMA throughput (fast 3 s, slow 8 s), lower mean taken. It measures from the first
 * byte rather than the request, leaving the round trip out.
 */
export function dashEstimator(): ThroughputEstimator {
  const fast = new Ewma(3);
  const slow = new Ewma(8);
  return {
    sample(totalSec, firstByteSec, bytes) {
      const seconds = Math.max(totalSec - firstByteSec, 0.001);
      const bps = (8 * bytes) / seconds;
      fast.sample(seconds, bps);
      slow.sample(seconds, bps);
    },
    estimate: () => (fast.totalWeight > 0 ? Math.min(fast.estimate(), slow.estimate()) : 0),
  };
}

export interface SimulationInput {
  hints: LadderHints;
  protocol: "hls" | "dash";
  algorithm: AbrRuleName;
  network: NetworkProfile;
  /** Defaults to the run's own target for the profile, as a browser run takes it. */
  targetBufferSec?: number;
  /** Defaults to the protocol's player. */
  estimator?: ThroughputEstimator;
  /** Simulation step, seconds. */
  stepSec?: number;
  /**
   * The link over the run, in place of the profile's shape, for rates no profile has. The profile
   * still sets the default buffer target.
   */
  link?: (sinceStartSec: number) => LinkShape;
  /**
   * False hides the hints from the rule while the download model still uses the real segment sizes,
   * so the hybrid rule decides as the plain DYNAMIC arrangement it builds on. True by default.
   */
  ruleSeesHints?: boolean;
}

export interface SimulatedSegment {
  index: number;
  /** Position in the ladder, ascending by declared bandwidth. */
  level: number;
  label: string;
  requestSec: number;
  doneSec: number;
  /** Forward buffer when the segment was requested, seconds. */
  bufferSec: number;
  /** Throughput estimate the decision saw, bits per second. */
  estimateBps: number;
}

export interface SimulationResult {
  /** In the shape of a browser run, so `computeMetrics` scores it unchanged. */
  trace: BenchmarkTrace;
  segments: SimulatedSegment[];
}

/** dash.js's buffer time for a target, as `createDashSettings` sets it. */
function dashBufferTime(targetBufferSec: number): number {
  return targetBufferSec < TARGET_BUFFER_SEC ? targetBufferSec + SEGMENT_SEC : targetBufferSec;
}

/** The ladder's levels as a player lists them: ascending by what the manifest declares. */
function levelsOf(hints: LadderHints): AbrLevel[] {
  return hints.rungs.map((rung, index) => ({
    index,
    bitrateBps: rung.declaredBps ?? rung.avgBps ?? 0,
    height: rung.height,
  }));
}

/** Seconds of setup before the first segment is requested: one round trip per manifest, playlist and init segment in turn. */
function setupSec(protocol: "hls" | "dash", shape: LinkShape): number {
  return shape.roundTripSec * (protocol === "hls" ? 3 : 2);
}

export function simulate(input: SimulationInput): SimulationResult {
  const { hints, protocol, algorithm, network } = input;
  const targetBufferSec = input.targetBufferSec ?? targetBufferFor(network);
  const estimator = input.estimator ?? (protocol === "hls" ? hlsEstimator() : dashEstimator());
  const step = input.stepSec ?? 0.005;
  const linkAt = input.link ?? ((sinceStartSec: number) => shapeAt(network, sinceStartSec));

  const levels = levelsOf(hints);
  const durations = hints.segmentsSec;
  const totalSec = durations.reduce((sum, value) => sum + value, 0);
  const audioBytesPerSec = (hints.audioAvgBps ?? 0) / 8;

  let t = 0;
  let playhead = 0;
  let bufferedEnd = 0;
  let nextSegment = 0;
  let currentLevel = 0;
  const fetched: number[] = [];

  const reader: StateReader = {
    protocol,
    readLevels: () => levels,
    readCurrentIndex: () => currentLevel,
    readBandwidthBps: () => {
      const bps = estimator.estimate();
      return bps > 0 ? bps : INITIAL_BANDWIDTH_BPS;
    },
    readBufferSec: () => Math.max(0, bufferedEnd - playhead),
    readBufferedEndSec: () => bufferedEnd,
    readSegmentSec: () => SEGMENT_SEC,
    readRemainingSec: () => totalSec - playhead,
  };
  const ruleHints = input.ruleSeesHints === false ? null : hints;
  const decider = createDecider(reader, algorithm, targetBufferSec, {
    hints: () => ruleHints,
  });

  interface Download {
    segment: number;
    level: number;
    videoBytes: number;
    remainingBytes: number;
    requestSec: number;
    firstByteSec: number;
    tailHoldSec: number;
    sentSec: number | null;
  }
  let download: Download | null = null;
  const segments: SimulatedSegment[] = [];

  const events: BenchmarkEvent[] = [];
  const samples: BenchmarkSample[] = [];
  let started = false;
  let stalled = false;
  let ended = false;
  let nextSampleSec = 0;

  /** DASH acts on its latest decision; HLS decides at the moment it selects the next fragment. */
  const dashTick = () => {
    const decision = decider.next();
    if (decision) {
      currentLevel = decision.index;
    }
  };

  const canRequest = () => {
    if (download || nextSegment >= durations.length) {
      return false;
    }
    const ahead = bufferedEnd - playhead;
    return protocol === "hls"
      ? ahead < targetBufferSec
      : ahead + durations[nextSegment] <= dashBufferTime(targetBufferSec);
  };

  const request = () => {
    if (nextSegment === 0) {
      currentLevel = decider.opening() ?? 0;
      if (protocol === "dash") {
        dashTick();
      }
    } else if (protocol === "hls") {
      currentLevel = decider.next()?.index ?? currentLevel;
    }

    const level = currentLevel;
    const bytes =
      levels[level] && hints.rungs[level].segments[nextSegment]
        ? ((protocol === "hls"
            ? hints.rungs[level].segments[nextSegment].hlsBytes
            : hints.rungs[level].segments[nextSegment].dashBytes) ?? 0)
        : 0;
    const shape = linkAt(t);
    segments.push({
      index: nextSegment,
      level,
      label: hints.rungs[level].label,
      requestSec: t,
      doneSec: Number.NaN,
      bufferSec: Math.max(0, bufferedEnd - playhead),
      estimateBps: reader.readBandwidthBps(),
    });
    download = {
      segment: nextSegment,
      level,
      videoBytes: bytes,
      // The segment's audio shares the link, fetched alongside it.
      remainingBytes: bytes + audioBytesPerSec * durations[nextSegment],
      requestSec: t,
      firstByteSec: t + shape.roundTripSec,
      tailHoldSec: expectedTailHoldSec(shape),
      sentSec: null,
    };
  };

  const firstRequestSec = setupSec(protocol, linkAt(0));
  let dashClock = firstRequestSec + 1;

  // Bounded so a misbehaving rule cannot loop forever: ten times the video's length.
  while (!ended && t < totalSec * 10 + 60) {
    if (t >= firstRequestSec && canRequest()) {
      request();
    }

    // The link: bytes leave at the shape in force, lost ones twice, once the first byte is due.
    const active = download as Download | null;
    if (active && active.sentSec === null && t >= active.firstByteSec) {
      const shape = linkAt(t);
      active.remainingBytes -= (shape.bitsPerSecond / 8 / (1 + shape.loss)) * step;
      if (active.remainingBytes <= 0) {
        active.sentSec = t;
      }
    }

    if (active && active.sentSec !== null && t >= active.sentSec + active.tailHoldSec) {
      fetched[active.segment] = active.level;
      bufferedEnd += durations[active.segment];
      estimator.sample(
        t - active.requestSec,
        active.firstByteSec - active.requestSec,
        active.videoBytes,
      );
      const record = segments.at(-1);
      if (record) {
        record.doneSec = t;
      }
      nextSegment = active.segment + 1;
      download = null;

      if (!started) {
        started = true;
        events.push({ kind: "startup", atMs: t * 1000 });
      }
      if (stalled) {
        stalled = false;
        events.push({ kind: "rebufferEnd", atMs: t * 1000 });
      }
      if (protocol === "dash") {
        dashTick();
      }
      continue;
    }

    if (protocol === "dash" && t >= dashClock) {
      dashTick();
      dashClock += 1;
    }

    if (started && !stalled) {
      const ahead = bufferedEnd - playhead;
      if (ahead > 0) {
        playhead = Math.min(playhead + step, bufferedEnd);
      } else if (playhead < totalSec - 1e-6) {
        stalled = true;
        events.push({ kind: "rebufferStart", atMs: t * 1000 });
      }
      if (playhead >= totalSec - 1e-6) {
        ended = true;
        events.push({ kind: "ended", atMs: t * 1000 });
      }
    }

    if (t >= nextSampleSec) {
      const onScreen = fetched[segmentIndexAt(durations, playhead)] ?? fetched[0];
      const level = onScreen !== undefined ? levels[onScreen] : undefined;
      samples.push({
        atMs: t * 1000,
        playbackSec: playhead,
        bufferSec: Math.max(0, bufferedEnd - playhead),
        bandwidthBps: reader.readBandwidthBps(),
        bitrateBps: level?.bitrateBps ?? 0,
        rungIndex: onScreen ?? -1,
        height: level?.height ?? 0,
        droppedFrames: 0,
        totalFrames: 0,
      });
      nextSampleSec += 1;
    }

    t += step;
  }

  return { trace: { samples, events, durationMs: t * 1000 }, segments };
}

/** The segment holding a media time. */
function segmentIndexAt(durations: number[], sec: number): number {
  let start = 0;
  for (let i = 0; i < durations.length; i++) {
    start += durations[i];
    if (sec < start) {
      return i;
    }
  }
  return durations.length - 1;
}
