/**
 * Number formatting for the results tables, at the precision each figure is reported at. The page's
 * language comes last, English when left out; the CSV export leaves it out on purpose, so its
 * numbers stay machine-readable.
 */

import type { AppLocale } from "@/i18n/routing";
import { toFixed } from "@/lib/numberFormat";

const DASH = "—";

export function fixed(
  value: number | null | undefined,
  digits = 2,
  locale: AppLocale = "en",
): string {
  return value == null || !Number.isFinite(value) ? DASH : toFixed(value, digits, locale);
}

/** A delta keeps its sign, so +0.42 reads as a change rather than a score. */
export function signed(
  value: number | null | undefined,
  digits = 2,
  locale: AppLocale = "en",
): string {
  if (value == null || !Number.isFinite(value)) {
    return DASH;
  }
  // −0.00 and 0.00 both read as no change.
  if (Number(value.toFixed(digits)) === 0) {
    return toFixed(0, digits, locale);
  }
  const text = toFixed(value, digits, locale);
  return value > 0 ? `+${text}` : text.replace("-", "−");
}

/**
 * Whether a difference favours the derived ladder, at the precision it is shown: null when it reads
 * as no change or is missing. `better` is the direction a good change goes.
 */
export function deltaTone(
  value: number | null | undefined,
  better: "higher" | "lower",
  digits = 2,
): "better" | "worse" | null {
  if (value == null || !Number.isFinite(value) || Number(value.toFixed(digits)) === 0) {
    return null;
  }
  return value > 0 === (better === "higher") ? "better" : "worse";
}

/** A rate in Mb/s, without the unit, which the column header carries. */
export function mbps(bps: number | null | undefined, locale: AppLocale = "en"): string {
  return fixed(bps == null ? bps : bps / 1_000_000, 2, locale);
}

export function percent(
  fraction: number | null | undefined,
  digits = 1,
  locale: AppLocale = "en",
): string {
  return fraction == null || !Number.isFinite(fraction)
    ? DASH
    : `${toFixed(fraction * 100, digits, locale)} %`;
}

export function multiple(value: number | null | undefined, locale: AppLocale = "en"): string {
  return value == null || !Number.isFinite(value) ? DASH : `${toFixed(value, 2, locale)}×`;
}

/** Small values shown as "< 0.01" rather than rounded to zero. */
export function small(
  value: number | null | undefined,
  digits = 2,
  locale: AppLocale = "en",
): string {
  if (value == null || !Number.isFinite(value)) {
    return DASH;
  }
  const threshold = 10 ** -digits;
  return Math.abs(value) < threshold
    ? `< ${toFixed(threshold, digits, locale)}`
    : toFixed(value, digits, locale);
}

/** "throughput / hybrid" or "HLS / DASH" pairs in one cell. */
export function pair(a: string, b: string): string {
  return `${a} / ${b}`;
}
