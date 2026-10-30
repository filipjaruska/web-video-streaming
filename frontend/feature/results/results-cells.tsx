import Link from "next/link";

import { DataCell } from "@/components/ui/data-table";
import type { Better, Ladder, Scored } from "@/lib/results/chapter5";
import { deltaTone, signed } from "@/lib/results/format";

export function VideoLink({ routeId, title }: { routeId: string; title: string }) {
  return (
    <Link
      href={`/${routeId}/results`}
      className="font-medium underline-offset-4 hover:text-primary-ink hover:underline"
    >
      {title}
    </Link>
  );
}

/** One ladder's value; the best in its row is bold and says so, for readers who cannot see colour. */
export function ScoredCell({
  scored,
  ladder,
  format,
}: {
  scored: Scored;
  ladder: Ladder;
  format: (value: number | null) => string;
}) {
  const best = scored.best.includes(ladder);
  return (
    <DataCell numeric className={best ? "font-semibold" : undefined}>
      {format(scored.values[ladder])}
      {best && (
        <span className="block font-sans text-[10px] leading-3 font-medium text-primary-ink">
          best
        </span>
      )}
    </DataCell>
  );
}

const TONE = { better: "text-success", worse: "text-destructive" } as const;

/** A difference, coloured by whether it favours the derived ladder; the sign stays as text. */
export function Delta({
  value,
  better,
  digits = 2,
}: {
  value: number | null | undefined;
  better: Better;
  digits?: number;
}) {
  const tone = deltaTone(value, better, digits);
  return <span className={tone ? TONE[tone] : undefined}>{signed(value, digits)}</span>;
}
