import { describe, expect, it } from "vite-plus/test";

import type { BenchmarkSample } from "@/lib/benchmark/types";
import {
  buildResultsReport,
  contentRows,
  derivedAgainstStatic,
  firstSegmentRows,
  hybridEffectRows,
  ladderDeliveryRows,
  ladderPlaybackRows,
  ladderRows,
  ordinaryPlayerRows,
  overheadRows,
  populationStdDev,
  progressiveRows,
  protocolRows,
  recommendedSetupRows,
  scorecards,
  tuningByCrf,
  variableRows,
  verdict,
  type ScoreGroup,
  type ScoreMetric,
  type VideoData,
} from "@/lib/results/report";
import { deltaTone } from "@/lib/results/format";
import type { AnalysisTarget, VideoAnalysisResponse } from "@/lib/videoAnalysisApi";
import type {
  BenchmarkAggregateDto,
  BenchmarkTraceDto,
  VideoBenchmarksResponse,
} from "@/lib/videoBenchmarksApi";

/*
 * Hand-built videos whose expected figures can be worked out on paper. The definitions pinned here
 * are population SD for SI/TI, both protocols averaged for the playback tables, steady
 * state from the end of the first 6 s segment, overhead as multiples of the static encode.
 */

const tree = { id: "root", label: "root", children: [] };

function source(series: AnalysisTarget["series"]): AnalysisTarget {
  return { id: "source", label: "Source", kind: "source", status: "completed", tree, series };
}

function transcode(
  ladderKind: "static" | "dynamic" | "animation",
  series: AnalysisTarget["series"],
): AnalysisTarget {
  // Every rung declares a bandwidth to the players, as the packaging check records it.
  const labels = Object.keys(series.vmafByFormat?.hls ?? series.vmafByFormat?.dash ?? {});
  if (labels.length > 0 && !series.packagingIntegrity) {
    series = {
      ...series,
      packagingIntegrity: {
        passed: true,
        segmentTablesIdentical: true,
        problems: [],
        rungs: labels.map((label, index) => ({ label, hlsBandwidthBps: (index + 1) * 1_000_000 })),
      },
    };
  }
  return {
    id: `t-${ladderKind}`,
    label: ladderKind,
    kind: "transcode",
    status: "completed",
    transcodeId: `${ladderKind}-id`,
    ladderKind,
    tree,
    series,
  };
}

function analysis(targets: AnalysisTarget[]): VideoAnalysisResponse {
  return { routeId: "r", schemaVersion: 1, updatedAtUtc: null, targets };
}

function aggregate(overrides: Partial<BenchmarkAggregateDto>): BenchmarkAggregateDto {
  return {
    networkProfile: "Standard",
    ladderKind: "static",
    protocol: "hls",
    abrAlgorithm: "throughput",
    runs: 3,
    startupMsMean: 500,
    startupMsStdDev: 0,
    bufferingRatioMean: 0,
    bufferingRatioStdDev: 0,
    qualitySwitchesMean: 0,
    oscillationsMean: 0,
    timeWeightedBitrateBpsMean: 4_000_000,
    rebufferMsMean: 0,
    rebufferCountMean: 0,
    ...overrides,
  };
}

function video(overrides: Partial<VideoData>): VideoData {
  return {
    routeId: "r",
    title: "Video",
    analysis: null,
    benchmarks: null,
    traces: null,
    ...overrides,
  };
}

function benchmarks(
  aggregates: BenchmarkAggregateDto[],
  runs = 0,
  failed = 0,
): VideoBenchmarksResponse {
  return {
    routeId: "r",
    schemaVersion: 1,
    aggregates,
    runs: Array.from({ length: runs }, (_, index) => ({
      id: `${index}`,
      mode: "Matrix",
      networkProfile: "Standard",
      ladderKind: "static",
      protocol: "hls",
      abrAlgorithm: "throughput",
      repetition: 1,
      bufferingRatio: 0,
      rebufferCount: 0,
      rebufferMs: 0,
      qualitySwitches: 0,
      oscillations: 0,
      timeWeightedBitrateBps: 0,
      droppedFrameRatio: 0,
      failed: index < failed,
      createdAtUtc: "2026-01-01T00:00:00Z",
    })),
  };
}

describe("content characteristics", () => {
  it("uses the population standard deviation over every frame", () => {
    expect(populationStdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2, 9);
    const [row] = contentRows([
      video({
        analysis: analysis([
          source({
            siti: { si: [10, 20, 30], ti: [0, 4] },
            duplicateFrameShare: 0.4,
            sourceCambi: 0.1,
          }),
        ]),
      }),
    ]);
    expect(row).toMatchObject({ siMean: 20, tiMean: 2, tiStdDev: 2, duplicateFrameShare: 0.4 });
    expect(row.siStdDev).toBeCloseTo(Math.sqrt(200 / 3), 9);
  });

  it("reads progressive playback from the source cells, per profile", () => {
    const [row] = progressiveRows([
      video({
        benchmarks: benchmarks([
          aggregate({
            protocol: "source",
            ladderKind: "source",
            abrAlgorithm: "baseline",
            networkProfile: "ThreeG",
            startupMsMean: 3562,
            bufferingRatioMean: 0.928,
          }),
          aggregate({ protocol: "hls", networkProfile: "ThreeG", startupMsMean: 1 }),
        ]),
      }),
    ]);
    expect(row.byProfile.threeG).toEqual({ startupMs: 3562, bufferingRatio: 0.928, runs: 3 });
    expect(row.byProfile.fourG).toBeNull();
  });
});

describe("ladder comparison", () => {
  const point = { label: "x", bitrateBps: 1, vmafHarmonicMean: 1, vmafMean: 1 };
  const comparison = {
    staticPoints: [point, point, point, point, point, point],
    ladders: [
      {
        ladderKind: "dynamic",
        label: "d",
        bdRatePercent: -6.24,
        bdRateHighBandPercent: -12.92,
        bdVmaf: 1.53,
        overlapLowVmaf: 0,
        overlapHighVmaf: 0,
        points: [point, point, point, point, point, point, point],
      },
      {
        ladderKind: "animation",
        label: "a",
        bdRatePercent: 999,
        overlapLowVmaf: 0,
        overlapHighVmaf: 0,
        points: [point],
        error: "no overlap",
      },
    ],
  };

  it("counts rungs per ladder and blanks the figures of a failed comparison", () => {
    const [row] = ladderRows([
      video({ analysis: analysis([transcode("static", { ladderComparison: comparison })]) }),
    ]);
    expect(row.rungs).toEqual({ static: 6, dynamic: 7, animation: 1 });
    expect(row.ladders.dynamic).toEqual({
      bdRate: -6.24,
      bdRateHighBand: -12.92,
      bdVmaf: 1.53,
      error: null,
    });
    expect(row.ladders.animation).toEqual({
      bdRate: null,
      bdRateHighBand: null,
      bdVmaf: null,
      error: "no overlap",
    });
    expect(row.animationVsDynamic).toBeNull();
  });

  it("reads the animation-optimised ladder against the content-adaptive one with its overlap", () => {
    const [row] = ladderRows([
      video({
        analysis: analysis([
          transcode("static", {
            ladderComparison: {
              ...comparison,
              animationAgainstDynamic: {
                ladderKind: "animation",
                label: "a",
                bdRatePercent: -50.9,
                bdRateHighBandPercent: -50.9,
                bdVmaf: 1.77,
                overlapLowVmaf: 86.9,
                overlapHighVmaf: 91.3,
                points: [point],
              },
            },
          }),
        ]),
      }),
    ]);
    expect(row.animationVsDynamic).toEqual({
      bdRate: -50.9,
      bdRateHighBand: -50.9,
      bdVmaf: 1.77,
      overlapLowVmaf: 86.9,
      overlapHighVmaf: 91.3,
      error: null,
    });
  });
});

describe("codec tuning by CRF", () => {
  const pair = (height: number, crf: number, vmafDelta: number, cambi: [number, number]) => ({
    label: `${height}p`,
    height,
    crf,
    baseVmaf: 90,
    tunedVmaf: 90 + vmafDelta,
    vmafDelta,
    baseCambi: cambi[0],
    tunedCambi: cambi[1],
    baseBitrateBps: 1,
    tunedBitrateBps: 1,
  });

  it("averages over resolutions, keeping only CRFs every resolution was encoded at", () => {
    const pairs = [
      pair(1080, 20, 0.2, [1, 3]),
      pair(720, 20, 0.4, [1, 2]),
      pair(1080, 24, 0.5, [1, 1]),
      // 720p is missing at CRF 24, so that CRF would average a different set and is dropped.
      pair(720, 22, 9, [0, 0]),
    ];
    const [series] = tuningByCrf([
      video({
        analysis: analysis([transcode("static", { tuningComparison: { decimate: false, pairs } })]),
      }),
    ]);
    expect(series.points).toHaveLength(1);
    expect(series.points[0].crf).toBe(20);
    expect(series.points[0].vmafDelta).toBeCloseTo(0.3, 9);
    expect(series.points[0].cambiDelta).toBeCloseTo(1.5, 9);
  });
});

describe("computational overhead", () => {
  const timing = (durationMs: number, count?: number) => ({ durationMs, count });

  it("expresses each phase as a multiple of the static encode and package", () => {
    const [row] = overheadRows([
      video({
        analysis: analysis([
          source({
            stageTimings: {
              StaticEncode: timing(900),
              StaticPackage: timing(100),
              EncodeGrid: timing(24_680, 51),
              AnimationGrid: timing(24_290, 51),
              AnimationDeriveLadder: timing(0),
              AnimationEncode: timing(700),
              AnimationPackage: timing(80),
            },
          }),
        ]),
      }),
    ]);
    expect(row).toMatchObject({
      samplesDefault: 51,
      samplesTuned: 51,
      defaultGrid: 24.68,
      tunedGrid: 24.29,
    });
    expect(row.ladderEncode).toBeCloseTo(0.78, 9);
    expect(row.productionPath).toBeCloseTo(49.75, 9);
    // The production path less the default grid.
    expect(row.withoutDefaultGrid).toBeCloseTo(25.07, 9);
    expect(row.tunedRungs).toBeNull();
  });

  it("counts the animation-optimised rungs that came from the tuned grid", () => {
    const variant = (setting: "default" | "tuned") => ({
      label: "x",
      resolution: "1920x1080",
      bitrate: "1M",
      bitrateBps: 1,
      setting,
    });
    const [row] = overheadRows([
      video({
        analysis: analysis([
          transcode("static", {
            animationLadder: {
              name: "a",
              variants: [variant("tuned"), variant("default"), variant("tuned")],
            },
          }),
        ]),
      }),
    ]);
    expect(row.tunedRungs).toEqual({ tuned: 2, total: 3 });
  });

  it("leaves out the time a step spent only on the measurement", () => {
    const [row] = overheadRows([
      video({
        analysis: analysis([
          source({
            stageTimings: {
              StaticEncode: timing(900),
              StaticPackage: timing(100),
              EncodeGrid: { durationMs: 40_000, count: 51, measurementMs: 15_000 },
              AnimationGrid: { durationMs: 38_000, count: 51, measurementMs: 14_000 },
              AnimationDeriveLadder: timing(0),
              AnimationEncode: timing(700),
              AnimationPackage: timing(80),
            },
          }),
        ]),
      }),
    ]);
    expect(row.defaultGrid).toBeCloseTo(25, 9);
    expect(row.tunedGrid).toBeCloseTo(24, 9);
    expect(row.productionPath).toBeCloseTo(49.78, 9);
  });

  it("is empty without stage timings", () => {
    expect(
      overheadRows([video({ analysis: analysis([source({})]) })])[0].productionPath,
    ).toBeNull();
  });
});

describe("protocols and ladders in playback", () => {
  // Two rungs, so the delivered quality and bitrate follow which one was on screen.
  const vmafByFormat = (low: number, high: number, lowRate: number, highRate: number) => ({
    hls: {
      "360p": {
        scores: [],
        summary: {
          mean: low,
          harmonicMean: low,
          min: low,
          max: low,
          height: 360,
          bitrateBps: lowRate,
        },
      },
      "1080p": {
        scores: [],
        summary: {
          mean: high,
          harmonicMean: high,
          min: high,
          max: high,
          height: 1080,
          bitrateBps: highRate,
        },
      },
    },
  });

  const sample = (playbackSec: number, height: number): BenchmarkSample => ({
    atMs: 1000 + playbackSec * 1000,
    playbackSec,
    bufferSec: 6,
    bandwidthBps: 1,
    bitrateBps: 1,
    rungIndex: height === 1080 ? 1 : 0,
    height,
    droppedFrames: 0,
    totalFrames: 1,
  });

  // 360p until `upAt`, then 1080p: whole session and steady state differ. Delivered quality is read
  // from these traces, every sample credited with the 2 s to the next.
  const trace = (
    ladder: string,
    protocol: string,
    upAt = 6,
    networkProfile = "FourG",
    stall?: { fromMs: number; toMs: number },
  ): BenchmarkTraceDto => ({
    id: `${ladder}-${protocol}-${networkProfile}`,
    transcodeId: `${ladder}-id`,
    networkProfile,
    ladderKind: ladder,
    protocol,
    abrAlgorithm: "throughput",
    repetition: 1,
    failed: false,
    trace: {
      samples: [0, 2, 4, 6, 8, 10].map((s) => sample(s, s < upAt ? 360 : 1080)),
      events: [
        { kind: "startup", atMs: 1000 },
        ...(stall
          ? [
              { kind: "rebufferStart" as const, atMs: stall.fromMs },
              { kind: "rebufferEnd" as const, atMs: stall.toMs },
            ]
          : []),
      ],
      durationMs: 13_000,
    },
  });

  const data = video({
    analysis: analysis([
      transcode("static", { vmafByFormat: vmafByFormat(40, 96, 1e6, 4e6) }),
      transcode("dynamic", { vmafByFormat: vmafByFormat(50, 90, 0.5e6, 2e6) }),
      transcode("animation", { vmafByFormat: vmafByFormat(60, 94, 0.5e6, 1e6) }),
    ]),
    benchmarks: benchmarks([
      aggregate({
        networkProfile: "FourG",
        protocol: "hls",
        timeWeightedVmafMean: 80,
        timeWeightedBitrateBpsMean: 8e6,
      }),
      aggregate({
        networkProfile: "FourG",
        protocol: "dash",
        timeWeightedVmafMean: 79,
        timeWeightedBitrateBpsMean: 8e6,
      }),
      aggregate({
        networkProfile: "FourG",
        ladderKind: "animation",
        protocol: "hls",
        timeWeightedVmafMean: 82,
        timeWeightedBitrateBpsMean: 2e6,
      }),
      aggregate({
        networkProfile: "FourG",
        ladderKind: "animation",
        protocol: "dash",
        timeWeightedVmafMean: 81,
        timeWeightedBitrateBpsMean: 2e6,
      }),
      aggregate({
        networkProfile: "Variable",
        ladderKind: "dynamic",
        protocol: "dash",
        // The trace of this cell is what counts; these stored means are left over from before.
        rebufferMsMean: 62_000,
        bufferingRatioMean: 0.9,
      }),
    ]),
    traces: {
      routeId: "r",
      schemaVersion: 1,
      runs: [
        trace("static", "hls"),
        // DASH climbs one sample later on the static ladder.
        trace("static", "dash", 8),
        trace("animation", "hls"),
        trace("animation", "dash"),
        trace("dynamic", "dash", 6, "Variable", { fromMs: 4000, toMs: 12_800 }),
      ],
    },
  });

  it("subtracts DASH from HLS per ladder and profile", () => {
    const staticRow = protocolRows([data]).find((row) => row.ladder === "static");
    // HLS (3·40 + 3·96) / 6 = 68, DASH (4·40 + 2·96) / 6 = 58⅔.
    expect(staticRow?.byProfile.fourG.throughput).toBeCloseTo(68 - 176 / 3, 9);
    expect(staticRow?.byProfile.fourG.hybrid).toBeNull();
  });

  it("compares the ladders over both protocols, whole session and steady state", () => {
    const row = ladderPlaybackRows([data]).find((item) => item.profile === "fourG");
    // Animation (3·60 + 3·94) / 6 = 77 on both; static (68 + 58⅔) / 2.
    expect(row?.byRule.throughput.wholeDelta).toBeCloseTo(77 - (68 + 176 / 3) / 2, 9);
    // Bitrate from the traces at each rung's measured rate: static HLS (3·1 + 3·4) / 6 = 2.5 and
    // DASH (4·1 + 2·4) / 6 = 2 Mb/s, animation (3·0.5 + 3·1) / 6 = 0.75 on both.
    expect(row?.byRule.throughput.saving).toBeCloseTo((1 - 0.75 / 2.25) * 100, 9);
    // From 6 s: animation 94 on both; static 96 on HLS and (40 + 96 + 96) / 3 on DASH.
    expect(row?.byRule.throughput.steadyDelta).toBeCloseTo(94 - (96 + 232 / 3) / 2, 9);
  });

  it("reports the variable network per protocol: stalls in seconds, all from the traces", () => {
    const row = variableRows([data]).find((item) => item.ladder === "dynamic");
    expect(row?.throughput.stallSec).toEqual({ hls: null, dash: 8.8 });
    // 8.8 s stalled of the 12 s after the first frame.
    expect(row?.throughput.bufferingPercent.dash).toBeCloseTo((8.8 / 12) * 100, 9);
    // (3·50 + 3·90) / 6.
    expect(row?.throughput.vmaf).toEqual({ hls: null, dash: 70 });
  });
});

describe("which ladder wins where", () => {
  const rung = (
    label: string,
    height: number,
    harmonicMean: number,
    cambi: number,
    rate: number,
  ) => ({
    [label]: {
      scores: [],
      summary: {
        mean: harmonicMean,
        harmonicMean,
        min: 0,
        max: 100,
        height,
        bitrateBps: rate,
        cambi,
      },
    },
  });
  // Each ladder opens on 432p and tops out on 1080p.
  const rungs = (top: number, cambi: number, rate: number) => ({
    ...rung("432p", 432, top - 30, cambi + 2, rate / 10),
    ...rung("1080p", 1080, top, cambi, rate),
  });

  const firstSegment = (height: number) => ({
    atMs: 1000,
    playbackSec: 0,
    bufferSec: 6,
    bandwidthBps: 1,
    bitrateBps: 1,
    rungIndex: 0,
    height,
    droppedFrames: 0,
    totalFrames: 1,
  });
  const steadySegment = (playbackSec: number): BenchmarkSample => ({
    ...firstSegment(1080),
    atMs: 1000 + playbackSec * 1000,
    playbackSec,
    rungIndex: 1,
  });

  const run = (
    ladder: string,
    protocol: string,
    opening: number,
    networkProfile = "FourG",
    abrAlgorithm = "throughput",
    stallMs = 0,
  ): BenchmarkTraceDto => ({
    id: `${ladder}-${protocol}-${networkProfile}`,
    transcodeId: `${ladder}-id`,
    networkProfile,
    ladderKind: ladder,
    protocol,
    abrAlgorithm,
    repetition: 1,
    failed: false,
    trace: {
      samples: [firstSegment(opening), steadySegment(6), steadySegment(12), steadySegment(18)],
      events: [
        { kind: "startup", atMs: 1000 },
        ...(stallMs > 0
          ? [
              { kind: "rebufferStart" as const, atMs: 13_500 },
              { kind: "rebufferEnd" as const, atMs: 13_500 + stallMs },
            ]
          : []),
      ],
      durationMs: 25_000,
    },
  });

  const both = (overrides: Partial<BenchmarkAggregateDto>) => [
    aggregate({ ...overrides, protocol: "hls" }),
    aggregate({ ...overrides, protocol: "dash" }),
  ];

  const measured = video({
    analysis: analysis([
      source({
        stageTimings: {
          StaticEncode: { durationMs: 900 },
          StaticPackage: { durationMs: 100 },
          EncodeGrid: { durationMs: 20_000 },
          DeriveLadder: { durationMs: 0 },
          DynamicEncode: { durationMs: 900 },
          DynamicPackage: { durationMs: 100 },
          AnimationGrid: { durationMs: 20_000 },
          AnimationDeriveLadder: { durationMs: 0 },
          AnimationEncode: { durationMs: 900 },
          AnimationPackage: { durationMs: 100 },
        },
      }),
      transcode("static", {
        vmafByFormat: { hls: rungs(96, 3, 8e6), dash: rungs(98, 5, 8e6) },
        ladderComparison: {
          staticPoints: [],
          ladders: [
            {
              ladderKind: "dynamic",
              label: "d",
              bdRatePercent: -26.4,
              overlapLowVmaf: 0,
              overlapHighVmaf: 0,
              points: [],
            },
            {
              ladderKind: "animation",
              label: "a",
              bdRatePercent: -30.7,
              overlapLowVmaf: 0,
              overlapHighVmaf: 0,
              points: [],
            },
          ],
        },
      }),
      transcode("dynamic", { vmafByFormat: { hls: rungs(94, 3.6, 4e6) } }),
      transcode("animation", { vmafByFormat: { hls: rungs(92, 4.5, 2e6) } }),
    ]),
    benchmarks: benchmarks([
      ...both({
        networkProfile: "FourG",
        timeWeightedVmafMean: 90,
        timeWeightedBitrateBpsMean: 4e6,
      }),
      ...both({
        networkProfile: "FourG",
        ladderKind: "dynamic",
        timeWeightedVmafMean: 88,
        timeWeightedBitrateBpsMean: 3.9e6,
      }),
      ...both({
        networkProfile: "FourG",
        ladderKind: "animation",
        timeWeightedVmafMean: 86,
        timeWeightedBitrateBpsMean: 2e6,
      }),
      // Stored means the traces override: a long stall at the end that the trace shows was not one.
      ...(["static", "dynamic", "animation"] as const).flatMap((ladderKind) =>
        both({ networkProfile: "Variable", ladderKind, rebufferMsMean: 60_000 }),
      ),
    ]),
    traces: {
      routeId: "r",
      schemaVersion: 1,
      runs: [
        run("static", "hls", 432),
        run("static", "dash", 432),
        run("dynamic", "hls", 432),
        run("dynamic", "dash", 1080),
        run("animation", "hls", 1080),
        run("animation", "dash", 1080),
        ...(
          [
            ["static", 8000],
            ["dynamic", 1000],
            ["animation", 500],
          ] as const
        ).flatMap(([ladder, stallMs]) => [
          run(ladder, "hls", 432, "Variable", "throughput", stallMs),
          run(ladder, "dash", 1080, "Variable", "throughput", stallMs),
        ]),
      ],
    },
  });

  const [card] = scorecards([measured]);
  const row = (group: ScoreGroup, metric: ScoreMetric) =>
    card.rows.find((item) => item.group === group && item.metric === metric);

  describe("scorecard", () => {
    it("is absolute, with static at 0 % BD-rate and 1× cost", () => {
      expect(row("equalQuality", "bdRate")?.values).toEqual({
        static: 0,
        dynamic: -26.4,
        animation: -30.7,
      });
      const cost = row("cost", "cost")?.values;
      expect(cost?.static).toBeCloseTo(1, 9);
      expect(cost?.dynamic).toBeCloseTo(21, 9);
      expect(cost?.animation).toBeCloseTo(41, 9);
    });

    it("reads the top rung as packaged, averaging the formats that have it", () => {
      expect(row("topRung", "vmaf")?.values).toEqual({ static: 97, dynamic: 94, animation: 92 });
      expect(row("topRung", "bitrate")?.values.static).toBe(8e6);
      expect(row("topRung", "cambi")?.values.static).toBe(4);
    });

    it("reads 4G over the whole session under the throughput rule, from the traces", () => {
      expect(row("fourG", "vmaf")?.values).toEqual({ static: 96, dynamic: 94, animation: 92 });
      // Content-adaptive HLS holds 432p (0.4 Mb/s) for 6 s of 24 and 1080p (4 Mb/s) after, DASH
      // opens on 1080p: ((0.4·6 + 4·18) / 24 + 4) / 2.
      expect(row("fourG", "bitrate")?.values.dynamic).toBeCloseTo(3.55e6, 3);
    });

    it("puts beside each derived ladder's quality the data it took against static", () => {
      const vmaf = row("fourG", "vmaf");
      const rates = row("fourG", "bitrate")?.values;
      expect(vmaf?.secondary?.kind).toBe("dataVsStatic");
      expect(vmaf?.secondary?.values.static).toBeNull();
      expect(vmaf?.secondary?.values.dynamic).toBeCloseTo(
        ((rates?.dynamic ?? 0) / (rates?.static ?? 1) - 1) * 100,
        9,
      );
    });

    it("marks a best value only on rows where one direction is better", () => {
      expect(row("equalQuality", "bdRate")?.better).toBe("lower");
      expect(row("topRung", "cambi")?.better).toBe("lower");
      expect(row("variable", "stall")?.better).toBe("lower");
      expect(row("cost", "cost")?.better).toBe("lower");
      expect(row("topRung", "vmaf")?.better).toBeNull();
      // The top rung's bitrate buys its quality, so neither row has a best value.
      expect(row("topRung", "bitrate")?.better).toBeNull();
      expect(row("variable", "stall")?.tie).toBe(0.3);
      expect(row("fourG", "vmaf")?.better).toBeNull();
      expect(row("fourG", "bitrate")?.better).toBeNull();
    });

    it("gives the production path an estimate without the default grid", () => {
      // Both grids 40× plus the animation encode 1×, less the default grid's 20×.
      expect(row("cost", "cost")?.secondary).toEqual({
        kind: "withoutDefaultGrid",
        values: { static: null, dynamic: null, animation: 21 },
      });
    });

    it("reads the variable network under the throughput rule, stalls from the traces", () => {
      expect(row("variable", "stall")?.values).toEqual({ static: 8, dynamic: 1, animation: 0.5 });
      // From the traces: the opening sample is 6 s from the next, credited as a seek, so each ladder
      // delivers its top rung.
      expect(row("variable", "vmaf")?.values).toEqual({ static: 96, dynamic: 94, animation: 92 });
    });

    it("has no values where a network has no data", () => {
      expect(row("threeG", "vmaf")?.values).toEqual({
        static: null,
        dynamic: null,
        animation: null,
      });
    });

    it("is empty for a video with no measurements yet", () => {
      const [empty] = scorecards([video({})]);
      expect(
        empty.rows.every((item) => Object.values(item.values).every((value) => value === null)),
      ).toBe(true);
    });
  });

  it("sets the derived ladders against static in steady state as well", () => {
    const [derived] = derivedAgainstStatic([measured]);
    const fourG = derived.cells.fourG.throughput;
    expect(fourG.steady.animation.deltaVmaf).toBeCloseTo(92 - 96, 9);
    expect(fourG.steady.dynamic.deltaVmaf).toBeCloseTo(94 - 96, 9);
    // Static holds 432p (0.8 Mb/s) for 6 s of 24 on both protocols, the animation-optimised ladder
    // 1080p (2 Mb/s) throughout, and the data is read over the whole session in either span.
    const staticRate = (0.8 * 6 + 8 * 18) / 24;
    expect(fourG.steady.animation.dataSavedPercent).toBeCloseTo((1 - 2 / staticRate) * 100, 6);
    expect(fourG.whole.animation.dataSavedPercent).toBeCloseTo(
      fourG.steady.animation.dataSavedPercent ?? 0,
      9,
    );
  });

  describe("per-ladder delivery", () => {
    const fourG = ladderDeliveryRows([measured]).find((item) => item.profile === "fourG");

    it("reports every ladder in absolute terms, per rule", () => {
      expect(fourG?.byRule.throughput.steadyVmaf).toEqual({
        static: 96,
        dynamic: 94,
        animation: 92,
      });
      expect(fourG?.byRule.hybrid.steadyVmaf.static).toBeNull();
    });
  });

  describe("first segment", () => {
    const [segments] = firstSegmentRows([measured]);

    it("reads the opening rung and its measured quality from the traces", () => {
      expect(segments.ladders.static).toEqual({ heights: [432], vmaf: 66 });
      expect(segments.ladders.animation).toEqual({ heights: [1080], vmaf: 92 });
    });

    it("lists both heights when runs opened on different rungs, averaging the protocols", () => {
      expect(segments.ladders.dynamic).toEqual({ heights: [1080, 432], vmaf: (64 + 94) / 2 });
    });

    it("is empty without traces", () => {
      expect(firstSegmentRows([video({})])[0].ladders.static).toBeNull();
    });
  });

  it("sets hybrid beside throughput and buffer on the variable network", () => {
    const rows = variableRows([
      video({
        benchmarks: benchmarks(
          (["throughput", "buffer", "hybrid"] as const).flatMap((abrAlgorithm, index) =>
            both({
              networkProfile: "Variable",
              abrAlgorithm,
              rebufferMsMean: (index + 1) * 1000,
              bufferingRatioMean: (index + 1) / 100,
              timeWeightedVmafMean: 80 + index,
            }),
          ),
        ),
      }),
    ]);
    const staticRow = rows.find((item) => item.ladder === "static");
    expect(staticRow?.throughput.stallSec).toEqual({ hls: 1, dash: 1 });
    expect(staticRow?.buffer.stallSec).toEqual({ hls: 2, dash: 2 });
    expect(staticRow?.hybrid.stallSec).toEqual({ hls: 3, dash: 3 });
    expect(staticRow?.hybrid.bufferingPercent.hls).toBeCloseTo(3, 9);
  });
});

describe("from ladder to setup", () => {
  // Two rungs per ladder, and every cell holds one of them throughout, so each setup delivers that
  // rung's quality at that rung's rate.
  const rungs = (low: [number, number], high: [number, number]) => ({
    hls: Object.fromEntries(
      (
        [
          ["360p", 360, low],
          ["1080p", 1080, high],
        ] as const
      ).map(([label, height, [vmaf, rate]]) => [
        label,
        {
          scores: [],
          summary: {
            mean: vmaf,
            harmonicMean: vmaf,
            min: vmaf,
            max: vmaf,
            height,
            bitrateBps: rate,
          },
        },
      ]),
    ),
  });

  const held = (
    ladder: string,
    protocol: string,
    networkProfile: string,
    abrAlgorithm: string,
    height: number,
    stallMs = 0,
  ): BenchmarkTraceDto => ({
    id: `${ladder}-${protocol}-${networkProfile}-${abrAlgorithm}`,
    transcodeId: `${ladder}-id`,
    networkProfile,
    ladderKind: ladder,
    protocol,
    abrAlgorithm,
    repetition: 1,
    failed: false,
    trace: {
      samples: [0, 2, 4].map((playbackSec) => ({
        atMs: 1000 + playbackSec * 1000,
        playbackSec,
        bufferSec: 6,
        bandwidthBps: 1,
        bitrateBps: 1,
        rungIndex: height === 1080 ? 1 : 0,
        height,
        droppedFrames: 0,
        totalFrames: 1,
      })),
      events: [
        { kind: "startup", atMs: 1000 },
        ...(stallMs > 0
          ? [
              { kind: "rebufferStart" as const, atMs: 2000 },
              { kind: "rebufferEnd" as const, atMs: 2000 + stallMs },
            ]
          : []),
      ],
      durationMs: 7000,
    },
  });

  /**
   * The throughput rule holds 1080p on 4G and 360p on 3G and the variable network; the hybrid rule
   * holds 1080p everywhere. Static stalls 1.5 s on the variable network under the throughput rule.
   */
  const setupVideo = (routeId: string, title: string, animationTop: number) =>
    video({
      routeId,
      title,
      analysis: analysis([
        transcode("static", {
          vmafByFormat: rungs([40, 1e6], [90, 8e6]),
          ladderComparison: {
            staticPoints: [
              { label: "1080p", bitrateBps: 8e6, vmafHarmonicMean: 90, vmafMean: 90 },
              { label: "360p", bitrateBps: 1e6, vmafHarmonicMean: 40, vmafMean: 40 },
            ],
            ladders: [
              {
                ladderKind: "animation",
                label: "a",
                bdRatePercent: -60,
                overlapLowVmaf: 60,
                overlapHighVmaf: 90,
                points: [{ label: "1080p", bitrateBps: 2e6, vmafHarmonicMean: 94, vmafMean: 94 }],
              },
            ],
          },
        }),
        transcode("dynamic", { vmafByFormat: rungs([50, 0.8e6], [92, 4e6]) }),
        transcode("animation", { vmafByFormat: rungs([60, 0.5e6], [animationTop, 2e6]) }),
      ]),
      traces: {
        routeId,
        schemaVersion: 1,
        runs: (["static", "dynamic", "animation"] as const).flatMap((ladder) =>
          (["hls", "dash"] as const).flatMap((protocol) => [
            held(ladder, protocol, "FourG", "throughput", 1080),
            held(ladder, protocol, "ThreeG", "throughput", 360),
            held(ladder, protocol, "Variable", "throughput", 360, ladder === "static" ? 1500 : 0),
            ...["FourG", "ThreeG", "Variable"].map((profile) =>
              held(ladder, protocol, profile, "hybrid", 1080),
            ),
          ]),
        ),
      },
    });

  const videos = [setupVideo("a", "Frieren", 94), setupVideo("b", "Violet", 90)];

  it("sets every ladder under the throughput rule, the animation-optimised one against each", () => {
    const { rows, mean } = ordinaryPlayerRows(videos);
    const fourG = rows[0].figures.fourG;
    expect(fourG.ladders.static).toEqual({ vmaf: 90, bitrateBps: 8e6, stallSec: 0 });
    expect(fourG.animationVsDynamic.vmaf).toBeCloseTo(2, 9);
    expect(fourG.animationVsDynamic.dataPercent).toBeCloseTo(-50, 9);
    expect(fourG.animationVsStatic.dataPercent).toBeCloseTo(-75, 9);
    expect(rows[0].figures.threeG.animationVsDynamic.vmaf).toBeCloseTo(10, 9);
    expect(rows[0].figures.variable.ladders.static.stallSec).toBeCloseTo(1.5, 9);
    // The mean row averages each difference over the videos: +2 on one and −2 on the other.
    expect(mean?.fourG.animationVsDynamic.vmaf).toBeCloseTo(0, 9);
    expect(mean?.fourG.ladders.animation.vmaf).toBeCloseTo(92, 9);
  });

  it("shows what the hybrid rule adds to each ladder on 3G and the variable network", () => {
    const { rows, mean } = hybridEffectRows(videos);
    expect(Object.keys(rows[0].figures)).toEqual(["threeG", "variable"]);
    expect(rows[0].figures.threeG.static.vmaf).toBeCloseTo(50, 9);
    expect(rows[0].figures.threeG.static.dataPercent).toBeCloseTo(700, 9);
    expect(rows[0].figures.variable.animation.dataPercent).toBeCloseTo(300, 9);
    expect(mean?.threeG.animation.vmaf).toBeCloseTo((34 + 30) / 2, 9);
  });

  it("sets the recommended setup against the two usually run", () => {
    const { rows, mean } = recommendedSetupRows(videos);
    const variable = rows[0].figures.variable;
    expect(variable.animationHybrid).toEqual({ vmaf: 94, bitrateBps: 2e6, stallSec: 0 });
    expect(variable.staticThroughput.stallSec).toBeCloseTo(1.5, 9);
    expect(variable.vsStatic.vmaf).toBeCloseTo(54, 9);
    expect(variable.vsStatic.dataPercent).toBeCloseTo(100, 9);
    expect(variable.vsDynamic.vmaf).toBeCloseTo(44, 9);
    expect(variable.vsDynamic.dataPercent).toBeCloseTo(150, 9);
    // Static stalls 1.5 s under the throughput rule, the animation-optimised ladder not at all.
    expect(variable.vsStatic.stallSec).toBeCloseTo(-1.5, 9);
    expect(variable.vsDynamic.stallSec).toBeCloseTo(0, 9);
    expect(mean?.variable.vsStatic.vmaf).toBeCloseTo(52, 9);
  });

  it("sets each derived ladder against static, quality gained and data saved", () => {
    const [row] = derivedAgainstStatic(videos);
    expect(row.cells.fourG.throughput.whole.animation).toEqual({
      vmaf: 94,
      bitrateBps: 2e6,
      staticVmaf: 90,
      staticBitrateBps: 8e6,
      deltaVmaf: 4,
      dataSavedPercent: 75,
    });
    // On 3G the throughput rule holds 360p: 60 at 0.5 Mb/s against static's 40 at 1 Mb/s.
    expect(row.cells.threeG.throughput.whole.animation.deltaVmaf).toBeCloseTo(20, 9);
    expect(row.cells.threeG.throughput.whole.animation.dataSavedPercent).toBeCloseTo(50, 9);
    // Under the hybrid rule both hold 1080p on 3G, content-adaptive at 4 Mb/s against static's 8.
    expect(row.cells.threeG.hybrid.whole.dynamic.dataSavedPercent).toBeCloseTo(50, 9);
  });

  it("has no mean without videos", () => {
    expect(recommendedSetupRows([]).mean).toBeNull();
  });
});

describe("a run that waits at the end of the video", () => {
  // The source lasts 20 s: 20 frames a second apart, the last shown until 20 s.
  const sourceTarget = source({
    siti: { si: [], ti: [], timeSec: Array.from({ length: 20 }, (_, index) => index) },
  });

  // Played to 18 s with 1.5 s buffered, then "waiting" until the runner gave up at 94 s.
  const waitingRun: BenchmarkTraceDto = {
    id: "w",
    transcodeId: "static-id",
    networkProfile: "Variable",
    ladderKind: "static",
    protocol: "dash",
    abrAlgorithm: "throughput",
    repetition: 1,
    failed: false,
    trace: {
      samples: [0, 6, 12, 18].map((playbackSec) => ({
        atMs: 1000 + playbackSec * 1000,
        playbackSec,
        bufferSec: 1.5,
        bandwidthBps: 1,
        bitrateBps: 1,
        rungIndex: 0,
        height: 1080,
        droppedFrames: 0,
        totalFrames: 1,
      })),
      events: [
        { kind: "startup", atMs: 1000 },
        { kind: "rebufferStart", atMs: 20_500 },
      ],
      durationMs: 94_000,
    },
  };

  const stalled = (targets: AnalysisTarget[]) =>
    variableRows([
      video({
        analysis: analysis(targets),
        benchmarks: benchmarks([
          aggregate({ networkProfile: "Variable", protocol: "dash", rebufferMsMean: 73_500 }),
        ]),
        traces: { routeId: "r", schemaVersion: 1, runs: [waitingRun] },
      }),
    ]).find((row) => row.ladder === "static")?.throughput.stallSec.dash;

  it("ends the run where the wait began, with no stall", () => {
    expect(stalled([sourceTarget, transcode("static", {})])).toBe(0);
  });

  it("keeps the stall when the video's length is unknown", () => {
    expect(stalled([transcode("static", {})])).toBeCloseTo(73.5, 9);
  });
});

describe("judging a difference", () => {
  const versus = (vmaf: number | null, dataPercent: number | null, stallSec: number | null) => ({
    vmaf,
    dataPercent,
    stallSec,
  });

  it("weighs quality against data where the link is not the limit", () => {
    // A tie on quality and a third less data is better, and so is more quality for less data.
    expect(verdict(versus(-0.2, -33, 0), "fourG")).toBe("better");
    expect(verdict(versus(6, -56, 0), "standard")).toBe("better");
    // Quality given up for data saved is neither.
    expect(verdict(versus(-1.2, -73, 0), "fourG")).toBeNull();
    expect(verdict(versus(-1.2, 3, 0), "fourG")).toBe("worse");
  });

  it("weighs quality against stalls where the link sets the budget, and leaves data out", () => {
    expect(verdict(versus(-0.8, -15, 0.1), "threeG")).toBe("worse");
    expect(verdict(versus(6.1, -46, -2.1), "variable")).toBe("better");
    // More quality bought with stalls is neither; data streamed does not count on these networks.
    expect(verdict(versus(4, 30, 0.6), "variable")).toBeNull();
    expect(verdict(versus(0.2, 300, 0), "threeG")).toBeNull();
  });

  it("reads differences inside the tie bands as ties", () => {
    expect(verdict(versus(0.4, -4, 0), "fourG")).toBeNull();
    expect(verdict(versus(0.4, 0, -0.2), "variable")).toBeNull();
    expect(verdict(versus(0.5, 0, 0), "variable")).toBe("better");
  });

  it("judges nothing it cannot read", () => {
    expect(verdict(versus(null, -50, 0), "fourG")).toBeNull();
    expect(verdict(versus(3, -50, null), "variable")).toBeNull();
  });
});

describe("sign conventions", () => {
  it("colours a difference by the direction that favours the derived ladder", () => {
    expect(deltaTone(-26.4, "lower")).toBe("better");
    expect(deltaTone(3, "lower")).toBe("worse");
    expect(deltaTone(1.5, "higher")).toBe("better");
    expect(deltaTone(-1.5, "higher")).toBe("worse");
  });

  it("leaves no change and missing values uncoloured", () => {
    expect(deltaTone(0.004, "higher")).toBeNull();
    expect(deltaTone(null, "lower")).toBeNull();
  });
});

describe("the whole report", () => {
  it("orders videos by title and counts every run, failed ones included", () => {
    const report = buildResultsReport([
      video({ routeId: "b", title: "Violet", benchmarks: benchmarks([], 4, 1) }),
      video({ routeId: "a", title: "Frieren", benchmarks: benchmarks([], 2) }),
    ]);
    expect(report.videos.map((item) => item.title)).toEqual(["Frieren", "Violet"]);
    expect(report.runs).toEqual({ total: 6, failed: 1 });
    expect(report.videos.every((item) => !item.complete)).toBe(true);
  });
});
