import { useLocale, useTranslations } from "next-intl";

import { createLabels, type Labels } from "@/lib/labels";
import { createFormat, type Format } from "@/lib/localeFormat";

/**
 * Number formatters in the page's language. Works in client and non-async server components;
 * async server components use `getFormat` from `lib/serverFormat`.
 */
export function useFormat(): Format {
  return createFormat(useLocale());
}

/** Names of ladders, rules, network profiles and states in the page's language. */
export function useLabels(): Labels {
  return createLabels(useTranslations("Labels"));
}
