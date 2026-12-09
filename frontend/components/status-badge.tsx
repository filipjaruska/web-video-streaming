import { useLabels } from "@/hooks/useFormat";
import { cn } from "@/lib/utils";

type Tone = "neutral" | "active" | "good" | "bad";

/**
 * Every status string the API sends (upload sessions, transcodes, analysis sections, video states),
 * mapped once to a tone, so the same state reads the same everywhere. The names are in the Labels
 * messages.
 */
const TONES: Record<string, Tone> = {
  awaitingupload: "neutral",
  uploading: "active",
  queued: "neutral",
  processing: "active",
  running: "active",
  pending: "neutral",
  completed: "good",
  succeeded: "good",
  ready: "good",
  failed: "bad",
  expired: "bad",
};

const TONE_CLASS: Record<Tone, string> = {
  neutral: "border-border text-muted-foreground",
  active: "border-primary/40 bg-primary/10 text-primary-ink",
  good: "border-success/40 bg-success/10 text-success",
  bad: "border-destructive/40 bg-destructive/10 text-destructive",
};

export function StatusBadge({
  status,
  className,
}: {
  status: string | null | undefined;
  className?: string;
}) {
  const labels = useLabels();
  const tone = TONES[(status ?? "").toLowerCase()] ?? "neutral";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
        TONE_CLASS[tone],
        className,
      )}
    >
      {tone === "active" && (
        <span className="size-1.5 animate-pulse rounded-full bg-current" aria-hidden />
      )}
      {labels.status(status)}
    </span>
  );
}
