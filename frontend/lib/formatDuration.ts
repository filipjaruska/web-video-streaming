import type { AppLocale } from "@/i18n/routing";

/** Units of the short form, as each language writes them. */
const UNITS: Record<AppLocale, { s: string; m: string; h: string }> = {
  en: { s: "s", m: "m", h: "h" },
  cs: { s: " s", m: " min", h: " h" },
};

/** Compact duration for ETA labels: ~45s, ~12m, ~1h 05m (in Czech ~45 s, ~12 min, ~1 h 05 min). */
export function formatDurationShort(totalSeconds: number, locale: AppLocale = "en"): string {
  const unit = UNITS[locale];
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) {
    return `~${seconds}${unit.s}`;
  }

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remSeconds = seconds % 60;

  if (hours <= 0) {
    const shown = remSeconds >= 30 && minutes < 59 ? minutes + 1 : Math.max(1, minutes);
    return `~${shown}${unit.m}`;
  }

  return `~${hours}${unit.h} ${minutes.toString().padStart(2, "0")}${unit.m}`;
}

/** Elapsed clock: m:ss or h:mm:ss */
export function formatElapsedClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rem = seconds % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${rem.toString().padStart(2, "0")}`;
  }
  return `${minutes}:${rem.toString().padStart(2, "0")}`;
}
