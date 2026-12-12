import { Fragment } from "react";
import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/empty-state";
import { ErrorBanner } from "@/components/error-banner";
import { ExportCsvButton } from "@/components/export-csv-button";
import { Figure } from "@/components/figure";
import { Section } from "@/components/section";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { NETWORK_PROFILE_CSV_IDS } from "@/lib/benchmark/types";
import type { Format } from "@/lib/localeFormat";
import {
  HEIGHTS,
  LADDERS,
  PROFILES,
  type ResultsReport,
  type FirstSegment,
  type LadderFigures,
  type PerProtocol,
  type Rule,
  type ScoreMetric,
} from "@/lib/results/report";
import { pair } from "@/lib/results/format";

import { LadderDeliveryFigure } from "./ladder-delivery-figure";
import { Delta, VideoLink } from "./results-cells";
import { SavingsChart, SiTiPlaneChart, SteadyStateChart, TuningByCrfChart } from "./results-charts";

/** The page's sections in order; their titles are the `Results.section` messages. */
export const RESULT_SECTION_IDS = [
  "summary",
  "content",
  "ladders",
  "tuning",
  "overhead",
  "playback",
  "variable",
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
    </div>
  );
}

/**
 * The ladders whose value is the best in a row, compared at the precision shown. None when all of
 * them read the same, since then no ladder is better.
 */
function bestLadders(
  values: Record<(typeof LADDERS)[number], number | null>,
  better: "higher" | "lower",
  shown: (value: number | null) => string,
): Set<string> {
  const present = LADDERS.filter((ladder) => values[ladder] != null);
  if (new Set(present.map((ladder) => shown(values[ladder]))).size < 2) {
    return new Set();
  }
  const pick = better === "higher" ? Math.max : Math.min;
  const best = pick(...present.map((ladder) => values[ladder] as number));
  return new Set(present.filter((ladder) => shown(values[ladder]) === shown(best)));
}

/** How each scorecard metric is written; its name is the `Results.metric` message. */
function formatScore(metric: ScoreMetric, value: number | null, fmt: Format["table"]): string {
  switch (metric) {
    case "bdRate":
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
        ["video", "group", "metric", "better", "static", "content_adaptive", "animation_optimised"],
        report.scorecards.flatMap((card) =>
          card.rows.map((row) => [
            card.title,
            row.group,
            row.metric,
            row.better,
            row.values.static,
            row.values.dynamic,
            row.values.animation,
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
                const best = bestLadders(row.values, row.better, (value) =>
                  formatScore(row.metric, value, fmt),
                );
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
                        <DataCell
                          key={ladder}
                          numeric
                          className={best.has(ladder) ? "font-semibold text-success" : undefined}
                        >
                          {formatScore(row.metric, row.values[ladder], fmt)}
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
      <p className="text-xs leading-relaxed text-muted-foreground">{t("summary.note")}</p>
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

function ladderCells(figures: LadderFigures | null) {
  if (figures?.error) {
    return (
      <DataCell colSpan={3} className="text-muted-foreground">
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

function LadderSection({ report }: { report: ResultsReport }) {
  const t = useTranslations("Results");
  const common = useTranslations("Common");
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
          ]),
        )}
      >
        <DataTable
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
              </tr>
              <tr className="border-b border-foreground/20">
                {["dynamic", "animation"].flatMap((ladder) => [
                  <DataHead key={`${ladder}-full`} numeric className="whitespace-normal">
                    {t("ladders.bdRate")}
                  </DataHead>,
                  <DataHead key={`${ladder}-60`} numeric className="whitespace-normal">
                    {t("ladders.bdRate60")}
                  </DataHead>,
                  <DataHead key={`${ladder}-vmaf`} numeric className="whitespace-normal">
                    {t("ladders.bdVmaf")}
                  </DataHead>,
                ])}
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
          ],
          report.overhead.map((row) => [
            row.title,
            row.samplesDefault,
            row.samplesTuned,
            row.defaultGrid,
            row.tunedGrid,
            row.ladderEncode,
            row.productionPath,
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
        title={t("playback.steadyTitle")}
        description={t("playback.steadyDescription")}
        note={t("playback.steadyNote")}
      >
        <SteadyStateChart points={report.steadyState} />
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
          className="[&_td]:px-2 [&_td:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th]:px-2 [&_th:first-child]:pl-0 [&_th:last-child]:pr-0"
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
