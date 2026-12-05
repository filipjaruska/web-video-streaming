/**
 * Adaptive bitrate decision rules, implemented once and driven from both hls.js and dash.js.
 *
 * A comparison between protocols only means something if the algorithm is held constant
 * across it. Neither player allows that out of the box: hls.js ships a single ABR controller with
 * no throughput-only or buffer-only mode, while dash.js ships its own throughput and BOLA rules
 * whose internals differ from it. Selecting each player's built-ins under a shared label would
 * measure two different algorithms and attribute the difference to the protocol.
 *
 * These functions are therefore pure and player-agnostic: an adapter feeds them the ladder, the
 * throughput estimate and the buffer level, and applies the index they return.
 */

/**
 * One rung as a rule sees it. The optional fields are what the pipeline measured about the rung,
 * from the ladder's hints (`lib/abr/hints.ts`). They are absent without hints, and every rule must
 * then decide exactly as it would without them.
 */
export interface AbrLevel {
  /** Index into the player's own level list. */
  index: number;
  /** What the manifest declares: the video's peak segment rate plus audio. */
  bitrateBps: number;
  height: number;
  /** Measured average bitrate of the video stream. */
  avgBps?: number;
  /** Harmonic mean VMAF of the whole level. */
  quality?: number;
  /** Size of each media segment as downloaded, bytes, video only, in segment order. */
  segmentBytes?: Array<number | null>;
  /** Harmonic mean VMAF of each segment, in segment order. */
  segmentQuality?: Array<number | null>;
}

export interface AbrState {
  /** Ascending by bitrate. */
  levels: AbrLevel[];
  currentIndex: number;
  /** Measured throughput estimate, bits per second. */
  bandwidthBps: number;
  /** Forward buffer, seconds. */
  bufferSec: number;
  /** Buffer the player is trying to keep, seconds. */
  targetBufferSec: number;
  segmentSec: number;
  /** The segment the decision is for, from the ladder's hints. Absent without them. */
  nextSegmentIndex?: number;
  /** That segment's duration, seconds, from the hints. */
  nextSegmentSec?: number;
  /** Average bitrate of the audio track that shares the link, from the hints. */
  audioBps?: number;
}

/** Every rule a player can be driven by. */
export type RuleName =
  | "throughput"
  | "buffer"
  | "hybrid"
  | "hybrid-sizes"
  | "hybrid-quality"
  | "hybrid-step-down";

/**
 * The quality loss on one segment that stage H3 accepts to fetch a cheaper rung, VMAF points. Tied
 * to the smallest difference a viewer is taken to notice. Swept from 0 to 3 in the simulator.
 */
export const STEP_DOWN_EPSILON = 2;

/**
 * What a rule takes from the ladder's hints. The informed stages of the hybrid rule are cumulative,
 * each adding one thing to the one before, so every stage's result shows what that one addition buys.
 */
export interface Informed {
  /** Stage H2: the throughput part and BOLA's segment sizes read the next segment's real size. */
  sizes: boolean;
  /** Stage H1: BOLA values a rung by its measured quality rather than the log of its bitrate. */
  quality?: boolean;
  /** Stage H3: after the choice, step down where a cheaper rung loses less than ε on the segment. */
  stepDown?: boolean;
}

const UNINFORMED: Informed = { sizes: false };

const INFORMED: Partial<Record<RuleName, Informed>> = {
  "hybrid-sizes": { sizes: true },
  "hybrid-quality": { sizes: true, quality: true },
  "hybrid-step-down": { sizes: true, quality: true, stepDown: true },
};

/**
 * Stage H3: do not pay for quality that is not there. Given the rung the rule chose, the cheapest
 * rung whose score on the next segment is less than `epsilon` below the chosen rung's.
 *
 * The saving exists where content alternates between held drawings and motion: a cheap rung can
 * score within a point of the top on a held segment and far below it in motion. Stays on the
 * current rung when it already qualifies, so a quality change under `epsilon` never causes a switch.
 * At an `epsilon` of 0 the choice is returned unchanged, even where a cheaper rung happens to score
 * higher on the segment, so the stage switches off completely. Without a score for the chosen rung
 * on the segment the choice is returned unchanged too.
 */
export function stepDown(chosen: number, state: AbrState, epsilon: number): number {
  if (epsilon <= 0) {
    return chosen;
  }

  const levels = sorted(state.levels);
  const pick = levels.find((level) => level.index === chosen);
  const target = pick ? nextSegmentQuality(pick, state) : undefined;
  if (!pick || target === undefined || state.nextSegmentIndex === undefined) {
    return chosen;
  }

  const cost = (level: AbrLevel) => nextSegmentBps(level, state);
  const qualifies = (level: AbrLevel) => {
    const quality = level.segmentQuality?.[state.nextSegmentIndex!];
    return (
      quality !== undefined &&
      quality !== null &&
      target - quality < epsilon &&
      cost(level) <= cost(pick)
    );
  };

  const current = levels.find((level) => level.index === state.currentIndex);
  if (current && current.index !== chosen && qualifies(current)) {
    return current.index;
  }

  const cheapest = levels.filter(qualifies).toSorted((a, b) => cost(a) - cost(b))[0];
  return cheapest?.index ?? chosen;
}

/**
 * The quality a level offers on the next segment: that segment's score where the hints have it,
 * else the level's own score. Undefined without hints.
 */
function nextSegmentQuality(level: AbrLevel, state: AbrState): number | undefined {
  const index = state.nextSegmentIndex;
  const segment = index === undefined ? undefined : level.segmentQuality?.[index];
  return segment ?? level.quality;
}

/**
 * BOLA's utility per level. By default `ln(b_i / b_0)`. With `informed.quality` (stage H1) the
 * measured quality, rescaled so the bottom and top rungs keep their old utilities:
 *
 *     u_i = ln(b_top / b_0) · (Q_i − Q_0) / (Q_top − Q_0)
 *
 * so `V` and `BOLA_GP` stay valid and only the shape between the ends changes. A rung that adds
 * little quality for its size then needs a fuller buffer before BOLA picks it. Falls back to the log
 * form when any level lacks a quality or the top adds nothing over the bottom on this segment.
 */
function utilities(levels: AbrLevel[], state: AbrState, informed: Informed): number[] {
  const base = levels[0].bitrateBps;
  const logUtility = levels.map((level) => Math.log(level.bitrateBps / base));
  if (!informed.quality) {
    return logUtility;
  }

  const quality = levels.map((level) => nextSegmentQuality(level, state));
  const bottom = quality[0];
  const top = quality[quality.length - 1];
  if (
    quality.some((value) => value === undefined) ||
    bottom === undefined ||
    top === undefined ||
    top <= bottom
  ) {
    return logUtility;
  }

  const span = logUtility[logUtility.length - 1];
  return quality.map((value) => (span * (value! - bottom)) / (top - bottom));
}

/** True for the rules that read the ladder's hints. */
export function isInformed(rule: string): boolean {
  return rule in INFORMED;
}

/**
 * Bits per second a level's next segment needs to arrive within its own duration: its real size
 * over that duration, plus the audio that shares the link. The declared bandwidth when the hints do
 * not describe the segment, so a rule reading it decides as before without hints.
 */
export function nextSegmentBps(level: AbrLevel, state: AbrState): number {
  const index = state.nextSegmentIndex;
  const bytes = index === undefined ? undefined : level.segmentBytes?.[index];
  const seconds = state.nextSegmentSec;
  if (bytes === undefined || bytes === null || !seconds || seconds <= 0) {
    return level.bitrateBps;
  }
  return (8 * bytes) / seconds + (state.audioBps ?? 0);
}

/**
 * The rate the start rung is chosen by: for an informed rule the level's measured average plus the
 * audio, which is what it costs over the run, rather than the peak segment rate it declares.
 */
export function startRateBps(rule: string, level: AbrLevel, audioBps = 0): number {
  return INFORMED[rule as RuleName]?.sizes && level.avgBps !== undefined
    ? level.avgBps + audioBps
    : level.bitrateBps;
}

export interface AbrDecision {
  index: number;
  reason: string;
  /** The hybrid rule's memory after this decision; carried into the next one. */
  hybrid?: HybridMemory;
}

/**
 * What the hybrid rule remembers between decisions: which rule is in charge, and the virtual buffer
 * BOLA was handed when it took over.
 */
export interface HybridMemory {
  useBola: boolean;
  placeholderSec: number;
}

export const INITIAL_HYBRID_MEMORY: HybridMemory = { useBola: false, placeholderSec: 0 };

/**
 * Fraction of measured throughput a rung must fit inside to be selected. Below 1 so that an
 * estimate which is momentarily optimistic does not immediately cause a rebuffer.
 */
const THROUGHPUT_SAFETY = 0.9;

/**
 * Switching down is allowed at a slacker factor than switching up, so a stream sitting just under
 * its rung's requirement does not oscillate between two neighbours on small estimate jitter.
 */
const THROUGHPUT_DOWN_SAFETY = 1.0;

/** BOLA's gamma·p term, in the units of its utility function. Larger keeps the buffer fuller. */
const BOLA_GP = 5;

/** Below this the buffer is treated as an emergency regardless of what the rule computes. */
const PANIC_BUFFER_SEC = 4;

/**
 * Share of the target buffer at which the hybrid rule hands over to BOLA, and below which it takes
 * control back. Two thresholds, so a buffer hovering at one of them does not flip the rule on every
 * segment.
 */
const HYBRID_BOLA_ON_FRACTION = 0.5;
const HYBRID_BOLA_OFF_FRACTION = 0.25;

/** Step of the buffer scan that sizes the placeholder, seconds. */
const PLACEHOLDER_SCAN_STEP_SEC = 0.25;

function sorted(levels: AbrLevel[]): AbrLevel[] {
  return levels.toSorted((a, b) => a.bitrateBps - b.bitrateBps);
}

/**
 * Pure throughput rule: the most expensive rung that fits inside the measured throughput.
 *
 * Asymmetric safety factors give the hysteresis. A rung must fit inside 90% of the estimate to be
 * switched up to, but is only abandoned once it no longer fits inside 100% of it, so the two
 * thresholds differ and a stream parked between them stays where it is.
 *
 * With `informed.sizes` (stage H2) a rung fits when its next segment, at its real size and with the
 * audio beside it, arrives within the segment's duration, rather than when its declared peak fits.
 */
export function throughputRule(state: AbrState, informed: Informed = UNINFORMED): AbrDecision {
  const levels = sorted(state.levels);
  if (levels.length === 0) {
    return { index: 0, reason: "no levels" };
  }

  const current = levels.find((level) => level.index === state.currentIndex) ?? levels[0];
  const goingUp = (candidate: AbrLevel) => candidate.bitrateBps > current.bitrateBps;
  const needs = (level: AbrLevel) =>
    informed.sizes ? nextSegmentBps(level, state) : level.bitrateBps;

  let chosen = levels[0];
  for (const level of levels) {
    const safety = goingUp(level) ? THROUGHPUT_SAFETY : THROUGHPUT_DOWN_SAFETY;
    if (needs(level) <= state.bandwidthBps * safety) {
      chosen = level;
    }
  }

  return {
    index: chosen.index,
    reason: `throughput ${(state.bandwidthBps / 1000).toFixed(0)} kb/s`,
  };
}

/**
 * Buffer rule, following BOLA-BASIC.
 *
 * Each rung scores `(V·(u_i + gp) − Q) / S_i`, where `u_i` is its utility (see `utilities`), `S_i` is
 * its segment size and `Q` is the current buffer. The shape of that expression is what produces
 * BOLA's behaviour without any throughput estimate at all: while the buffer is small the numerator
 * is positive and dividing by segment size favours the cheap rungs, and once the buffer grows past
 * it the numerator turns negative, where a larger segment size is *less* penalised and the
 * expensive rungs win. `V` is set so the extremes line up with an empty and a full buffer.
 *
 * With `informed.sizes` (stage H2) `S_i` is the next segment's real size. Only the ratio between
 * rungs matters to the choice, so the sizes keep the declared scale.
 */
export function bufferRule(state: AbrState, informed: Informed = UNINFORMED): AbrDecision {
  const levels = sorted(state.levels);
  if (levels.length === 0) {
    return { index: 0, reason: "no levels" };
  }

  if (levels.length === 1) {
    return { index: levels[0].index, reason: "single level" };
  }

  const base = levels[0].bitrateBps;
  const utility = utilities(levels, state, informed);
  const maxUtility = utility[utility.length - 1];

  // Anchors the rule to the ladder in hand: an empty buffer lands on the bottom rung and a full
  // one on the top, whatever the ladder's actual spread of bitrates happens to be.
  const v =
    (Math.max(state.targetBufferSec, state.segmentSec * 2) - state.segmentSec) /
    (maxUtility + BOLA_GP);

  let best = levels[0];
  let bestScore = -Infinity;

  for (const [position, level] of levels.entries()) {
    const rate = informed.sizes ? nextSegmentBps(level, state) : level.bitrateBps;
    const size = state.segmentSec * (rate / base);
    const score = (v * (utility[position] + BOLA_GP) - state.bufferSec) / size;
    if (score > bestScore) {
      bestScore = score;
      best = level;
    }
  }

  return {
    index: best.index,
    reason: `bola buffer ${state.bufferSec.toFixed(1)}s`,
  };
}

/**
 * The smallest buffer at which BOLA would choose at least the given rung, seconds.
 */
function bufferForRung(state: AbrState, index: number, informed: Informed): number {
  const levels = sorted(state.levels);
  const rank = (candidate: number) => levels.findIndex((level) => level.index === candidate);
  const wanted = rank(index);
  const limit = Math.max(state.targetBufferSec, state.segmentSec * 2);

  for (let sec = 0; sec <= limit; sec += PLACEHOLDER_SCAN_STEP_SEC) {
    if (rank(bufferRule({ ...state, bufferSec: sec }, informed).index) >= wanted) {
      return sec;
    }
  }

  return limit;
}

/**
 * Hybrid rule: throughput while the buffer is short, BOLA once it is healthy — the arrangement of
 * dash.js's DYNAMIC rule.
 *
 * Each rule is used where it is strong. With little buffer (startup, after a stall) there is
 * nothing for BOLA to go on — it would open on the bottom rung — while a throughput estimate already
 * says what the link carries. With a healthy buffer, BOLA's buffer-driven choice is steadier than
 * an estimate that jitters from segment to segment.
 *
 * When BOLA takes over it is handed a placeholder buffer: the extra seconds it would need to choose
 * the rung throughput had reached. Without it BOLA would read the half-full buffer as a reason to
 * step down straight away. The placeholder is dropped when throughput takes control back, and the
 * effective buffer never exceeds the target, so BOLA cannot be pushed past its own top.
 */
export function hybridRule(
  state: AbrState,
  memory: HybridMemory = INITIAL_HYBRID_MEMORY,
  informed: Informed = UNINFORMED,
): AbrDecision {
  const byThroughput = throughputRule(state, informed);
  let { useBola, placeholderSec } = memory;

  if (useBola && state.bufferSec < state.targetBufferSec * HYBRID_BOLA_OFF_FRACTION) {
    useBola = false;
    placeholderSec = 0;
  } else if (!useBola && state.bufferSec >= state.targetBufferSec * HYBRID_BOLA_ON_FRACTION) {
    useBola = true;
    placeholderSec = Math.max(
      0,
      bufferForRung(state, byThroughput.index, informed) - state.bufferSec,
    );
  }

  if (!useBola) {
    return {
      index: byThroughput.index,
      reason: `hybrid → ${byThroughput.reason}`,
      hybrid: { useBola, placeholderSec },
    };
  }

  const effectiveSec = Math.min(state.bufferSec + placeholderSec, state.targetBufferSec);
  const byBuffer = bufferRule({ ...state, bufferSec: effectiveSec }, informed);
  return {
    index: byBuffer.index,
    reason: `hybrid → ${byBuffer.reason}`,
    hybrid: { useBola, placeholderSec },
  };
}

/**
 * Applies the safety net every rule shares. A buffer this close to empty means the next decision
 * arrives too late to matter, so the bottom rung is forced regardless of what the rule preferred.
 */
export function decide(
  algorithm: RuleName,
  state: AbrState,
  hybridMemory: HybridMemory = INITIAL_HYBRID_MEMORY,
  stepDownEpsilon: number = STEP_DOWN_EPSILON,
): AbrDecision {
  const levels = sorted(state.levels);
  if (levels.length === 0) {
    return { index: 0, reason: "no levels" };
  }

  if (state.bufferSec < PANIC_BUFFER_SEC && state.currentIndex !== levels[0].index) {
    // An emergency also hands the hybrid rule back to throughput: the buffer it relied on is gone.
    return {
      index: levels[0].index,
      reason: `panic buffer ${state.bufferSec.toFixed(1)}s`,
      hybrid: algorithm === "hybrid" || isInformed(algorithm) ? INITIAL_HYBRID_MEMORY : undefined,
    };
  }

  // Every rule returns the index carried by a real level, so no clamping is needed — and clamping
  // by array position would be wrong anyway, since a player's level indices need not be positions.
  if (algorithm === "throughput") {
    return throughputRule(state);
  }

  if (algorithm === "buffer") {
    return bufferRule(state);
  }

  const informed = INFORMED[algorithm] ?? UNINFORMED;
  const decision = hybridRule(state, hybridMemory, informed);
  if (!informed.stepDown) {
    return decision;
  }

  const index = stepDown(decision.index, state, stepDownEpsilon);
  return index === decision.index
    ? decision
    : { ...decision, index, reason: `${decision.reason}, stepped down on the segment` };
}
