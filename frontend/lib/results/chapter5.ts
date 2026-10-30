import {
  collectVmafEntries,
  pickAnimationTranscode,
  pickDynamicTranscode,
  pickSourceTarget,
  pickStaticTranscode,
  type VmafEntry,
} from "@/lib/analysisTargets";
import { ladderQualityForTranscode } from "@/lib/benchmark/ladderQuality";
import { rungOf, steadyStateVmaf } from "@/lib/benchmark/metrics";
import type { NetworkProfile } from "@/lib/benchmark/types";
import { SEGMENT_SEC } from "@/lib/streamingConfig";
import type { AnalysisTarget, StageTiming, VideoAnalysisResponse } from "@/lib/videoAnalysisApi";
import {
  profileOf,
  type BenchmarkAggregateDto,
  type BenchmarkTraceDto,
  type VideoBenchmarkTracesResponse,
  type VideoBenchmarksResponse,
} from "@/lib/videoBenchmarksApi";

/*
 * The cross-video results, computed the way chapter 5 of the thesis reports them: one function per
 * table or graph, each taking every video's analysis, benchmark aggregates and run traces. Pure, so
 * it runs on the server and only the reduced rows reach the browser.
 */

export interface VideoData {
  routeId: string;
  title: string;
  analysis: VideoAnalysisResponse | null;
  benchmarks: VideoBenchmarksResponse | null;
  traces: VideoBenchmarkTracesResponse | null;
  /** What failed to load, so a row with dashes can say why. */
  errors?: string[];
}

export type Protocol = "hls" | "dash";
export type Rule = "throughput" | "hybrid" | "buffer";
export type DerivedLadder = "dynamic" | "animation";
export type Ladder = "static" | DerivedLadder;
export type Better = "higher" | "lower";

export const LADDERS: Ladder[] = ["static", "dynamic", "animation"];
const PROTOCOLS: Protocol[] = ["hls", "dash"];
export const PROFILES: NetworkProfile[] = ["standard", "fourG", "threeG", "variable"];
/** The steady profiles of Table 10; the variable one has its own table. */
export const STEADY_PROFILES: NetworkProfile[] = ["standard", "fourG", "threeG"];
export const HEIGHTS = [1080, 720, 540, 432, 360, 234] as const;
/** The coarse CRFs both grids encode at every resolution (Graphs 3 and 4). */
export const TUNING_CRFS = [20, 24, 28, 32, 36, 40] as const;

type Num = number | null;

function mean(values: readonly number[]): Num {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

/** Population standard deviation, as SI/TI is reported over every frame of the video. */
export function populationStdDev(values: readonly number[]): Num {
  const average = mean(values);
  if (average === null) {
    return null;
  }
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length);
}

function difference(a: Num, b: Num): Num {
  return a === null || b === null ? null : a - b;
}

export type LadderValues = Record<Ladder, Num>;

function perLadder(read: (ladder: Ladder) => Num): LadderValues {
  return { static: read("static"), dynamic: read("dynamic"), animation: read("animation") };
}

/** How far a value may lie from the best and still count as tied with it. */
export const TOLERANCE = { vmaf: 0.5, bitrateShare: 0.05, stallSec: 0.5, cambi: 0.5 } as const;

type Within = (value: number, best: number) => boolean;

const SLACK = 1e-9;
const within =
  (tolerance: number): Within =>
  (value, best) =>
    Math.abs(value - best) <= tolerance + SLACK;

const WITHIN_VMAF = within(TOLERANCE.vmaf);
const WITHIN_STALL = within(TOLERANCE.stallSec);
const WITHIN_CAMBI = within(TOLERANCE.cambi);
const EXACTLY = within(0);
const WITHIN_BITRATE: Within = (value, best) =>
  within(TOLERANCE.bitrateShare * Math.abs(best))(value, best);
/** A BD-rate is a change of bitrate, so the tolerance applies to the bitrate it implies. */
const WITHIN_BD_RATE: Within = (value, best) => WITHIN_BITRATE(100 + value, 100 + best);

/** The ladders whose value is best or tied with it; none with fewer than two values to compare. */
export function bestLadders(values: LadderValues, better: Better, tied: Within): Ladder[] {
  const present = LADDERS.filter((ladder) => values[ladder] !== null);
  if (present.length < 2) {
    return [];
  }
  const numbers = present.map((ladder) => values[ladder] as number);
  const best = better === "higher" ? Math.max(...numbers) : Math.min(...numbers);
  return present.filter((ladder) => tied(values[ladder] as number, best));
}

function scored(values: LadderValues, better: Better, tied: Within): Scored {
  return { values, best: bestLadders(values, better, tied) };
}

// —— 5.1.1 Content characteristics ————————————————————————————————————————

export interface ContentRow {
  routeId: string;
  title: string;
  siMean: Num;
  siStdDev: Num;
  tiMean: Num;
  tiStdDev: Num;
  duplicateFrameShare: Num;
  sourceCambi: Num;
}

/** Table 4 and Graph 1. */
export function contentRows(videos: VideoData[]): ContentRow[] {
  return videos.map((video) => {
    const source = video.analysis ? pickSourceTarget(video.analysis.targets) : undefined;
    const siti = source?.series.siti;
    return {
      routeId: video.routeId,
      title: video.title,
      siMean: siti ? mean(siti.si) : null,
      siStdDev: siti ? populationStdDev(siti.si) : null,
      tiMean: siti ? mean(siti.ti) : null,
      tiStdDev: siti ? populationStdDev(siti.ti) : null,
      duplicateFrameShare: source?.series.duplicateFrameShare ?? null,
      sourceCambi: source?.series.sourceCambi ?? null,
    };
  });
}

export interface ProgressiveCell {
  startupMs: number;
  bufferingRatio: number;
  runs: number;
}

export interface ProgressiveRow {
  routeId: string;
  title: string;
  byProfile: Record<NetworkProfile, ProgressiveCell | null>;
}

function aggregates(video: VideoData): BenchmarkAggregateDto[] {
  return video.benchmarks?.aggregates ?? [];
}

/** Table 5: the source file over progressive download, per network profile. */
export function progressiveRows(videos: VideoData[]): ProgressiveRow[] {
  return videos.map((video) => {
    const byProfile = Object.fromEntries(
      PROFILES.map((profile) => {
        const sourceCell = aggregates(video).find(
          (aggregate) => aggregate.protocol === "source" && profileOf(aggregate) === profile,
        );
        return [
          profile,
          sourceCell
            ? {
                startupMs: sourceCell.startupMsMean,
                bufferingRatio: sourceCell.bufferingRatioMean,
                runs: sourceCell.runs,
              }
            : null,
        ];
      }),
    ) as Record<NetworkProfile, ProgressiveCell | null>;
    return { routeId: video.routeId, title: video.title, byProfile };
  });
}

// —— 5.1.2 Ladder design and comparison —————————————————————————————————————

export interface LadderFigures {
  bdRate: Num;
  bdRateHighBand: Num;
  bdVmaf: Num;
  error: string | null;
}

export interface LadderRow {
  routeId: string;
  title: string;
  rungs: { static: Num; dynamic: Num; animation: Num };
  ladders: Record<DerivedLadder, LadderFigures | null>;
}

/** Table 6. */
export function ladderRows(videos: VideoData[]): LadderRow[] {
  return videos.map((video) => {
    const comparison = video.analysis
      ? pickStaticTranscode(video.analysis.targets)?.series.ladderComparison
      : undefined;
    const entry = (kind: DerivedLadder) =>
      comparison?.ladders.find((ladder) => ladder.ladderKind === kind);
    const figures = (kind: DerivedLadder): LadderFigures | null => {
      const ladder = entry(kind);
      if (!ladder) {
        return null;
      }
      return ladder.error
        ? { bdRate: null, bdRateHighBand: null, bdVmaf: null, error: ladder.error }
        : {
            bdRate: ladder.bdRatePercent,
            bdRateHighBand: ladder.bdRateHighBandPercent ?? null,
            bdVmaf: ladder.bdVmaf ?? null,
            error: null,
          };
    };
    return {
      routeId: video.routeId,
      title: video.title,
      rungs: {
        static: comparison ? comparison.staticPoints.length : null,
        dynamic: entry("dynamic")?.points.length ?? null,
        animation: entry("animation")?.points.length ?? null,
      },
      ladders: { dynamic: figures("dynamic"), animation: figures("animation") },
    };
  });
}

export interface SavingPoint {
  routeId: string;
  title: string;
  tiMean: Num;
  dynamic: Num;
  animation: Num;
}

/** Graph 2: full-range BD-rate of each derived ladder against the video's mean TI. */
export function savingPoints(videos: VideoData[]): SavingPoint[] {
  const content = contentRows(videos);
  return ladderRows(videos).map((row, index) => ({
    routeId: row.routeId,
    title: row.title,
    tiMean: content[index].tiMean,
    dynamic: row.ladders.dynamic?.bdRate ?? null,
    animation: row.ladders.animation?.bdRate ?? null,
  }));
}

// —— 5.1.3 Codec tuning ———————————————————————————————————————————————————

export interface TuningRow {
  routeId: string;
  title: string;
  pairs: Num;
  vmafDelta: Num;
  cambiDelta: Num;
  bdRateByHeight: Record<number, Num>;
  bdRateMean: Num;
  error: string | null;
}

/** Table 7. */
export function tuningRows(videos: VideoData[]): TuningRow[] {
  return videos.map((video) => {
    const tuning = video.analysis
      ? pickStaticTranscode(video.analysis.targets)?.series.tuningComparison
      : undefined;
    return {
      routeId: video.routeId,
      title: video.title,
      pairs: tuning ? tuning.pairs.length : null,
      vmafDelta: tuning?.meanVmafDelta ?? null,
      cambiDelta: tuning?.meanCambiDelta ?? null,
      bdRateByHeight: Object.fromEntries(
        HEIGHTS.map((height) => [height, tuning?.bdRateByResolution?.[`${height}p`] ?? null]),
      ),
      bdRateMean: tuning?.bdRatePercent ?? null,
      error: tuning?.error ?? null,
    };
  });
}

export interface TuningCrfPoint {
  crf: number;
  vmafDelta: number;
  cambiDelta: Num;
}

export interface TuningCrfSeries {
  routeId: string;
  title: string;
  points: TuningCrfPoint[];
}

/**
 * Graphs 3 and 4: ΔVMAF and ΔCAMBI from tuning at each coarse CRF, averaged over the resolutions.
 * A CRF is kept only where both grids encoded every resolution the video has pairs for, so the
 * average always covers the same set.
 */
export function tuningByCrf(videos: VideoData[]): TuningCrfSeries[] {
  return videos.map((video) => {
    const pairs = video.analysis
      ? (pickStaticTranscode(video.analysis.targets)?.series.tuningComparison?.pairs ?? [])
      : [];
    const heights = new Set(pairs.map((pair) => pair.height));
    const points = TUNING_CRFS.flatMap((crf): TuningCrfPoint[] => {
      const atCrf = pairs.filter((pair) => pair.crf === crf);
      if (atCrf.length === 0 || new Set(atCrf.map((pair) => pair.height)).size < heights.size) {
        return [];
      }
      const cambi = atCrf.flatMap((pair) =>
        pair.baseCambi != null && pair.tunedCambi != null ? [pair.tunedCambi - pair.baseCambi] : [],
      );
      return [
        {
          crf,
          vmafDelta: mean(atCrf.map((pair) => pair.vmafDelta)) as number,
          cambiDelta: cambi.length === atCrf.length ? mean(cambi) : null,
        },
      ];
    });
    return { routeId: video.routeId, title: video.title, points };
  });
}

// —— 5.1.4 Computational overhead —————————————————————————————————————————

/** Grid steps record their sample count; encode steps the number of rungs. */
function stageCount(timing: StageTiming | undefined): Num {
  return timing?.count ?? null;
}

export interface OverheadRow {
  routeId: string;
  title: string;
  samplesDefault: Num;
  samplesTuned: Num;
  defaultGrid: Num;
  tunedGrid: Num;
  ladderEncode: Num;
  /** Encoding and packaging the static ladder: 1 where it was timed. */
  staticPath: Num;
  /** The default grid, its derivation and encoding plus packaging the content-adaptive ladder. */
  contentAdaptivePath: Num;
  productionPath: Num;
}

/**
 * Table 8: each phase as a multiple of encoding and packaging the static ladder of the same video.
 * The production path is both grids, the derivation and encoding plus packaging the
 * animation-optimised ladder; analysing the packaged rungs serves only the measurement.
 */
export function overheadRows(videos: VideoData[]): OverheadRow[] {
  return videos.map((video) => {
    const timings = video.analysis
      ? pickSourceTarget(video.analysis.targets)?.series.stageTimings
      : undefined;
    const ms = (step: string) => timings?.[step]?.durationMs;
    const base = (ms("StaticEncode") ?? 0) + (ms("StaticPackage") ?? 0);
    const multiple = (...steps: string[]): Num => {
      if (!timings || base <= 0 || steps.some((step) => ms(step) === undefined)) {
        return null;
      }
      return steps.reduce((sum, step) => sum + (ms(step) as number), 0) / base;
    };
    return {
      routeId: video.routeId,
      title: video.title,
      samplesDefault: stageCount(timings?.EncodeGrid),
      samplesTuned: stageCount(timings?.AnimationGrid),
      defaultGrid: multiple("EncodeGrid"),
      tunedGrid: multiple("AnimationGrid"),
      ladderEncode: multiple("AnimationEncode", "AnimationPackage"),
      staticPath: multiple("StaticEncode", "StaticPackage"),
      contentAdaptivePath: multiple(
        "EncodeGrid",
        "DeriveLadder",
        "DynamicEncode",
        "DynamicPackage",
      ),
      productionPath: multiple(
        "EncodeGrid",
        "AnimationGrid",
        "AnimationDeriveLadder",
        "AnimationEncode",
        "AnimationPackage",
      ),
    };
  });
}

// —— 5.1.5 Protocols and ABR ——————————————————————————————————————————————

function cell(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
): BenchmarkAggregateDto | undefined {
  return aggregates(video).find(
    (aggregate) =>
      profileOf(aggregate) === profile &&
      aggregate.ladderKind === ladder &&
      aggregate.protocol === protocol &&
      aggregate.abrAlgorithm === rule,
  );
}

/** The mean of one value over both protocols, as Tables 10 and 11 average HLS and DASH. */
function bothProtocols(perProtocol: (protocol: Protocol) => Num): Num {
  const hls = perProtocol("hls");
  const dash = perProtocol("dash");
  return hls === null || dash === null ? null : (hls + dash) / 2;
}

/**
 * Steady-state VMAF of one cell: each run's delivered quality after the first segment, from its
 * trace, averaged over the runs that started.
 */
function steadyVmaf(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
): Num {
  if (!video.analysis || !video.traces) {
    return null;
  }
  const targets = video.analysis.targets;
  const values = video.traces.runs.flatMap((run) => {
    if (
      run.failed ||
      !run.trace ||
      profileOf(run) !== profile ||
      run.ladderKind !== ladder ||
      run.protocol !== protocol ||
      run.abrAlgorithm !== rule
    ) {
      return [];
    }
    const quality = ladderQualityForTranscode(targets, run.transcodeId) ?? undefined;
    const value = steadyStateVmaf(run.trace, quality, SEGMENT_SEC);
    return value === null ? [] : [value];
  });
  return mean(values);
}

export interface ProtocolRow {
  routeId: string;
  title: string;
  ladder: "static" | "animation";
  /** HLS − DASH time-weighted VMAF per profile, for throughput and hybrid. */
  byProfile: Record<NetworkProfile, { throughput: Num; hybrid: Num }>;
}

/** Table 9. */
export function protocolRows(videos: VideoData[]): ProtocolRow[] {
  return videos.flatMap((video) =>
    (["static", "animation"] as const).map((ladder) => ({
      routeId: video.routeId,
      title: video.title,
      ladder,
      byProfile: Object.fromEntries(
        PROFILES.map((profile) => {
          const delta = (rule: Rule) =>
            difference(
              cell(video, profile, ladder, "hls", rule)?.timeWeightedVmafMean ?? null,
              cell(video, profile, ladder, "dash", rule)?.timeWeightedVmafMean ?? null,
            );
          return [profile, { throughput: delta("throughput"), hybrid: delta("hybrid") }];
        }),
      ) as Record<NetworkProfile, { throughput: Num; hybrid: Num }>,
    })),
  );
}

export interface LadderPlaybackFigures {
  /** Animation-optimised − static, time-weighted VMAF over the whole session. */
  wholeDelta: Num;
  /** The same after the first segment. */
  steadyDelta: Num;
  /** Relative reduction of time-weighted bitrate, percent; negative means more bits. */
  saving: Num;
}

export interface LadderPlaybackRow {
  profile: NetworkProfile;
  routeId: string;
  title: string;
  byRule: Record<Rule, LadderPlaybackFigures>;
}

/** Time-weighted VMAF over the whole session, both protocols averaged. */
function sessionVmaf(video: VideoData, profile: NetworkProfile, ladder: string, rule: Rule): Num {
  return bothProtocols(
    (protocol) => cell(video, profile, ladder, protocol, rule)?.timeWeightedVmafMean ?? null,
  );
}

/** Time-weighted VMAF after the first segment, both protocols averaged. */
function steadyState(video: VideoData, profile: NetworkProfile, ladder: string, rule: Rule): Num {
  return bothProtocols((protocol) => steadyVmaf(video, profile, ladder, protocol, rule));
}

/** Time-weighted bitrate over the whole session, both protocols averaged. */
function streamedBps(video: VideoData, profile: NetworkProfile, ladder: string, rule: Rule): Num {
  return bothProtocols(
    (protocol) => cell(video, profile, ladder, protocol, rule)?.timeWeightedBitrateBpsMean ?? null,
  );
}

/** Table 10: the animation-optimised ladder against the static one, both protocols averaged. */
export function ladderPlaybackRows(videos: VideoData[]): LadderPlaybackRow[] {
  return STEADY_PROFILES.flatMap((profile) =>
    videos.map((video) => {
      const figures = (rule: Rule): LadderPlaybackFigures => {
        const staticRate = streamedBps(video, profile, "static", rule);
        const animationRate = streamedBps(video, profile, "animation", rule);
        return {
          wholeDelta: difference(
            sessionVmaf(video, profile, "animation", rule),
            sessionVmaf(video, profile, "static", rule),
          ),
          steadyDelta: difference(
            steadyState(video, profile, "animation", rule),
            steadyState(video, profile, "static", rule),
          ),
          saving:
            staticRate && animationRate !== null ? (1 - animationRate / staticRate) * 100 : null,
        };
      };
      return {
        profile,
        routeId: video.routeId,
        title: video.title,
        byRule: {
          throughput: figures("throughput"),
          hybrid: figures("hybrid"),
          buffer: figures("buffer"),
        },
      };
    }),
  );
}

export interface SteadyStatePoint {
  routeId: string;
  title: string;
  /** Animation-optimised − static. */
  whole: Num;
  steady: Num;
  /** Content-adaptive − static. */
  dynamicWhole: Num;
  dynamicSteady: Num;
}

/** Graph 5: whole session against steady state, each derived ladder, throughput rule, 4G. */
export function steadyStatePoints(videos: VideoData[]): SteadyStatePoint[] {
  return videos.map((video) => {
    const delta = (read: typeof sessionVmaf, ladder: DerivedLadder) =>
      difference(
        read(video, "fourG", ladder, "throughput"),
        read(video, "fourG", "static", "throughput"),
      );
    return {
      routeId: video.routeId,
      title: video.title,
      whole: delta(sessionVmaf, "animation"),
      steady: delta(steadyState, "animation"),
      dynamicWhole: delta(sessionVmaf, "dynamic"),
      dynamicSteady: delta(steadyState, "dynamic"),
    };
  });
}

/** One value per ladder, and which of them are best. */
export interface Scored {
  values: LadderValues;
  /** Empty with fewer than two values: nothing was compared. */
  best: Ladder[];
}

export interface LadderDeliveryRow {
  profile: NetworkProfile;
  routeId: string;
  title: string;
  byRule: Record<Rule, { steadyVmaf: Scored; streamedBps: Scored }>;
}

/** Every ladder's delivered quality and streamed bitrate in absolute terms, per network and rule. */
export function ladderDeliveryRows(videos: VideoData[]): LadderDeliveryRow[] {
  return STEADY_PROFILES.flatMap((profile) =>
    videos.map((video) => {
      const figures = (rule: Rule) => ({
        steadyVmaf: scored(
          perLadder((ladder) => steadyState(video, profile, ladder, rule)),
          "higher",
          WITHIN_VMAF,
        ),
        streamedBps: scored(
          perLadder((ladder) => streamedBps(video, profile, ladder, rule)),
          "lower",
          WITHIN_BITRATE,
        ),
      });
      return {
        profile,
        routeId: video.routeId,
        title: video.title,
        byRule: {
          throughput: figures("throughput"),
          hybrid: figures("hybrid"),
          buffer: figures("buffer"),
        },
      };
    }),
  );
}

export interface FirstSegment {
  /** The rungs' heights, one when every run opened on the same resolution. */
  heights: number[];
  /** Measured harmonic VMAF of the rung, both protocols averaged. */
  vmaf: Num;
}

export interface FirstSegmentRow {
  routeId: string;
  title: string;
  ladders: Record<Ladder, FirstSegment | null>;
}

/** The rung one run opened on: the first one on screen once playback started. */
function openingRung(
  video: VideoData,
  run: BenchmarkTraceDto,
): { height: number; vmaf: Num } | null {
  const startup = run.trace?.events.find((event) => event.kind === "startup");
  const sample = run.trace?.samples.find(
    (item) => startup && item.atMs >= startup.atMs && item.height,
  );
  if (!sample?.height) {
    return null;
  }
  const quality = video.analysis
    ? (ladderQualityForTranscode(video.analysis.targets, run.transcodeId) ?? undefined)
    : undefined;
  return {
    height: sample.height,
    vmaf: rungOf(sample, quality)?.vmaf ?? quality?.vmafByHeight[sample.height] ?? null,
  };
}

/** The rung each ladder starts on, read from the traces: 4G, throughput rule. */
export function firstSegmentRows(videos: VideoData[]): FirstSegmentRow[] {
  return videos.map((video) => {
    const first = (ladder: Ladder): FirstSegment | null => {
      const opened = (protocol: Protocol) =>
        (video.traces?.runs ?? []).flatMap((run) => {
          const rung =
            !run.failed &&
            profileOf(run) === "fourG" &&
            run.ladderKind === ladder &&
            run.protocol === protocol &&
            run.abrAlgorithm === "throughput"
              ? openingRung(video, run)
              : null;
          return rung ? [rung] : [];
        });
      const heights = [...new Set(PROTOCOLS.flatMap(opened).map((rung) => rung.height))];
      if (heights.length === 0) {
        return null;
      }
      return {
        heights: heights.toSorted((a, b) => b - a),
        vmaf: bothProtocols((protocol) =>
          mean(opened(protocol).flatMap((rung) => (rung.vmaf === null ? [] : [rung.vmaf]))),
        ),
      };
    };
    return {
      routeId: video.routeId,
      title: video.title,
      ladders: {
        static: first("static"),
        dynamic: first("dynamic"),
        animation: first("animation"),
      },
    };
  });
}

// —— 5.1.6 Variable network ———————————————————————————————————————————————

export type PerProtocol = Record<Protocol, Num>;

export interface VariableRow {
  routeId: string;
  title: string;
  ladder: "static" | "dynamic" | "animation";
  throughput: { bufferingPercent: PerProtocol; stallSec: PerProtocol; vmaf: PerProtocol };
  buffer: { vmaf: PerProtocol };
}

/** Table 11: the 4G → 3G → 4G schedule, HLS and DASH side by side. */
export function variableRows(videos: VideoData[]): VariableRow[] {
  return videos.flatMap((video) =>
    (["static", "dynamic", "animation"] as const).map((ladder) => {
      const per = (rule: Rule, pick: (aggregate: BenchmarkAggregateDto) => Num): PerProtocol => ({
        hls: (() => {
          const aggregate = cell(video, "variable", ladder, "hls", rule);
          return aggregate ? pick(aggregate) : null;
        })(),
        dash: (() => {
          const aggregate = cell(video, "variable", ladder, "dash", rule);
          return aggregate ? pick(aggregate) : null;
        })(),
      });
      return {
        routeId: video.routeId,
        title: video.title,
        ladder,
        throughput: {
          bufferingPercent: per("throughput", (aggregate) => aggregate.bufferingRatioMean * 100),
          stallSec: per("throughput", (aggregate) => aggregate.rebufferMsMean / 1000),
          vmaf: per("throughput", (aggregate) => aggregate.timeWeightedVmafMean ?? null),
        },
        buffer: { vmaf: per("buffer", (aggregate) => aggregate.timeWeightedVmafMean ?? null) },
      };
    }),
  );
}

// —— Summary ——————————————————————————————————————————————————————————————

export const SCORE_GROUPS = [
  "equalQuality",
  "topRung",
  "fourG",
  "threeG",
  "variable",
  "cost",
] as const;
export type ScoreGroup = (typeof SCORE_GROUPS)[number];
export type ScoreMetric = "bdRate" | "bitrate" | "vmaf" | "cambi" | "stall" | "cost";

export interface ScoreRow extends Scored {
  group: ScoreGroup;
  metric: ScoreMetric;
  better: Better;
}

export interface Scorecard {
  routeId: string;
  title: string;
  rows: ScoreRow[];
}

interface TopRung {
  bitrateBps: Num;
  vmaf: Num;
  cambi: Num;
}

function ladderTarget(video: VideoData, ladder: Ladder): AnalysisTarget | undefined {
  const targets = video.analysis?.targets ?? [];
  switch (ladder) {
    case "static":
      return pickStaticTranscode(targets);
    case "dynamic":
      return pickDynamicTranscode(targets);
    case "animation":
      return pickAnimationTranscode(targets);
  }
}

function heightOf({ label, data }: VmafEntry): number {
  return data.summary.height ?? Number.parseInt(label, 10);
}

/** The highest rung of a packaging run as measured, both formats averaged. */
function topRung(target: AnalysisTarget | undefined): TopRung {
  const tops = PROTOCOLS.flatMap((protocol) => {
    const rungs = collectVmafEntries(target?.series.vmafByFormat).filter(
      (entry) => entry.format === protocol,
    );
    const top = rungs.reduce<VmafEntry | undefined>(
      (best, rung) =>
        !best ||
        heightOf(rung) > heightOf(best) ||
        (heightOf(rung) === heightOf(best) &&
          (rung.data.summary.bitrateBps ?? 0) > (best.data.summary.bitrateBps ?? 0))
          ? rung
          : best,
      undefined,
    );
    return top ? [top.data.summary] : [];
  });
  return {
    bitrateBps: mean(tops.flatMap(({ bitrateBps }) => (bitrateBps == null ? [] : [bitrateBps]))),
    vmaf: mean(tops.map(({ harmonicMean }) => harmonicMean)),
    cambi: mean(tops.flatMap(({ cambi }) => (cambi == null ? [] : [cambi]))),
  };
}

/**
 * One card of the summary: every figure absolute, per ladder, with the best marked. A figure that
 * has two values, such as a top rung's bitrate and quality, is two rows, so each has one best.
 */
export function scorecards(videos: VideoData[]): Scorecard[] {
  const ladders = ladderRows(videos);
  const overhead = overheadRows(videos);
  return videos.map((video, index) => {
    const row = (
      group: ScoreGroup,
      metric: ScoreMetric,
      better: Better,
      tied: Within,
      read: (ladder: Ladder) => Num,
    ): ScoreRow => ({ group, metric, better, ...scored(perLadder(read), better, tied) });

    const { rungs, ladders: comparison } = ladders[index];
    const tops = Object.fromEntries(
      LADDERS.map((ladder) => [ladder, topRung(ladderTarget(video, ladder))]),
    ) as Record<Ladder, TopRung>;
    const cost = overhead[index];
    const costs: LadderValues = {
      static: cost.staticPath,
      dynamic: cost.contentAdaptivePath,
      animation: cost.productionPath,
    };

    return {
      routeId: video.routeId,
      title: video.title,
      rows: [
        row("equalQuality", "bdRate", "lower", WITHIN_BD_RATE, (ladder) =>
          ladder === "static"
            ? rungs.static === null
              ? null
              : 0
            : (comparison[ladder]?.bdRate ?? null),
        ),
        row("topRung", "bitrate", "lower", WITHIN_BITRATE, (ladder) => tops[ladder].bitrateBps),
        row("topRung", "vmaf", "higher", WITHIN_VMAF, (ladder) => tops[ladder].vmaf),
        row("topRung", "cambi", "lower", WITHIN_CAMBI, (ladder) => tops[ladder].cambi),
        row("fourG", "vmaf", "higher", WITHIN_VMAF, (ladder) =>
          steadyState(video, "fourG", ladder, "throughput"),
        ),
        row("fourG", "bitrate", "lower", WITHIN_BITRATE, (ladder) =>
          streamedBps(video, "fourG", ladder, "throughput"),
        ),
        row("threeG", "vmaf", "higher", WITHIN_VMAF, (ladder) =>
          sessionVmaf(video, "threeG", ladder, "throughput"),
        ),
        row("threeG", "bitrate", "lower", WITHIN_BITRATE, (ladder) =>
          streamedBps(video, "threeG", ladder, "throughput"),
        ),
        row("variable", "stall", "lower", WITHIN_STALL, (ladder) =>
          bothProtocols((protocol) => {
            const aggregate = cell(video, "variable", ladder, protocol, "throughput");
            return aggregate ? aggregate.rebufferMsMean / 1000 : null;
          }),
        ),
        row("variable", "vmaf", "higher", WITHIN_VMAF, (ladder) =>
          sessionVmaf(video, "variable", ladder, "throughput"),
        ),
        row("cost", "cost", "lower", EXACTLY, (ladder) => costs[ladder]),
      ],
    };
  });
}

// —— The whole chapter ————————————————————————————————————————————————————

export interface RunCounts {
  total: number;
  failed: number;
}

export interface Chapter5Report {
  videos: Array<{ routeId: string; title: string; complete: boolean; errors: string[] }>;
  runs: RunCounts;
  scorecards: Scorecard[];
  content: ContentRow[];
  progressive: ProgressiveRow[];
  ladders: LadderRow[];
  savings: SavingPoint[];
  tuning: TuningRow[];
  tuningByCrf: TuningCrfSeries[];
  overhead: OverheadRow[];
  protocols: ProtocolRow[];
  ladderPlayback: LadderPlaybackRow[];
  ladderDelivery: LadderDeliveryRow[];
  firstSegment: FirstSegmentRow[];
  steadyState: SteadyStatePoint[];
  variable: VariableRow[];
}

export function buildChapter5(videos: VideoData[]): Chapter5Report {
  const ordered = videos.toSorted((a, b) => a.title.localeCompare(b.title));
  const runs = ordered.flatMap((video) => video.benchmarks?.runs ?? []);
  return {
    videos: ordered.map((video) => ({
      routeId: video.routeId,
      title: video.title,
      complete: !!(
        video.analysis && pickStaticTranscode(video.analysis.targets)?.series.ladderComparison
      ),
      errors: video.errors ?? [],
    })),
    runs: { total: runs.length, failed: runs.filter((run) => run.failed).length },
    scorecards: scorecards(ordered),
    content: contentRows(ordered),
    progressive: progressiveRows(ordered),
    ladders: ladderRows(ordered),
    savings: savingPoints(ordered),
    tuning: tuningRows(ordered),
    tuningByCrf: tuningByCrf(ordered),
    overhead: overheadRows(ordered),
    protocols: protocolRows(ordered),
    ladderPlayback: ladderPlaybackRows(ordered),
    ladderDelivery: ladderDeliveryRows(ordered),
    firstSegment: firstSegmentRows(ordered),
    steadyState: steadyStatePoints(ordered),
    variable: variableRows(ordered),
  };
}
