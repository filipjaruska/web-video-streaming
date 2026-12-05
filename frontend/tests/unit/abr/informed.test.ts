import { describe, expect, it } from "vite-plus/test";

import { attachHints } from "@/lib/abr/hints";
import {
  type AbrLevel,
  type AbrState,
  decide,
  hybridRule,
  INITIAL_HYBRID_MEMORY,
  nextSegmentBps,
  startRateBps,
} from "@/lib/abr/rules";
import type { LadderHints } from "@/lib/ladderHintsApi";

/**
 * The optimised hybrid rule, by the properties asked of it. A ladder shaped like Gurren Lagann's
 * static one: 432p declares 1.94 Mb/s but averages 1.10 Mb/s.
 */
function rung(label: string, height: number, declaredBps: number, avgBps: number, vmaf: number) {
  const bytes = Math.round((avgBps * 6) / 8);
  return {
    label,
    height,
    declaredBps,
    avgBps,
    vmaf,
    segments: Array.from({ length: 5 }, () => ({ hlsBytes: bytes, dashBytes: bytes, vmaf })),
  };
}

const HINTS: LadderHints = {
  transcodeId: "t",
  segmentSec: 6,
  segmentsSec: [6, 6, 6, 6, 6],
  audioAvgBps: 132_000,
  rungs: [
    rung("234p", 234, 376_000, 147_000, 20),
    rung("360p", 360, 742_000, 369_000, 45),
    rung("432p", 432, 1_937_000, 1_098_000, 75),
    rung("540p", 540, 3_386_000, 1_986_000, 85),
    rung("1080p", 1080, 11_760_000, 7_832_000, 97),
  ],
};

const LEVELS: AbrLevel[] = HINTS.rungs.map((item, index) => ({
  index,
  bitrateBps: item.declaredBps ?? 0,
  height: item.height,
}));

function state(partial: Partial<AbrState>): AbrState {
  return {
    levels: attachHints(LEVELS, HINTS, "hls"),
    currentIndex: 1,
    bandwidthBps: 1_500_000,
    bufferSec: 8,
    targetBufferSec: 30,
    segmentSec: 6,
    nextSegmentIndex: 2,
    nextSegmentSec: 6,
    audioBps: 132_000,
    ...partial,
  };
}

/** The DYNAMIC arrangement the rule builds on, without anything from the hints. */
const dynamic = (s: AbrState) => hybridRule(s, INITIAL_HYBRID_MEMORY);
/** The rule with real segment sizes and without the step-down. */
const sized = (s: AbrState) => hybridRule(s, INITIAL_HYBRID_MEMORY, { sizes: true });

describe("the optimised hybrid rule, real segment sizes", () => {
  it("reads a level's next segment as its real size plus the audio beside it", () => {
    expect(nextSegmentBps(state({}).levels[2], state({}))).toBeCloseTo(1_098_000 + 132_000, -1);
  });

  it("takes 432p at an estimate of 1.5 Mb/s, where the DYNAMIC arrangement stays on 360p", () => {
    // 432p needs 1.23 Mb/s for its next segment, under 0.9 of 1.5; it declares 1.94 Mb/s, over it.
    expect(dynamic(state({})).index).toBe(1);
    expect(decide("hybrid", state({}), INITIAL_HYBRID_MEMORY).index).toBe(2);
  });

  it("decides exactly as the DYNAMIC arrangement without hints", () => {
    for (const bufferSec of [4, 5, 8, 12, 16, 20, 25, 30]) {
      for (const bandwidthBps of [300_000, 800_000, 1_700_000, 3_500_000, 8_000_000, 30_000_000]) {
        for (const currentIndex of [0, 2, 4]) {
          const plain: AbrState = {
            levels: LEVELS,
            currentIndex,
            bandwidthBps,
            bufferSec,
            targetBufferSec: 30,
            segmentSec: 6,
          };
          expect(decide("hybrid", plain, INITIAL_HYBRID_MEMORY)).toEqual(dynamic(plain));
        }
      }
    }
  });

  it("opens by a level's measured average, where the literature rules open by its declared peak", () => {
    const level = state({}).levels[2];
    expect(startRateBps("hybrid", level, 132_000)).toBe(1_098_000 + 132_000);
    expect(startRateBps("throughput", level, 132_000)).toBe(1_937_000);
    expect(startRateBps("buffer", level, 132_000)).toBe(1_937_000);
  });
});

describe("the optimised hybrid rule, stepping down where quality is not there", () => {
  // Segment 0 is motion, where every rung below the top loses much; segment 1 a held drawing, where
  // 360p scores within a point of the top.
  const qualities = [
    [20, 30],
    [50, 95.5],
    [70, 96],
    [85, 96.4],
    [95, 96.5],
  ];
  const levels = state({}).levels.map((level, position) => ({
    ...level,
    segmentQuality: [qualities[position][0], qualities[position][1], 80, 80, 80],
  }));
  const at = (nextSegmentIndex: number, partial: Partial<AbrState> = {}) =>
    state({
      levels,
      nextSegmentIndex,
      bandwidthBps: 30_000_000,
      bufferSec: 8,
      currentIndex: 4,
      ...partial,
    });

  it("steps down to the cheapest rung within ε on a held segment, and keeps the rung in motion", () => {
    expect(sized(at(1)).index).toBe(4);
    expect(decide("hybrid", at(1), INITIAL_HYBRID_MEMORY).index).toBe(1);
    expect(decide("hybrid", at(0), INITIAL_HYBRID_MEMORY).index).toBe(4);
  });

  it("stays on the current rung when it already loses less than ε", () => {
    expect(decide("hybrid", at(1, { currentIndex: 3 }), INITIAL_HYBRID_MEMORY).index).toBe(3);
  });

  it("decides as with sizes alone at ε = 0, and never fetches more than that", () => {
    for (const next of [0, 1, 2]) {
      for (const bufferSec of [5, 8, 16, 24, 30]) {
        for (const bandwidthBps of [800_000, 1_500_000, 4_000_000, 30_000_000]) {
          for (const currentIndex of [0, 2, 4]) {
            const s = at(next, { bufferSec, bandwidthBps, currentIndex });
            const base = sized(s);
            expect(decide("hybrid", s, INITIAL_HYBRID_MEMORY, 0)).toEqual(base);
            for (const epsilon of [1, 2, 3]) {
              const stepped = decide("hybrid", s, INITIAL_HYBRID_MEMORY, epsilon);
              const bytes = (index: number) =>
                nextSegmentBps(
                  s.levels.find((l) => l.index === index)!,
                  s,
                );
              expect(bytes(stepped.index)).toBeLessThanOrEqual(bytes(base.index));
            }
          }
        }
      }
    }
  });
});
