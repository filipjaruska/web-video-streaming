import { Fragment, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { ErrorBanner } from "@/components/error-banner";
import { ExportCsvButton } from "@/components/export-csv-button";
import { Figure } from "@/components/figure";
import { Section } from "@/components/section";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { NETWORK_PROFILE_CSV_IDS, type NetworkProfile } from "@/lib/benchmark/types";
import type { Format } from "@/lib/localeFormat";
import {
  HEIGHTS,
  HYBRID_PROFILES,
  LADDERS,
  PROFILES,
  SESSION_RULES,
  SETUP_PROFILES,
  SPANS,
  type Delivered,
  type DirectFigures,
  type FirstSegment,
  type LadderFigures,
  type PerProtocol,
  type ResultsReport,
  type Rule,
  type ScoreMetric,
  type ScoreRow,
  TIES,
  verdict,
  type Versus,
  type WithMean,
} from "@/lib/results/report";
import { pair } from "@/lib/results/format";
import { cn } from "@/lib/utils";

import { LadderDeliveryFigure } from "./ladder-delivery-figure";
import { Delta, VideoLink } from "./results-cells";
import {
  DerivedAgainstStaticChart,
  SavingsChart,
  SiTiPlaneChart,
  TuningByCrfChart,
} from "./results-charts";

/** The page's sections in order; their titles are the `Results.section` messages. */
export const RESULT_SECTION_IDS = [
  "summary",
  "content",
  "ladders",
  "tuning",
  "overhead",
  "playback",
  "variable",
  "setup",
] as const;

function csv(label: string, headers: string[], rows: Array<Array<string | number | null>>) {
  return (
    <ExportCsvButton
      filename={`results-${label.toLowerCase().replace(/\s+/g, "-")}`}
      headers={headers}
      rows={rows}
    />
  );
}

/** One protocol pair in a cell: "HLS / DASH". */
function perProtocol(values: PerProtocol, format: (value: number | null) => string): string {
  return pair(format(values.hls), format(values.dash));
}

export function ResultsView({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const common = useTranslations("Common");
  if (report.videos.length === 0) {
    return <EmptyState title={common("noVideos")}>{t("emptyBody")}</EmptyState>;
  }

  const failedToLoad = report.videos.filter((video) => video.errors.length > 0);

  return (
    <div className="space-y-2">
      {failedToLoad.length > 0 && (
        <ErrorBanner
          message={failedToLoad
            .map((video) => `${video.title}: ${video.errors.join("; ")}`)
            .join(" · ")}
        />
      )}
      <SummarySection report={report} />
      <ContentSection report={report} />
      <LadderSection report={report} />
      <TuningSection report={report} />
      <OverheadSection report={report} />
      <PlaybackSection report={report} />
      <VariableSection report={report} />
      <SetupSection report={report} />
    </div>
  );
}

/**
 * The ladders whose value is the best in a row, compared at the precision shown, or within the
 * row's tie band of the best where it has one. None when all of them read the same or all tie,
 * since then no ladder is better.
 */
function bestLadders(
  values: Record<(typeof LADDERS)[number], number | null>,
  better: "higher" | "lower",
  shown: (value: number | null) => string,
  tie?: number,
): Set<string> {
  const present = LADDERS.filter((ladder) => values[ladder] != null);
  if (new Set(present.map((ladder) => shown(values[ladder]))).size < 2) {
    return new Set();
  }
  const pick = better === "higher" ? Math.max : Math.min;
  const best = pick(...present.map((ladder) => values[ladder] as number));
  const tied = present.filter((ladder) =>
    tie === undefined
      ? shown(values[ladder]) === shown(best)
      : Math.abs((values[ladder] as number) - best) < tie,
  );
  return tied.length === present.length ? new Set() : new Set(tied);
}

/** How each scorecard metric is written; its name is the `Results.metric` message. */
function formatScore(metric: ScoreMetric, value: number | null, fmt: Format["table"]): string {
  switch (metric) {
    case "bdRate":
    case "bdRateVsDynamic":
      return fmt.signed(value);
    case "bitrate":
      return fmt.mbps(value);
    case "stall":
      return fmt.fixed(value, 1);
    case "cost":
      return fmt.multiple(value);
    default:
      return fmt.fixed(value);
  }
}

/** A change in percent without decimals, as "−33 %". */
function percentText(value: number | null, fmt: Format["table"]): string {
  return value == null ? fmt.signed(value) : `${fmt.signed(value, 0)} %`;
}

/** The second figure of a summary cell, beside or under its value; nothing where it has none. */
function ScoreSecondaryText({
  secondary,
  ladder,
}: {
  secondary: ScoreRow["secondary"];
  ladder: (typeof LADDERS)[number];
}) {
  const t = useTranslations("Results");
  const fmt = useFormat().table;
  const value = secondary?.values[ladder];
  if (!secondary || value == null) {
    return null;
  }
  return secondary.kind === "dataVsStatic" ? (
    <span className="text-muted-foreground">
      {" · "}
      {t("summary.dataVsStatic", { value: percentText(value, fmt) })}
    </span>
  ) : (
    <span className="block whitespace-normal text-muted-foreground">
      {t("summary.withoutDefaultGrid", { value: fmt.multiple(value) })}
    </span>
  );
}

function SummarySection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const fmt = useFormat().table;
  const labels = useLabels();
  return (
    <Section
      id="summary"
      title={t("section.summary")}
      description={t("summary.description")}
      actions={csv(
        "summary",
        [
          "video",
          "group",
          "metric",
          "better",
          "static",
          "content_adaptive",
          "animation_optimised",
          "secondary",
          "secondary_static",
          "secondary_content_adaptive",
          "secondary_animation_optimised",
        ],
        report.scorecards.flatMap((card) =>
          card.rows.map((row) => [
            card.title,
            row.group,
            row.metric,
            row.better,
            row.values.static,
            row.values.dynamic,
            row.values.animation,
            row.secondary?.kind ?? null,
            row.secondary?.values.static ?? null,
            row.secondary?.values.dynamic ?? null,
            row.secondary?.values.animation ?? null,
          ]),
        ),
      )}
    >
      <div className="grid gap-4 lg:grid-cols-2">
        {report.scorecards.map((card) => (
          <Figure
            key={card.routeId}
            title={<VideoLink routeId={card.routeId} title={card.title} />}
            className="rounded-md border p-4"
          >
            <DataTable
              head={
                <tr className="border-b border-foreground/20">
                  <DataHead />
                  {LADDERS.map((ladder) => (
                    <DataHead key={ladder} numeric className="whitespace-normal">
                      {labels.ladder(ladder)}
                    </DataHead>
                  ))}
                </tr>
              }
            >
              {card.rows.map((row, index) => {
                const best = row.better
                  ? bestLadders(
                      row.values,
                      row.better,
                      (value) => formatScore(row.metric, value, fmt),
                      row.tie,
                    )
                  : new Set<string>();
                return (
                  <Fragment key={`${row.group}-${row.metric}`}>
                    {row.group !== card.rows[index - 1]?.group && (
                      <tr>
                        <th
                          colSpan={LADDERS.length + 1}
                          scope="colgroup"
                          className="pt-3 pb-1 text-left text-xs font-medium"
                        >
                          {t(`group.${row.group}`)}
                        </th>
                      </tr>
                    )}
                    <DataRow>
                      <DataCell mono={false} className="text-xs">
                        {t(`metric.${row.metric}`)}
                      </DataCell>
                      {LADDERS.map((ladder) => (
                        <DataCell key={ladder} numeric>
                          <span
                            className={best.has(ladder) ? "font-semibold text-success" : undefined}
                          >
                            {formatScore(row.metric, row.values[ladder], fmt)}
                          </span>
                          <ScoreSecondaryText secondary={row.secondary} ladder={ladder} />
                        </DataCell>
                      ))}
                    </DataRow>
                  </Fragment>
                );
              })}
            </DataTable>
          </Figure>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("summary.note", { stall: fmt.fixed(TIES.stallSec, 1) })}
      </p>
    </Section>
  );
}

function ContentSection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  const labels = useLabels();
  return (
    <Section id="content" title={t("section.content")}>
      <Figure
        title={t("content.title")}
        description={t("content.description")}
        note={t("content.note")}
        actions={csv(
          "content",
          [
            "video",
            "si_mean",
            "si_sd",
            "ti_mean",
            "ti_sd",
            "duplicate_frame_share",
            "source_cambi",
          ],
          report.content.map((row) => [
            row.title,
            row.siMean,
            row.siStdDev,
            row.tiMean,
            row.tiStdDev,
            row.duplicateFrameShare,
            row.sourceCambi,
          ]),
        )}
      >
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("video")}</DataHead>
              <DataHead numeric>{common("meanSi")}</DataHead>
              <DataHead numeric>{common("siSd")}</DataHead>
              <DataHead numeric>{common("meanTi")}</DataHead>
              <DataHead numeric>{common("tiSd")}</DataHead>
              <DataHead numeric>{common("duplicates")}</DataHead>
              <DataHead numeric>{common("sourceCambi")}</DataHead>
            </tr>
          }
        >
          {report.content.map((row) => (
            <DataRow key={row.routeId}>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              <DataCell numeric>{fmt.fixed(row.siMean)}</DataCell>
              <DataCell numeric>{fmt.fixed(row.siStdDev)}</DataCell>
              <DataCell numeric>{fmt.fixed(row.tiMean)}</DataCell>
              <DataCell numeric>{fmt.fixed(row.tiStdDev)}</DataCell>
              <DataCell numeric>{fmt.percent(row.duplicateFrameShare)}</DataCell>
              <DataCell numeric>{fmt.small(row.sourceCambi)}</DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>

      <Figure title={t("plane.title")} description={t("plane.description")} note={t("plane.note")}>
        <SiTiPlaneChart rows={report.content} />
      </Figure>

      <Figure
        title={common("sourceOverProgressive")}
        description={t("progressive.description")}
        note={t("progressive.note")}
        actions={csv(
          "progressive",
          ["video", "network", "startup_ms", "buffering_ratio"],
          report.progressive.flatMap((row) =>
            PROFILES.map((profile) => [
              row.title,
              NETWORK_PROFILE_CSV_IDS[profile],
              row.byProfile[profile]?.startupMs ?? null,
              row.byProfile[profile]?.bufferingRatio ?? null,
            ]),
          ),
        )}
      >
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("video")}</DataHead>
              {PROFILES.map((profile) => (
                <DataHead key={profile} numeric>
                  {labels.profile(profile)}
                </DataHead>
              ))}
            </tr>
          }
        >
          {report.progressive.map((row) => (
            <DataRow key={row.routeId}>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              {PROFILES.map((profile) => {
                const cell = row.byProfile[profile];
                return (
                  <DataCell key={profile} numeric>
                    {cell
                      ? pair(`${fmt.fixed(cell.startupMs, 0)} ms`, fmt.percent(cell.bufferingRatio))
                      : "—"}
                  </DataCell>
                );
              })}
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    </Section>
  );
}

function ladderCells(figures: LadderFigures | null, columns = 3) {
  if (figures?.error) {
    return (
      <DataCell colSpan={columns} className="text-muted-foreground">
        {figures.error}
      </DataCell>
    );
  }
  return (
    <>
      <DataCell numeric>
        <Delta value={figures?.bdRate} better="lower" />
      </DataCell>
      <DataCell numeric>
        <Delta value={figures?.bdRateHighBand} better="lower" />
      </DataCell>
      <DataCell numeric>
        <Delta value={figures?.bdVmaf} better="higher" />
      </DataCell>
    </>
  );
}

/** The direct comparison's figures, then the VMAF range both ladders cover, which it is taken over. */
function directCells(figures: DirectFigures | null, fmt: Format["table"]) {
  return (
    <>
      {ladderCells(figures, 4)}
      {!figures?.error && (
        <DataCell numeric>
          {figures?.overlapLowVmaf == null || figures.overlapHighVmaf == null
            ? "—"
            : `${fmt.fixed(figures.overlapLowVmaf, 1)}–${fmt.fixed(figures.overlapHighVmaf, 1)}`}
        </DataCell>
      )}
    </>
  );
}

function LadderSection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  const labels = useLabels();
  return (
    <Section id="ladders" title={t("section.ladders")}>
      <Figure
        title={common("derivedAgainstStatic")}
        description={t("ladders.description")}
        note={t("ladders.note")}
        actions={csv(
          "ladders",
          [
            "video",
            "rungs_static",
            "rungs_content_adaptive",
            "rungs_animation_optimised",
            "ca_bd_rate",
            "ca_bd_rate_vmaf60",
            "ca_bd_vmaf",
            "ao_bd_rate",
            "ao_bd_rate_vmaf60",
            "ao_bd_vmaf",
            "ao_vs_ca_bd_rate",
            "ao_vs_ca_bd_rate_vmaf60",
            "ao_vs_ca_bd_vmaf",
            "ao_vs_ca_overlap_low_vmaf",
            "ao_vs_ca_overlap_high_vmaf",
          ],
          report.ladders.map((row) => [
            row.title,
            row.rungs.static,
            row.rungs.dynamic,
            row.rungs.animation,
            row.ladders.dynamic?.bdRate ?? null,
            row.ladders.dynamic?.bdRateHighBand ?? null,
            row.ladders.dynamic?.bdVmaf ?? null,
            row.ladders.animation?.bdRate ?? null,
            row.ladders.animation?.bdRateHighBand ?? null,
            row.ladders.animation?.bdVmaf ?? null,
            row.animationVsDynamic?.bdRate ?? null,
            row.animationVsDynamic?.bdRateHighBand ?? null,
            row.animationVsDynamic?.bdVmaf ?? null,
            row.animationVsDynamic?.overlapLowVmaf ?? null,
            row.animationVsDynamic?.overlapHighVmaf ?? null,
          ]),
        )}
      >
        <DataTable
          className={TIGHT}
          head={
            <>
              <tr>
                <DataHead rowSpan={2}>{common("video")}</DataHead>
                <DataHead rowSpan={2} numeric>
                  {common("rungs")}
                </DataHead>
                <DataHead colSpan={3} className="border-b text-center">
                  {t("ladders.minusStatic", { ladder: labels.ladder("dynamic") })}
                </DataHead>
                <DataHead colSpan={3} className="border-b text-center">
                  {t("ladders.minusStatic", { ladder: labels.ladder("animation") })}
                </DataHead>
                <DataHead colSpan={4} className="border-b text-center">
                  {t("ladders.minusDynamic", { ladder: labels.ladder("animation") })}
                </DataHead>
              </tr>
              <tr className="border-b border-foreground/20">
                {["dynamic", "animation", "direct"].flatMap((group) => [
                  <DataHead key={`${group}-full`} numeric className="whitespace-normal">
                    {t("ladders.bdRate")}
                  </DataHead>,
                  <DataHead key={`${group}-60`} numeric className="whitespace-normal">
                    {t("ladders.bdRate60")}
                  </DataHead>,
                  <DataHead key={`${group}-vmaf`} numeric className="whitespace-normal">
                    {t("ladders.bdVmaf")}
                  </DataHead>,
                ])}
                <DataHead numeric className="whitespace-normal">
                  {t("ladders.overlap")}
                </DataHead>
              </tr>
            </>
          }
        >
          {report.ladders.map((row) => (
            <DataRow key={row.routeId}>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              <DataCell numeric>
                {[row.rungs.static, row.rungs.dynamic, row.rungs.animation]
                  .map((count) => count ?? "—")
                  .join(" / ")}
              </DataCell>
              {ladderCells(row.ladders.dynamic)}
              {ladderCells(row.ladders.animation)}
              {directCells(row.animationVsDynamic, fmt)}
            </DataRow>
          ))}
        </DataTable>
      </Figure>

      <Figure
        title={t("savings.title")}
        description={t("savings.description")}
        note={t("savings.note")}
      >
        <SavingsChart points={report.savings} />
      </Figure>
    </Section>
  );
}

function TuningSection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const common = useTranslations("Common");
  return (
    <Section id="tuning" title={t("section.tuning")}>
      <Figure
        title={t("tuning.title")}
        description={t("tuning.description")}
        note={t("tuning.note")}
        actions={csv(
          "tuning",
          [
            "video",
            "pairs",
            "vmaf_delta",
            "cambi_delta",
            ...HEIGHTS.map((height) => `bd_rate_${height}p`),
            "bd_rate_mean",
          ],
          report.tuning.map((row) => [
            row.title,
            row.pairs,
            row.vmafDelta,
            row.cambiDelta,
            ...HEIGHTS.map((height) => row.bdRateByHeight[height]),
            row.bdRateMean,
          ]),
        )}
      >
        <DataTable
          head={
            <>
              <tr>
                <DataHead rowSpan={2}>{common("video")}</DataHead>
                <DataHead rowSpan={2} numeric>
                  n
                </DataHead>
                <DataHead rowSpan={2} numeric className="whitespace-normal">
                  {t("tuning.deltaVmaf")}
                </DataHead>
                <DataHead rowSpan={2} numeric className="whitespace-normal">
                  {t("tuning.deltaCambi")}
                </DataHead>
                <DataHead colSpan={HEIGHTS.length + 1} className="border-b text-center">
                  {t("tuning.bdRate")}
                </DataHead>
              </tr>
              <tr className="border-b border-foreground/20">
                {HEIGHTS.map((height) => (
                  <DataHead key={height} numeric>
                    {height}p
                  </DataHead>
                ))}
                <DataHead numeric>{common("mean")}</DataHead>
              </tr>
            </>
          }
        >
          {report.tuning.map((row) => (
            <DataRow key={row.routeId}>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              <DataCell numeric>{row.pairs ?? "—"}</DataCell>
              <DataCell numeric>
                <Delta value={row.vmafDelta} better="higher" digits={3} />
              </DataCell>
              <DataCell numeric>
                <Delta value={row.cambiDelta} better="lower" digits={3} />
              </DataCell>
              {HEIGHTS.map((height) => (
                <DataCell key={height} numeric>
                  <Delta value={row.bdRateByHeight[height]} better="lower" />
                </DataCell>
              ))}
              <DataCell numeric className="font-semibold">
                <Delta value={row.bdRateMean} better="lower" />
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>

      <div className="grid gap-8 lg:grid-cols-2">
        <Figure
          title={t("tuning.vmafTitle")}
          description={t("tuning.vmafDescription")}
          note={t("tuning.vmafNote")}
        >
          <TuningByCrfChart series={report.tuningByCrf} metric="vmafDelta" />
        </Figure>
        <Figure
          title={t("tuning.cambiTitle")}
          description={t("tuning.cambiDescription")}
          note={t("tuning.cambiNote")}
        >
          <TuningByCrfChart series={report.tuningByCrf} metric="cambiDelta" />
        </Figure>
      </div>
    </Section>
  );
}

function OverheadSection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  return (
    <Section id="overhead" title={t("section.overhead")}>
      <Figure
        title={t("overhead.title")}
        description={t("overhead.description")}
        note={t("overhead.note")}
        actions={csv(
          "overhead",
          [
            "video",
            "grid_samples_default",
            "grid_samples_tuned",
            "default_grid_x",
            "tuned_grid_x",
            "ladder_encode_package_x",
            "production_path_x",
            "without_default_grid_estimate_x",
            "animation_rungs_tuned",
            "animation_rungs",
          ],
          report.overhead.map((row) => [
            row.title,
            row.samplesDefault,
            row.samplesTuned,
            row.defaultGrid,
            row.tunedGrid,
            row.ladderEncode,
            row.productionPath,
            row.withoutDefaultGrid,
            row.tunedRungs?.tuned ?? null,
            row.tunedRungs?.total ?? null,
          ]),
        )}
      >
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("video")}</DataHead>
              <DataHead numeric>{t("overhead.samples")}</DataHead>
              <DataHead numeric>{common("defaultGrid")}</DataHead>
              <DataHead numeric>{common("tunedGrid")}</DataHead>
              <DataHead numeric>{common("ladderEncode")}</DataHead>
              <DataHead numeric>{common("productionPath")}</DataHead>
              <DataHead numeric className="whitespace-normal">
                {t("overhead.withoutDefaultGrid")}
              </DataHead>
              <DataHead numeric className="whitespace-normal">
                {t("overhead.tunedRungs")}
              </DataHead>
            </tr>
          }
        >
          {report.overhead.map((row) => (
            <DataRow key={row.routeId}>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              <DataCell numeric>
                {pair(String(row.samplesDefault ?? "—"), String(row.samplesTuned ?? "—"))}
              </DataCell>
              <DataCell numeric>{fmt.multiple(row.defaultGrid)}</DataCell>
              <DataCell numeric>{fmt.multiple(row.tunedGrid)}</DataCell>
              <DataCell numeric>{fmt.multiple(row.ladderEncode)}</DataCell>
              <DataCell numeric className="font-semibold">
                {fmt.multiple(row.productionPath)}
              </DataCell>
              <DataCell numeric>{fmt.multiple(row.withoutDefaultGrid)}</DataCell>
              <DataCell numeric>
                {row.tunedRungs
                  ? common("of", { done: row.tunedRungs.tuned, total: row.tunedRungs.total })
                  : "—"}
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    </Section>
  );
}

const RULES: Rule[] = ["throughput", "hybrid", "buffer"];

function firstSegmentText(segment: FirstSegment | null, fmt: Format["table"]): string {
  return segment
    ? pair(segment.heights.map((height) => `${height}p`).join(", "), fmt.fixed(segment.vmaf))
    : "—";
}

function PlaybackSection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  const labels = useLabels();
  return (
    <Section
      id="playback"
      title={t("section.playback")}
      description={t("playback.runs", { total: report.runs.total, failed: report.runs.failed })}
    >
      <Figure
        title={t("playback.protocolsTitle")}
        description={t("playback.protocolsDescription")}
        note={t("playback.protocolsNote")}
        actions={csv(
          "protocols",
          ["video", "ladder", "network", "throughput_hls_minus_dash", "hybrid_hls_minus_dash"],
          report.protocols.flatMap((row) =>
            PROFILES.map((profile) => [
              row.title,
              row.ladder,
              NETWORK_PROFILE_CSV_IDS[profile],
              row.byProfile[profile].throughput,
              row.byProfile[profile].hybrid,
            ]),
          ),
        )}
      >
        <DataTable
          head={
            <>
              <tr>
                <DataHead rowSpan={2}>{common("video")}</DataHead>
                <DataHead rowSpan={2}>{common("ladder")}</DataHead>
                <DataHead colSpan={PROFILES.length} className="border-b text-center">
                  {t("playback.protocolsHead")}
                </DataHead>
              </tr>
              <tr className="border-b border-foreground/20">
                {PROFILES.map((profile) => (
                  <DataHead key={profile} numeric>
                    {labels.profile(profile)}
                  </DataHead>
                ))}
              </tr>
            </>
          }
        >
          {report.protocols.map((row) => (
            <DataRow key={`${row.routeId}-${row.ladder}`}>
              <DataCell mono={false}>
                {row.ladder === "static" && <VideoLink routeId={row.routeId} title={row.title} />}
              </DataCell>
              <DataCell mono={false} className="text-muted-foreground">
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

      <LadderDeliveryFigure
        rows={report.ladderDelivery}
        actions={csv(
          "ladder-playback",
          [
            "network",
            "video",
            ...RULES.flatMap((rule) => [
              `${rule}_vmaf_delta_session`,
              `${rule}_vmaf_delta_steady`,
              `${rule}_bitrate_saving`,
            ]),
            ...RULES.flatMap((rule) =>
              LADDERS.flatMap((ladder) => [
                `${rule}_${ladder}_vmaf_steady`,
                `${rule}_${ladder}_bitrate_bps`,
              ]),
            ),
          ],
          report.ladderPlayback.map((row, index) => [
            NETWORK_PROFILE_CSV_IDS[row.profile],
            row.title,
            ...RULES.flatMap((rule) => [
              row.byRule[rule].wholeDelta,
              row.byRule[rule].steadyDelta,
              row.byRule[rule].saving,
            ]),
            ...RULES.flatMap((rule) =>
              LADDERS.flatMap((ladder) => [
                report.ladderDelivery[index].byRule[rule].steadyVmaf[ladder],
                report.ladderDelivery[index].byRule[rule].streamedBps[ladder],
              ]),
            ),
          ]),
        )}
      />

      <Figure
        title={t("playback.firstTitle")}
        description={t("playback.firstDescription")}
        note={t("playback.firstNote")}
        actions={csv(
          "first-segment",
          ["video", ...LADDERS.flatMap((ladder) => [`${ladder}_height`, `${ladder}_vmaf`])],
          report.firstSegment.map((row) => [
            row.title,
            ...LADDERS.flatMap((ladder) => [
              row.ladders[ladder]?.heights.join("/") ?? null,
              row.ladders[ladder]?.vmaf ?? null,
            ]),
          ]),
        )}
      >
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("video")}</DataHead>
              {LADDERS.map((ladder) => (
                <DataHead key={ladder} numeric>
                  {labels.ladder(ladder)}
                </DataHead>
              ))}
            </tr>
          }
        >
          {report.firstSegment.map((row) => (
            <DataRow key={row.routeId}>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              {LADDERS.map((ladder) => (
                <DataCell key={ladder} numeric>
                  {firstSegmentText(row.ladders[ladder], fmt)}
                </DataCell>
              ))}
            </DataRow>
          ))}
        </DataTable>
      </Figure>

      <Figure
        title={t("playback.derivedTitle")}
        description={t("playback.derivedDescription")}
        actions={csv(
          "derived-against-static",
          [
            "video",
            "network",
            "abr_rule",
            "span",
            "ladder",
            "vmaf",
            "bitrate_bps",
            "static_vmaf",
            "static_bitrate_bps",
            "vmaf_minus_static",
            "data_saved_percent",
          ],
          report.derivedAgainstStatic.flatMap((row) =>
            SETUP_PROFILES.flatMap((profile) =>
              SESSION_RULES.flatMap((rule) =>
                SPANS.flatMap((span) =>
                  (["dynamic", "animation"] as const).map((ladder) => {
                    const cell = row.cells[profile][rule][span][ladder];
                    return [
                      row.title,
                      NETWORK_PROFILE_CSV_IDS[profile],
                      rule,
                      span,
                      ladder,
                      cell.vmaf,
                      cell.bitrateBps,
                      cell.staticVmaf,
                      cell.staticBitrateBps,
                      cell.deltaVmaf,
                      cell.dataSavedPercent,
                    ];
                  }),
                ),
              ),
            ),
          ),
        )}
      >
        <DerivedAgainstStaticChart rows={report.derivedAgainstStatic} />
      </Figure>
    </Section>
  );
}

const VARIABLE_RULES: Rule[] = ["hybrid", "throughput", "buffer"];

function VariableSection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  const labels = useLabels();
  return (
    <Section id="variable" title={t("section.variable")}>
      <Figure
        title={t("variable.title")}
        description={t("variable.description")}
        note={t("variable.note")}
        actions={csv(
          "variable",
          [
            "video",
            "ladder",
            "throughput_buffering_hls",
            "throughput_buffering_dash",
            "throughput_stall_s_hls",
            "throughput_stall_s_dash",
            "throughput_vmaf_hls",
            "throughput_vmaf_dash",
            "buffer_vmaf_hls",
            "buffer_vmaf_dash",
            "buffer_buffering_hls",
            "buffer_buffering_dash",
            "buffer_stall_s_hls",
            "buffer_stall_s_dash",
            "hybrid_buffering_hls",
            "hybrid_buffering_dash",
            "hybrid_stall_s_hls",
            "hybrid_stall_s_dash",
            "hybrid_vmaf_hls",
            "hybrid_vmaf_dash",
          ],
          report.variable.map((row) => [
            row.title,
            row.ladder,
            row.throughput.bufferingPercent.hls,
            row.throughput.bufferingPercent.dash,
            row.throughput.stallSec.hls,
            row.throughput.stallSec.dash,
            row.throughput.vmaf.hls,
            row.throughput.vmaf.dash,
            row.buffer.vmaf.hls,
            row.buffer.vmaf.dash,
            row.buffer.bufferingPercent.hls,
            row.buffer.bufferingPercent.dash,
            row.buffer.stallSec.hls,
            row.buffer.stallSec.dash,
            row.hybrid.bufferingPercent.hls,
            row.hybrid.bufferingPercent.dash,
            row.hybrid.stallSec.hls,
            row.hybrid.stallSec.dash,
            row.hybrid.vmaf.hls,
            row.hybrid.vmaf.dash,
          ]),
        )}
      >
        <DataTable
          className={TIGHT}
          head={
            <>
              <tr>
                <DataHead rowSpan={2}>{common("video")}</DataHead>
                <DataHead rowSpan={2}>{common("ladder")}</DataHead>
                {VARIABLE_RULES.map((rule) => (
                  <DataHead key={rule} colSpan={3} className="border-b text-center">
                    {t(`variable.rule.${rule}`)}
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
          {report.variable.map((row) => (
            <DataRow key={`${row.routeId}-${row.ladder}`}>
              <DataCell mono={false}>
                {row.ladder === "static" && <VideoLink routeId={row.routeId} title={row.title} />}
              </DataCell>
              <DataCell mono={false} className="text-muted-foreground">
                {labels.ladder(row.ladder)}
              </DataCell>
              {VARIABLE_RULES.flatMap((rule) => [
                <DataCell key={`${rule}-buffering`} numeric>
                  {perProtocol(row[rule].bufferingPercent, (value) => fmt.fixed(value, 1))}
                </DataCell>,
                <DataCell key={`${rule}-stall`} numeric>
                  {perProtocol(row[rule].stallSec, (value) => fmt.fixed(value, 1))}
                </DataCell>,
                <DataCell key={`${rule}-vmaf`} numeric>
                  {perProtocol(row[rule].vmaf, (value) => fmt.fixed(value))}
                </DataCell>,
              ])}
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    </Section>
  );
}

// —— From ladder to setup ———————————————————————————————————————————————————

/** Narrower cell padding, for the wide tables with three groups of columns. */
const TIGHT =
  "[&_td]:px-2 [&_td:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th]:px-2 [&_th:first-child]:pl-0 [&_th:last-child]:pr-0";

/** "VMAF @ Mb/s", and the stalled seconds after it where the table shows them. */
function deliveredText(cell: Delivered, fmt: Format["table"], withStall: boolean): string {
  const text = `${fmt.fixed(cell.vmaf, 1)} @ ${fmt.mbps(cell.bitrateBps)}`;
  return withStall ? `${text} · ${fmt.fixed(cell.stallSec, 1)} s` : text;
}

const VERDICT_TONE = { better: "text-success", worse: "text-destructive" } as const;

/**
 * VMAF points and the change in data, as "+1.2 / −7 %", and the change in stalls after them where
 * `withStall`. Coloured as a whole by its {@link verdict} on that network.
 */
function VersusText({
  value,
  profile,
  withStall = false,
}: {
  value: Versus;
  profile: NetworkProfile;
  withStall?: boolean;
}) {
  const fmt = useFormat().table;
  const tone = verdict(value, profile);
  return (
    <span className={tone ? VERDICT_TONE[tone] : undefined}>
      {fmt.signed(value.vmaf, 1)} / {percentText(value.dataPercent, fmt)}
      {withStall && ` · ${fmt.signed(value.stallSec, 1)} s`}
    </span>
  );
}

/** The footnote's rule for colouring a difference, with the tie bands as the report sets them. */
function useVerdictNote(): string {
  const t = useTranslations("Results");
  const fmt = useFormat().table;
  return t("setup.verdict", {
    vmaf: fmt.fixed(TIES.vmaf, 1),
    data: fmt.fixed(TIES.dataPercent, 0),
    stall: fmt.fixed(TIES.stallSec, 1),
  });
}

/**
 * A setup table's body grouped by network: each video, then the mean over them when there is more
 * than one, with a rule between the networks.
 */
function NetworkRows<T, P extends NetworkProfile>({
  data,
  profiles,
  cells,
}: {
  data: WithMean<Record<P, T>>;
  profiles: readonly P[];
  cells: (figures: T, profile: P) => ReactNode[];
}) {
  const common = useTranslations("Common");
  const labels = useLabels();
  return profiles.flatMap((profile, group) => {
    const rows = [
      ...data.rows.map((row) => ({
        key: row.routeId,
        name: <VideoLink routeId={row.routeId} title={row.title} />,
        figures: row.figures[profile],
        mean: false,
      })),
      ...(data.mean && data.rows.length > 1
        ? [{ key: "mean", name: common("mean"), figures: data.mean[profile], mean: true }]
        : []),
    ];
    return rows.map((row, index) => (
      <DataRow
        key={`${profile}-${row.key}`}
        className={cn(
          row.mean && "border-t border-t-foreground/20 font-semibold",
          index === rows.length - 1 && group < profiles.length - 1 && "border-b-foreground/20",
        )}
      >
        <DataCell mono={false} className="font-medium">
          {index === 0 ? labels.profile(profile) : ""}
        </DataCell>
        <DataCell mono={false}>{row.name}</DataCell>
        {cells(row.figures, profile)}
      </DataRow>
    ));
  });
}

/** The columns of the recommended-setup table; their names are `Results.setup.column` messages. */
const SETUP_COLUMNS = [
  "staticThroughput",
  "dynamicThroughput",
  "animationHybrid",
  "vsStatic",
  "vsDynamic",
] as const;

/** CSV rows for a setup table: each video, then the mean, one line per network. */
function csvWithMean<T, P extends NetworkProfile>(
  data: WithMean<Record<P, T>>,
  profiles: readonly P[],
  values: (figures: T) => Array<number | null>,
): Array<Array<string | number | null>> {
  const rows = [
    ...data.rows.map((row) => ({ title: row.title, figures: row.figures })),
    ...(data.mean ? [{ title: "mean", figures: data.mean }] : []),
  ];
  return rows.flatMap((row) =>
    profiles.map((profile) => [
      row.title,
      NETWORK_PROFILE_CSV_IDS[profile],
      ...values(row.figures[profile]),
    ]),
  );
}

function deliveredCsv(cell: Delivered): Array<number | null> {
  return [cell.vmaf, cell.bitrateBps, cell.stallSec];
}

function versusCsv(value: Versus): Array<number | null> {
  return [value.vmaf, value.dataPercent, value.stallSec];
}

function SetupSection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const verdictNote = useVerdictNote();
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  const labels = useLabels();
  return (
    <Section id="setup" title={t("section.setup")} description={t("setup.description")}>
      <Figure
        title={t("setup.ordinaryTitle")}
        description={t("setup.ordinaryDescription")}
        note={`${t("setup.ordinaryNote")} ${verdictNote}`}
        actions={csv(
          "ordinary-player",
          [
            "video",
            "network",
            ...LADDERS.flatMap((ladder) => [
              `${ladder}_vmaf`,
              `${ladder}_bitrate_bps`,
              `${ladder}_stall_s`,
            ]),
            "ao_minus_ca_vmaf",
            "ao_vs_ca_data_percent",
            "ao_minus_ca_stall_s",
            "ao_minus_static_vmaf",
            "ao_vs_static_data_percent",
            "ao_minus_static_stall_s",
          ],
          csvWithMean(report.ordinaryPlayer, SETUP_PROFILES, (figures) => [
            ...LADDERS.flatMap((ladder) => deliveredCsv(figures.ladders[ladder])),
            ...versusCsv(figures.animationVsDynamic),
            ...versusCsv(figures.animationVsStatic),
          ]),
        )}
      >
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("network")}</DataHead>
              <DataHead>{common("video")}</DataHead>
              {LADDERS.map((ladder) => (
                <DataHead key={ladder} numeric className="whitespace-normal">
                  {labels.ladder(ladder)}
                </DataHead>
              ))}
              <DataHead numeric className="whitespace-normal">
                {t("setup.againstDynamic")}
              </DataHead>
              <DataHead numeric className="whitespace-normal">
                {t("setup.againstStatic")}
              </DataHead>
            </tr>
          }
        >
          <NetworkRows
            data={report.ordinaryPlayer}
            profiles={SETUP_PROFILES}
            cells={(figures, profile) => [
              ...LADDERS.map((ladder) => (
                <DataCell key={ladder} numeric>
                  {deliveredText(figures.ladders[ladder], fmt, profile === "variable")}
                </DataCell>
              )),
              <DataCell key="vs-dynamic" numeric>
                <VersusText
                  value={figures.animationVsDynamic}
                  profile={profile}
                  withStall={profile === "variable"}
                />
              </DataCell>,
              <DataCell key="vs-static" numeric>
                <VersusText
                  value={figures.animationVsStatic}
                  profile={profile}
                  withStall={profile === "variable"}
                />
              </DataCell>,
            ]}
          />
        </DataTable>
      </Figure>

      <Figure
        title={t("setup.hybridTitle")}
        description={t("setup.hybridDescription")}
        note={`${t("setup.hybridNote")} ${verdictNote}`}
        actions={csv(
          "hybrid-effect",
          [
            "video",
            "network",
            ...LADDERS.flatMap((ladder) => [
              `${ladder}_hybrid_minus_throughput_vmaf`,
              `${ladder}_hybrid_vs_throughput_data_percent`,
              `${ladder}_hybrid_minus_throughput_stall_s`,
            ]),
          ],
          csvWithMean(report.hybridEffect, HYBRID_PROFILES, (figures) =>
            LADDERS.flatMap((ladder) => versusCsv(figures[ladder])),
          ),
        )}
      >
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("network")}</DataHead>
              <DataHead>{common("video")}</DataHead>
              {LADDERS.map((ladder) => (
                <DataHead key={ladder} numeric className="whitespace-normal">
                  {labels.ladder(ladder)}
                </DataHead>
              ))}
            </tr>
          }
        >
          <NetworkRows
            data={report.hybridEffect}
            profiles={HYBRID_PROFILES}
            cells={(figures, profile) =>
              LADDERS.map((ladder) => (
                <DataCell key={ladder} numeric>
                  <VersusText value={figures[ladder]} profile={profile} withStall />
                </DataCell>
              ))
            }
          />
        </DataTable>
      </Figure>

      <Figure
        title={t("setup.recommendedTitle")}
        description={t("setup.recommendedDescription")}
        note={`${t("setup.recommendedNote")} ${verdictNote}`}
        actions={csv(
          "recommended-setup",
          [
            "video",
            "network",
            "static_throughput_vmaf",
            "static_throughput_bitrate_bps",
            "static_throughput_stall_s",
            "ca_throughput_vmaf",
            "ca_throughput_bitrate_bps",
            "ca_throughput_stall_s",
            "ao_hybrid_vmaf",
            "ao_hybrid_bitrate_bps",
            "ao_hybrid_stall_s",
            "vs_static_throughput_vmaf",
            "vs_static_throughput_data_percent",
            "vs_static_throughput_stall_s",
            "vs_ca_throughput_vmaf",
            "vs_ca_throughput_data_percent",
            "vs_ca_throughput_stall_s",
          ],
          csvWithMean(report.recommendedSetup, SETUP_PROFILES, (figures) => [
            ...deliveredCsv(figures.staticThroughput),
            ...deliveredCsv(figures.dynamicThroughput),
            ...deliveredCsv(figures.animationHybrid),
            ...versusCsv(figures.vsStatic),
            ...versusCsv(figures.vsDynamic),
          ]),
        )}
      >
        <DataTable
          head={
            <tr className="border-b border-foreground/20">
              <DataHead>{common("network")}</DataHead>
              <DataHead>{common("video")}</DataHead>
              {SETUP_COLUMNS.map((column) => (
                <DataHead key={column} numeric className="whitespace-normal">
                  {t(`setup.column.${column}`)}
                </DataHead>
              ))}
            </tr>
          }
        >
          <NetworkRows
            data={report.recommendedSetup}
            profiles={SETUP_PROFILES}
            cells={(figures, profile) => [
              ...(["staticThroughput", "dynamicThroughput", "animationHybrid"] as const).map(
                (setup) => (
                  <DataCell key={setup} numeric>
                    {deliveredText(figures[setup], fmt, true)}
                  </DataCell>
                ),
              ),
              <DataCell key="vs-static" numeric>
                <VersusText
                  value={figures.vsStatic}
                  profile={profile}
                  withStall={profile === "variable"}
                />
              </DataCell>,
              <DataCell key="vs-dynamic" numeric>
                <VersusText
                  value={figures.vsDynamic}
                  profile={profile}
                  withStall={profile === "variable"}
                />
              </DataCell>,
            ]}
          />
        </DataTable>
      </Figure>
    </Section>
  );
}
