import createMiddleware from "next-intl/middleware";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { routing } from "./i18n/routing";

const ALLOWED_COUNTRIES = new Set(["CZ"]);

const localise = createMiddleware(routing);

function getCountryCode(request: NextRequest): string | null {
  const headerValue =
    request.headers.get("x-vercel-ip-country") ??
    request.headers.get("cf-ipcountry") ??
    request.headers.get("x-country-code") ??
    request.headers.get("x-geo-country");

  return headerValue?.trim().toUpperCase() || null;
}

function allowed(request: NextRequest): boolean {
  const hostname = request.nextUrl.hostname;
  const isLocalhost = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  if (process.env.NODE_ENV !== "production" || isLocalhost) {
    return true;
  }
  const countryCode = getCountryCode(request);
  return countryCode !== null && ALLOWED_COUNTRIES.has(countryCode);
}

export function proxy(request: NextRequest) {
  if (!allowed(request)) {
    return new NextResponse("Access denied", {
      status: 403,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  // API routes and files are not pages, so they get no language.
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/") || /\.[^/]+$/.test(pathname)) {
    return NextResponse.next();
  }

  // Picks the page's language: from its /cs prefix, else from the cookie or the browser.
  return localise(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)"],
};
