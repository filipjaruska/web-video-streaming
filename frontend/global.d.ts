import type { routing } from "@/i18n/routing";
import type messages from "./messages/en.json";

// English is the reference: every key the app uses must exist there, and a unit test holds Czech
// to the same keys.
declare module "next-intl" {
  interface AppConfig {
    Locale: (typeof routing.locales)[number];
    Messages: typeof messages;
  }
}
