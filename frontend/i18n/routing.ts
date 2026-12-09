import { defineRouting } from "next-intl/routing";

/**
 * English lives at the plain address and Czech under /cs. A first visit to an unprefixed page is
 * sent to the browser's language; the choice is then kept in a cookie, which the language switch
 * overwrites.
 */
export const routing = defineRouting({
  locales: ["en", "cs"],
  defaultLocale: "en",
  localePrefix: "as-needed",
});

export type AppLocale = (typeof routing.locales)[number];
