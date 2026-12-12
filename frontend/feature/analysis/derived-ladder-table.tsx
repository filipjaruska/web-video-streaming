"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import type {
  DerivedLadderDocument,
  DerivedLadderVariant,
  LadderComparisonPoint,
  LadderSensitivityEntry,
} from "@/lib/videoAnalysisApi";
import { formatResolution } from "@/lib/analysisFormat";
import { ExportCsvButton } from "@/components/export-csv-button";
import { Figure } from "@/components/figure";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { Hint } from "@/components/ui/tooltip";
import { useFormat } from "@/hooks/useFormat";
import { slugFilename } from "@/lib/csvExport";
import type { Format } from "@/lib/localeFormat";
import { cn } from "@/lib/utils";

/**
 * Reads `"1080p>720p"` into its two rung labels: the resolution winning above the crossover,
 * then the one below it.
 */
function splitCrossoverKey(key: string): [string, string] {
  const [from, to] = key.split(">");
  return [from ?? key, to ?? ""];
}

type RungFlag = {
  label: string;
  title: string;
  variant: "outline" | "secondary" | "destructive";
};

type T = ReturnType<typeof useTranslations<"DerivedLadder">>;

/**
 * The bound a rung was clamped to, when its λ point fell outside its admissible interval. A rung at
 * its λ point gets no tag.
 */
function placementFlag(variant: DerivedLadderVariant, t: T, fmt: Format): RungFlag | null {
  const values = {
    lambdaPoint: fmt.bitrate(variant.lambdaPointBps),
    low: fmt.bitrate(variant.intervalLowBps),
    high: fmt.bitrate(variant.intervalHighBps),
  };
  switch (variant.placement) {
    case "window":
    case "cap":
    case "spacing":
    case "gap":
      return {
        label: t(`tag.${variant.placement}`),
        title: t(`tagHint.${variant.placement}`, values),
        variant: "outline",
      };
    case "floor":
    case "top":
    case "target":
    case "cambi":
      return {
        label: t(`tag.${variant.placement}`),
        title: t(`tagHint.${variant.placement}`, values),
        variant: "secondary",
      };
    default:
      return null;
  }
}

/** Why a rung sits where it does, as short tags. */
function rungFlags(variant: DerivedLadderVariant, t: T, fmt: Format): RungFlag[] {
  const flags: RungFlag[] = [];

  if (variant.setting) {
    const tuned = variant.setting === "tuned";
    flags.push({
      label: tuned ? t("tag.tuned") : t("tag.default"),
      title: tuned ? t("tagHint.tuned") : t("tagHint.default"),
      variant: "secondary",
    });
  }

  const placement = placementFlag(variant, t, fmt);
  if (placement) {
    flags.push(placement);
  }

  if (variant.atGridBoundary) {
    flags.push({
      label: t("tag.gridEdge"),
      title: t("tagHint.gridEdge"),
      variant: "secondary",
    });
  }

  if (variant.cambiLimit === "cambi-unmet") {
    flags.push({
      label: t("tag.cambiUnmet"),
      title: t("tagHint.cambiUnmet"),
      variant: "destructive",
    });
  }

  if (variant.interpolatedBetweenCrf) {
    const [lower, upper] = variant.interpolatedBetweenCrf;
    flags.push({
      label: t("tag.interpolated"),
      title: t("tagHint.interpolated", { lower, upper }),
      variant: "outline",
    });
  }

  if (variant.fallback) {
    flags.push({
      label: t("tag.fallback"),
      title: t("tagHint.fallback"),
      variant: "destructive",
    });
  }

  if (variant.onEnvelope === false) {
    flags.push({
      label: t("tag.offEnvelope"),
      title: t("tagHint.offEnvelope", { deficit: fmt.number(variant.hullDeficit) }),
      variant: "destructive",
    });
  }

  return flags;
}

/**
 * A setting of the derivation, such as the base slope or the quality band, written as it is set:
 * 4 and 88, not 4.00 and 88.00, which would suggest a measured value.
 */
function setting(value: number | null | undefined, fmt: Format): string {
  return value == null
    ? "—"
    : value.toLocaleString(fmt.locale === "cs" ? "cs-CZ" : "en-US", {
        maximumFractionDigits: 2,
        useGrouping: false,
      });
}

/** Which top-rung bound, if any, moved λ off its base slope. */
function describeLambdaRule(ladder: DerivedLadderDocument, t: T, fmt: Format): string | null {
  if (!ladder.lambdaRule || ladder.lambdaBase == null) {
    return null;
  }

  const values = {
    base: setting(ladder.lambdaBase, fmt),
    floor: setting(ladder.topRungFloor, fmt),
    ceiling: setting(ladder.topRungCeiling, fmt),
  };

  switch (ladder.lambdaRule) {
    case "ceiling":
    case "floor":
    case "reachable":
      return t(`lambdaRule.${ladder.lambdaRule}`, values);
    default:
      return t("lambdaRule.base", values);
  }
}
/**
 * One derived ladder's operating points. Renders nothing when that ladder was not produced.
 *
 * Alongside each rung: the hull slope, why the rung sits where it does (the bound of its interval it
 * was clamped to, the grid's edge, a fallback), the resolution crossovers, and what the derivation dropped or
 * flagged. All of it is computed by the pipeline; the crossover is the whole reason a rung sits
 * where it does, and the flags are what separate a content-driven rung from a grid artefact.
 */
export function DerivedLadderTable({
  ladder,
  title,
  achieved,
  sensitivity,
}: {
  ladder?: DerivedLadderDocument | null;
  title: string;
  /** The packaged rungs as measured, matched to the derived ones by label. */
  achieved?: LadderComparisonPoint[];
  /** The same ladder re-derived under other CAMBI weights; animation-optimised ladder only. */
  sensitivity?: LadderSensitivityEntry[] | null;
}) {
  const t = useTranslations("DerivedLadder");
  const common = useTranslations("Common");
  const fmt = useFormat();
  const exportRows = React.useMemo(
    () =>
      (ladder?.variants ?? []).map((variant) => [
        variant.label,
        variant.resolution,
        variant.bitrate,
        variant.bitrateBps,
        variant.crf ?? "",
        variant.interpolatedBetweenCrf?.join("-") ?? "",
        variant.predictedVmaf ?? "",
        variant.predictedVmafHarmonic ?? "",
        variant.predictedVmafMin ?? "",
        variant.predictedCambi ?? "",
        variant.setting ?? "",
        variant.cambiLimit ?? "",
        variant.hullSlope ?? "",
        variant.onEnvelope ?? "",
        variant.hullDeficit ?? "",
        variant.placement ?? "",
        variant.lambdaPointBps ?? "",
        variant.intervalLowBps ?? "",
        variant.intervalHighBps ?? "",
        variant.atGridBoundary ?? "",
        variant.fallback ?? "",
      ]),
    [ladder],
  );

  if (!ladder || ladder.variants.length === 0) {
    return null;
  }

  const crossovers = ladder.crossovers?.length
    ? ladder.crossovers.map((crossover) => ({
        key: crossover.key,
        bps: crossover.bitrateBps,
        extrapolated: crossover.extrapolated,
      }))
    : Object.entries(ladder.crossoverBps ?? {}).map(([key, bps]) => ({
        key,
        bps,
        extrapolated: false,
      }));

  const dropped = Object.entries(ladder.dropped ?? {});
  const warnings = ladder.warnings ?? [];

  const notes: string[] = [];
  if (ladder.lambda != null) {
    notes.push(t("note.lambda", { lambda: fmt.toFixed(ladder.lambda, 2) }));
    const rule = describeLambdaRule(ladder, t, fmt);
    if (rule) {
      notes.push(rule);
    }
  }
  if (ladder.qualityFloor != null) {
    notes.push(t("note.qualityFloor", { floor: setting(ladder.qualityFloor, fmt) }));
  }
  if (ladder.cambiPenaltyWeight) {
    notes.push(t("note.cambiWeight", { weight: setting(ladder.cambiPenaltyWeight, fmt) }));
  }
  if (ladder.cambiLimit) {
    notes.push(
      t(ladder.cambiLimit === "TopRung" ? "note.cambiLimitTop" : "note.cambiLimit720", {
        limit: setting(ladder.maxPredictedCambi, fmt),
      }),
    );
  }

  const achievedByLabel = new Map((achieved ?? []).map((point) => [point.label, point]));
  const hasAchieved = achievedByLabel.size > 0;

  return (
    <Figure
      title={title}
      note={notes.length > 0 ? notes.join(" ") : undefined}
      actions={
        <ExportCsvButton
          filename={slugFilename(["derived-ladder", ladder.name])}
          headers={[
            "rung",
            "resolution",
            "bitrate",
            "bitrate_bps",
            "crf",
            "interpolated_between_crf",
            "predicted_vmaf",
            "predicted_vmaf_harmonic",
            "predicted_vmaf_min",
            "predicted_cambi",
            "setting",
            "cambi_limit",
            "hull_slope",
            "on_envelope",
            "hull_deficit",
            "placement",
            "lambda_point_bps",
            "interval_low_bps",
            "interval_high_bps",
            "at_grid_boundary",
            "fallback",
          ]}
          rows={exportRows}
        />
      }
    >
      <DataTable
        head={
          <>
            <tr>
              <DataHead rowSpan={2}>{common("rung")}</DataHead>
              <DataHead rowSpan={2}>{common("resolution")}</DataHead>
              <DataHead rowSpan={2} numeric>
                CRF
              </DataHead>
              <DataHead colSpan={3} className="border-b text-center">
                {t("predicted")}
              </DataHead>
              {hasAchieved && (
                <DataHead colSpan={2} className="border-b text-center">
                  {t("achieved")}
                </DataHead>
              )}
              <DataHead rowSpan={2} numeric>
                {t("hullSlope")}
              </DataHead>
              <DataHead rowSpan={2}>{t("placement")}</DataHead>
            </tr>
            <tr className="border-b border-foreground/20">
              <DataHead numeric>{common("bitrate")}</DataHead>
              <DataHead numeric>{common("harmonicVmaf")}</DataHead>
              <DataHead numeric>CAMBI</DataHead>
              {hasAchieved && (
                <>
                  <DataHead numeric>{common("bitrate")}</DataHead>
                  <DataHead numeric>{common("harmonicVmaf")}</DataHead>
                </>
              )}
            </tr>
          </>
        }
      >
        {ladder.variants.map((variant) => {
          const flags = rungFlags(variant, t, fmt);
          const measured = achievedByLabel.get(variant.label);
          return (
            <DataRow key={variant.label}>
              <DataCell>{variant.label}</DataCell>
              <DataCell>{formatResolution(variant.resolution)}</DataCell>
              <DataCell numeric>
                {variant.crf ??
                  (variant.interpolatedBetweenCrf ? variant.interpolatedBetweenCrf.join("–") : "—")}
              </DataCell>
              <DataCell numeric>{fmt.bitrate(variant.bitrateBps)}</DataCell>
              <DataCell numeric>
                {fmt.number(variant.predictedVmafHarmonic ?? variant.predictedVmaf)}
              </DataCell>
              <DataCell numeric>{fmt.number(variant.predictedCambi)}</DataCell>
              {hasAchieved && (
                <>
                  <DataCell numeric>{fmt.bitrate(measured?.bitrateBps)}</DataCell>
                  <DataCell numeric>{fmt.number(measured?.vmafHarmonicMean)}</DataCell>
                </>
              )}
              <DataCell numeric title={t("hullSlopeHint")}>
                {fmt.number(variant.hullSlope)}
              </DataCell>
              <DataCell mono={false} last>
                {flags.length > 0 ? (
                  <span className="flex flex-wrap gap-1">
                    {flags.map((flag) => (
                      <Hint key={flag.label} content={flag.title}>
                        <span
                          tabIndex={0}
                          className={cn(
                            "cursor-help rounded-sm border px-1.5 py-px text-[11px] whitespace-nowrap",
                            flag.variant === "destructive"
                              ? "border-destructive/40 text-destructive"
                              : flag.variant === "secondary"
                                ? "border-transparent bg-muted"
                                : "text-muted-foreground",
                          )}
                        >
                          {flag.label}
                        </span>
                      </Hint>
                    ))}
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t("lambdaPoint")}</span>
                )}
              </DataCell>
            </DataRow>
          );
        })}
      </DataTable>

      {crossovers.length > 0 && (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{t("crossovers")} </span>
          {crossovers.map(({ key, bps, extrapolated }, index) => {
            const [from, to] = splitCrossoverKey(key);
            // The separator stays outside the unbreakable span, so the line can wrap at it.
            return (
              <React.Fragment key={key}>
                {index > 0 && " · "}
                <span className="whitespace-nowrap">
                  {t("crossoverAt", { from, to, rate: fmt.bitrate(bps) })}
                  {extrapolated ? ` ${t("extrapolated")}` : ""}
                </span>
              </React.Fragment>
            );
          })}
          . {t("crossoversNote")}
        </p>
      )}

      {(dropped.length > 0 || warnings.length > 0) && (
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {dropped.map(([label, reason]) => (
            <li key={`dropped-${label}`}>
              <span className="font-medium text-foreground">{t("dropped", { label })}</span>{" "}
              {reason}
            </li>
          ))}
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}

      {sensitivity && sensitivity.length > 0 && (
        <div className="space-y-2 pt-2">
          <h4 className="text-sm font-medium">{t("sensitivityTitle")}</h4>
          <DataTable headers={[t("cambiWeight"), "λ", common("rungs")]}>
            {sensitivity.map((entry) => (
              <DataRow key={entry.weight}>
                <DataCell>
                  {fmt.number(entry.weight)}
                  {entry.weight === ladder.cambiPenaltyWeight ? ` ${t("used")}` : ""}
                </DataCell>
                <DataCell>{fmt.number(entry.lambda)}</DataCell>
                <DataCell last>
                  {entry.error ??
                    entry.variants
                      .map((variant) => `${variant.label} ${fmt.bitrate(variant.bitrateBps)}`)
                      .join(" · ")}
                </DataCell>
              </DataRow>
            ))}
          </DataTable>
          <p className="text-xs text-muted-foreground">{t("sensitivityNote")}</p>
        </div>
      )}
    </Figure>
  );
}
