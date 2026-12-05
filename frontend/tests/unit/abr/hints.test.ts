import { describe, expect, it } from "vite-plus/test";

import { attachHints, nextSegmentIndex } from "@/lib/abr/hints";
import { type AbrLevel, type AbrState, decide, INITIAL_HYBRID_MEMORY } from "@/lib/abr/rules";
import type { LadderHints } from "@/lib/ladderHintsApi";

// Three 6 s segments and a 1.5 s tail; two rungs share 720p and differ only in what they declare.
const HINTS: LadderHints = {
  transcodeId: "t",
  segmentSec: 6,
  segmentsSec: [6, 6, 6, 1.5],
  audioAvgBps: 128_000,
  rungs: [
    {
      label: "360p",
      height: 360,
      declaredBps: 600_000,
      avgBps: 360_000,
      vmaf: 60,
      segments: [10, 11, 12, 13].map((kb) => ({
        hlsBytes: kb * 1000,
        dashBytes: kb * 1000 + 50,
        vmaf: 60,
      })),
    },
    {
      label: "720p-low",
      height: 720,
      declaredBps: 1_500_000,
      avgBps: 1_000_000,
      vmaf: 85,
      segments: [20, 21, 22, 23].map((kb) => ({
        hlsBytes: kb * 1000,
        dashBytes: kb * 1000 + 50,
        vmaf: 85,
      })),
    },
    {
      label: "720p",
      height: 720,
      declaredBps: 3_000_000,
      avgBps: 2_000_000,
      vmaf: 92,
      segments: [40, 41, 42, 43].map((kb) => ({
        hlsBytes: kb * 1000,
        dashBytes: kb * 1000 + 50,
        vmaf: 92,
      })),
    },
  ],
};

const LEVELS: AbrLevel[] = [
  { index: 0, bitrateBps: 600_000, height: 360 },
  { index: 1, bitrateBps: 1_500_000, height: 720 },
  { index: 2, bitrateBps: 3_000_000, height: 720 },
];

describe("attachHints", () => {
  it("joins each level to its rung by height and declared bandwidth", () => {
    const levels = attachHints(LEVELS, HINTS, "hls");
    expect(levels.map((level) => level.avgBps)).toEqual([360_000, 1_000_000, 2_000_000]);
    expect(levels[2].quality).toBe(92);
    expect(levels[1].segmentBytes).toEqual([20_000, 21_000, 22_000, 23_000]);
  });

  it("reads the segment sizes of the packaging the player downloads", () => {
    expect(attachHints(LEVELS, HINTS, "dash")[0].segmentBytes).toEqual([
      10_050, 11_050, 12_050, 13_050,
    ]);
  });

  it("leaves levels as they are without hints or without a matching rung", () => {
    expect(attachHints(LEVELS, null, "hls")).toBe(LEVELS);
    const unknown: AbrLevel = { index: 3, bitrateBps: 9_000_000, height: 1080 };
    expect(attachHints([unknown], HINTS, "hls")[0]).toEqual(unknown);
  });
});

describe("nextSegmentIndex", () => {
  it("is the segment that starts where the buffer ends", () => {
    expect(nextSegmentIndex(HINTS, 0)).toBe(0);
    // Partway into the first segment, as before the opening segment has fully arrived.
    expect(nextSegmentIndex(HINTS, 3)).toBe(0);
    // A buffered range a few milliseconds short of the boundary it reached.
    expect(nextSegmentIndex(HINTS, 11.97)).toBe(2);
    expect(nextSegmentIndex(HINTS, 18)).toBe(3);
  });

  it("is undefined without hints and once the whole video is buffered", () => {
    expect(nextSegmentIndex(null, 0)).toBeUndefined();
    expect(nextSegmentIndex(HINTS, 19.45)).toBeUndefined();
  });
});

describe("the literature rules with hints attached", () => {
  // Every decision of the throughput and buffer rules over a grid of buffers and estimates, with and
  // without the hints. They are kept as published, so the hints must change nothing for them; only
  // the hybrid rule reads the hints.
  it("decide exactly as they do without them", () => {
    const enriched = attachHints(LEVELS, HINTS, "hls");
    for (const algorithm of ["throughput", "buffer"] as const) {
      for (const bufferSec of [0, 3, 5, 8, 12, 16, 20, 25, 30]) {
        for (const bandwidthBps of [300_000, 800_000, 1_700_000, 3_500_000, 8_000_000]) {
          for (const currentIndex of [0, 1, 2]) {
            const base: AbrState = {
              levels: LEVELS,
              currentIndex,
              bandwidthBps,
              bufferSec,
              targetBufferSec: 30,
              segmentSec: 6,
            };
            const plain = decide(algorithm, base, INITIAL_HYBRID_MEMORY);
            const informed = decide(
              algorithm,
              { ...base, levels: enriched, nextSegmentIndex: 1 },
              INITIAL_HYBRID_MEMORY,
            );
            expect(informed).toEqual(plain);
          }
        }
      }
    }
  });
});
