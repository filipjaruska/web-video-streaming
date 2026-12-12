"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { RICH } from "@/components/rich-text";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { ContentCharacteristicsCard } from "@/feature/analysis/content-characteristics-card";
import { useFormat, useLabels } from "@/hooks/useFormat";
import { useVideoAnalysis } from "@/hooks/useVideoAnalysis";
import { useVideoTranscodes } from "@/hooks/useVideoTranscodes";
import { Link } from "@/i18n/navigation";
import { ladderColor } from "@/lib/analysisFormat";
import {
  collectVmafEntries,
  pickSourceTarget,
  pickStaticTranscode,
  pickTranscodeTargets,
} from "@/lib/analysisTargets";
import type { AnalysisTarget, DerivedLadderDocument } from "@/lib/videoAnalysisApi";

const LADDERS = ["static", "dynamic", "animation"] as const;

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="animate-rise space-y-3 border-t pt-5">
      <h2 className="text-sm font-medium">{title}</h2>
      {children}
    </section>
  );
}

/** Top-rung harmonic VMAF of a packaged ladder, once its rungs are scored. */
function topRungVmaf(target: AnalysisTarget | undefined): number | null {
  const entries = collectVmafEntries(target?.series.vmafByFormat).filter(
    (entry) => entry.format === "hls",
  );
  const top = entries.toSorted(
    (a, b) => (b.data.summary.bitrateBps ?? 0) - (a.data.summary.bitrateBps ?? 0),
  )[0];
  return top?.data.summary.harmonicMean ?? null;
}

function spanOf(rates: number[]) {
  return rates.length === 0
    ? null
    : { count: rates.length, low: Math.min(...rates), high: Math.max(...rates) };
}

/** The rates a derived ladder spans, or null before it is derived. */
function rungSpan(ladder: DerivedLadderDocument | undefined) {
  return spanOf(ladder?.variants.map((variant) => variant.bitrateBps) ?? []);
}

/** The rates the packaged rungs measure at, or null before they are scored. */
function packagedSpan(target: AnalysisTarget | undefined) {
  return spanOf(
    collectVmafEntries(target?.series.vmafByFormat)
      .filter((entry) => entry.format === "hls")
      .flatMap((entry) => (entry.data.summary.bitrateBps ? [entry.data.summary.bitrateBps] : [])),
  );
}

/**
 * What processing has produced so far, in the order the pipeline produces it. Each block appears
 * once its data exists, so the page fills in while the video is still being processed.
 */
export function PreliminaryResults({
  routeId,
  processing,
  thumbnailUrl,
}: {
  routeId: string;
  processing: boolean;
  thumbnailUrl: string | null;
}) {
  const t = useTranslations("Preliminary");
  const common = useTranslations("Common");
  const fmt = useFormat();
  const labels = useLabels();
  const { data } = useVideoAnalysis(routeId, { poll: processing });
  const { transcodes } = useVideoTranscodes(routeId, { poll: processing });

  const targets = data?.targets ?? [];
  const source = pickSourceTarget(targets);
  const staticRun = pickStaticTranscode(targets);
  const series = staticRun?.series;
  const packaged = pickTranscodeTargets(targets);
  const hasContent = !!source?.series.siti?.si.length;
  const anyLadder = transcodes.length > 0;
  const derived = { dynamic: series?.derivedLadder, animation: series?.animationLadder };
  const tuning = series?.tuningComparison;
  const comparison = series?.ladderComparison;
  const watchable = transcodes.some((item) => item.status === "succeeded");

  if (!thumbnailUrl && !hasContent && !anyLadder) {
    return <p className="text-sm text-muted-foreground">{t("waiting")}</p>;
  }

  return (
    <div className="space-y-6">
      {(thumbnailUrl || watchable) && (
        <div className="flex flex-wrap items-end gap-4 animate-rise">
          {thumbnailUrl && (
            <img
              src={thumbnailUrl}
              alt=""
              className="aspect-video w-56 rounded-sm border object-cover"
            />
          )}
          {watchable && (
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link href={`/${routeId}`}>{t("watchNow")}</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href={`/${routeId}/results`}>{t("allResults")}</Link>
              </Button>
            </div>
          )}
        </div>
      )}

      {hasContent && (
        <Block title={common("content")}>
          <ContentCharacteristicsCard
            series={source?.series}
            durationSec={source?.series.siti?.timeSec?.at(-1) ?? null}
          />
        </Block>
      )}

      {anyLadder && (
        <Block title={common("ladders")}>
          <DataTable
            head={
              <tr className="border-b border-foreground/20">
                <DataHead>{common("ladder")}</DataHead>
                <DataHead>{t("state")}</DataHead>
                <DataHead>{common("rungs")}</DataHead>
                <DataHead numeric>{t("topRungVmaf")}</DataHead>
              </tr>
            }
          >
            {LADDERS.map((kind) => {
              const run = transcodes.find((item) => item.ladderKind === kind);
              const target = packaged.find((item) => item.ladderKind === kind);
              const vmaf = topRungVmaf(target);
              // Measured off the packaged rungs once they are scored, so all three ladders read
              // alike. Before that a derived ladder shows its planned rates; the static one,
              // a fixed table, has none to show.
              const span =
                packagedSpan(target) ?? (kind === "static" ? null : rungSpan(derived[kind]));
              return (
                <DataRow key={kind}>
                  <DataCell mono={false} className="whitespace-nowrap">
                    <span
                      aria-hidden
                      className="mr-2 inline-block size-2 rounded-full"
                      style={{ backgroundColor: ladderColor(kind) }}
                    />
                    {labels.ladder(kind)}
                  </DataCell>
                  <DataCell mono={false}>
                    <StatusBadge status={run?.status ?? "pending"} />
                  </DataCell>
                  <DataCell mono={false} className="text-muted-foreground">
                    {span
                      ? t("rungSpan", {
                          count: span.count,
                          low: fmt.bitrate(span.low),
                          high: fmt.bitrate(span.high),
                        })
                      : kind === "static"
                        ? t("fixedTable")
                        : t("notDerived")}
                  </DataCell>
                  <DataCell numeric last>
                    {vmaf != null ? fmt.toFixed(vmaf, 2) : "—"}
                  </DataCell>
                </DataRow>
              );
            })}
          </DataTable>
        </Block>
      )}

      {tuning && !tuning.error && (
        <Block title={t("tuning")}>
          <p className="text-sm">
            {t.rich("tuningSummary", {
              vmaf: fmt.table.signed(tuning.meanVmafDelta, 3),
              bdRate: fmt.table.signed(tuning.bdRatePercent),
              tune: tuning.tune ?? "",
              pairs: tuning.pairs.length,
              ...RICH,
            })}
          </p>
        </Block>
      )}

      {comparison && comparison.ladders.length > 0 && (
        <Block title={t("againstStatic")}>
          <DataTable
            head={
              <tr className="border-b border-foreground/20">
                <DataHead>{common("ladder")}</DataHead>
                <DataHead numeric>BD-rate (%)</DataHead>
                <DataHead numeric>BD-VMAF</DataHead>
              </tr>
            }
          >
            {comparison.ladders.map((entry) => (
              <DataRow key={entry.ladderKind}>
                <DataCell mono={false}>{labels.ladder(entry.ladderKind)}</DataCell>
                <DataCell numeric>
                  {entry.error ? "—" : fmt.table.signed(entry.bdRatePercent)}
                </DataCell>
                <DataCell numeric last>
                  {entry.error ? "—" : fmt.table.signed(entry.bdVmaf)}
                </DataCell>
              </DataRow>
            ))}
          </DataTable>
        </Block>
      )}
    </div>
  );
}
