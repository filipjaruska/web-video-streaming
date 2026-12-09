import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { notFound } from "next/navigation";
import * as rootParams from "next/root-params";

import { routing } from "./routing";

// The locale comes from the root [locale] segment rather than from cookies or headers, so pages
// stay prerendered per language under Cache Components.
export default getRequestConfig(async ({ locale }) => {
  if (!locale) {
    const param = await rootParams.locale();
    if (!hasLocale(routing.locales, param)) {
      notFound();
    }
    locale = param;
  }

  return {
    locale,
    messages: (await import(`../messages/${locale}.json`)).default,
  };
});
