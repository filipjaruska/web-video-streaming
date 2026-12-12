import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { Geist_Mono, Lexend_Deca } from "next/font/google";
import "../globals.css";
import { ActionAuthProvider } from "@/components/action-auth-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { Header } from "@/components/header";
import { MobileTabBar } from "@/components/header-nav";
import { TooltipProvider } from "@/components/ui/tooltip";
import { routing } from "@/i18n/routing";

const lexendDeca = Lexend_Deca({
  variable: "--font-lexend-deca",
  subsets: ["latin", "latin-ext"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin", "latin-ext"],
});

/** Every page is prerendered once per language. */
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");
  return {
    title: {
      default: t("title"),
      template: t("titleTemplate", { page: "%s" }),
    },
    robots: {
      index: false,
      follow: false,
      nocache: true,
      googleBot: {
        index: false,
        follow: false,
        noimageindex: true,
      },
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();

  return (
    <html lang={locale} suppressHydrationWarning>
      <head />
      {/*
        `suppressHydrationWarning` on <html> covers only that element's own attributes, not its
        children. Browser extensions and the dev overlay both inject attributes onto <body> —
        `tabindex="-1"` is the common one — which React then reports as a mismatch it cannot patch.
        Suppression here is one level deep, so a genuine mismatch inside the app still surfaces.
      */}
      <body
        suppressHydrationWarning
        className={`${lexendDeca.variable} ${geistMono.variable} font-sans antialiased`}
      >
        <NextIntlClientProvider>
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
          >
            <TooltipProvider>
              <ActionAuthProvider>
                <Header />
                {/* Room under the content for the phone's tab bar, which is fixed to the bottom. */}
                <div className="pb-[calc(3.5rem+env(safe-area-inset-bottom))] sm:pb-0">
                  {children}
                </div>
                {/* Outside the header: its backdrop blur would make it the box a fixed bar is
                    placed in, instead of the screen. */}
                <MobileTabBar />
                <Analytics />
                <SpeedInsights />
              </ActionAuthProvider>
            </TooltipProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
