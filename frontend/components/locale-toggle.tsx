"use client";

import { useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRouter } from "@/i18n/navigation";
import { routing, type AppLocale } from "@/i18n/routing";

const LOCALE_PREFIX = new RegExp(`^/(${routing.locales.join("|")})(?=/|$)`);

/**
 * The current page without its language prefix, read when the switch is used rather than during
 * render: a video page's path is not known while its shell is prerendered.
 */
function currentPage(): string {
  const { pathname, search, hash } = window.location;
  return `${pathname.replace(LOCALE_PREFIX, "") || "/"}${search}${hash}`;
}

export function LocaleToggle() {
  const t = useTranslations("Header.language");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const switchTo = (next: AppLocale) => {
    if (next === locale) {
      return;
    }
    // The same page in the other language; the middleware remembers the choice in a cookie.
    startTransition(() => router.replace(currentPage(), { locale: next }));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" disabled={pending}>
          <span aria-hidden className="text-xs font-semibold uppercase">
            {locale}
          </span>
          <span className="sr-only">{t("toggle")}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {routing.locales.map((code) => (
          <DropdownMenuItem
            key={code}
            lang={code}
            aria-current={code === locale ? "true" : undefined}
            onClick={() => switchTo(code)}
          >
            {t(code)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
