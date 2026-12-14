import { currentDocument } from "@/lib/env";
import type { LadderKind } from "@/lib/analysisFormat";

export type AnalysisSectionStatus = "pending" | "running" | "completed" | "failed";

export interface AnalysisTreeNodeMeta {
  source?: string;
  status?: AnalysisSectionStatus;
  error?: string;
  /** A structural group, which stays in the tree while empty. */
  kind?: "section";
}

export interface AnalysisTreeNode {
  id: string;
  label: string;
  value?: string | null;
  meta?: AnalysisTreeNodeMeta;
  children?: AnalysisTreeNode[];
}

export interface AnalysisTreeDocument {
  id: string;
  label: string;
  children: AnalysisTreeNode[];
}

export interface SitiSeriesData {
  si: number[];
  ti: number[];
  timeSec?: number[];
}

export interface FormatSitiSeries {
  hls?: Record<string, SitiSeriesData>;
  dash?: Record<string, SitiSeriesData>;
}

export interface VmafSummary {
  mean: number;
  harmonicMean: number;
  min: number;
  max: number;
  model?: string;
  width?: number;
  height?: number;
  /** Bitrate measured on the scored file. */
  bitrateBps?: number;
  /** Bitrate the rung was asked to hit — x264 does not land exactly on it. */
  targetBitrateBps?: number;
  /** Mean CAMBI banding score. Higher is worse; a clean source sits near zero. */
  cambi?: number;
  cambiMax?: number;
}

export interface VmafSeriesData {
  scores: number[];
  timeSec?: number[];
  summary: VmafSummary;
  /** Pooled stats per VMAF model ("vmaf" and "neg"), scored in one libvmaf pass. */
  summaryByModel?: Record<string, VmafSummary>;
}

export interface FormatVmafSeries {
  hls?: Record<string, VmafSeriesData>;
  dash?: Record<string, VmafSeriesData>;
}

export interface EncodeGridPoint {
  label: string;
  width: number;
  height: number;
  crf: number;
  bitrateBps: number;
  vmafMean: number;
  vmafHarmonicMean?: number;
  vmafMin?: number;
  vmafNegMean?: number;
  vmafNegHarmonicMean?: number;
  cambi?: number;
  /** Point lies on the convex hull spanning every resolution. */
  onHull?: boolean;
  /** CAMBI penalty the ladder decision used for this point (0 on the generic grid). */
  cambiPenaltyWeight?: number;
  /**
   * Set to "default" on a sample of the animation grid encoded under the default setting, taken
   * while refining the pooled ladder; absent on the grid's own samples.
   */
  setting?: "default" | "tuned";
  /** Wall time of the encode and its VMAF, milliseconds. */
  elapsedMs?: number;
  error?: string;
}

export interface DerivedLadderVariant {
  label: string;
  resolution: string;
  bitrate: string;
  bitrateBps: number;
  predictedVmaf?: number;
  predictedVmafHarmonic?: number;
  predictedVmafMin?: number;
  /** CAMBI read off the same curve as the predicted VMAF. */
  predictedCambi?: number;
  /** Pooled ladder only: the setting this rung is encoded with. */
  setting?: "default" | "tuned";
  crf?: number;
  /** Local hull slope, in VMAF per doubling of bitrate. */
  hullSlope?: number;
  /** The rung lies on the envelope of every resolution's hull at its bitrate. */
  onEnvelope?: boolean;
  /** VMAF the best resolution would add at this bitrate; 0 on the envelope. */
  hullDeficit?: number;
  /**
   * The rule that placed the rung: at its λ point, or clamped to the bound of its admissible
   * interval named here.
   */
  placement?:
    | "lambda"
    | "window"
    | "cap"
    | "spacing"
    | "floor"
    | "cambi"
    | "gap"
    | "top"
    | "target";
  /**
   * When the CAMBI limit covers the rung: met by its placement, binding (it raised the rung), or
   * unmet inside its interval — the rung then stays where the other rules put it.
   */
  cambiLimit?: "met" | "binding" | "cambi-unmet";
  /** Where its resolution's λ point lies — the rung's rate unless clamped. */
  lambdaPointBps?: number;
  intervalLowBps?: number;
  /** Absent for the top rung. */
  intervalHighBps?: number;
  /** Set when the rate falls between two grid samples: their CRFs, lower bitrate first. */
  interpolatedBetweenCrf?: number[];
  /** On the grid's lowest CRF with the hull still steeper than λ — the tangent lies past the grid. */
  atGridBoundary?: boolean;
  /** No usable grid sample at this resolution; the static rung was kept. */
  fallback?: boolean;
}

export interface DerivedLadderDocument {
  name: string;
  variants: DerivedLadderVariant[];
  /** Lagrange multiplier every rung was selected at. */
  lambda?: number;
  /** How λ was reached from the base slope — which top-rung bound, if any, moved it. */
  lambdaRule?: "base" | "ceiling" | "floor" | "reachable";
  lambdaBase?: number;
  /** Harmonic VMAF range the top rung is kept inside. */
  topRungFloor?: number;
  topRungCeiling?: number;
  /** Lowest bitrate a rung may ship at. */
  bitrateFloorBps?: number;
  /** Bitrate where the hull hands over between resolutions, keyed "1080p>720p". */
  crossoverBps?: Record<string, number>;
  /** The same crossovers, ordered, with whether each was extrapolated past the lower curve. */
  crossovers?: CrossoverInfo[];
  /** Resolutions left out of the ladder, with the reason. */
  dropped?: Record<string, string>;
  /** Gaps between adjacent rungs wide enough to matter for ABR, and similar notes. */
  warnings?: string[];
  /** Harmonic VMAF below which grid points are left out of the hulls. */
  qualityFloor?: number;
  cambiPenaltyWeight?: number;
  /** Derived from the default and tuned grids pooled, each rung free to take either setting. */
  pooled?: boolean;
  /** Which rungs were held to the CAMBI limit; absent when it was off. */
  cambiLimit?: "TopRung" | "AtLeast720p";
  maxPredictedCambi?: number;
}

export interface CrossoverInfo {
  /** "upper>lower": the resolution winning above the bitrate, then the one below it. */
  key: string;
  bitrateBps: number;
  extrapolated: boolean;
}

/** The animation ladder re-derived from the same grid under another CAMBI weight. */
export interface LadderSensitivityEntry {
  weight: number;
  lambda?: number;
  variants: DerivedLadderVariant[];
  error?: string;
}

export interface LadderComparisonPoint {
  label: string;
  bitrateBps: number;
  vmafHarmonicMean: number;
  vmafMean: number;
  cambi?: number;
}

export interface LadderComparisonEntry {
  /** "dynamic" | "animation" */
  ladderKind: string;
  label: string;
  /** Negative means this ladder delivers equal quality for fewer bits than static. */
  bdRatePercent: number;
  overlapLowVmaf: number;
  overlapHighVmaf: number;
  /** BD-rate integrated only over harmonic VMAF ≥ 60, the range viewers are actually served at. */
  bdRateHighBandPercent?: number;
  bitrateSavingPercent?: number;
  vmafGainAtEqualBitrate?: number;
  /** Harmonic VMAF gained at equal bitrate, averaged over the shared rate range (BD-VMAF). */
  bdVmaf?: number;
  points: LadderComparisonPoint[];
  error?: string;
}

export interface LadderComparisonDocument {
  ladders: LadderComparisonEntry[];
  staticPoints: LadderComparisonPoint[];
  /**
   * The animation-optimised ladder with the content-adaptive one as its reference, on the same
   * rules. Two BD-rates against static do not subtract into this, since each has its own overlap.
   */
  animationAgainstDynamic?: LadderComparisonEntry;
}

export interface TuningComparisonPair {
  label: string;
  height: number;
  crf: number;
  baseVmaf: number;
  tunedVmaf: number;
  vmafDelta: number;
  baseCambi?: number;
  tunedCambi?: number;
  baseBitrateBps: number;
  tunedBitrateBps: number;
}

export interface TuningComparisonDocument {
  tune?: string;
  decimate: boolean;
  /** Mean of the per-resolution BD-rates below. */
  bdRatePercent?: number;
  /** BD-rate fitted separately at each resolution, keyed by rung label. */
  bdRateByResolution?: Record<string, number>;
  meanVmafDelta?: number;
  meanCambiDelta?: number;
  pairs: TuningComparisonPair[];
  error?: string;
}

export interface StageTiming {
  durationMs: number;
  frames?: number;
  pixels?: number;
  count?: number;
  /** The part of `durationMs` spent on analysis only the measurement needs, such as a grid's edge passes. */
  measurementMs?: number;
}

export interface PackagingIntegrityRung {
  label: string;
  renditionSha256?: string;
  hlsSha256?: string;
  dashSha256?: string;
  renditionPackets?: number;
  hlsPackets?: number;
  dashPackets?: number;
  hlsSegmentsSec?: number[];
  dashSegmentsSec?: number[];
  hlsAvDeltaMs?: number;
  dashAvDeltaMs?: number;
  hlsBandwidthBps?: number;
  hlsAverageBandwidthBps?: number;
  dashBandwidthBps?: number;
  averageBps?: number;
  peakSegmentBps?: number;
}

/** Proof that HLS and DASH carry the one encoded bitstream per rung. */
export interface PackagingIntegrityDocument {
  passed: boolean;
  segmentTablesIdentical: boolean;
  /** Every rung keyframed at each forced segment boundary, on the same frame as every other rung. */
  forcedKeyframesAligned?: boolean;
  problems: string[];
  rungs: PackagingIntegrityRung[];
}

export interface AnalysisSeriesDocument {
  siti?: SitiSeriesData;
  packagingIntegrity?: PackagingIntegrityDocument;
  animationLadderSensitivity?: LadderSensitivityEntry[];
  /** CAMBI of the source against itself — the banding already present before encoding. */
  sourceCambi?: number;
  sourceCambiMax?: number;
  /** Wall time per pipeline step, keyed by step name. */
  stageTimings?: Record<string, StageTiming>;
  sitiByFormat?: FormatSitiSeries;
  vmafByFormat?: FormatVmafSeries;
  encodeGrid?: EncodeGridPoint[];
  encodeGridAnimation?: EncodeGridPoint[];
  derivedLadder?: DerivedLadderDocument;
  animationLadder?: DerivedLadderDocument;
  ladderComparison?: LadderComparisonDocument;
  tuningComparison?: TuningComparisonDocument;
  /** Share of source frames identical to their predecessor — animation shot "on twos". */
  duplicateFrameShare?: number;
}

export type AnalysisTargetKind = "source" | "transcode";

export type AnalysisTargetStatus = "pending" | "running" | "completed" | "failed";

export interface AnalysisTarget {
  id: string;
  label: string;
  kind: AnalysisTargetKind;
  status: AnalysisTargetStatus;
  transcodeId?: string;
  ladderKind?: LadderKind;
  tree: AnalysisTreeDocument;
  series: AnalysisSeriesDocument;
}

export interface VideoAnalysisResponse {
  routeId: string;
  schemaVersion: number;
  updatedAtUtc: string | null;
  targets: AnalysisTarget[];
}

/**
 * @param init Defaults to uncached, which is what the live per-video view needs while a pipeline
 * is still writing. Server-rendered callers that only summarise finished work should pass a
 * revalidating config instead of re-fetching a multi-megabyte document on every navigation.
 */
export async function getVideoAnalysis(
  apiUrl: string,
  routeId: string,
  init: RequestInit = currentDocument(),
): Promise<VideoAnalysisResponse> {
  const res = await fetch(`${apiUrl}/api/videos/${routeId}/analysis`, init);

  if (!res.ok) {
    throw new Error(`Failed to load video analysis: ${res.status}`);
  }

  return res.json() as Promise<VideoAnalysisResponse>;
}
