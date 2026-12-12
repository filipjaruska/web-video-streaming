import type { AppLocale } from "@/i18n/routing";
import { toFixed } from "@/lib/numberFormat";

/** Round-number ticks for a log-scaled bitrate axis in Mb/s: 0.1, 0.2, 0.5, 1, 2, 5, 10 … */
const STEPS = [1, 2, 5];

export function logDomain(values: number[]): [number, number] {
  const positive = values.filter((value) => value > 0 && Number.isFinite(value));
  if (positive.length === 0) {
    return [0.1, 10];
  }
  // A little headroom either side, so the end points do not sit on the plot edge.
  return [Math.min(...positive) / 1.15, Math.max(...positive) * 1.15];
}

export function logTicks([low, high]: [number, number]): number[] {
  const ticks: number[] = [];
  for (
    let exponent = Math.floor(Math.log10(low));
    exponent <= Math.ceil(Math.log10(high));
    exponent++
  ) {
    for (const step of STEPS) {
      const tick = step * 10 ** exponent;
      if (tick >= low && tick <= high) {
        ticks.push(Number(tick.toPrecision(3)));
      }
    }
  }
  return ticks;
}

/**
 * Round ticks spanning `low`..`high` on a linear axis, about `count` of them, at a step of 1, 2,
 * 2.5 or 5 times a power of ten. The domain is widened to the outer ticks, so a chart that takes
 * both shows no tick at an odd value such as +2.6.
 */
export function niceTicks(
  low: number,
  high: number,
  count = 5,
): { domain: [number, number]; ticks: number[] } {
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    return { domain: [0, 1], ticks: [0, 1] };
  }
  if (high - low < 1e-9) {
    const pad = Math.abs(high) > 1e-9 ? Math.abs(high) / 2 : 1;
    return niceTicks(low - pad, high + pad, count);
  }
  const rough = (high - low) / Math.max(1, count - 1);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((multiple) => multiple * power >= rough) ?? 10) * power;
  const start = Math.floor(low / step + 1e-9) * step;
  const end = Math.ceil(high / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let tick = start; tick <= end + step / 2; tick += step) {
    ticks.push(Number(tick.toPrecision(12)));
  }
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks };
}

/** Ticks for a time axis in seconds, at a step a viewer counts in: 1, 2, 5, 10, 15, 30 or 60 s. */
export function timeTicks(durationSec: number, count = 6): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return [0];
  }
  const step =
    [1, 2, 5, 10, 15, 30, 60, 120, 300].find((candidate) => durationSec / candidate <= count) ??
    600;
  const ticks: number[] = [];
  for (let tick = 0; tick <= durationSec + 1e-9; tick += step) {
    ticks.push(tick);
  }
  return ticks;
}

export function formatMbpsTick(value: number, locale: AppLocale = "en"): string {
  return value >= 1 ? String(value) : toFixed(value, value >= 0.1 ? 1 : 2, locale);
}
