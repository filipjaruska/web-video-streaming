/** The method page's sections in order; their titles are the `MethodPage.section` messages. */
export const METHOD_SECTIONS = [
  "overview",
  "content",
  "static",
  "grid",
  "derivation",
  "animation",
  "packaging",
  "quality",
  "comparisons",
  "playback",
  "networks",
  "runs",
  "browser",
  "references",
] as const;

export type MethodSection = Exclude<(typeof METHOD_SECTIONS)[number], "references">;
