import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { Figure } from "@/components/figure";
import { richLink } from "@/components/rich-text";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { PROFILES, STEADY_PROFILES, type ResultsReport } from "@/lib/results/report";
import { pair } from "@/lib/results/format";

const RULES = ["throughput", "hybrid", "buffer"] as const;

/** The variable network compares the hybrid rule with the two rules it is built from. */
const VARIABLE_RULES = ["hybrid", "throughput", "buffer"] as const;

/**
 * This video's saved playback runs, pivoted the way the results page presents all videos.
 * Expects a report built from this video alone.
 */
export function VideoPlayback({ report, routeId }: { report: ResultsReport; routeId: string }) {
  const t = useTranslations("VideoPlayback");
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  const labels = useLabels();
  const progressive = report.progressive[0];
  const protocols = report.protocols;
  const ladderPlayback = report.ladderPlayback;
  const variable = report.variable;
  const benchmarkLink = richLink(`/${routeId}/benchmark`);

  if (report.runs.total === 0) {
    return (
      <EmptyState title={t("emptyTitle")}>
        {t.rich("emptyBody", { link: benchmarkLink })}
      </EmptyState>
    );
  }

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t.rich("summary", {
          total: report.runs.total,
          failed: report.runs.failed,
          link: benchmarkLink,
        })}
      </p>

      {/* The protocol table has a column per network, so it takes the wider share of the row. */}
      <div className="grid gap-8 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Figure title={common("sourceOverProgressive")} note={t("progressiveNote")}>
          <DataTable headers={[common("network"), t("startup"), common("buffering")]}>
            {PROFILES.map((profile) => {
              const cell = progressive?.byProfile[profile];
              return (
                <DataRow key={profile}>
                  <DataCell mono={false}>{labels.profile(profile)}</DataCell>
                  <DataCell numeric>{cell ? `${fmt.fixed(cell.startupMs, 0)} ms` : "—"}</DataCell>
                  <DataCell numeric last>
                    {cell ? fmt.percent(cell.bufferingRatio) : "—"}
                  </DataCell>
                </DataRow>
              );
            })}
          </DataTable>
        </Figure>

        <Figure title={t("protocolsTitle")} note={t("protocolsNote")}>
          <DataTable
            head={
              <tr className="border-b border-foreground/20">
                <DataHead>{common("ladder")}</DataHead>
                {PROFILES.map((profile) => (
                  <DataHead key={profile} numeric>
                    {labels.profile(profile)}
                  </DataHead>
                ))}
              </tr>
            }
          >
            {protocols.map((row) => (
              <DataRow key={row.ladder}>
                <DataCell mono={false} className="whitespace-nowrap">
                  {labels.ladder(row.ladder)}
                </DataCell>
                {PROFILES.map((profile) => (
                  <DataCell key={profile} numeric>
                    {pair(
                      fmt.signed(row.byProfile[profile].throughput),
                      fmt.signed(row.byProfile[profile].hybrid),
                    )}
                  </DataCell>
                ))}
              </DataRow>
            ))}
          </DataTable>
        </Figure>
      </div>

      <Figure title={t("animationTitle")} note={t("animationNote")}>
        <DataTable
          head={
            <>
              <tr>
                <DataHead rowSpan={2}>{common("network")}</DataHead>
                {RULES.map((rule) => (
                  <DataHead key={rule} colSpan={3} className="border-b text-center">
                    {labels.abr(rule)}
                  </DataHead>
                ))}
              </tr>
              <tr className="border-b border-foreground/20">
                {RULES.flatMap((rule) => [
                  <DataHead key={`${rule}-s`} numeric>
                    {t("session")}
                  </DataHead>,
                  <DataHead key={`${rule}-ss`} numeric>
                    {t("steady")}
                  </DataHead>,
                  <DataHead key={`${rule}-b`} numeric>
                    {t("saving")}
                  </DataHead>,
                ])}
              </tr>
            </>
          }
        >
          {STEADY_PROFILES.map((profile) => {
            const row = ladderPlayback.find((item) => item.profile === profile);
            return (
              <DataRow key={profile}>
                <DataCell mono={false}>{labels.profile(profile)}</DataCell>
                {RULES.flatMap((rule) => [
                  <DataCell key={`${rule}-s`} numeric>
                    {fmt.signed(row?.byRule[rule].wholeDelta)}
                  </DataCell>,
                  <DataCell key={`${rule}-ss`} numeric>
                    {fmt.signed(row?.byRule[rule].steadyDelta)}
                  </DataCell>,
                  <DataCell key={`${rule}-b`} numeric>
                    {fmt.fixed(row?.byRule[rule].saving, 1)}
                  </DataCell>,
                ])}
              </DataRow>
            );
          })}
        </DataTable>
      </Figure>

      <Figure title={t("variableTitle")} note={t("variableNote")}>
        <DataTable
          head={
            <>
              <tr>
                <DataHead rowSpan={2}>{common("ladder")}</DataHead>
                {VARIABLE_RULES.map((rule) => (
                  <DataHead key={rule} colSpan={3} className="border-b text-center">
                    {labels.abr(rule)}
                  </DataHead>
                ))}
              </tr>
              <tr className="border-b border-foreground/20">
                {VARIABLE_RULES.flatMap((rule) => [
                  <DataHead key={`${rule}-buffering`} numeric>
                    {common("bufferingPercent")}
                  </DataHead>,
                  <DataHead key={`${rule}-stall`} numeric>
                    {common("stalledSec")}
                  </DataHead>,
                  <DataHead key={`${rule}-vmaf`} numeric>
                    VMAF
                  </DataHead>,
                ])}
              </tr>
            </>
          }
        >
          {variable.map((row) => (
            <DataRow key={row.ladder}>
              <DataCell mono={false} className="whitespace-nowrap">
                {labels.ladder(row.ladder)}
              </DataCell>
              {VARIABLE_RULES.flatMap((rule) => [
                <DataCell key={`${rule}-buffering`} numeric>
                  {pair(
                    fmt.fixed(row[rule].bufferingPercent.hls, 1),
                    fmt.fixed(row[rule].bufferingPercent.dash, 1),
                  )}
                </DataCell>,
                <DataCell key={`${rule}-stall`} numeric>
                  {pair(
                    fmt.fixed(row[rule].stallSec.hls, 1),
                    fmt.fixed(row[rule].stallSec.dash, 1),
                  )}
                </DataCell>,
                <DataCell key={`${rule}-vmaf`} numeric>
                  {pair(fmt.fixed(row[rule].vmaf.hls), fmt.fixed(row[rule].vmaf.dash))}
                </DataCell>,
              ])}
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    </>
  );
}
