"use client";

import { useTranslations } from "next-intl";

import { RICH } from "@/components/rich-text";
import { usePlaybackCapabilities } from "@/hooks/usePlaybackCapabilities";
import { DataCell, DataRow, DataTable } from "@/components/ui/data-table";

function YesNo({ value }: { value: boolean }) {
  const t = useTranslations("Browser");
  return (
    <span className={value ? "text-success" : "text-muted-foreground"}>
      {value ? t("yes") : t("no")}
    </span>
  );
}

/**
 * The capability probe, run live in whatever browser is reading the page.
 *
 * Included because it turns the protocol-selection section from a claim into a demonstration:
 * open the same page on a desktop browser and on an iPhone and the answers genuinely differ,
 * which is exactly why the player picks its protocol rather than hardcoding one.
 */
export function BrowserCapabilities() {
  const t = useTranslations("Browser");
  const capabilities = usePlaybackCapabilities();

  if (!capabilities) {
    return <p className="text-sm text-muted-foreground">{t("probing")}</p>;
  }

  const rows: Array<{ label: string; value: boolean; note: string }> = [
    { label: "Media Source Extensions", value: capabilities.mediaSource, note: t("mseNote") },
    { label: "ManagedMediaSource", value: capabilities.managedMediaSource, note: t("mmsNote") },
    { label: t("nativeHls"), value: capabilities.nativeHls, note: t("nativeHlsNote") },
    { label: t("h264"), value: capabilities.avcInMse, note: t("h264Note") },
  ];

  // Same order as `pickDeliveryForLadder`: hls.js wherever MSE exists, because only then do the
  // project's own ABR rules choose the quality; native HLS only where there is no MSE at all.
  const chosen = capabilities.mseHls
    ? t("chosen.hlsJs")
    : capabilities.nativeHls
      ? t("chosen.native")
      : capabilities.dash
        ? t("chosen.dash")
        : t("chosen.progressive");

  return (
    <div className="space-y-3">
      <DataTable headers={[t("capability"), t("supported"), t("why")]}>
        {rows.map((row) => (
          <DataRow key={row.label}>
            <DataCell mono={false}>{row.label}</DataCell>
            <DataCell mono={false}>
              <YesNo value={row.value} />
            </DataCell>
            <DataCell mono={false} last className="text-muted-foreground">
              {row.note}
            </DataCell>
          </DataRow>
        ))}
      </DataTable>
      <p className="text-sm text-muted-foreground">{t.rich("plays", { chosen, ...RICH })}</p>
    </div>
  );
}
