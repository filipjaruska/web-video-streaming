import { getLadderHints, segmentBoundaries, type LadderHints } from "@/lib/ladderHintsApi";
import { getVideoAnalysis, type AnalysisTarget } from "@/lib/videoAnalysisApi";
import type { LadderQuality, LadderRung } from "./types";

const normaliseId = (id: string | null | undefined) => id?.replace(/-/g, "").toLowerCase();

/**
 * Adds each rung's per-segment scores from the ladder's hints, matched by label. Left as it was
 * when the hints do not score every rung, so a ladder is read either wholly per segment or wholly
 * per rung.
 */
function withSegments(quality: LadderQuality, hints?: LadderHints | null): LadderQuality {
  if (!hints || !quality.rungs) {
    return quality;
  }

  const byLabel = new Map(hints.rungs.map((rung) => [rung.label, rung]));
  const rungs = quality.rungs.map((rung) => ({
    ...rung,
    segmentVmaf: byLabel.get(rung.label)?.segments.map((segment) => segment.vmaf),
  }));
  const complete = rungs.every(
    (rung) =>
      rung.segmentVmaf?.length === hints.segmentsSec.length &&
      rung.segmentVmaf.every((value) => value !== null),
  );

  return complete ? { ...quality, rungs, segmentBoundaries: segmentBoundaries(hints) } : quality;
}

function ladderQualityOf(target: AnalysisTarget): LadderQuality | null {
  // HLS and DASH carry the same encoded rungs, so either format's scores describe both.
  const byRung = target.series.vmafByFormat?.hls ?? target.series.vmafByFormat?.dash;
  if (!byRung) {
    return null;
  }

  // What the players report a level's bitrate as, per rung — the key that tells apart two rungs
  // of one resolution.
  const declared = new Map(
    (target.series.packagingIntegrity?.rungs ?? []).map((rung) => [
      rung.label,
      rung.hlsBandwidthBps,
    ]),
  );

  const vmafByHeight: Record<number, number> = {};
  const bitrateByHeight: Record<number, number> = {};
  const rungs: LadderRung[] = [];
  for (const [label, series] of Object.entries(byRung)) {
    const height = series.summary.height ?? Number.parseInt(label, 10);
    if (!Number.isFinite(height) || height <= 0) {
      continue;
    }

    const vmaf = series.summary.harmonicMean > 0 ? series.summary.harmonicMean : undefined;
    const declaredBps = series.summary.bitrateBps;
    const bitrateBps = declaredBps != null && declaredBps > 0 ? declaredBps : undefined;

    // By height for ladders with one rung per resolution; the highest-bitrate rung wins a height.
    if (vmaf !== undefined && !(bitrateByHeight[height] > (bitrateBps ?? 0))) {
      vmafByHeight[height] = vmaf;
    }

    if (bitrateBps !== undefined && !(bitrateByHeight[height] > bitrateBps)) {
      bitrateByHeight[height] = bitrateBps;
    }

    rungs.push({ label, height, declaredBps: declared.get(label) ?? undefined, vmaf, bitrateBps });
  }

  const heights = Object.keys(vmafByHeight).map(Number);
  const rungsKnown = rungs.length > 0 && rungs.every((rung) => rung.declaredBps !== undefined);
  return heights.length > 0
    ? {
        topHeight: Math.max(...heights),
        vmafByHeight,
        bitrateByHeight,
        ...(rungsKnown ? { rungs } : {}),
      }
    : null;
}

/**
 * The played ladder's qualities for one packaging run, from an analysis already in hand. With the
 * ladder's hints, delivered quality is read per segment.
 */
export function ladderQualityForTranscode(
  targets: AnalysisTarget[],
  transcodeId: string | null | undefined,
  hints?: LadderHints | null,
): LadderQuality | null {
  if (!transcodeId) {
    return null;
  }
  const target = targets.find((item) => normaliseId(item.transcodeId) === normaliseId(transcodeId));
  const quality = target ? ladderQualityOf(target) : null;
  return quality ? withSegments(quality, hints) : null;
}

/** Every listed ladder's hints, keyed by transcode id; a ladder whose hints fail to load is left out. */
export async function loadLadderHints(
  apiUrl: string,
  routeId: string,
  transcodeIds: string[],
): Promise<Map<string, LadderHints>> {
  const entries = await Promise.all(
    transcodeIds.map(async (transcodeId) => {
      try {
        return [transcodeId, await getLadderHints(apiUrl, routeId, transcodeId)] as const;
      } catch {
        return null;
      }
    }),
  );
  return new Map(entries.filter((entry) => entry !== null));
}

/**
 * The top rung and each rung's measured harmonic VMAF for every packaging run a sweep plays, read
 * from the video's analysis, with each segment's score from the ladder's hints. This is what turns
 * "which rung was on screen" into "what quality the viewer received".
 *
 * Loaded once per sweep, whatever the number of ladders: the analysis document is large — it carries
 * per-frame scores — but one fetch before a sweep that plays for minutes is negligible. A ladder
 * whose scores are unavailable is simply missing from the map; its runs are then recorded without a
 * delivered VMAF.
 */
export async function loadLadderQualities(
  apiUrl: string,
  routeId: string,
  transcodeIds: string[],
): Promise<Map<string, LadderQuality>> {
  const qualities = new Map<string, LadderQuality>();
  if (transcodeIds.length === 0) {
    return qualities;
  }

  try {
    const [analysis, hints] = await Promise.all([
      getVideoAnalysis(apiUrl, routeId),
      loadLadderHints(apiUrl, routeId, transcodeIds),
    ]);
    for (const transcodeId of transcodeIds) {
      const quality = ladderQualityForTranscode(
        analysis.targets,
        transcodeId,
        hints.get(transcodeId),
      );
      if (quality) {
        qualities.set(transcodeId, quality);
      }
    }
  } catch {
    // Scores unavailable: the runs are still measured, only without a delivered VMAF.
  }

  return qualities;
}
