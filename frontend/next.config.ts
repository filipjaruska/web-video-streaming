import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

/** Old analysis tabs, mapped to the section of the clip's Results tab that replaced each. */
const ANALYSIS_TAB_SECTIONS = ["content", "ladder", "tuning", "cost"] as const;

const nextConfig: NextConfig = {
  compress: true,
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  // Links from before the redesign (bookmarks, shared URLs) keep working.
  async redirects() {
    return [
      { source: "/concepts", destination: "/method", permanent: true },
      { source: "/editor", destination: "/", permanent: true },
      ...ANALYSIS_TAB_SECTIONS.map((section) => ({
        source: "/:video/analysis",
        has: [{ type: "query" as const, key: "tab", value: section }],
        destination: `/:video/results#${section}`,
        permanent: true,
      })),
      {
        source: "/:video/analysis",
        has: [{ type: "query" as const, key: "tab", value: "delivery" }],
        destination: "/:video/results#vmaf",
        permanent: true,
      },
      {
        source: "/:video/analysis",
        has: [{ type: "query" as const, key: "tab", value: "raw" }],
        destination: "/:video/raw",
        permanent: true,
      },
      { source: "/:video/analysis", destination: "/:video/results", permanent: true },
    ];
  },
};

// Points next-intl at i18n/request.ts, which loads each language's messages.
export default createNextIntlPlugin()(nextConfig);
