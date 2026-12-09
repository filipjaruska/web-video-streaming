"use client";

import { memo } from "react";
import { useTranslations } from "next-intl";

import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useLabels } from "@/hooks/useFormat";
import type { BestReason, VideoTranscodeListItem } from "@/lib/videoTranscodesApi";
import type { AbrAlgorithm, StreamingMethod } from "@/types/streaming";
import { SOURCE_RUN_ID, isSourceRun } from "@/types/streaming";

interface StreamingControlsProps {
  bestMode: boolean;
  onBestModeChange: (enabled: boolean) => void;
  streamingMethod: StreamingMethod;
  abrAlgorithm: AbrAlgorithm;
  /** Packaging selection: `SOURCE_RUN_ID` or a transcode GUID. */
  packagingRunId: string | null;
  transcodes: VideoTranscodeListItem[];
  transcodesLoading: boolean;
  onStreamingMethodChange: (method: StreamingMethod) => void;
  onAbrAlgorithmChange: (algorithm: AbrAlgorithm) => void;
  onPackagingRunChange: (packagingRunId: string) => void;
  /** Why Best mode chose this protocol, shown so the decision can be checked. */
  bestReason?: BestReason;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

function StreamingControlsComponent({
  bestMode,
  onBestModeChange,
  streamingMethod,
  abrAlgorithm,
  packagingRunId,
  transcodes,
  transcodesLoading,
  onStreamingMethodChange,
  onAbrAlgorithmChange,
  onPackagingRunChange,
  bestReason,
}: StreamingControlsProps) {
  const t = useTranslations("StreamingControls");
  const common = useTranslations("Common");
  const labels = useLabels();
  const protocolLabel = (method: StreamingMethod) =>
    method === "source" ? t("progressive") : method.toUpperCase();
  const sourceSelected = isSourceRun(packagingRunId);
  const isAdaptive = streamingMethod === "hls" || streamingMethod === "dash";
  const selectedTranscode =
    !sourceSelected && packagingRunId
      ? (transcodes.find((item) => item.id === packagingRunId) ?? null)
      : null;
  const succeeded = transcodes.filter((item) => item.status === "succeeded");

  const hlsDisabled = Boolean(selectedTranscode && !selectedTranscode.hasHls);
  const dashDisabled = Boolean(selectedTranscode && !selectedTranscode.hasDash);

  return (
    <section className="space-y-4 rounded-md border p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label htmlFor="best-mode" className="cursor-pointer">
            {t("bestMode")}
          </Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {bestMode ? t("bestOn") : t("bestOff")}
          </p>
        </div>
        <Switch id="best-mode" checked={bestMode} onCheckedChange={onBestModeChange} />
      </div>

      {bestMode ? (
        <dl className="divide-y border-t">
          <Row label={common("ladder")}>
            {sourceSelected
              ? t("sourceFile")
              : selectedTranscode
                ? labels.ladder(selectedTranscode.ladderKind)
                : "…"}
          </Row>
          <Row label={common("delivery")}>{protocolLabel(streamingMethod)}</Row>
          <Row label={common("abrRule")}>{isAdaptive ? labels.abr(abrAlgorithm) : t("none")}</Row>
          {bestReason && (
            <p className="pt-2 text-xs text-muted-foreground">{t(`reason.${bestReason}`)}</p>
          )}
        </dl>
      ) : (
        <div className="space-y-3 border-t pt-4">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">{common("ladder")}</Label>
            <Select
              value={packagingRunId ?? undefined}
              onValueChange={onPackagingRunChange}
              disabled={transcodesLoading}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={transcodesLoading ? t("loading") : t("selectLadder")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SOURCE_RUN_ID}>{t("sourceFile")}</SelectItem>
                {succeeded.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {labels.ladder(item.ladderKind)}
                    {item.isActive ? ` ${common("active")}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">{common("delivery")}</Label>
            <Select
              value={streamingMethod}
              onValueChange={(value) => onStreamingMethodChange(value as StreamingMethod)}
              disabled={sourceSelected}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sourceSelected ? (
                  <SelectItem value="source">{protocolLabel("source")}</SelectItem>
                ) : (
                  <>
                    <SelectItem value="hls" disabled={hlsDisabled}>
                      HLS{hlsDisabled ? ` ${t("notPackaged")}` : ""}
                    </SelectItem>
                    <SelectItem value="dash" disabled={dashDisabled}>
                      DASH{dashDisabled ? ` ${t("notPackaged")}` : ""}
                    </SelectItem>
                  </>
                )}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">{common("abrRule")}</Label>
            <Select
              value={isAdaptive ? abrAlgorithm : "none"}
              onValueChange={(value) => onAbrAlgorithmChange(value as AbrAlgorithm)}
              disabled={!isAdaptive}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {isAdaptive ? (
                  (["hybrid", "throughput", "buffer", "baseline"] as const).map((algorithm) => (
                    <SelectItem key={algorithm} value={algorithm}>
                      {labels.abr(algorithm)}
                    </SelectItem>
                  ))
                ) : (
                  <SelectItem value="none">{t("none")}</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
    </section>
  );
}

export const StreamingControls = memo(StreamingControlsComponent);
