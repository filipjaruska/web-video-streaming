/**
 * The processing pipeline's steps, grouped into the phases the upload timeline and the pipeline
 * cost table show. Keys mirror `PipelineStep` in `backend/Core/ProcessingEta.cs`, in run order. A
 * step's `name` is its `Pipeline.step` message, shared by the steps that do the same work on each
 * ladder; the three ladders' phases are named by the ladder labels, the others by `Pipeline.phase`.
 */
export const PIPELINE_PHASES = [
  {
    id: "source",
    steps: [
      { key: "Starting", name: "prepare" },
      { key: "Subtitles", name: "subtitles" },
      { key: "MediaInfo", name: "mediaInfo" },
      { key: "SourceSiti", name: "siti" },
      { key: "SourceCambi", name: "sourceCambi" },
      { key: "Thumbnail", name: "thumbnail" },
      { key: "AudioEncode", name: "audio" },
    ],
  },
  {
    id: "static",
    steps: [
      { key: "StaticEncode", name: "encode" },
      { key: "StaticPackage", name: "package" },
      { key: "StaticSiti", name: "rungSiti" },
      { key: "StaticVmaf", name: "rungVmaf" },
    ],
  },
  {
    id: "grid",
    steps: [
      { key: "EncodeGrid", name: "grid" },
      { key: "DeriveLadder", name: "derive" },
    ],
  },
  {
    id: "dynamic",
    steps: [
      { key: "DynamicEncode", name: "encode" },
      { key: "DynamicPackage", name: "package" },
      { key: "DynamicSiti", name: "rungSiti" },
      { key: "DynamicVmaf", name: "rungVmaf" },
    ],
  },
  {
    id: "animationGrid",
    steps: [
      { key: "AnimationGrid", name: "gridTuned" },
      { key: "AnimationDeriveLadder", name: "derive" },
    ],
  },
  {
    id: "animation",
    steps: [
      { key: "AnimationEncode", name: "encode" },
      { key: "AnimationPackage", name: "package" },
      { key: "AnimationSiti", name: "rungSiti" },
      { key: "AnimationVmaf", name: "rungVmaf" },
    ],
  },
  {
    id: "comparison",
    steps: [
      { key: "TuningComparison", name: "tuning" },
      { key: "LadderComparison", name: "ladders" },
    ],
  },
] as const;

export type PipelinePhase = (typeof PIPELINE_PHASES)[number];

export const PIPELINE_STEP_KEYS: readonly string[] = PIPELINE_PHASES.flatMap((phase) =>
  phase.steps.map((step) => step.key),
);

/** Position of a step in run order, or -1 for a key this frontend does not know. */
export function stepIndex(key: string | null | undefined): number {
  return key ? PIPELINE_STEP_KEYS.indexOf(key) : -1;
}

export type PhaseState = "done" | "current" | "failed" | "pending";

/**
 * Where each phase stands, from the session status and the step the backend reports. A phase is
 * done once the current step lies past all of its steps; steps a video skips (no subtitles, say)
 * change nothing, since only the position of the current step is compared.
 */
export function phaseStates(
  status: string,
  currentStepKey: string | null | undefined,
): Record<PipelinePhase["id"], PhaseState> {
  const current = stepIndex(currentStepKey);
  const entries = PIPELINE_PHASES.map((phase) => {
    if (status === "Completed") {
      return [phase.id, "done"] as const;
    }
    if ((status !== "Processing" && status !== "Failed") || current < 0) {
      return [phase.id, "pending"] as const;
    }
    const first = stepIndex(phase.steps[0].key);
    const last = stepIndex(phase.steps.at(-1)!.key);
    if (current > last) {
      return [phase.id, "done"] as const;
    }
    if (current >= first) {
      return [phase.id, status === "Failed" ? "failed" : "current"] as const;
    }
    return [phase.id, "pending"] as const;
  });
  return Object.fromEntries(entries) as Record<PipelinePhase["id"], PhaseState>;
}
