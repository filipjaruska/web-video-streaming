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

type Cell = Pick<BenchmarkRunDto, "ladderKind" | "protocol" | "abrAlgorithm"> &
  Parameters<typeof profileOf>[0];

function cellKey(cell: Cell): string {
  return `${profileOf(cell)}|${cell.ladderKind}|${cell.protocol}|${cell.abrAlgorithm}`;
}

/** A row of the table: a cell's means, or a cell none of whose runs started. */
type Row =
  | { kind: "measured"; cell: BenchmarkAggregateDto }
  | { kind: "failed"; cell: BenchmarkRunDto; count: number };

function sortRows(rows: Row[]): Row[] {
  return rows.toSorted(
    ({ cell: a }, { cell: b }) =>
      rank(PROFILE_ORDER, profileOf(a)) - rank(PROFILE_ORDER, profileOf(b)) ||
      rank(LADDER_ORDER, a.ladderKind) - rank(LADDER_ORDER, b.ladderKind) ||
      rank(PROTOCOL_ORDER, a.protocol) - rank(PROTOCOL_ORDER, b.protocol) ||
      rank(RULE_ORDER, a.abrAlgorithm) - rank(RULE_ORDER, b.abrAlgorithm),
  );
}

/**
 * The server averages only runs that started, so a cell where none did has no aggregate. It is
 * added back from the runs, so the table lists every cell that was played.
 */
function tableRows(aggregates: BenchmarkAggregateDto[], runs: BenchmarkRunDto[]): Row[] {
  const measured = new Set(aggregates.map(cellKey));
  const failed = new Map<string, { cell: BenchmarkRunDto; count: number }>();
  for (const run of runs) {
    const key = cellKey(run);
    if (!measured.has(key)) {
      failed.set(key, { cell: run, count: (failed.get(key)?.count ?? 0) + 1 });
    }
  }
  return sortRows([
    ...aggregates.map((cell) => ({ kind: "measured" as const, cell })),
    ...[...failed.values()].map((entry) => ({ kind: "failed" as const, ...entry })),
  ]);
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

  const tableRowsAll = tableRows(aggregates, runs);
  // The means export only cells that have them; every run, failed ones included, is in the other.
  const rows = tableRowsAll.flatMap((row) => (row.kind === "measured" ? [row.cell] : []));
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
        {tableRowsAll.map((entry, index) => {
          const row = entry.cell;
          const profile = profileOf(row);
          const firstOfProfile = index === 0 || profileOf(tableRowsAll[index - 1].cell) !== profile;
          const names = (
            <>
              <DataCell mono={false} className="font-medium whitespace-nowrap">
                {firstOfProfile ? labels.profile(profile) : ""}
              </DataCell>
              <DataCell mono={false} className="whitespace-nowrap">
                {labels.ladder(row.ladderKind)}
              </DataCell>
              <DataCell mono={false} className="whitespace-nowrap">
                {row.protocol === "source" ? t("progressive") : row.protocol.toUpperCase()}
              </DataCell>
              <DataCell mono={false} className="whitespace-nowrap">
                {row.protocol === "source" ? "—" : labels.abr(row.abrAlgorithm)}
              </DataCell>
            </>
          );
          const key = `${profile}-${row.ladderKind}-${row.protocol}-${row.abrAlgorithm}`;
          const rule = firstOfProfile && index > 0 ? "border-t border-t-foreground/20" : undefined;
          if (entry.kind === "failed") {
            return (
              <DataRow key={key} className={rule}>
                {names}
                <DataCell numeric>0</DataCell>
                <DataCell mono={false} colSpan={6} className="text-right text-warning">
                  {t("didNotStart", { count: entry.count })}
                </DataCell>
              </DataRow>
            );
          }
          const measured = entry.cell;
          return (
            <DataRow key={key} className={rule}>
              {names}
              <DataCell numeric>{measured.runs}</DataCell>
              <DataCell numeric>
                {fmt.fixed(measured.startupMsMean, 0)} ± {fmt.fixed(measured.startupMsStdDev, 0)}
              </DataCell>
              <DataCell numeric>{fmt.percent(measured.bufferingRatioMean, 2)}</DataCell>
              <DataCell numeric>{fmt.fixed(measured.rebufferMsMean / 1000, 1)}</DataCell>
              <DataCell numeric>{fmt.fixed(measured.qualitySwitchesMean, 1)}</DataCell>
              <DataCell numeric>{fmt.mbps(measured.timeWeightedBitrateBpsMean)}</DataCell>
              <DataCell numeric last>
                {measured.timeWeightedVmafMean != null
                  ? `${fmt.fixed(measured.timeWeightedVmafMean)} ± ${fmt.fixed(measured.timeWeightedVmafStdDev)}`
                  : "—"}
              </DataCell>
            </DataRow>
          );
        })}
      </DataTable>
    </Figure>
  );
}
