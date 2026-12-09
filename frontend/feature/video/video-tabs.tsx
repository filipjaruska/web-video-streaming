"use client";

import { useTranslations } from "next-intl";

import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { segment: "", label: "watch" },
  { segment: "results", label: "results" },
  { segment: "benchmark", label: "benchmark" },
  { segment: "raw", label: "raw" },
] as const;

export function VideoTabs({ routeId }: { routeId: string }) {
  const t = useTranslations("VideoTabs");
  const common = useTranslations("Common");
  const pathname = usePathname();
  const current = pathname.split("/")[2] ?? "";
  return (
    <nav aria-label={common("video")} className="-mb-px flex gap-1 overflow-x-auto border-b">
      {TABS.map((tab) => {
        const active = current === tab.segment;
        return (
          <Link
            key={tab.label}
            href={tab.segment ? `/${routeId}/${tab.segment}` : `/${routeId}`}
            aria-current={active ? "page" : undefined}
            className={cn(
              "border-b-2 px-3 py-2.5 text-sm whitespace-nowrap transition-colors",
              active
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(tab.label)}
          </Link>
        );
      })}
    </nav>
  );
}
