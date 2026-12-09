import { useFormat } from "@/hooks/useFormat";
import { Link } from "@/i18n/navigation";
import type { Better } from "@/lib/results/report";
import { deltaTone } from "@/lib/results/format";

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
  const fmt = useFormat();
  const tone = deltaTone(value, better, digits);
  return <span className={tone ? TONE[tone] : undefined}>{fmt.table.signed(value, digits)}</span>;
}
