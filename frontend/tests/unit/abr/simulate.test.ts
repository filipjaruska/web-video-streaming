import { describe, expect, it } from "vite-plus/test";

import { simulate } from "@/lib/abr/simulate";
import { computeMetrics } from "@/lib/benchmark/metrics";
import type { LadderQuality } from "@/lib/benchmark/types";
import type { LadderHints } from "@/lib/ladderHintsApi";

/**
 * A ladder shaped like Gurren Lagann's static one: every rung declares well above what it averages,
 * 432p most of all (1.94 Mb/s declared, 1.10 Mb/s average), five 6 s segments.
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
    rung("234p", 234, 376_000, 147_000, 8),
    rung("360p", 360, 742_000, 369_000, 43),
    rung("432p", 432, 1_937_000, 1_098_000, 79),
    rung("1080p", 1080, 11_760_000, 7_832_000, 98),
  ],
};

const QUALITY: LadderQuality = {
  topHeight: 1080,
  vmafByHeight: { 234: 8, 360: 43, 432: 79, 1080: 98 },
  rungs: HINTS.rungs.map((item) => ({
    label: item.label,
    height: item.height,
    declaredBps: item.declaredBps ?? undefined,
    vmaf: item.vmaf ?? undefined,
    segmentVmaf: item.segments.map((segment) => segment.vmaf),
  })),
  segmentBoundaries: [0, 6, 12, 18, 24, 30],
};

describe("simulate", () => {
  it("plays a supplied link exactly as the profile with the same shape", () => {
    const input = {
      hints: HINTS,
      protocol: "hls",
      algorithm: "hybrid",
      network: "threeG",
    } as const;
    const link = () => ({ bitsPerSecond: 2_000_000, roundTripSec: 0.1, loss: 0.05 });
    expect(simulate({ ...input, link })).toEqual(simulate(input));
  });

  it("follows a supplied link's rate", () => {
    const at = (bitsPerSecond: number) =>
      simulate({
        hints: HINTS,
        protocol: "hls",
        algorithm: "hybrid",
        network: "threeG",
        link: () => ({ bitsPerSecond, roundTripSec: 0.1, loss: 0.05 }),
      }).segments.reduce((sum, segment) => sum + segment.level, 0);
    expect(at(1_000_000)).toBeLessThan(at(3_000_000));
    expect(at(3_000_000)).toBeLessThan(at(20_000_000));
  });

  it("is deterministic", () => {
    const input = {
      hints: HINTS,
      protocol: "hls",
      algorithm: "hybrid",
      network: "threeG",
    } as const;
    expect(simulate(input)).toEqual(simulate(input));
  });

  it("climbs to the top rung after the opening segment on an unconstrained link", () => {
    const { segments, trace } = simulate({
      hints: HINTS,
      protocol: "dash",
      algorithm: "throughput",
      network: "standard",
    });
    // Opens on 360p: 432p declares 1.94 Mb/s, over the 1.8 Mb/s the start rung may take.
    expect(segments.map((segment) => segment.label)).toEqual([
      "360p",
      "1080p",
      "1080p",
      "1080p",
      "1080p",
    ]);
    expect(computeMetrics(trace, QUALITY).rebufferMs).toBe(0);
  });

  it("keeps throughput on 360p at 3G, where 432p declares more than the link carries", () => {
    // The case the hybrid with segment sizes is for: 432p averages 1.10 Mb/s on a 2 Mb/s link but
    // declares 1.94 Mb/s.
    const { segments } = simulate({
      hints: HINTS,
      protocol: "hls",
      algorithm: "throughput",
      network: "threeG",
    });
    expect(segments.slice(1).every((segment) => segment.label === "360p")).toBe(true);
  });

  it("produces a trace the benchmark metrics score as they score a browser run", () => {
    const { trace } = simulate({
      hints: HINTS,
      protocol: "hls",
      algorithm: "hybrid",
      network: "fourG",
    });
    const metrics = computeMetrics(trace, QUALITY);
    expect(metrics.startupMs).toBeGreaterThan(0);
    expect(metrics.timeWeightedVmaf).not.toBeNull();
    expect(trace.events.at(-1)?.kind).toBe("ended");
  });
});
