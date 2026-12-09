"use server";

import { updateTag } from "next/cache";
import { redirect } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";

/**
 * Expires the cached catalogue, analyses and benchmarks, so the next render reads them fresh.
 * Called after a rename or delete, and by the Refresh buttons.
 */
export async function refreshData(): Promise<void> {
  updateTag("videos");
  updateTag("analysis");
  updateTag("benchmarks");
}

/**
 * The same, then a navigation to `path` in the caller's language, rendered from the fresh data. For
 * a delete: refreshing in place would re-render the page of the video that no longer exists.
 */
export async function refreshDataAndOpen(path: string, locale: AppLocale): Promise<void> {
  updateTag("videos");
  updateTag("analysis");
  updateTag("benchmarks");
  redirect({ href: path, locale });
}
