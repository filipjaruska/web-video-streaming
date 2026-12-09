import { useLocale, useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { Figure } from "@/components/figure";
import { richLink } from "@/components/rich-text";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import {
  BENCHMARK_ALGORITHMS,
  BENCHMARK_PROTOCOLS,
  BENCHMARK_REPETITIONS,
} from "@/lib/benchmark/matrix";
import { useLabels } from "@/hooks/useFormat";
import type { NetworkProfile } from "@/lib/benchmark/types";
import { profileOf, type BenchmarkRunDto } from "@/lib/videoBenchmarksApi";

const PROFILES: NetworkProfile[] = ["standard", "fourG", "threeG", "variable"];

/** The three ladders every processed video gets. */
const LADDERS = 3;

/** Combinations in a full sweep of one network: each ladder × protocol × rule, plus the source. */
const COMBINATIONS = LADDERS * BENCHMARK_PROTOCOLS.length * BENCHMARK_ALGORITHMS.length + 1;

/** Day, month and time in the page's language. */
function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale === "cs" ? "cs-CZ" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * How much of the benchmark has been run for this video, per network: runs saved against a full
 * sweep, failures, and combinations with all their repetitions. The figures themselves are on the
 * Results tab, every combination on Raw data.
 */
export function SavedRunsSummary({ routeId, runs }: { routeId: string; runs: BenchmarkRunDto[] }) {
  const t = useTranslations("SavedRuns");
  const common = useTranslations("Common");
  const labels = useLabels();
  const locale = useLocale();
  if (runs.length === 0) {
    return <EmptyState title={common("nothingSaved")}>{t("emptyBody")}</EmptyState>;
  }

  const rows = PROFILES.map((profile) => {
    const ofProfile = runs.filter((run) => profileOf(run) === profile);
    const started = ofProfile.filter((run) => !run.failed);
    const perCombination = new Map<string, number>();
    for (const run of started) {
      const key = `${run.ladderKind}|${run.protocol}|${run.abrAlgorithm}`;
      perCombination.set(key, (perCombination.get(key) ?? 0) + 1);
    }
    const complete = [...perCombination.values()].filter(
      (count) => count >= BENCHMARK_REPETITIONS,
    ).length;
    const last = ofProfile
      .map((run) => run.createdAtUtc)
      .toSorted()
      .at(-1);
    return {
      profile,
      saved: ofProfile.length,
      failed: ofProfile.length - started.length,
      complete,
      last,
    };
  });

  return (
    <Figure
      title={t("title")}
      note={t.rich("note", {
        runs: COMBINATIONS * BENCHMARK_REPETITIONS,
        combinations: COMBINATIONS,
        repetitions: BENCHMARK_REPETITIONS,
        results: richLink(`/${routeId}/results#playback`),
        raw: richLink(`/${routeId}/raw#benchmarks`),
      })}
    >
      <DataTable
        head={
          <tr className="border-b border-foreground/20">
            <DataHead>{common("network")}</DataHead>
            <DataHead numeric>{t("saved")}</DataHead>
            <DataHead numeric>{t("didNotStart")}</DataHead>
            <DataHead numeric>{t("complete")}</DataHead>
            <DataHead numeric>{t("lastRun")}</DataHead>
          </tr>
        }
      >
        {rows.map((row) => (
          <DataRow key={row.profile}>
            <DataCell mono={false} className="font-medium">
              {labels.profile(row.profile)}
            </DataCell>
            <DataCell numeric>
              {common("of", { done: row.saved, total: COMBINATIONS * BENCHMARK_REPETITIONS })}
            </DataCell>
            <DataCell numeric className={row.failed > 0 ? "text-warning" : undefined}>
              {row.failed}
            </DataCell>
            <DataCell
              numeric
              className={row.complete === COMBINATIONS ? "text-success" : undefined}
            >
              {common("of", { done: row.complete, total: COMBINATIONS })}
            </DataCell>
            <DataCell numeric last>
              {row.last ? formatDate(row.last, locale) : "—"}
            </DataCell>
          </DataRow>
        ))}
      </DataTable>
    </Figure>
  );
}
