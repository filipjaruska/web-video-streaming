import { describe, expect, it } from "vite-plus/test";

import { fetchResultsReport } from "@/lib/results/loadReport";
import { listVideos } from "@/lib/videoApi";

import {
  checkAnalysis,
  checkBenchmarkTraces,
  checkBenchmarks,
  checkLadderHints,
  checkSubtitles,
  checkThumbnail,
  checkTranscodes,
  isFullyProcessed,
} from "./support/checks";
import { apiUrl, backendUp, fetchOk, listRouteIds } from "./support/env";
import { expectSchema, listVideosResponse } from "./support/schemas";

/*
 * Every read endpoint, called through the frontend's own client functions (lib/*Api.ts), with each
 * response checked against a zod schema bound to the frontend's TypeScript type. A field the
 * frontend reads and the backend stops sending fails here rather than on a page.
 */

const routeIds = await listRouteIds();

describe.skipIf(!backendUp)(`read API at ${apiUrl}`, () => {
  it("answers the health check", async () => {
    expect(await (await fetchOk("/health")).text()).toBe("Healthy");
  });

  it("lists the catalogue in the shape the home page renders", async () => {
    const body = expectSchema(listVideosResponse, await listVideos(), "video list");
    expect(body.count).toBe(body.videos.length);
    expect(new Set(body.videos.map((video) => video.routeId)).size).toBe(body.count);
  });

  it("exports the database as a SQLite file", async () => {
    const res = await fetchOk("/api/database/export");
    expect(res.headers.get("content-disposition")).toMatch(/attachment/);
    const head = new Uint8Array(await res.arrayBuffer()).slice(0, 15);
    expect(new TextDecoder().decode(head)).toBe("SQLite format 3");
  });

  it("builds the results report from every video without a load error", async () => {
    const report = await fetchResultsReport(apiUrl);
    expect(report.videos.map((video) => video.routeId).toSorted()).toEqual(routeIds.toSorted());
    for (const video of report.videos) {
      expect(video.errors, video.routeId).toEqual([]);
    }
    expect(report.content).toHaveLength(routeIds.length);
  });
});

describe.skipIf(!backendUp || routeIds.length === 0).each(routeIds)("video %s", (routeId) => {
  it("serves its packaging runs, analysis, hints, benchmarks, subtitles and thumbnail", async () => {
    const transcodes = await checkTranscodes(routeId);
    await checkAnalysis(routeId, isFullyProcessed(transcodes));
    await checkLadderHints(routeId, transcodes);
    await checkBenchmarkTraces(routeId, await checkBenchmarks(routeId));
    await checkSubtitles(routeId);
    await checkThumbnail(routeId);
  });
});
