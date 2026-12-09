"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { Figure } from "@/components/figure";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useFormat, useLabels } from "@/hooks/useFormat";
import type { Ladder, LadderDeliveryRow, Rule } from "@/lib/results/report";

import { VideoLink } from "./results-cells";

const LADDERS: Ladder[] = ["static", "dynamic", "animation"];
const RULES: Rule[] = ["throughput", "hybrid", "buffer"];

/** Every ladder in absolute terms, per network, under the ABR rule the reader picks. */
export function LadderDeliveryFigure({
  rows,
  actions,
}: {
  rows: LadderDeliveryRow[];
  actions: ReactNode;
}) {
  const t = useTranslations("LadderDelivery");
  const common = useTranslations("Common");
  const fmt = useFormat().table;
  const labels = useLabels();
  const [rule, setRule] = useState<Rule>("throughput");
  const profiles = [...new Set(rows.map((row) => row.profile))];

  return (
    <Figure title={t("title")} description={t("description")} note={t("note")} actions={actions}>
      <ToggleGroup
        type="single"
        value={rule}
        onValueChange={(value) => value && setRule(value as Rule)}
        aria-label={common("abrRule")}
      >
        {RULES.map((item) => (
          <ToggleGroupItem key={item} value={item}>
            {labels.abr(item)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <DataTable
        head={
          <>
            <tr>
              <DataHead rowSpan={2}>{common("network")}</DataHead>
              <DataHead rowSpan={2}>{common("video")}</DataHead>
              {LADDERS.map((ladder) => (
                <DataHead key={ladder} colSpan={2} className="border-b text-center">
                  {labels.ladder(ladder)}
                </DataHead>
              ))}
            </tr>
            <tr className="border-b border-foreground/20">
              {LADDERS.flatMap((ladder) => [
                <DataHead key={`${ladder}-vmaf`} numeric>
                  VMAF
                </DataHead>,
                <DataHead key={`${ladder}-rate`} numeric>
                  Mb/s
                </DataHead>,
              ])}
            </tr>
          </>
        }
      >
        {profiles.flatMap((profile) => {
          const group = rows.filter((row) => row.profile === profile);
          return group.map((row, index) => (
            <DataRow
              key={`${profile}-${row.routeId}`}
              className={index === group.length - 1 ? "border-b-foreground/20" : undefined}
            >
              <DataCell mono={false} className="font-medium">
                {index === 0 ? labels.profile(profile) : ""}
              </DataCell>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              {LADDERS.flatMap((ladder) => [
                <DataCell key={`-vmaf`} numeric>
                  {fmt.fixed(row.byRule[rule].steadyVmaf[ladder])}
                </DataCell>,
                <DataCell key={`-rate`} numeric>
                  {fmt.mbps(row.byRule[rule].streamedBps[ladder])}
                </DataCell>,
              ])}
            </DataRow>
          ));
        })}
      </DataTable>
    </Figure>
  );
}
