import type { AppLocale } from "@/i18n/routing";
import { toFixed } from "@/lib/numberFormat";

/** Seconds as `m:ss.s`, for a position on a video's timeline. */
export function formatSeconds(seconds: number, locale: AppLocale = "en"): string {
  if (!Number.isFinite(seconds)) {
    return "—";
  }

  const total = Math.max(0, seconds);
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${minutes}:${toFixed(secs, 1, locale).padStart(4, "0")}`;
}
