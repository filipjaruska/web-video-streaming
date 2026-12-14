import {
  collectVmafEntries,
  pickAnimationTranscode,
  pickDynamicTranscode,
  pickSourceTarget,
  pickStaticTranscode,
  type VmafEntry,
} from "@/lib/analysisTargets";
import { ladderQualityForTranscode } from "@/lib/benchmark/ladderQuality";
import { computeMetrics, rungOf, steadyStateVmaf } from "@/lib/benchmark/metrics";
import type {
  BenchmarkMetrics,
  BenchmarkTrace,
  LadderQuality,
  NetworkProfile,
} from "@/lib/benchmark/types";
import type { LadderHints } from "@/lib/ladderHintsApi";
import { SEGMENT_SEC } from "@/lib/streamingConfig";
import type {
  AnalysisTarget,
  LadderComparisonEntry,
  StageTiming,
  VideoAnalysisResponse,
} from "@/lib/videoAnalysisApi";
import {
  profileOf,
  type BenchmarkAggregateDto,
  type BenchmarkTraceDto,
  type VideoBenchmarkTracesResponse,
  type VideoBenchmarksResponse,
} from "@/lib/videoBenchmarksApi";

/*
 * The cross-video results, one function per table or chart, each taking every video's analysis, benchmark aggregates and run traces. Pure, so
 * it runs on the server and only the reduced rows reach the browser.
 */

export interface VideoData {
  routeId: string;
  title: string;
  analysis: VideoAnalysisResponse | null;
  benchmarks: VideoBenchmarksResponse | null;
  traces: VideoBenchmarkTracesResponse | null;
  /** Each packaged ladder's hints, keyed by transcode id. Delivered quality is read per segment where present. */
  hints?: Map<string, LadderHints>;
  /** What failed to load, so a row with dashes can say why. */
  errors?: string[];
}

const normaliseId = (id: string | null | undefined) => id?.replace(/-/g, "").toLowerCase();

/** The played ladder's qualities for one run, per segment when the ladder's hints were loaded. */
function qualityOf(
  video: VideoData,
  transcodeId: string | null | undefined,
): LadderQuality | undefined {
  if (!video.analysis || !transcodeId) {
    return undefined;
  }
  const hints = [...(video.hints ?? [])].find(
    ([id]) => normaliseId(id) === normaliseId(transcodeId),
  )?.[1];
  return ladderQualityForTranscode(video.analysis.targets, transcodeId, hints) ?? undefined;
}

export type Protocol = "hls" | "dash";
export type Rule = "throughput" | "hybrid" | "buffer";
export type DerivedLadder = "dynamic" | "animation";
export type Ladder = "static" | DerivedLadder;
export type Better = "higher" | "lower";

export const LADDERS: Ladder[] = ["static", "dynamic", "animation"];
const PROTOCOLS: Protocol[] = ["hls", "dash"];
export const PROFILES: NetworkProfile[] = ["standard", "fourG", "threeG", "variable"];
/** The steady profiles; the variable one has its own table. */
export const STEADY_PROFILES: NetworkProfile[] = ["standard", "fourG", "threeG"];
export const HEIGHTS = [1080, 720, 540, 432, 360, 234] as const;
/** The coarse CRFs both grids encode at every resolution. */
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
  return perLadderOf(read);
}

function perLadderOf<T>(read: (ladder: Ladder) => T): Record<Ladder, T> {
  return { static: read("static"), dynamic: read("dynamic"), animation: read("animation") };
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

/** SI, TI, duplicate frames and source CAMBI per video. */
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

/** The source file over progressive download, per network profile. */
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

/** A comparison read directly, with the quality range both curves cover. */
export interface DirectFigures extends LadderFigures {
  overlapLowVmaf: Num;
  overlapHighVmaf: Num;
}

export interface LadderRow {
  routeId: string;
  title: string;
  rungs: { static: Num; dynamic: Num; animation: Num };
  ladders: Record<DerivedLadder, LadderFigures | null>;
  /** The animation-optimised ladder against the content-adaptive one, on its own overlap. */
  animationVsDynamic: DirectFigures | null;
}

function figuresOf(entry: LadderComparisonEntry | undefined): DirectFigures | null {
  if (!entry) {
    return null;
  }
  return entry.error
    ? {
        bdRate: null,
        bdRateHighBand: null,
        bdVmaf: null,
        overlapLowVmaf: null,
        overlapHighVmaf: null,
        error: entry.error,
      }
    : {
        bdRate: entry.bdRatePercent,
        bdRateHighBand: entry.bdRateHighBandPercent ?? null,
        bdVmaf: entry.bdVmaf ?? null,
        overlapLowVmaf: entry.overlapLowVmaf,
        overlapHighVmaf: entry.overlapHighVmaf,
        error: null,
      };
}

/**
 * BD-rate and BD-VMAF of both derived ladders against the static one, and of the
 * animation-optimised ladder against the content-adaptive one, per video.
 */
export function ladderRows(videos: VideoData[]): LadderRow[] {
  return videos.map((video) => {
    const comparison = video.analysis
      ? pickStaticTranscode(video.analysis.targets)?.series.ladderComparison
      : undefined;
    const entry = (kind: DerivedLadder) =>
      comparison?.ladders.find((ladder) => ladder.ladderKind === kind);
    const figures = (kind: DerivedLadder): LadderFigures | null => {
      const direct = figuresOf(entry(kind));
      if (!direct) {
        return null;
      }
      const { bdRate, bdRateHighBand, bdVmaf, error } = direct;
      return { bdRate, bdRateHighBand, bdVmaf, error };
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
      animationVsDynamic: figuresOf(comparison?.animationAgainstDynamic),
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

/** Full-range BD-rate of each derived ladder against the video's mean TI. */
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

/** What `-tune animation` changes on the paired grid samples, per video. */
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
 * ΔVMAF and ΔCAMBI from tuning at each coarse CRF, averaged over the resolutions.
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
  /**
   * The production path less the default grid: an estimate of a tuned-only path, for a ladder
   * that takes no rung from the default grid. Not measured.
   */
  withoutDefaultGrid: Num;
  /** How many of the animation-optimised ladder's rungs came from the tuned grid, of how many. */
  tunedRungs: { tuned: number; total: number } | null;
}

/**
 * Each phase as a multiple of encoding and packaging the static ladder of the same video.
 * The production path is both grids, the derivation and encoding plus packaging the
 * animation-optimised ladder. Analysis that serves only the measurement is left out, both the
 * steps that analyse the packaged rungs and the time a step records as `measurementMs`, such as
 * the grids' edge passes.
 */
export function overheadRows(videos: VideoData[]): OverheadRow[] {
  return videos.map((video) => {
    const timings = video.analysis
      ? pickSourceTarget(video.analysis.targets)?.series.stageTimings
      : undefined;
    const ms = (step: string) => {
      const timing = timings?.[step];
      return timing && timing.durationMs - (timing.measurementMs ?? 0);
    };
    const base = (ms("StaticEncode") ?? 0) + (ms("StaticPackage") ?? 0);
    const multiple = (...steps: string[]): Num => {
      if (!timings || base <= 0 || steps.some((step) => ms(step) === undefined)) {
        return null;
      }
      return steps.reduce((sum, step) => sum + (ms(step) as number), 0) / base;
    };
    const productionPath = multiple(
      "EncodeGrid",
      "AnimationGrid",
      "AnimationDeriveLadder",
      "AnimationEncode",
      "AnimationPackage",
    );
    const defaultGrid = multiple("EncodeGrid");
    const variants = video.analysis
      ? (pickStaticTranscode(video.analysis.targets)?.series.animationLadder?.variants ?? [])
      : [];
    return {
      routeId: video.routeId,
      title: video.title,
      samplesDefault: stageCount(timings?.EncodeGrid),
      samplesTuned: stageCount(timings?.AnimationGrid),
      defaultGrid,
      tunedGrid: multiple("AnimationGrid"),
      ladderEncode: multiple("AnimationEncode", "AnimationPackage"),
      staticPath: multiple("StaticEncode", "StaticPackage"),
      contentAdaptivePath: multiple(
        "EncodeGrid",
        "DeriveLadder",
        "DynamicEncode",
        "DynamicPackage",
      ),
      productionPath,
      withoutDefaultGrid: difference(productionPath, defaultGrid),
      tunedRungs:
        variants.length > 0
          ? {
              tuned: variants.filter((variant) => variant.setting === "tuned").length,
              total: variants.length,
            }
          : null,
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

/** The mean of one value over both protocols, HLS and DASH. */
function bothProtocols(perProtocol: (protocol: Protocol) => Num): Num {
  const hls = perProtocol("hls");
  const dash = perProtocol("dash");
  return hls === null || dash === null ? null : (hls + dash) / 2;
}

const MEDIA_END = new WeakMap<VideoData, Num>();

/**
 * The video's length, seconds: its source's last frame time plus one frame. What the end-of-video
 * rule in `computeMetrics` measures the last sample against.
 */
function mediaEndSec(video: VideoData): Num {
  if (!MEDIA_END.has(video)) {
    const source = video.analysis ? pickSourceTarget(video.analysis.targets) : undefined;
    const times = source?.series.siti?.timeSec;
    MEDIA_END.set(
      video,
      times && times.length > 1
        ? times[times.length - 1] + (times[times.length - 1] - times[0]) / (times.length - 1)
        : null,
    );
  }
  return MEDIA_END.get(video) ?? null;
}

/** Per video, since a run's metrics depend on its video's rungs and length as well as its trace. */
const RUN_METRICS = new WeakMap<VideoData, WeakMap<BenchmarkTraceDto, BenchmarkMetrics>>();

/**
 * One run's metrics, computed again from its trace. Every run is scored the same way whenever it
 * was recorded: per segment where the ladder's hints are loaded, and with a final wait that was the
 * end of the video ending the run rather than counting as a stall.
 */
function runMetrics(video: VideoData, run: BenchmarkTraceDto): BenchmarkMetrics | null {
  if (!run.trace) {
    return null;
  }
  let byRun = RUN_METRICS.get(video);
  if (!byRun) {
    byRun = new WeakMap();
    RUN_METRICS.set(video, byRun);
  }
  let metrics = byRun.get(run);
  if (!metrics) {
    metrics = computeMetrics(run.trace, qualityOf(video, run.transcodeId), mediaEndSec(video));
    byRun.set(run, metrics);
  }
  return metrics;
}

/** The runs of one cell that started and carry a trace. */
function cellRuns(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
): BenchmarkTraceDto[] {
  return (video.traces?.runs ?? []).filter(
    (run) =>
      !run.failed &&
      run.trace &&
      profileOf(run) === profile &&
      run.ladderKind === ladder &&
      run.protocol === protocol &&
      run.abrAlgorithm === rule,
  );
}

/**
 * One value of a cell, read from each run's trace and averaged over the runs that started. Where a
 * cell has no traces, the server's mean of the stored values stands in, if there is one.
 */
function traceCell(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
  read: (metrics: BenchmarkMetrics) => number | null,
  stored?: (aggregate: BenchmarkAggregateDto) => number | null,
): Num {
  const runs = cellRuns(video, profile, ladder, protocol, rule);
  if (runs.length > 0) {
    if (!video.analysis) {
      return null;
    }
    return mean(
      runs.flatMap((run) => {
        const metrics = runMetrics(video, run);
        const value = metrics ? read(metrics) : null;
        return value === null ? [] : [value];
      }),
    );
  }
  const aggregate = stored ? cell(video, profile, ladder, protocol, rule) : undefined;
  return aggregate && stored ? stored(aggregate) : null;
}

/**
 * A value of one cell read from each run's trace by its own reader, averaged over the runs that
 * started. For figures that are not run metrics, such as quality after the first segment.
 */
function traceVmaf(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
  read: (trace: BenchmarkTrace, quality: LadderQuality | undefined) => number | null,
): Num {
  if (!video.analysis) {
    return null;
  }
  const values = cellRuns(video, profile, ladder, protocol, rule).flatMap((run) => {
    const value = read(run.trace as BenchmarkTrace, qualityOf(video, run.transcodeId));
    return value === null ? [] : [value];
  });
  return mean(values);
}

/** Delivered VMAF over the whole session of one cell. */
function cellVmaf(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
): Num {
  return traceCell(video, profile, ladder, protocol, rule, (metrics) => metrics.timeWeightedVmaf);
}

/** Time-weighted bitrate of one cell, bits per second. */
function cellBitrate(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
): Num {
  return traceCell(
    video,
    profile,
    ladder,
    protocol,
    rule,
    (metrics) => metrics.timeWeightedBitrateBps,
    (aggregate) => aggregate.timeWeightedBitrateBpsMean,
  );
}

/** Stalled time of one cell after the first frame, seconds. */
function cellStallSec(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
): Num {
  return traceCell(
    video,
    profile,
    ladder,
    protocol,
    rule,
    (metrics) => metrics.rebufferMs / 1000,
    (aggregate) => aggregate.rebufferMsMean / 1000,
  );
}

/** Stalled time of one cell as a share of the time since the first frame, 0 to 1. */
function cellBuffering(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
): Num {
  return traceCell(
    video,
    profile,
    ladder,
    protocol,
    rule,
    (metrics) => metrics.bufferingRatio,
    (aggregate) => aggregate.bufferingRatioMean,
  );
}

/** Delivered VMAF of one cell after the first segment. */
function steadyVmaf(
  video: VideoData,
  profile: NetworkProfile,
  ladder: string,
  protocol: Protocol,
  rule: string,
): Num {
  return traceVmaf(video, profile, ladder, protocol, rule, (trace, quality) =>
    steadyStateVmaf(trace, quality, SEGMENT_SEC),
  );
}

export interface ProtocolRow {
  routeId: string;
  title: string;
  ladder: Ladder;
  /** HLS − DASH time-weighted VMAF per profile, for throughput and hybrid. */
  byProfile: Record<NetworkProfile, { throughput: Num; hybrid: Num }>;
}

/** HLS against DASH for the same ladder, rule and network, per video and ladder. */
export function protocolRows(videos: VideoData[]): ProtocolRow[] {
  return videos.flatMap((video) =>
    LADDERS.map((ladder) => ({
      routeId: video.routeId,
      title: video.title,
      ladder,
      byProfile: Object.fromEntries(
        PROFILES.map((profile) => {
          const delta = (rule: Rule) =>
            difference(
              cellVmaf(video, profile, ladder, "hls", rule),
              cellVmaf(video, profile, ladder, "dash", rule),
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
  return bothProtocols((protocol) => cellVmaf(video, profile, ladder, protocol, rule));
}

/** Time-weighted VMAF after the first segment, both protocols averaged. */
function steadyState(video: VideoData, profile: NetworkProfile, ladder: string, rule: Rule): Num {
  return bothProtocols((protocol) => steadyVmaf(video, profile, ladder, protocol, rule));
}

/** Time-weighted bitrate over the whole session, both protocols averaged. */
function streamedBps(video: VideoData, profile: NetworkProfile, ladder: string, rule: Rule): Num {
  return bothProtocols((protocol) => cellBitrate(video, profile, ladder, protocol, rule));
}

/** Stalled time after the first frame, seconds, both protocols averaged. */
function stalledSec(video: VideoData, profile: NetworkProfile, ladder: string, rule: Rule): Num {
  return bothProtocols((protocol) => cellStallSec(video, profile, ladder, protocol, rule));
}

/** The animation-optimised ladder against the static one, both protocols averaged. */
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

/** The networks the setup comparisons and the derived-ladder chart cover. */
export const SETUP_PROFILES = ["fourG", "threeG", "variable"] as const;
export type SetupProfile = (typeof SETUP_PROFILES)[number];
/** The rules a session is compared under: an ordinary player, and the optimised one. */
export const SESSION_RULES = ["throughput", "hybrid"] as const;
export type SessionRule = (typeof SESSION_RULES)[number];

/** Over the whole session, or in steady state after the first segment. */
export const SPANS = ["whole", "steady"] as const;
export type Span = (typeof SPANS)[number];

/** A derived ladder against the static one in one cell: same network, rule and span. */
export interface DerivedCell {
  vmaf: Num;
  /** Time-weighted bitrate over the whole session, whatever the span. */
  bitrateBps: Num;
  staticVmaf: Num;
  staticBitrateBps: Num;
  /** VMAF points against static. */
  deltaVmaf: Num;
  /** Data saved against static, percent. Negative where the ladder streamed more. */
  dataSavedPercent: Num;
}

export interface DerivedAgainstStaticRow {
  routeId: string;
  title: string;
  cells: Record<
    SetupProfile,
    Record<SessionRule, Record<Span, Record<DerivedLadder, DerivedCell>>>
  >;
}

/** A record with a value for every key, in the keys' order. */
function byKey<K extends string, V>(keys: readonly K[], value: (key: K) => V): Record<K, V> {
  return Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<K, V>;
}

/**
 * Per video, each derived ladder against the static one on every network, rule and span: the
 * quality it gives up or gains, and the data it saves for it.
 */
export function derivedAgainstStatic(videos: VideoData[]): DerivedAgainstStaticRow[] {
  return videos.map((video) => {
    const derivedCell = (
      profile: SetupProfile,
      rule: SessionRule,
      span: Span,
      ladder: DerivedLadder,
    ): DerivedCell => {
      const vmafOf = (of: Ladder) =>
        span === "whole"
          ? sessionVmaf(video, profile, of, rule)
          : steadyState(video, profile, of, rule);
      const vmaf = vmafOf(ladder);
      const staticVmaf = vmafOf("static");
      const bitrateBps = streamedBps(video, profile, ladder, rule);
      const staticBitrateBps = streamedBps(video, profile, "static", rule);
      const change = percentChange(bitrateBps, staticBitrateBps);
      return {
        vmaf,
        bitrateBps,
        staticVmaf,
        staticBitrateBps,
        deltaVmaf: difference(vmaf, staticVmaf),
        dataSavedPercent: change === null ? null : -change,
      };
    };
    return {
      routeId: video.routeId,
      title: video.title,
      cells: byKey(SETUP_PROFILES, (profile) =>
        byKey(SESSION_RULES, (rule) =>
          byKey(SPANS, (span) =>
            byKey(["dynamic", "animation"] as const, (ladder) =>
              derivedCell(profile, rule, span, ladder),
            ),
          ),
        ),
      ),
    };
  });
}

export interface LadderDeliveryRow {
  profile: NetworkProfile;
  routeId: string;
  title: string;
  byRule: Record<Rule, { steadyVmaf: LadderValues; streamedBps: LadderValues }>;
}

/** Every ladder's delivered quality and streamed bitrate in absolute terms, per network and rule. */
export function ladderDeliveryRows(videos: VideoData[]): LadderDeliveryRow[] {
  return STEADY_PROFILES.flatMap((profile) =>
    videos.map((video) => {
      const figures = (rule: Rule) => ({
        steadyVmaf: perLadder((ladder) => steadyState(video, profile, ladder, rule)),
        streamedBps: perLadder((ladder) => streamedBps(video, profile, ladder, rule)),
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
  const quality = qualityOf(video, run.transcodeId);
  return {
    height: sample.height,
    vmaf: rungOf(sample, quality)?.vmaf ?? null,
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

export interface VariableFigures {
  bufferingPercent: PerProtocol;
  stallSec: PerProtocol;
  vmaf: PerProtocol;
}

function byProtocol(read: (protocol: Protocol) => Num): PerProtocol {
  return { hls: read("hls"), dash: read("dash") };
}

export interface VariableRow extends Record<Rule, VariableFigures> {
  routeId: string;
  title: string;
  ladder: "static" | "dynamic" | "animation";
}

/** The 4G → 3G → 4G schedule per rule, HLS and DASH side by side. */
export function variableRows(videos: VideoData[]): VariableRow[] {
  return videos.flatMap((video) =>
    (["static", "dynamic", "animation"] as const).map((ladder) => {
      const figures = (rule: Rule): VariableFigures => ({
        bufferingPercent: byProtocol((protocol) => {
          const ratio = cellBuffering(video, "variable", ladder, protocol, rule);
          return ratio === null ? null : ratio * 100;
        }),
        stallSec: byProtocol((protocol) => cellStallSec(video, "variable", ladder, protocol, rule)),
        vmaf: byProtocol((protocol) => cellVmaf(video, "variable", ladder, protocol, rule)),
      });
      return {
        routeId: video.routeId,
        title: video.title,
        ladder,
        throughput: figures("throughput"),
        buffer: figures("buffer"),
        hybrid: figures("hybrid"),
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
export type ScoreMetric =
  | "bdRate"
  | "bdRateVsDynamic"
  | "bitrate"
  | "vmaf"
  | "cambi"
  | "stall"
  | "cost";

/** A second figure under a row's values. */
export type ScoreSecondary =
  /** Data streamed against the static ladder on the same network and rule, percent. */
  | "dataVsStatic"
  /** The production path less the default grid, an estimate. */
  | "withoutDefaultGrid";

export interface ScoreRow {
  group: ScoreGroup;
  metric: ScoreMetric;
  /**
   * Which way is better, on rows where one way is: there the best value is marked. Null where the
   * figure trades off against another row of its group, as playback quality against the data it
   * costs, so no value is best on its own.
   */
  better: Better | null;
  /** Values this close to the best count as tied with it, where a row has a tie band. */
  tie?: number;
  values: LadderValues;
  secondary?: { kind: ScoreSecondary; values: LadderValues };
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

/** The relative change from `reference` to `value`, percent. */
function percentChange(value: Num, reference: Num): Num {
  return value === null || !reference ? null : (value / reference - 1) * 100;
}

/**
 * One card of the summary: every figure absolute, per ladder. A figure that has two values, such as
 * a top rung's bitrate and quality, is two rows. Every playback row is read under the throughput
 * rule, an ordinary player, so the card compares ladders; the rule's own effect has its section.
 */
export function scorecards(videos: VideoData[]): Scorecard[] {
  const ladders = ladderRows(videos);
  const overhead = overheadRows(videos);
  return videos.map((video, index) => {
    const row = (
      group: ScoreGroup,
      metric: ScoreMetric,
      better: Better | null,
      read: (ladder: Ladder) => Num,
      secondary?: ScoreRow["secondary"],
    ): ScoreRow => ({
      group,
      metric,
      better,
      values: perLadder(read),
      ...(secondary ? { secondary } : {}),
    });
    /** The data each derived ladder streamed on a network, against static's. */
    const dataVsStatic = (profile: NetworkProfile): ScoreRow["secondary"] => ({
      kind: "dataVsStatic",
      values: perLadder((ladder) =>
        ladder === "static"
          ? null
          : percentChange(
              streamedBps(video, profile, ladder, "throughput"),
              streamedBps(video, profile, "static", "throughput"),
            ),
      ),
    });
    const playback = (group: ScoreGroup, profile: NetworkProfile): ScoreRow[] => [
      row(
        group,
        "vmaf",
        null,
        (ladder) => sessionVmaf(video, profile, ladder, "throughput"),
        dataVsStatic(profile),
      ),
      row(group, "bitrate", null, (ladder) => streamedBps(video, profile, ladder, "throughput")),
    ];

    const { rungs, ladders: comparison, animationVsDynamic } = ladders[index];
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
        row("equalQuality", "bdRate", "lower", (ladder) =>
          ladder === "static"
            ? rungs.static === null
              ? null
              : 0
            : (comparison[ladder]?.bdRate ?? null),
        ),
        row("equalQuality", "bdRateVsDynamic", "lower", (ladder) =>
          ladder === "animation" ? (animationVsDynamic?.bdRate ?? null) : null,
        ),
        // The top rung's bitrate buys its quality, the row below, so neither is best on its own.
        row("topRung", "bitrate", null, (ladder) => tops[ladder].bitrateBps),
        row("topRung", "vmaf", null, (ladder) => tops[ladder].vmaf),
        row("topRung", "cambi", "lower", (ladder) => tops[ladder].cambi),
        ...playback("fourG", "fourG"),
        ...playback("threeG", "threeG"),
        {
          ...row("variable", "stall", "lower", (ladder) =>
            stalledSec(video, "variable", ladder, "throughput"),
          ),
          tie: TIES.stallSec,
        },
        ...playback("variable", "variable"),
        row("cost", "cost", "lower", (ladder) => costs[ladder], {
          kind: "withoutDefaultGrid",
          values: perLadder((ladder) => (ladder === "animation" ? cost.withoutDefaultGrid : null)),
        }),
      ],
    };
  });
}

// —— From ladder to setup ———————————————————————————————————————————————————

/** What one ladder delivered under one rule on one network, both protocols averaged. */
export interface Delivered {
  vmaf: Num;
  bitrateBps: Num;
  /** Stalled time after the first frame, seconds. */
  stallSec: Num;
}

/** One setup against another: VMAF points, the change in data streamed and in stalled seconds. */
export interface Versus {
  vmaf: Num;
  dataPercent: Num;
  stallSec: Num;
}

/** Differences smaller than these read as ties: VMAF points, percent of data, stalled seconds. */
export const TIES = { vmaf: 0.5, dataPercent: 5, stallSec: 0.3 } as const;

export type Verdict = "better" | "worse" | null;

/** +1 when a difference is better beyond its tie band, −1 when worse, 0 when tied. */
function direction(value: number, tie: number, better: Better): number {
  if (Math.abs(value) < tie) {
    return 0;
  }
  return value > 0 === (better === "higher") ? 1 : -1;
}

/**
 * Whether a setup is better or worse than the one it is set against, judged on every measure that
 * costs on that network. Where the link is not the limit, on the standard network and 4G, that is
 * quality and the data streamed for it. Where the link sets the budget, on 3G and the variable
 * network, it is quality and stalls, and the data is only what the link allowed. Better is better or
 * tied on all of them and better on one, worse the other way round, and anything else is neither.
 */
export function verdict(value: Versus, profile: NetworkProfile): Verdict {
  const second =
    profile === "standard" || profile === "fourG"
      ? value.dataPercent === null
        ? null
        : direction(value.dataPercent, TIES.dataPercent, "lower")
      : value.stallSec === null
        ? null
        : direction(value.stallSec, TIES.stallSec, "lower");
  if (value.vmaf === null || second === null) {
    return null;
  }
  const directions = [direction(value.vmaf, TIES.vmaf, "higher"), second];
  if (directions.every((item) => item >= 0) && directions.some((item) => item > 0)) {
    return "better";
  }
  if (directions.every((item) => item <= 0) && directions.some((item) => item < 0)) {
    return "worse";
  }
  return null;
}

function delivered(
  video: VideoData,
  profile: NetworkProfile,
  ladder: Ladder,
  rule: Rule,
): Delivered {
  return {
    vmaf: sessionVmaf(video, profile, ladder, rule),
    bitrateBps: streamedBps(video, profile, ladder, rule),
    stallSec: stalledSec(video, profile, ladder, rule),
  };
}

function versus(setup: Delivered, reference: Delivered): Versus {
  return {
    vmaf: difference(setup.vmaf, reference.vmaf),
    dataPercent: percentChange(setup.bitrateBps, reference.bitrateBps),
    stallSec: difference(setup.stallSec, reference.stallSec),
  };
}

/**
 * The mean over videos of every number in their figures, field by field, over the videos that have
 * that number. A difference is averaged as it is, not taken again between means.
 */
function meanFigures<T>(rows: T[]): T {
  const walk = (values: unknown[]): unknown => {
    const objects = values.filter((value) => value !== null && typeof value === "object");
    if (objects.length === 0) {
      return mean(values.filter((value): value is number => typeof value === "number"));
    }
    return Object.fromEntries(
      Object.keys(objects[0]).map((key) => [
        key,
        walk(values.map((value) => (value as Record<string, unknown> | null)?.[key] ?? null)),
      ]),
    );
  };
  return walk(rows) as T;
}

/** Figures per video and their mean, for the tables that end on a mean row. */
export interface WithMean<T> {
  rows: Array<{ routeId: string; title: string; figures: T }>;
  mean: T | null;
}

function withMean<T>(videos: VideoData[], build: (video: VideoData) => T): WithMean<T> {
  const figures = videos.map(build);
  return {
    rows: videos.map((video, index) => ({
      routeId: video.routeId,
      title: video.title,
      figures: figures[index],
    })),
    mean: figures.length > 0 ? meanFigures(figures) : null,
  };
}

export interface OrdinaryPlayerFigures {
  ladders: Record<Ladder, Delivered>;
  animationVsDynamic: Versus;
  animationVsStatic: Versus;
}

/**
 * Every ladder under the throughput rule, an ordinary player, on 4G, 3G and the variable network:
 * what the ladder alone does, and the animation-optimised ladder against each of the others.
 */
export function ordinaryPlayerRows(
  videos: VideoData[],
): WithMean<Record<SetupProfile, OrdinaryPlayerFigures>> {
  return withMean(
    videos,
    (video) =>
      Object.fromEntries(
        SETUP_PROFILES.map((profile) => {
          const ladders = perLadderOf((ladder) => delivered(video, profile, ladder, "throughput"));
          return [
            profile,
            {
              ladders,
              animationVsDynamic: versus(ladders.animation, ladders.dynamic),
              animationVsStatic: versus(ladders.animation, ladders.static),
            },
          ];
        }),
      ) as Record<SetupProfile, OrdinaryPlayerFigures>,
  );
}

/** The networks where the rule has room to act: on 4G every rule reaches the top rung. */
export const HYBRID_PROFILES = ["threeG", "variable"] as const;
export type HybridProfile = (typeof HYBRID_PROFILES)[number];

/** The hybrid rule against the throughput rule, per ladder: what the rule adds to each. */
export function hybridEffectRows(
  videos: VideoData[],
): WithMean<Record<HybridProfile, Record<Ladder, Versus>>> {
  return withMean(
    videos,
    (video) =>
      Object.fromEntries(
        HYBRID_PROFILES.map((profile) => [
          profile,
          perLadderOf((ladder) =>
            versus(
              delivered(video, profile, ladder, "hybrid"),
              delivered(video, profile, ladder, "throughput"),
            ),
          ),
        ]),
      ) as Record<HybridProfile, Record<Ladder, Versus>>,
  );
}

export interface SetupFigures {
  /** The static ladder under the throughput rule: a fixed ladder and an ordinary player. */
  staticThroughput: Delivered;
  /** The content-adaptive ladder under the throughput rule: per-title encoding, ordinary player. */
  dynamicThroughput: Delivered;
  /** The animation-optimised ladder under the hybrid rule: the setup this app recommends. */
  animationHybrid: Delivered;
  vsStatic: Versus;
  vsDynamic: Versus;
}

/** The recommended setup against the two that are usually run, per network. */
export function recommendedSetupRows(
  videos: VideoData[],
): WithMean<Record<SetupProfile, SetupFigures>> {
  return withMean(
    videos,
    (video) =>
      Object.fromEntries(
        SETUP_PROFILES.map((profile) => {
          const staticThroughput = delivered(video, profile, "static", "throughput");
          const dynamicThroughput = delivered(video, profile, "dynamic", "throughput");
          const animationHybrid = delivered(video, profile, "animation", "hybrid");
          return [
            profile,
            {
              staticThroughput,
              dynamicThroughput,
              animationHybrid,
              vsStatic: versus(animationHybrid, staticThroughput),
              vsDynamic: versus(animationHybrid, dynamicThroughput),
            },
          ];
        }),
      ) as Record<SetupProfile, SetupFigures>,
  );
}

// —— The whole report —————————————————————————————————————————————————————

export interface RunCounts {
  total: number;
  failed: number;
}

export interface ResultsReport {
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
  derivedAgainstStatic: DerivedAgainstStaticRow[];
  variable: VariableRow[];
  ordinaryPlayer: WithMean<Record<SetupProfile, OrdinaryPlayerFigures>>;
  hybridEffect: WithMean<Record<HybridProfile, Record<Ladder, Versus>>>;
  recommendedSetup: WithMean<Record<SetupProfile, SetupFigures>>;
}

export function buildResultsReport(videos: VideoData[]): ResultsReport {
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
    derivedAgainstStatic: derivedAgainstStatic(ordered),
    variable: variableRows(ordered),
    ordinaryPlayer: ordinaryPlayerRows(ordered),
    hybridEffect: hybridEffectRows(ordered),
    recommendedSetup: recommendedSetupRows(ordered),
  };
}
