"use client";

import { Suspense, useState } from "react";
import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", label: "videos" },
  { href: "/results", label: "results" },
  { href: "/method", label: "method" },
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

function MobileMenu({ pathname }: { pathname: string | null }) {
  const t = useTranslations("Header.nav");
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="sm:hidden">
          <Menu />
          <span className="sr-only">{t("menu")}</span>
        </Button>
      </SheetTrigger>
      <SheetContent title={t("menu")}>
        <nav aria-label={t("main")} className="flex flex-col">
          {NAV_ITEMS.map((item) => {
            const active = isActive(item.href, pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "border-l-2 px-3 py-2.5 text-base transition-colors",
                  active
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t(item.label)}
              </Link>
            );
          })}
        </nav>
      </SheetContent>
    </Sheet>
  );
}

function CurrentDesktopLinks() {
  return <DesktopLinks pathname={usePathname()} />;
}

function CurrentMobileMenu() {
  return <MobileMenu pathname={usePathname()} />;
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

export function MobileNav() {
  return (
    <Suspense fallback={<MobileMenu pathname={null} />}>
      <CurrentMobileMenu />
    </Suspense>
  );
}
