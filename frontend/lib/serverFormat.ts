// Server only: next-intl/server cannot be bundled for the browser.
import { getLocale, getTranslations } from "next-intl/server";

import { createLabels, type Labels } from "@/lib/labels";
import { createFormat, type Format } from "@/lib/localeFormat";

/** `useFormat` for async server components. */
export async function getFormat(): Promise<Format> {
  return createFormat(await getLocale());
}

/** `useLabels` for async server components. */
export async function getLabels(): Promise<Labels> {
  return createLabels(await getTranslations("Labels"));
}
