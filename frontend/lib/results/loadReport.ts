import { loadLadderHints } from "@/lib/benchmark/ladderQuality";
import { listVideos, videoTitle, type VideoListItem } from "@/lib/videoApi";
import { getVideoAnalysis } from "@/lib/videoAnalysisApi";
import { getVideoBenchmarkTraces, getVideoBenchmarks } from "@/lib/videoBenchmarksApi";

import { buildResultsReport, type ResultsReport, type VideoData } from "./report";

// The raw responses are megabytes per video (traces alone pass Next's 2 MB fetch-cache limit), so
// they are fetched fresh and only the reduced report is cached, by `lib/serverCache.ts`.
const NO_STORE: RequestInit = { cache: "no-store" };

async function loadVideo(apiUrl: string, video: VideoListItem): Promise<VideoData> {
  const [analysis, benchmarks, traces] = await Promise.allSettled([
    getVideoAnalysis(apiUrl, video.routeId, NO_STORE),
    getVideoBenchmarks(apiUrl, video.routeId, NO_STORE),
    getVideoBenchmarkTraces(apiUrl, video.routeId, NO_STORE),
  ]);
  // A ladder without hints is read per rung; its rows are still built.
  const hints =
    analysis.status === "fulfilled"
      ? await loadLadderHints(
          apiUrl,
          video.routeId,
          analysis.value.targets.flatMap((target) =>
            target.transcodeId ? [target.transcodeId] : [],
          ),
        )
      : undefined;
  const errors = (
    [
      ["Analysis", analysis],
      ["Benchmarks", benchmarks],
      ["Traces", traces],
    ] as const
  ).flatMap(([part, result]) =>
    result.status === "rejected" ? [`${part}: ${String(result.reason)}`] : [],
  );
  return {
    routeId: video.routeId,
    title: videoTitle(video),
    analysis: analysis.status === "fulfilled" ? analysis.value : null,
    benchmarks: benchmarks.status === "fulfilled" ? benchmarks.value : null,
    traces: traces.status === "fulfilled" ? traces.value : null,
    hints,
    errors,
  };
}

/**
 * Loads every video's analysis, benchmark aggregates and run traces and reduces them to the
 * results report. Server-side only: only the reduced rows should reach the browser. A video whose data
 * fails to load still gets its rows, with the missing parts empty and the failure listed.
 */
export async function fetchResultsReport(apiUrl: string): Promise<ResultsReport> {
  const { videos } = await listVideos();
  return buildResultsReport(await Promise.all(videos.map((video) => loadVideo(apiUrl, video))));
}

/** The same report for one video, for its own Results tab; `null` when the video does not exist. */
export async function fetchVideoReport(
  apiUrl: string,
  routeId: string,
): Promise<ResultsReport | null> {
  const { videos } = await listVideos();
  const video = videos.find((item) => item.routeId === routeId);
  return video ? buildResultsReport([await loadVideo(apiUrl, video)]) : null;
}
