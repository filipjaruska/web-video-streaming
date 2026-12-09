import type { AppLocale } from "@/i18n/routing";
import { formatBitrate, formatNumber, formatPercent, formatSigned } from "@/lib/analysisFormat";
import { formatMbpsTick } from "@/lib/chartScale";
import { formatDurationShort } from "@/lib/formatDuration";
import { formatSeconds } from "@/lib/analysisLabels";
import { toFixed } from "@/lib/numberFormat";
import { fixed, mbps, multiple, percent, signed, small } from "@/lib/results/format";

/**
 * Every number formatter, bound to one language. Components take it from `useFormat` (or
 * `getFormat` in an async server component) instead of passing the locale to each call.
 */
export function createFormat(locale: AppLocale) {
  return {
    locale,
    /** `toFixed` with the language's decimal separator. */
    toFixed: (value: number, digits: number) => toFixed(value, digits, locale),
    /** `toPrecision` with the language's decimal separator. */
    toPrecision: (value: number, digits: number) => {
      const text = value.toPrecision(digits);
      return locale === "cs" ? text.replace(".", ",") : text;
    },
    number: (value: number | null | undefined, digits = 2) => formatNumber(value, digits, locale),
    signed: (value: number | null | undefined, digits = 2) => formatSigned(value, digits, locale),
    bitrate: (bps: number | null | undefined) => formatBitrate(bps, locale),
    percent: (value: number | null | undefined, digits = 1) => formatPercent(value, digits, locale),
    seconds: (seconds: number) => formatSeconds(seconds, locale),
    durationShort: (seconds: number) => formatDurationShort(seconds, locale),
    mbpsTick: (value: number) => formatMbpsTick(value, locale),
    /** The results tables' forms, at the precision each figure is reported at. */
    table: {
      fixed: (value: number | null | undefined, digits = 2) => fixed(value, digits, locale),
      signed: (value: number | null | undefined, digits = 2) => signed(value, digits, locale),
      mbps: (bps: number | null | undefined) => mbps(bps, locale),
      percent: (fraction: number | null | undefined, digits = 1) =>
        percent(fraction, digits, locale),
      multiple: (value: number | null | undefined) => multiple(value, locale),
      small: (value: number | null | undefined, digits = 2) => small(value, digits, locale),
    },
  };
}

export type Format = ReturnType<typeof createFormat>;
