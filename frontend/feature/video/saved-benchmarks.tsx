import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { ExportCsvButton } from "@/components/export-csv-button";
import { Figure } from "@/components/figure";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { NETWORK_PROFILE_CSV_IDS, type NetworkProfile } from "@/lib/benchmark/types";
import {
  profileOf,
  type BenchmarkAggregateDto,
  type BenchmarkRunDto,
} from "@/lib/videoBenchmarksApi";

const PROFILE_ORDER: NetworkProfile[] = ["standard", "fourG", "threeG", "variable"];
const LADDER_ORDER = ["source", "static", "dynamic", "animation"];
const PROTOCOL_ORDER = ["source", "hls", "dash"];
const RULE_ORDER = ["throughput", "hybrid", "buffer", "baseline"];

function rank(order: readonly string[], value: string): number {
  const position = order.indexOf(value);
  return position < 0 ? order.length : position;
}

function sortAggregates(aggregates: BenchmarkAggregateDto[]): BenchmarkAggregateDto[] {
  return aggregates.toSorted(
    (a, b) =>
      rank(PROFILE_ORDER, profileOf(a)) - rank(PROFILE_ORDER, profileOf(b)) ||
      rank(LADDER_ORDER, a.ladderKind) - rank(LADDER_ORDER, b.ladderKind) ||
      rank(PROTOCOL_ORDER, a.protocol) - rank(PROTOCOL_ORDER, b.protocol) ||
      rank(RULE_ORDER, a.abrAlgorithm) - rank(RULE_ORDER, b.abrAlgorithm),
  );
}

/** Every saved cell for this video, averaged over its repetitions by the server. */
export function SavedBenchmarks({
  aggregates,
  runs,
}: {
  aggregates: BenchmarkAggregateDto[];
  runs: BenchmarkRunDto[];
}) {
  const t = useTranslations("SavedBenchmarks");
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  const labels = useLabels();
  if (aggregates.length === 0) {
    return <EmptyState title={common("nothingSaved")}>{t("emptyBody")}</EmptyState>;
  }

  const rows = sortAggregates(aggregates);
  const failed = runs.filter((run) => run.failed).length;

  return (
    <Figure
      title={t("title")}
      note={t("note", { runs: runs.length, failed })}
      actions={
        <>
          <ExportCsvButton
            label={t("runsCsv")}
            filename="benchmark-runs"
            headers={[
              "network_profile",
              "ladder",
              "protocol",
              "abr_rule",
              "repetition",
              "startup_ms",
              "buffering_ratio",
              "rebuffer_count",
              "rebuffer_ms",
              "quality_switches",
              "oscillations",
              "time_weighted_bitrate_mbps",
              "dropped_frame_ratio",
              "recovery_ms",
              "failed",
              "error",
              "created_at_utc",
            ]}
            rows={runs.map((run) => [
              NETWORK_PROFILE_CSV_IDS[profileOf(run)],
              run.ladderKind,
              run.protocol,
              run.abrAlgorithm,
              run.repetition,
              run.startupMs ?? "",
              run.bufferingRatio,
              run.rebufferCount,
              run.rebufferMs,
              run.qualitySwitches,
              run.oscillations,
              run.timeWeightedBitrateBps / 1_000_000,
              run.droppedFrameRatio,
              run.recoveryMs ?? "",
              run.failed ? 1 : 0,
              run.errorMessage ?? "",
              run.createdAtUtc,
            ])}
          />
          <ExportCsvButton
            label={t("combinationsCsv")}
            filename="benchmark-aggregates"
            headers={[
              "network_profile",
              "ladder",
              "protocol",
              "abr_rule",
              "runs",
              "startup_ms_mean",
              "startup_ms_sd",
              "buffering_ratio_mean",
              "rebuffer_ms_mean",
              "rebuffer_count_mean",
              "quality_switches_mean",
              "time_weighted_bitrate_mbps",
              "time_weighted_vmaf_mean",
              "time_weighted_vmaf_sd",
            ]}
            rows={rows.map((row) => [
              NETWORK_PROFILE_CSV_IDS[profileOf(row)],
              row.ladderKind,
              row.protocol,
              row.abrAlgorithm,
              row.runs,
              row.startupMsMean,
              row.startupMsStdDev,
              row.bufferingRatioMean,
              row.rebufferMsMean,
              row.rebufferCountMean,
              row.qualitySwitchesMean,
              row.timeWeightedBitrateBpsMean / 1_000_000,
              row.timeWeightedVmafMean ?? "",
              row.timeWeightedVmafStdDev ?? "",
            ])}
          />
        </>
      }
    >
      <DataTable
        head={
          <tr className="border-b border-foreground/20">
            <DataHead>{common("network")}</DataHead>
            <DataHead>{common("ladder")}</DataHead>
            <DataHead>{common("delivery")}</DataHead>
            <DataHead>{common("abrRule")}</DataHead>
            <DataHead numeric>{common("runs")}</DataHead>
            <DataHead numeric>{common("startupMs")}</DataHead>
            <DataHead numeric>{common("buffering")}</DataHead>
            <DataHead numeric>{common("stalledSec")}</DataHead>
            <DataHead numeric>{common("switches")}</DataHead>
            <DataHead numeric>{common("bitrateMbps")}</DataHead>
            <DataHead numeric>VMAF</DataHead>
          </tr>
        }
      >
        {rows.map((row, index) => {
          const profile = profileOf(row);
          const firstOfProfile = index === 0 || profileOf(rows[index - 1]) !== profile;
          return (
            <DataRow
              key={`${profile}-${row.ladderKind}-${row.protocol}-${row.abrAlgorithm}`}
              className={
                firstOfProfile && index > 0 ? "border-t border-t-foreground/20" : undefined
              }
            >
              <DataCell mono={false} className="font-medium">
                {firstOfProfile ? labels.profile(profile) : ""}
              </DataCell>
              <DataCell mono={false}>{labels.ladder(row.ladderKind)}</DataCell>
              <DataCell mono={false} className="uppercase">
                {row.protocol === "source" ? "range" : row.protocol}
              </DataCell>
              <DataCell mono={false}>
                {row.protocol === "source" ? "—" : labels.abr(row.abrAlgorithm)}
              </DataCell>
              <DataCell numeric>{row.runs}</DataCell>
              <DataCell numeric>
                {fmt.fixed(row.startupMsMean, 0)} ± {fmt.fixed(row.startupMsStdDev, 0)}
              </DataCell>
              <DataCell numeric>{fmt.percent(row.bufferingRatioMean, 2)}</DataCell>
              <DataCell numeric>{fmt.fixed(row.rebufferMsMean / 1000, 1)}</DataCell>
              <DataCell numeric>{fmt.fixed(row.qualitySwitchesMean, 1)}</DataCell>
              <DataCell numeric>{fmt.mbps(row.timeWeightedBitrateBpsMean)}</DataCell>
              <DataCell numeric last>
                {row.timeWeightedVmafMean != null
                  ? `${fmt.fixed(row.timeWeightedVmafMean)} ± ${fmt.fixed(row.timeWeightedVmafStdDev)}`
                  : "—"}
              </DataCell>
            </DataRow>
          );
        })}
      </DataTable>
    </Figure>
  );
}
