import type { Metadata } from "next";

import { ErrorBanner } from "@/components/error-banner";
import { PageShell } from "@/components/page-shell";
import { SectionIndex } from "@/components/section-index";
import { ResultsView, RESULT_SECTIONS } from "@/feature/results/results-view";
import { ResultsToolbar } from "@/feature/results/results-toolbar";
import { loadResultsReport, perRequest } from "@/lib/serverCache";
import type { ResultsReport } from "@/lib/results/report";
import { RESULTS_COPY } from "@/lib/siteCopy";

export const metadata: Metadata = {
  title: "Results",
  description: "Measurements across all videos.",
};

export default async function ResultsPage() {
  let report: ResultsReport | null = null;
  let error: string | null = null;

  try {
    report = await loadResultsReport();
  } catch (err) {
    error = await perRequest(
      err instanceof Error ? err.message : "The results could not be loaded.",
    );
  }

  return (
    <PageShell
      title={RESULTS_COPY.title}
      description={RESULTS_COPY.description}
      actions={<ResultsToolbar />}
    >
      {error && <ErrorBanner title="Results unavailable" message={error} />}
      {report && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 xl:grid-cols-[15rem_minmax(0,1fr)]">
          <SectionIndex sections={RESULT_SECTIONS} />
          <ResultsView report={report} />
        </div>
      )}
    </PageShell>
  );
}
