import { Fragment } from "react";

import { EmptyState } from "@/components/empty-state";
import { ErrorBanner } from "@/components/error-banner";
import { ExportCsvButton } from "@/components/export-csv-button";
import { Figure } from "@/components/figure";
import { Section } from "@/components/section";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { ladderLabel } from "@/lib/analysisFormat";
import { NETWORK_PROFILE_CSV_IDS, NETWORK_PROFILE_SHORT } from "@/lib/benchmark/types";
import {
  HEIGHTS,
  LADDERS,
  PROFILES,
  type ResultsReport,
  type FirstSegment,
  type LadderFigures,
  type PerProtocol,
  type Rule,
  type ScoreGroup,
  type ScoreMetric,
} from "@/lib/results/report";
import { fixed, mbps, multiple, pair, percent, signed, small } from "@/lib/results/format";

import { LadderDeliveryFigure } from "./ladder-delivery-figure";
import { Delta, VideoLink } from "./results-cells";
import { SavingsChart, SiTiPlaneChart, SteadyStateChart, TuningByCrfChart } from "./results-charts";

export const RESULT_SECTIONS = [
  { id: "summary", title: "Summary" },
  { id: "content", title: "Content characteristics" },
  { id: "ladders", title: "Ladder design and comparison" },
  { id: "tuning", title: "Codec tuning for animation" },
  { id: "overhead", title: "Computational overhead" },
  { id: "playback", title: "Protocols and ABR" },
  { id: "variable", title: "Variable network" },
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
  if (report.videos.length === 0) {
    return <EmptyState title="No videos yet">Upload a video to see results here.</EmptyState>;
  }

  const failedToLoad = report.videos.filter((video) => video.errors.length > 0);

  return (
    <div className="space-y-2">
      {failedToLoad.length > 0 && (
        <ErrorBanner
          title="Some data could not be loaded"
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

const SCORE_GROUP_LABELS: Record<ScoreGroup, string> = {
  equalQuality: "Bitrate at equal quality",
  topRung: "Top rung, as packaged",
  fourG: "4G, throughput rule, steady state",
  threeG: "3G, throughput rule, whole session",
  variable: "Variable network, hybrid rule",
  cost: "Processing cost",
};

const SCORE_METRICS: Record<
  ScoreMetric,
  { label: string; format: (value: number | null) => string }
> = {
  bdRate: { label: "BD-rate against static (%)", format: (value) => signed(value) },
  bitrate: { label: "Bitrate (Mb/s)", format: mbps },
  vmaf: { label: "VMAF", format: (value) => fixed(value) },
  cambi: { label: "CAMBI", format: (value) => fixed(value) },
  stall: { label: "Stalled (s)", format: (value) => fixed(value, 1) },
  cost: { label: "Multiple of the static encode and package", format: multiple },
};

function SummarySection({ report }: { report: ResultsReport }) {
  return (
    <Section
      id="summary"
      title="Summary"
      description="Each video's three ladders side by side: what they cost at equal quality, what their top rung measures, what viewers receive on constrained and variable networks, and what they take to produce. Every value is absolute, and each row says which direction is better."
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
                      {ladderLabel(ladder)}
                    </DataHead>
                  ))}
                </tr>
              }
            >
              {card.rows.map((row, index) => (
                <Fragment key={`${row.group}-${row.metric}`}>
                  {row.group !== card.rows[index - 1]?.group && (
                    <tr>
                      <th
                        colSpan={LADDERS.length + 1}
                        scope="colgroup"
                        className="pt-3 pb-1 text-left text-xs font-medium"
                      >
                        {SCORE_GROUP_LABELS[row.group]}
                      </th>
                    </tr>
                  )}
                  <DataRow>
                    <DataCell mono={false} className="text-xs">
                      {SCORE_METRICS[row.metric].label}
                      <span className="block text-[11px] leading-3 text-muted-foreground">
                        {row.better === "higher" ? "higher is better" : "lower is better"}
                      </span>
                    </DataCell>
                    {LADDERS.map((ladder) => (
                      <DataCell key={ladder} numeric>
                        {SCORE_METRICS[row.metric].format(row.values[ladder])}
                      </DataCell>
                    ))}
                  </DataRow>
                </Fragment>
              ))}
            </DataTable>
          </Figure>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Top rungs are measured on the packaged rung; the 4G and 3G bitrates are time-weighted over
        the whole session, the steady-state VMAF leaves out the first 6 s segment. Content-adaptive
        cost is its own grid, derivation, encode and package; animation-optimised is the production
        path. Both protocols and all repetitions averaged. A dash means not measured.
      </p>
    </Section>
  );
}

function ContentSection({ report }: { report: ResultsReport }) {
  return (
    <Section id="content" title="Content characteristics">
      <Figure
        title="Content of the test videos"
        description="How demanding each source is to encode: SI is the detail within a frame, TI how much changes from one frame to the next, each with its spread over the video. Duplicate frames is the share of frames that repeat the previous one, and source CAMBI the banding already in the source. Lower SI and TI make a video cheaper to encode."
        note="Measured on each source before encoding. SD is over every frame of the video."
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
              <DataHead>Video</DataHead>
              <DataHead numeric>Mean SI</DataHead>
              <DataHead numeric>SI SD</DataHead>
              <DataHead numeric>Mean TI</DataHead>
              <DataHead numeric>TI SD</DataHead>
              <DataHead numeric>Duplicate frames</DataHead>
              <DataHead numeric>Source CAMBI</DataHead>
            </tr>
          }
        >
          {report.content.map((row) => (
            <DataRow key={row.routeId}>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              <DataCell numeric>{fixed(row.siMean)}</DataCell>
              <DataCell numeric>{fixed(row.siStdDev)}</DataCell>
              <DataCell numeric>{fixed(row.tiMean)}</DataCell>
              <DataCell numeric>{fixed(row.tiStdDev)}</DataCell>
              <DataCell numeric>{percent(row.duplicateFrameShare)}</DataCell>
              <DataCell numeric>{small(row.sourceCambi)}</DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>

      <Figure
        title="Videos in the SI–TI plane"
        description="Each video placed by its mean SI and TI. The shaded corner is where ITU-T P.910 places live action, the content generic ladders are designed for."
        note="Shaded: the region ITU-T P.910 gives for live action (SI above 80, TI above 20)."
      >
        <SiTiPlaneChart rows={report.content} />
      </Figure>

      <Figure
        title="Source file over progressive download"
        description="The untouched source file downloaded progressively, at one quality with no ladder: time to the first frame and the share of the session spent buffering, on each network. The reference the adaptive ladders are compared with."
        note="Startup (ms) / buffering ratio, mean over the repetitions."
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
              <DataHead>Video</DataHead>
              {PROFILES.map((profile) => (
                <DataHead key={profile} numeric>
                  {NETWORK_PROFILE_SHORT[profile]}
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
                      ? pair(`${fixed(cell.startupMs, 0)} ms`, percent(cell.bufferingRatio))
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
  return (
    <Section id="ladders" title="Ladder design and comparison">
      <Figure
        title="Derived ladders against the static ladder"
        description="How much each derived ladder saves against the static one. BD-rate is the average bitrate difference at equal quality over the range both ladders cover; the VMAF ≥ 60 column limits that to the qualities viewers are normally served. BD-VMAF is the average quality difference at equal bitrate."
        note="Rungs: static / content-adaptive / animation-optimised. Each figure is the derived ladder against static. BD-rate: negative is better, a saving at equal quality. BD-VMAF: positive is better, more quality at equal bitrate. Green favours the derived ladder, red the static one. Akima interpolation, PCHIP where Akima is not monotone."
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
                <DataHead rowSpan={2}>Video</DataHead>
                <DataHead rowSpan={2} numeric>
                  Rungs
                </DataHead>
                <DataHead colSpan={3} className="border-b text-center">
                  {ladderLabel("dynamic")} − static
                </DataHead>
                <DataHead colSpan={3} className="border-b text-center">
                  {ladderLabel("animation")} − static
                </DataHead>
              </tr>
              <tr className="border-b border-foreground/20">
                {["dynamic", "animation"].flatMap((ladder) => [
                  <DataHead key={`${ladder}-full`} numeric className="whitespace-normal">
                    BD-rate (%), negative is better
                  </DataHead>,
                  <DataHead key={`${ladder}-60`} numeric className="whitespace-normal">
                    BD-rate, VMAF ≥ 60, negative is better
                  </DataHead>,
                  <DataHead key={`${ladder}-vmaf`} numeric className="whitespace-normal">
                    BD-VMAF, positive is better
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
        title="Bitrate saving of the derived ladders against temporal complexity"
        description="Each derived ladder's bitrate saving plotted against the video's mean TI, to show how the saving relates to the amount of motion."
        note="Saving is the full-range BD-rate against static with the sign flipped: positive is better."
      >
        <SavingsChart points={report.savings} />
      </Figure>
    </Section>
  );
}

function TuningSection({ report }: { report: ResultsReport }) {
  return (
    <Section id="tuning" title="Codec tuning for animation">
      <Figure
        title="Effect of -tune animation over paired encode-grid samples"
        description="What x264's -tune animation changes when nothing else does: pairs of encodes at the same resolution and CRF, default against tuned. ΔVMAF and ΔCAMBI are the average differences in quality and banding; BD-rate compares the two settings' rate–quality curves."
        note="n is the number of pairs at the same resolution and CRF; ΔVMAF (mean over frames) and ΔCAMBI are means over them. Green favours tuning, red the default setting. BD-rate is tuned against default, fitted per resolution over both grids' curves (Akima); the mean is over resolutions."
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
                <DataHead rowSpan={2}>Video</DataHead>
                <DataHead rowSpan={2} numeric>
                  n
                </DataHead>
                <DataHead rowSpan={2} numeric className="whitespace-normal">
                  ΔVMAF, tuned − default, higher is better
                </DataHead>
                <DataHead rowSpan={2} numeric className="whitespace-normal">
                  ΔCAMBI, tuned − default, lower is better
                </DataHead>
                <DataHead colSpan={HEIGHTS.length + 1} className="border-b text-center">
                  BD-rate (%), tuned against default, negative is better
                </DataHead>
              </tr>
              <tr className="border-b border-foreground/20">
                {HEIGHTS.map((height) => (
                  <DataHead key={height} numeric>
                    {height}p
                  </DataHead>
                ))}
                <DataHead numeric>Mean</DataHead>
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
          title="Change in VMAF from tuning against CRF"
          description="The quality change from tuning at each CRF, averaged over the resolutions. Above zero, the tuned encode scores higher."
          note="Tuned − default, higher is better. Mean over the resolutions, at the CRFs where both grids encoded every resolution."
        >
          <TuningByCrfChart series={report.tuningByCrf} metric="vmafDelta" />
        </Figure>
        <Figure
          title="Change in CAMBI from tuning against CRF"
          description="The banding change from tuning at each CRF, averaged over the resolutions. Above zero, the tuned encode bands more."
          note="Tuned − default, lower is better: positive means more banding with tuning."
        >
          <TuningByCrfChart series={report.tuningByCrf} metric="cambiDelta" />
        </Figure>
      </div>
    </Section>
  );
}

function OverheadSection({ report }: { report: ResultsReport }) {
  return (
    <Section id="overhead" title="Computational overhead">
      <Figure
        title="Relative cost of the processing phases"
        description="Processing time of each phase as a multiple of encoding and packaging the static ladder. The production path is what a service would run to ship the animation-optimised ladder; analysis done only for these measurements is left out."
        note="Multiples of encoding and packaging the static ladder of the same video. The production path is both grids, the derivation, and encoding plus packaging the animation-optimised ladder."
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
              <DataHead>Video</DataHead>
              <DataHead numeric>Grid samples (default / tuned)</DataHead>
              <DataHead numeric>Default grid</DataHead>
              <DataHead numeric>Tuned grid</DataHead>
              <DataHead numeric>Ladder encode and package</DataHead>
              <DataHead numeric>Production path</DataHead>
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
              <DataCell numeric>{multiple(row.defaultGrid)}</DataCell>
              <DataCell numeric>{multiple(row.tunedGrid)}</DataCell>
              <DataCell numeric>{multiple(row.ladderEncode)}</DataCell>
              <DataCell numeric className="font-semibold">
                {multiple(row.productionPath)}
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    </Section>
  );
}

const RULES: Rule[] = ["throughput", "hybrid", "buffer"];

function firstSegmentText(segment: FirstSegment | null): string {
  return segment
    ? pair(segment.heights.map((height) => `${height}p`).join(", "), fixed(segment.vmaf))
    : "—";
}

function PlaybackSection({ report }: { report: ResultsReport }) {
  return (
    <Section
      id="playback"
      title="Protocols and ABR"
      description={`${report.runs.total} playback runs over all videos${report.runs.failed > 0 ? `; ${report.runs.failed} did not start and are left out of the means` : ""}.`}
    >
      <Figure
        title="Delivered quality, HLS against DASH"
        description="Whether the protocol changes the quality delivered when ladder, rule and network are the same: HLS minus DASH for the throughput and hybrid rules on each network. Values near zero mean both protocols play the ladder alike."
        note="HLS − DASH in points of time-weighted harmonic VMAF over the session, as throughput / hybrid rule. Positive means higher quality over HLS."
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
                <DataHead rowSpan={2}>Video</DataHead>
                <DataHead rowSpan={2}>Ladder</DataHead>
                <DataHead colSpan={PROFILES.length} className="border-b text-center">
                  HLS − DASH (throughput / hybrid), positive favours HLS
                </DataHead>
              </tr>
              <tr className="border-b border-foreground/20">
                {PROFILES.map((profile) => (
                  <DataHead key={profile} numeric>
                    {NETWORK_PROFILE_SHORT[profile]}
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
                {ladderLabel(row.ladder)}
              </DataCell>
              {PROFILES.map((profile) => (
                <DataCell key={profile} numeric>
                  {pair(
                    signed(row.byProfile[profile].throughput),
                    signed(row.byProfile[profile].hybrid),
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
        title="First segment by ladder"
        description="The rung each ladder starts on, with its measured quality, on 4G with the throughput rule. This first segment is what separates the whole-session figures from the steady-state ones."
        note="Height / measured harmonic VMAF of the rung, both protocols averaged; two heights mean the protocols or repetitions opened on different rungs. Players start from the default 2 Mb/s estimate and a rung must declare at most 90 % of it, so a ladder whose low rungs have high peaks starts its first segment lower. That is why whole-session and steady-state differences can disagree, as on Gurren Lagann."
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
              <DataHead>Video</DataHead>
              {LADDERS.map((ladder) => (
                <DataHead key={ladder} numeric>
                  {ladderLabel(ladder)}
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
                  {firstSegmentText(row.ladders[ladder])}
                </DataCell>
              ))}
            </DataRow>
          ))}
        </DataTable>
      </Figure>

      <Figure
        title="Derived ladders against static, whole session and steady state"
        description="Each derived ladder minus static on 4G with the throughput rule, per video. A difference between a ladder's two bars comes from the first segment, which the player often fetches at a lower rung."
        note="Derived ladder − static in points of time-weighted harmonic VMAF, higher is better. Throughput rule, 4G profile. Steady state leaves out the first 6 s segment."
      >
        <SteadyStateChart points={report.steadyState} />
      </Figure>
    </Section>
  );
}

const VARIABLE_RULES: Array<{ rule: Rule; label: string }> = [
  { rule: "hybrid", label: "Hybrid rule" },
  { rule: "throughput", label: "Throughput rule" },
  { rule: "buffer", label: "Buffer rule" },
];

function VariableSection({ report }: { report: ResultsReport }) {
  return (
    <Section id="variable" title="Variable network">
      <Figure
        title="Hybrid against throughput and buffer over 4G, 3G and back to 4G"
        description="Each ladder on a connection that drops from 4G to 3G and recovers, under the optimised hybrid rule and the two rules it is built from. Hybrid follows the throughput estimate while the buffer is short and hands over to the buffer rule once it is healthy, so each rule decides where it is strong. It also reads the real size and quality of every segment."
        note="Values as HLS / DASH, mean over the repetitions. Target buffer 8 s; hybrid hands over to the buffer rule once the buffer is half full and takes control back below a quarter. Buffering and stalled time: lower is better. VMAF is time-weighted harmonic over the session: higher is better."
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
                <DataHead rowSpan={2}>Video</DataHead>
                <DataHead rowSpan={2}>Ladder</DataHead>
                {VARIABLE_RULES.map(({ rule, label }) => (
                  <DataHead key={rule} colSpan={3} className="border-b text-center">
                    {label}
                  </DataHead>
                ))}
              </tr>
              <tr className="border-b border-foreground/20">
                {VARIABLE_RULES.flatMap(({ rule }) => [
                  <DataHead key={`${rule}-buffering`} numeric>
                    Buffering (%)
                  </DataHead>,
                  <DataHead key={`${rule}-stall`} numeric>
                    Stalled (s)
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
                {ladderLabel(row.ladder)}
              </DataCell>
              {VARIABLE_RULES.flatMap(({ rule }) => [
                <DataCell key={`${rule}-buffering`} numeric>
                  {perProtocol(row[rule].bufferingPercent, (value) => fixed(value, 1))}
                </DataCell>,
                <DataCell key={`${rule}-stall`} numeric>
                  {perProtocol(row[rule].stallSec, (value) => fixed(value, 1))}
                </DataCell>,
                <DataCell key={`${rule}-vmaf`} numeric>
                  {perProtocol(row[rule].vmaf, (value) => fixed(value))}
                </DataCell>,
              ])}
            </DataRow>
          ))}
        </DataTable>
      </Figure>
    </Section>
  );
}
