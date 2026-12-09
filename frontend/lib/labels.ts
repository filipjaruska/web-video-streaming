import type { NetworkProfile } from "@/lib/benchmark/types";
import type messages from "@/messages/en.json";

type LabelMessages = (typeof messages)["Labels"];

// The names each group has, checked against the messages so a missing one fails the type check.
const LADDERS = [
  "static",
  "dynamic",
  "animation",
  "source",
] as const satisfies readonly (keyof LabelMessages["ladder"])[];
const RULES = [
  "hybrid",
  "throughput",
  "buffer",
  "baseline",
] as const satisfies readonly (keyof LabelMessages["abr"])[];
const STATUSES = [
  "awaitingupload",
  "uploading",
  "queued",
  "processing",
  "running",
  "pending",
  "completed",
  "succeeded",
  "ready",
  "failed",
  "expired",
] as const satisfies readonly (keyof LabelMessages["status"])[];

function isOneOf<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

/** What `useTranslations("Labels")` or `getTranslations("Labels")` returns, as far as labels use it. */
type LabelTranslator = {
  (key: `ladder.${(typeof LADDERS)[number] | "unknown"}`): string;
  (key: `ladderLong.${(typeof LADDERS)[number] | "unknown"}`): string;
  (key: `abr.${(typeof RULES)[number] | "unknown"}`): string;
  (key: `profile.${NetworkProfile}` | `profileLong.${NetworkProfile}`): string;
  (key: `status.${(typeof STATUSES)[number] | "unknown"}`): string;
  (key: "source"): string;
};

/**
 * One name for each ladder, rule, network profile and state, in the page's language. A value the
 * server sends that has no name shows as itself rather than as a wrong name: a two-branch ternary
 * would silently label a third kind of ladder as "Static".
 */
export function createLabels(t: LabelTranslator) {
  return {
    /** Short form for badges and table cells. */
    ladder: (kind: string | null | undefined) =>
      kind == null ? t("ladder.unknown") : isOneOf(LADDERS, kind) ? t(`ladder.${kind}`) : kind,
    /** Long form for headings. */
    ladderLong: (kind: string | null | undefined) =>
      kind == null
        ? t("ladderLong.unknown")
        : isOneOf(LADDERS, kind)
          ? t(`ladderLong.${kind}`)
          : kind,
    abr: (rule: string | null | undefined) =>
      rule == null ? t("abr.unknown") : isOneOf(RULES, rule) ? t(`abr.${rule}`) : rule,
    profile: (profile: NetworkProfile) => t(`profile.${profile}`),
    profileLong: (profile: NetworkProfile) => t(`profileLong.${profile}`),
    status: (status: string | null | undefined) => {
      const key = (status ?? "").toLowerCase();
      return isOneOf(STATUSES, key) ? t(`status.${key}`) : (status ?? t("status.unknown"));
    },
    source: () => t("source"),
  };
}

export type Labels = ReturnType<typeof createLabels>;
