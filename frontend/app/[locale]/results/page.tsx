import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ErrorBanner } from "@/components/error-banner";
import { PageShell } from "@/components/page-shell";
import { SectionIndex } from "@/components/section-index";
import { ResultsView, RESULT_SECTION_IDS } from "@/feature/results/results-view";
import { ResultsToolbar } from "@/feature/results/results-toolbar";
import { loadResultsReport, perRequest } from "@/lib/serverCache";
import type { ResultsReport } from "@/lib/results/report";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("ResultsPage");
  return { title: t("title"), description: t("metaDescription") };
}

export default async function ResultsPage() {
  const t = await getTranslations("ResultsPage");
  const tr = await getTranslations("Results");
  const sections = RESULT_SECTION_IDS.map((id) => ({ id, title: tr(`section.${id}`) }));
  let report: ResultsReport | null = null;
  let error: string | null = null;

  try {
    report = await loadResultsReport();
  } catch (err) {
    error = await perRequest(err instanceof Error ? err.message : t("unavailableMessage"));
  }

  return (
    <PageShell title={t("title")} description={t("description")} actions={<ResultsToolbar />}>
      {error && <ErrorBanner title={t("unavailable")} message={error} />}
      {report && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 xl:grid-cols-[15rem_minmax(0,1fr)]">
          <SectionIndex sections={sections} />
          <ResultsView report={report} />
        </div>
      )}
    </PageShell>
  );
}
