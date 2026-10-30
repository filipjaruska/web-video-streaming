"use client";

import { useState, type ReactNode } from "react";

import { Figure } from "@/components/figure";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ladderLabel } from "@/lib/analysisFormat";
import { NETWORK_PROFILE_SHORT } from "@/lib/benchmark/types";
import type { Ladder, LadderDeliveryRow, Rule } from "@/lib/results/chapter5";
import { fixed, mbps } from "@/lib/results/format";

import { ScoredCell, VideoLink } from "./results-cells";

const LADDERS: Ladder[] = ["static", "dynamic", "animation"];
const RULES: Array<{ rule: Rule; label: string }> = [
  { rule: "throughput", label: "Throughput" },
  { rule: "hybrid", label: "Hybrid" },
  { rule: "buffer", label: "Buffer" },
];

/** Every ladder in absolute terms, per network, under the ABR rule the reader picks. */
export function LadderDeliveryFigure({
  rows,
  actions,
}: {
  rows: LadderDeliveryRow[];
  actions: ReactNode;
}) {
  const [rule, setRule] = useState<Rule>("throughput");
  const profiles = [...new Set(rows.map((row) => row.profile))];

  return (
    <Figure
      title="Delivered quality and bitrate per ladder"
      description="What each ladder delivered during playback on each steady network: the quality after the first segment, and the bitrate streamed to get it. The best value in each row is marked."
      note="VMAF is time-weighted harmonic VMAF in steady state, leaving out the first 6 s segment; higher is better. Mb/s is the time-weighted bitrate over the whole session; lower is better. Values within 0.5 VMAF or 5 % bitrate of the best count as tied. Both protocols and all repetitions averaged."
      actions={actions}
    >
      <ToggleGroup
        type="single"
        value={rule}
        onValueChange={(value) => value && setRule(value as Rule)}
        aria-label="ABR rule"
      >
        {RULES.map((item) => (
          <ToggleGroupItem key={item.rule} value={item.rule}>
            {item.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <DataTable
        head={
          <>
            <tr>
              <DataHead rowSpan={2}>Network</DataHead>
              <DataHead rowSpan={2}>Video</DataHead>
              {LADDERS.map((ladder) => (
                <DataHead key={ladder} colSpan={2} className="border-b text-center">
                  {ladderLabel(ladder)}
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
                {index === 0 ? NETWORK_PROFILE_SHORT[profile] : ""}
              </DataCell>
              <DataCell mono={false}>
                <VideoLink routeId={row.routeId} title={row.title} />
              </DataCell>
              {LADDERS.flatMap((ladder) => [
                <ScoredCell
                  key={`${ladder}-vmaf`}
                  scored={row.byRule[rule].steadyVmaf}
                  ladder={ladder}
                  format={(value) => fixed(value)}
                />,
                <ScoredCell
                  key={`${ladder}-rate`}
                  scored={row.byRule[rule].streamedBps}
                  ladder={ladder}
                  format={mbps}
                />,
              ])}
            </DataRow>
          ));
        })}
      </DataTable>
    </Figure>
  );
}
