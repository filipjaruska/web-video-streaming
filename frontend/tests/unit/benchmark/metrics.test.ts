import { describe, expect, it } from "vite-plus/test";

import {
  computeMetrics,
  endOfMediaAt,
  restartAt,
  steadyStateVmaf,
  summarize,
} from "@/lib/benchmark/metrics";
import type {
  BenchmarkEvent,
  BenchmarkSample,
  BenchmarkTrace,
  LadderQuality,
} from "@/lib/benchmark/types";

/**
 * Traces here are hand-built so every expected value can be computed on paper. A wrong metric
 * definition produces numbers that look entirely plausible, so the properties are pinned rather
 * than the implementation.
 */
function sample(atMs: number, rungIndex: number, bitrateBps = 1_000_000): BenchmarkSample {
  return {
    atMs,
    playbackSec: atMs / 1000,
    bufferSec: 10,
    bandwidthBps: 5_000_000,
    bitrateBps,
    rungIndex,
    height: 0,
    droppedFrames: 0,
    totalFrames: 100,
  };
}

function trace(
  samples: BenchmarkSample[],
  events: BenchmarkEvent[],
  durationMs: number,
): BenchmarkTrace {
  return { samples, events, durationMs };
}

const started: BenchmarkEvent = { kind: "startup", atMs: 1000 };

describe("startup", () => {
  it("reports the time to first frame", () => {
    const result = computeMetrics(trace([sample(1000, 2)], [started], 5000));
    expect(result.startupMs).toBe(1000);
  });

  it("reports null, not zero, when playback never began", () => {
    // Zero would read as an instantaneous start rather than as a run that never rendered.
    const result = computeMetrics(trace([], [], 5000));
    expect(result.startupMs).toBeNull();
    expect(result.bufferingRatio).toBe(0);
  });
});

describe("rebuffering", () => {
  it("excludes the initial buffering, which is already the startup time", () => {
    // A stall from 0-1000 ms is the startup; only the 2000-3000 ms stall is a rebuffer.
    const events: BenchmarkEvent[] = [
      { kind: "rebufferStart", atMs: 0 },
      { kind: "rebufferEnd", atMs: 1000 },
      started,
      { kind: "rebufferStart", atMs: 2000 },
      { kind: "rebufferEnd", atMs: 3000 },
    ];

    const result = computeMetrics(trace([sample(1000, 2)], events, 11_000));
    expect(result.rebufferCount).toBe(1);
    expect(result.rebufferMs).toBe(1000);
  });

  it("computes the ratio against time since the first frame", () => {
    // 2000 ms stalled out of the 10 000 ms that followed the first frame.
    const events: BenchmarkEvent[] = [
      started,
      { kind: "rebufferStart", atMs: 3000 },
      { kind: "rebufferEnd", atMs: 5000 },
    ];

    const result = computeMetrics(trace([sample(1000, 2)], events, 11_000));
    expect(result.bufferingRatio).toBeCloseTo(0.2, 6);
  });

  it("charges a stall that never ended before the run did", () => {
    const events: BenchmarkEvent[] = [started, { kind: "rebufferStart", atMs: 6000 }];

    const result = computeMetrics(trace([sample(1000, 2)], events, 11_000));
    expect(result.rebufferCount).toBe(1);
    expect(result.rebufferMs).toBe(5000);
  });
});

describe("the end of the video", () => {
  // A 31.2 s video played to 30.5 s with 0.65 s still buffered, then a wait until the runner's
  // timeout, with no "ended": the dash.js case the rule exists for.
  const atEnd = (overrides: Partial<BenchmarkSample> = {}): BenchmarkSample => ({
    ...sample(31_000, 2, 4_000_000),
    playbackSec: 30.5,
    bufferSec: 0.65,
    ...overrides,
  });
  const waited = (lastSample: BenchmarkSample, extra: BenchmarkEvent[] = []) =>
    trace(
      [sample(1000, 0, 1_000_000), lastSample],
      [started, ...extra, { kind: "rebufferStart", atMs: 31_700 }],
      94_300,
    );

  it("ends the run where the final wait began, for every metric", () => {
    const result = computeMetrics(waited(atEnd()), undefined, 31.2);
    expect(endOfMediaAt(waited(atEnd()), 31.2)).toBe(31_700);
    expect(result.rebufferCount).toBe(0);
    expect(result.rebufferMs).toBe(0);
    expect(result.bufferingRatio).toBe(0);
    expect(result.sessionMs).toBe(31_700);
    // 1 Mb/s for 30 s, then 4 Mb/s for the last 0.7 s, not for the 63 s the runner waited.
    expect(result.timeWeightedBitrateBps).toBeCloseTo((1e6 * 30_000 + 4e6 * 700) / 30_700, 3);
  });

  it("keeps a wait that began more than a second before the end as a stall", () => {
    // 29.5 s played and buffered: 1.7 s of the video still to come, so the wait is a stall.
    const result = computeMetrics(
      waited(atEnd({ playbackSec: 29, bufferSec: 0.5 })),
      undefined,
      31.2,
    );
    expect(result.rebufferCount).toBe(1);
    expect(result.rebufferMs).toBe(94_300 - 31_700);
  });

  it("keeps the stall when the run did end, or when the video's length is not known", () => {
    const ended: BenchmarkEvent = { kind: "ended", atMs: 31_500 };
    expect(endOfMediaAt(waited(atEnd(), [ended]), 31.2)).toBeNull();
    expect(computeMetrics(waited(atEnd())).rebufferCount).toBe(1);
  });

  it("does not touch a stall that ended", () => {
    const recovered = trace(
      [atEnd()],
      [started, { kind: "rebufferStart", atMs: 31_700 }, { kind: "rebufferEnd", atMs: 32_000 }],
      33_000,
    );
    expect(endOfMediaAt(recovered, 31.2)).toBeNull();
    expect(computeMetrics(recovered, undefined, 31.2).rebufferMs).toBe(300);
  });
});

describe("a run that starts the video over", () => {
  // A 31.2 s video played to its end at 1 Mb/s, a wait in its last 0.1 s that ends only when the
  // player jumps back to the start, and the whole video played again at 4 Mb/s, as dash.js did.
  const at = (atMs: number, playbackSec: number, bitrateBps: number, bufferSec = 10) => ({
    ...sample(atMs, 0, bitrateBps),
    playbackSec,
    bufferSec,
  });
  const replayed = (end: BenchmarkEvent[], durationMs: number) =>
    trace(
      [
        at(1000, 0, 1e6),
        at(31_000, 30.5, 1e6, 0.1),
        at(31_200, 0, 4e6, 31),
        at(32_000, 0.8, 4e6),
        at(61_000, 30.5, 4e6, 0.1),
      ],
      [
        started,
        { kind: "rebufferStart", atMs: 31_100 },
        { kind: "rebufferEnd", atMs: 31_190 },
        { kind: "rebufferStart", atMs: 31_210 },
        { kind: "rebufferEnd", atMs: 31_250 },
        ...end,
      ],
      durationMs,
    );

  it("ends the run at the first end of the video, when the replay ended", () => {
    const run = replayed([{ kind: "ended", atMs: 62_000 }], 62_000);
    expect(restartAt(run, 31.2)).toBe(31_200);
    const result = computeMetrics(run, undefined, 31.2);
    // The wait in the last 0.1 s is the end of the video, so the run ends where it began.
    expect(result.sessionMs).toBe(31_100);
    expect(result.rebufferCount).toBe(0);
    expect(result.rebufferMs).toBe(0);
    expect(result.timeWeightedBitrateBps).toBeCloseTo(1e6, 3);
  });

  it("ends the run at the first end of the video, when the replay ran into the timeout", () => {
    const run = replayed([{ kind: "rebufferStart", atMs: 61_100 }], 94_300);
    const result = computeMetrics(run, undefined, 31.2);
    expect(result.sessionMs).toBe(31_100);
    expect(result.rebufferMs).toBe(0);
    expect(result.timeWeightedBitrateBps).toBeCloseTo(1e6, 3);
  });

  it("leaves a jump back from the middle of the video alone", () => {
    const seekBack = trace(
      [at(1000, 0, 1e6), at(11_000, 10, 1e6), at(12_000, 0.2, 1e6), at(43_000, 31, 1e6)],
      [started, { kind: "ended", atMs: 44_000 }],
      44_000,
    );
    expect(restartAt(seekBack, 31.2)).toBeNull();
    expect(computeMetrics(seekBack, undefined, 31.2).sessionMs).toBe(44_000);
  });

  it("leaves the run alone when the video's length is not known", () => {
    expect(restartAt(replayed([], 62_000))).toBeNull();
  });
});

describe("switches and oscillations", () => {
  const run = (rungs: number[]) =>
    computeMetrics(
      trace(
        rungs.map((rung, index) => sample(1000 + index * 1000, rung)),
        [started],
        1000 + rungs.length * 1000,
      ),
    );

  it("counts every change as a switch", () => {
    expect(run([0, 1, 2, 3]).qualitySwitches).toBe(3);
    expect(run([2, 2, 2]).qualitySwitches).toBe(0);
  });

  it("does not treat a monotone climb as oscillation", () => {
    expect(run([0, 1, 2, 3, 4]).oscillations).toBe(0);
    expect(run([4, 3, 2, 1]).oscillations).toBe(0);
  });

  it("counts direction reversals", () => {
    // up, down, up → two reversals across three switches.
    expect(run([1, 2, 1, 2]).oscillations).toBe(2);
    // one reversal: climbs, then settles downward.
    expect(run([0, 1, 2, 1, 0]).oscillations).toBe(1);
  });
});

describe("time-weighted bitrate", () => {
  it("weights each rung by how long it was held", () => {
    // 1 Mb/s for 1 s then 5 Mb/s for 9 s → (1·1 + 5·9)/10 = 4.6 Mb/s.
    const samples = [sample(0, 0, 1_000_000), sample(1000, 4, 5_000_000)];
    const result = computeMetrics(trace(samples, [{ kind: "startup", atMs: 0 }], 10_000));
    expect(result.timeWeightedBitrateBps).toBeCloseTo(4_600_000, 0);
  });

  it("differs from an unweighted mean when dwell times differ", () => {
    const samples = [sample(0, 0, 1_000_000), sample(9000, 4, 5_000_000)];
    const result = computeMetrics(trace(samples, [{ kind: "startup", atMs: 0 }], 10_000));
    // Unweighted would be 3 Mb/s; weighted is (1·9 + 5·1)/10 = 1.4.
    expect(result.timeWeightedBitrateBps).toBeCloseTo(1_400_000, 0);
  });
});

describe("recovery", () => {
  const withTransition = (rungsAfter: number[]) => {
    const before = [sample(0, 4), sample(1000, 4)];
    const after = rungsAfter.map((rung, index) => sample(2000 + index * 1000, rung));
    const events: BenchmarkEvent[] = [
      { kind: "startup", atMs: 0 },
      { kind: "networkTransition", atMs: 2000, profile: "threeG" },
    ];
    return computeMetrics(trace([...before, ...after], events, 2000 + rungsAfter.length * 1000));
  };

  it("times a drop followed by a sustained return", () => {
    // Transition at 2000; drops immediately, back to rung 4 at 5000 and held for three samples.
    // Recovery is measured from the transition, so 5000 − 2000.
    expect(withTransition([1, 1, 1, 4, 4, 4]).recoveryMs).toBe(3000);
  });

  it("ignores a single-sample blip back to the old rung", () => {
    // Touches 4 at 5000 then falls straight back, so recovery is not credited there; the sustained
    // return begins at 7000, giving 7000 − 2000.
    expect(withTransition([1, 1, 1, 4, 1, 4, 4, 4]).recoveryMs).toBe(5000);
  });

  it("reports null when quality never dropped", () => {
    // Nothing was lost, so there is nothing to recover from — distinct from recovering instantly.
    expect(withTransition([4, 4, 4, 4]).recoveryMs).toBeNull();
  });

  it("reports null when no transition was marked", () => {
    const result = computeMetrics(trace([sample(0, 4)], [{ kind: "startup", atMs: 0 }], 5000));
    expect(result.recoveryMs).toBeNull();
  });
});

describe("ladders that repeat a resolution", () => {
  // Two 720p rungs, told apart only by the bandwidth the player declares for them.
  const ladder: LadderQuality = {
    rungs: [
      { label: "720p", height: 720, declaredBps: 2_200_000, vmaf: 94, bitrateBps: 1_900_000 },
      { label: "720p-500k", height: 720, declaredBps: 800_000, vmaf: 88, bitrateBps: 500_000 },
      { label: "540p", height: 540, declaredBps: 350_000, vmaf: 80, bitrateBps: 160_000 },
    ],
  };

  const at = (atMs: number, height: number, declared: number): BenchmarkSample => ({
    ...sample(atMs, 0, declared),
    height,
  });

  // 540p for 2 s, the lower 720p for 4 s, the upper 720p for 4 s.
  const samples = [at(0, 540, 350_000), at(2000, 720, 800_000), at(6000, 720, 2_200_000)];
  const result = computeMetrics(trace(samples, [{ kind: "startup", atMs: 0 }], 10_000), ladder);

  it("scores each rung at its own VMAF, not its resolution's", () => {
    // (2·80 + 4·88 + 4·94) / 10 = 88.8
    expect(result.timeWeightedVmaf).toBeCloseTo(88.8, 6);
  });

  it("counts only the highest-bitrate rung as the top", () => {
    expect(result.topRungShare).toBeCloseTo(0.4, 6);
  });

  it("weights each rung's measured bitrate", () => {
    // (2·0.16 + 4·0.5 + 4·1.9) / 10 Mb/s
    expect(result.timeWeightedBitrateBps).toBeCloseTo(992_000, 0);
  });
});

describe("steady state", () => {
  const ladder: LadderQuality = {
    rungs: [
      { label: "360p", height: 360, declaredBps: 500_000, vmaf: 40 },
      { label: "1080p", height: 1080, declaredBps: 3_000_000, vmaf: 95 },
    ],
  };
  const at = (playbackSec: number, height: number): BenchmarkSample => ({
    ...sample(1000 + playbackSec * 1000, height === 1080 ? 1 : 0),
    playbackSec,
    height,
  });
  // The opening guess (360p) holds the first 6 s, then the player settles on 1080p.
  const run = trace(
    [0, 1, 2, 3, 4, 5].map((s) => at(s, 360)).concat([6, 7, 8, 9, 10, 11].map((s) => at(s, 1080))),
    [started],
    13_000,
  );

  it("leaves out the first segment that the whole-session figure includes", () => {
    expect(computeMetrics(run, ladder).timeWeightedVmaf).toBeCloseTo((6 * 40 + 6 * 95) / 12, 6);
    expect(steadyStateVmaf(run, ladder, 6)).toBeCloseTo(95, 6);
  });

  it("reports null without a start, a ladder or anything past the first segment", () => {
    expect(steadyStateVmaf(trace(run.samples, [], 13_000), ladder, 6)).toBeNull();
    expect(steadyStateVmaf(run, undefined, 6)).toBeNull();
    expect(steadyStateVmaf(run, ladder, 60)).toBeNull();
  });
});

describe("quality read per segment", () => {
  // Two rungs over three 4 s segments. The cheap rung holds up in the middle segment, a held
  // drawing say, and falls apart in the motion around it.
  const rungs = [
    { label: "360p", height: 360, declaredBps: 500_000, vmaf: 60, segmentVmaf: [50, 90, 40] },
    { label: "1080p", height: 1080, declaredBps: 3_000_000, vmaf: 94, segmentVmaf: [93, 96, 93] },
  ];
  const ladder: LadderQuality = {
    rungs,
    segmentBoundaries: [0, 4, 8, 12],
  };
  const at = (playbackSec: number, height: number): BenchmarkSample => ({
    ...sample(playbackSec * 1000, height === 1080 ? 1 : 0, height === 1080 ? 3_000_000 : 500_000),
    playbackSec,
    height,
  });
  const startup: BenchmarkEvent = { kind: "startup", atMs: 0 };

  it("credits each second with the segment on screen", () => {
    // 1080p over the first segment, 360p over the second, 1080p over the third: (4·93 + 4·90 + 4·93) / 12.
    const heights = [1080, 1080, 1080, 1080, 360, 360, 360, 360, 1080, 1080, 1080, 1080];
    const run = trace(
      heights.map((height, s) => at(s, height)),
      [startup],
      12_000,
    );
    expect(computeMetrics(run, ladder).timeWeightedVmaf).toBeCloseTo(
      (4 * 93 + 4 * 90 + 4 * 93) / 12,
      6,
    );
  });

  it("equals the per-rung form when every segment scores like its rung", () => {
    const flat: LadderQuality = {
      ...ladder,
      rungs: rungs.map((rung) => ({ ...rung, segmentVmaf: [rung.vmaf, rung.vmaf, rung.vmaf] })),
    };
    const heights = [360, 360, 360, 1080, 1080, 1080, 1080, 1080, 360, 360, 1080, 1080];
    const run = trace(
      heights.map((height, s) => at(s, height)),
      [startup],
      12_000,
    );
    const { segmentBoundaries: _, ...perRung } = flat;
    expect(computeMetrics(run, flat).timeWeightedVmaf).toBeCloseTo(
      computeMetrics(run, perRung).timeWeightedVmaf!,
      9,
    );
  });

  it("falls back to the rung's score when the hints do not cover every rung", () => {
    const partial: LadderQuality = {
      ...ladder,
      rungs: [rungs[0], { ...rungs[1], segmentVmaf: undefined }],
    };
    const run = trace(
      [0, 1, 2, 3].map((s) => at(s, 1080)),
      [startup],
      4_000,
    );
    expect(computeMetrics(run, partial).timeWeightedVmaf).toBeCloseTo(94, 6);
  });

  it("reads steady state per segment too", () => {
    const heights = [360, 360, 360, 360, 360, 360, 360, 360, 360, 360, 360, 360];
    const run = trace(
      heights.map((height, s) => at(s, height)),
      [startup],
      12_000,
    );
    // From 4 s on: the second and third segments at 360p, (4·90 + 4·40) / 8.
    expect(steadyStateVmaf(run, ladder, 4)).toBeCloseTo(65, 6);
  });
});

describe("summarize", () => {
  it("returns the mean and sample standard deviation", () => {
    const { mean, stdDev } = summarize([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(mean).toBeCloseTo(5, 6);
    // Sample (n−1) standard deviation of that set is √(32/7).
    expect(stdDev).toBeCloseTo(Math.sqrt(32 / 7), 6);
  });

  it("reports zero spread for a single run", () => {
    expect(summarize([42])).toEqual({ mean: 42, stdDev: 0 });
  });
});
