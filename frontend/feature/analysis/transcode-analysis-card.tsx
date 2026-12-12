"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type {
  AnalysisSectionStatus,
  AnalysisTarget,
  AnalysisTreeNode,
  SitiSeriesData,
} from "@/lib/videoAnalysisApi";
import { AnalysisTree } from "@/feature/analysis/analysis-tree";
import { ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useLabels } from "@/hooks/useFormat";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// The charts sit inside runs that start collapsed, so the chart code (and Recharts with it) loads
// when a run is first opened rather than with the Raw data tab.
const SitiChart = dynamic(() => import("@/feature/analysis/siti-chart").then((m) => m.SitiChart), {
  loading: () => <Skeleton className="h-65 w-full" />,
});

interface TranscodeAnalysisCardProps {
  target: AnalysisTarget;
  transcodeNumber: number;
  /** Progressive source MP4 — used as a scene-time reference for SI/TI scrubbing. */
  videoSrc?: string;
  /** The rung `videoSrc` plays, for its label. */
  previewRung?: string;
}

function sectionStatusBadge(status?: AnalysisSectionStatus) {
  return status ? <StatusBadge status={status} /> : null;
}

function labelHeight(label: string) {
  const match = label.match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function sortRenditionLabels(labels: string[]) {
  return labels.toSorted((a, b) => labelHeight(b) - labelHeight(a));
}

function FormatSitiCharts({
  formatLabel,
  sitiByRendition,
  videoSrc,
  previewRung = "360p",
}: {
  formatLabel: string;
  sitiByRendition: Record<string, SitiSeriesData>;
  videoSrc?: string;
  /** The rung `videoSrc` plays, for its label. */
  previewRung?: string;
}) {
  const t = useTranslations("TranscodeCard");
  const common = useTranslations("Common");
  const labels = useMemo(
    () => sortRenditionLabels(Object.keys(sitiByRendition)),
    [sitiByRendition],
  );

  const [selected, setSelected] = useState(labels[0] ?? "");
  const series = selected ? sitiByRendition[selected] : undefined;

  if (labels.length === 0) {
    return null;
  }

  const active = labels.includes(selected) ? selected : labels[0];
  const activeSeries = sitiByRendition[active] ?? series;

  return (
    <div className="mt-3 space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="text-sm font-medium">{t("sitiByRung", { format: formatLabel })}</h4>
        <Select value={active} onValueChange={setSelected}>
          <SelectTrigger className="w-35">
            <SelectValue placeholder={common("rendition")} />
          </SelectTrigger>
          <SelectContent>
            {labels.map((label) => (
              <SelectItem key={label} value={label}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {activeSeries && (
        <SitiChart
          data={activeSeries}
          title={t("sitiTitle", { format: formatLabel, rung: active })}
          note={t("sitiNote", { rung: active })}
          videoSrc={videoSrc}
          videoLabel={t("sceneReference", { rung: previewRung })}
        />
      )}
    </div>
  );
}

function FormatBox({
  section,
  sitiByRendition,
  videoSrc,
  previewRung = "360p",
}: {
  section: AnalysisTreeNode;
  sitiByRendition?: Record<string, SitiSeriesData>;
  videoSrc?: string;
  /** The rung `videoSrc` plays, for its label. */
  previewRung?: string;
}) {
  const t = useTranslations("TranscodeCard");
  const hasTree = (section.children?.length ?? 0) > 0;
  const hasSiti = !!sitiByRendition && Object.keys(sitiByRendition).length > 0;

  return (
    <div className="rounded-sm border">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h4 className="text-sm font-medium">{section.label}</h4>
        {sectionStatusBadge(section.meta?.status)}
      </div>
      <div className="px-3 py-2">
        {section.meta?.error && (
          <p className="mb-2 text-sm text-muted-foreground">{section.meta.error}</p>
        )}
        {hasTree ? (
          <AnalysisTree nodes={section.children!} />
        ) : (
          !section.meta?.error && <p className="text-sm text-muted-foreground">{t("notProbed")}</p>
        )}
        {hasSiti && (
          <FormatSitiCharts
            formatLabel={section.label}
            sitiByRendition={sitiByRendition}
            videoSrc={videoSrc}
            previewRung={previewRung}
          />
        )}
      </div>
    </div>
  );
}

export function TranscodeAnalysisCard({
  target,
  transcodeNumber,
  videoSrc,
  previewRung = "360p",
}: TranscodeAnalysisCardProps) {
  const t = useTranslations("TranscodeCard");
  const common = useTranslations("Common");
  const ladderNames = useLabels();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const isActive = target.label.includes("(active)");
  const hls = target.tree.children.find((child) => child.id === "hls");
  const dash = target.tree.children.find((child) => child.id === "dash");

  // The backend's label is "<profile name> · <UTC time>". The ladder already has its name in the
  // app's words, so only the time is kept, in the page's language and the viewer's time zone.
  const stamp = /(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})Z?/.exec(target.label);
  const createdLabel = stamp
    ? new Intl.DateTimeFormat(locale === "cs" ? "cs-CZ" : "en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(`${stamp[1]}T${stamp[2]}Z`))
    : target.label
        .replace(/^Transcode ·\s*/i, "")
        .replace(/^Attempt ·\s*/i, "")
        .replace(/\s*\(active\)\s*$/i, "");

  const sitiByFormat = target.series.sitiByFormat;
  const boxes = [
    { section: hls, siti: sitiByFormat?.hls },
    { section: dash, siti: sitiByFormat?.dash },
  ].filter(
    (box): box is { section: AnalysisTreeNode; siti: typeof box.siti } => box.section != null,
  );

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-sm border">
      <CollapsibleTrigger className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40">
        <span className="flex items-center gap-2 font-medium">
          <ChevronRight
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          {target.ladderKind
            ? ladderNames.ladderLong(target.ladderKind)
            : t("run", { number: transcodeNumber })}
          {isActive ? ` ${common("active")}` : ""}
          <span className="text-sm font-normal text-muted-foreground">{createdLabel}</span>
        </span>
        <StatusBadge status={target.status} />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 border-t px-4 py-4">
        {boxes.length > 0 ? (
          boxes.map(({ section, siti }) => (
            <FormatBox
              key={section.id}
              section={section}
              sitiByRendition={siti}
              videoSrc={videoSrc}
              previewRung={previewRung}
            />
          ))
        ) : (
          <p className="text-sm text-muted-foreground">{t("noProbe")}</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
