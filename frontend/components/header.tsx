import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";

import { Container } from "./page-shell";
import { HeaderNav } from "./header-nav";
import { LocaleToggle } from "./locale-toggle";
import { ModeToggle } from "./mode-toggle";
import { UploadSessionLauncher } from "./upload-session-launcher";

export function Header() {
  const t = useTranslations("Header");

  return (
    <header className="sticky top-0 z-40 w-full border-b bg-background/85 backdrop-blur supports-backdrop-filter:bg-background/70">
      <Container className="flex h-14 items-center gap-6">
        <Link
          href="/"
          className="flex items-center gap-2 font-semibold tracking-tight whitespace-nowrap"
        >
          <span aria-hidden className="h-5 w-1.5 rounded-[1px] bg-primary" />
          <span>{t("brand")}</span>
        </Link>
        <HeaderNav />
        <div className="ml-auto flex items-center gap-2">
          <UploadSessionLauncher />
          <LocaleToggle />
          <ModeToggle />
        </div>
      </Container>
    </header>
  );
}
