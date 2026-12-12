"use client";

import { Suspense } from "react";
import { BookOpen, ChartColumn, Film } from "lucide-react";
import { useTranslations } from "next-intl";

import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", label: "videos", icon: Film },
  { href: "/results", label: "results", icon: ChartColumn },
  { href: "/method", label: "method", icon: BookOpen },
] as const;

/** Video pages live at the root ("/abc123/results"), so everything that isn't another section is Videos. */
function isActive(href: string, pathname: string | null): boolean {
  if (pathname === null) {
    return false;
  }
  if (href !== "/") {
    return pathname === href || pathname.startsWith(`${href}/`);
  }
  return !["/results", "/method", "/upload"].some((section) => pathname.startsWith(section));
}

function DesktopLinks({ pathname }: { pathname: string | null }) {
  const t = useTranslations("Header.nav");
  return (
    <nav aria-label={t("main")} className="hidden items-center gap-1 text-sm sm:flex">
      {NAV_ITEMS.map((item) => {
        const active = isActive(item.href, pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative px-3 py-2 transition-colors",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(item.label)}
            {active && (
              <span className="absolute inset-x-3 -bottom-[11px] h-0.5 bg-primary" aria-hidden />
            )}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * On a phone the sections sit in a bar along the bottom of the screen, within reach of the thumb,
 * each an icon with its name under it.
 */
function TabBar({ pathname }: { pathname: string | null }) {
  const t = useTranslations("Header.nav");
  return (
    <nav
      aria-label={t("main")}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-backdrop-filter:bg-background/75 sm:hidden"
    >
      <ul className="grid grid-cols-3">
        {NAV_ITEMS.map((item) => {
          const active = isActive(item.href, pathname);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
                  active ? "text-primary-ink" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-5" strokeWidth={active ? 2.25 : 1.75} aria-hidden />
                {t(item.label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function CurrentDesktopLinks() {
  return <DesktopLinks pathname={usePathname()} />;
}

function CurrentTabBar() {
  return <TabBar pathname={usePathname()} />;
}

// A video page's path is not known while its shell is prerendered, so the links render without the
// highlight until it is.
export function HeaderNav() {
  return (
    <Suspense fallback={<DesktopLinks pathname={null} />}>
      <CurrentDesktopLinks />
    </Suspense>
  );
}

export function MobileTabBar() {
  return (
    <Suspense fallback={<TabBar pathname={null} />}>
      <CurrentTabBar />
    </Suspense>
  );
}
