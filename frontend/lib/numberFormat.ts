import type { AppLocale } from "@/i18n/routing";

/**
 * `toFixed` in the notation of the page's language: Czech writes a decimal comma. Built on toFixed
 * rather than Intl so the digits and the rounding stay exactly what the figures were reported at,
 * and English output is unchanged.
 */
export function toFixed(value: number, digits: number, locale: AppLocale = "en"): string {
  const text = value.toFixed(digits);
  return locale === "cs" ? text.replace(".", ",") : text;
}
