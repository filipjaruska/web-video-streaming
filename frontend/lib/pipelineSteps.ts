/**
 * The processing pipeline's steps, grouped into the phases the upload timeline and the pipeline
 * cost table show. Keys mirror `PipelineStep` in `backend/Core/ProcessingEta.cs`, in run order;
 * their names are the `Pipeline.phase` and `Pipeline.step` messages.
 */
export const PIPELINE_PHASES = [
  {
    id: "source",
    steps: [
      { key: "Starting" },
      { key: "Subtitles" },
      { key: "MediaInfo" },
      { key: "SourceSiti" },
      { key: "SourceCambi" },
      { key: "Thumbnail" },
      { key: "AudioEncode" },
    ],
  },
  {
    id: "static",
    steps: [
      { key: "StaticEncode" },
      { key: "StaticPackage" },
      { key: "StaticSiti" },
      { key: "StaticVmaf" },
    ],
  },
  {
    id: "grid",
    steps: [{ key: "EncodeGrid" }, { key: "DeriveLadder" }],
  },
  {
    id: "dynamic",
    steps: [
      { key: "DynamicEncode" },
      { key: "DynamicPackage" },
      { key: "DynamicSiti" },
      { key: "DynamicVmaf" },
    ],
  },
  {
    id: "animationGrid",
    steps: [{ key: "AnimationGrid" }, { key: "AnimationDeriveLadder" }],
  },
  {
    id: "animation",
    steps: [
      { key: "AnimationEncode" },
      { key: "AnimationPackage" },
      { key: "AnimationSiti" },
      { key: "AnimationVmaf" },
    ],
  },
  {
    id: "comparison",
    steps: [{ key: "TuningComparison" }, { key: "LadderComparison" }],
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
