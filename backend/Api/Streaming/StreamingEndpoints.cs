namespace WebWVideoStreamingAPI.Api.Streaming;

/// <summary>
/// Serves packaged HLS and DASH. Both formats answer the same four questions — with or without an
/// explicit transcode id, manifest or segment — so they share one implementation and differ only
/// in which file the request resolves to.
/// </summary>
public static class StreamingEndpoints {
    private const string HlsPlaylistType = "application/vnd.apple.mpegurl";
    private const string DashManifestType = "application/dash+xml";

    public static void Map(IEndpointRouteBuilder app) {
        // —— HLS ——————————————————————————————————————————————————————————————

        var hls = app.MapGroup("api/hls/{routeId}").WithTags("Streaming");

        hls.MapGet("master.m3u8", (string routeId, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeAsync(job, response, routeId, null, id => job.Media.Paths.ResolveHlsManifest(routeId, id), HlsPlaylistType, requireHls: true, cancellationToken));

        hls.MapGet("t/{transcodeId}/master.m3u8", (string routeId, string transcodeId, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeAsync(job, response, routeId, transcodeId, id => job.Media.Paths.ResolveHlsManifest(routeId, id), HlsPlaylistType, requireHls: true, cancellationToken));

        hls.MapGet("{quality}.m3u8", (string routeId, string quality, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeAsync(job, response, routeId, null, id => job.Media.Paths.ResolveHlsPlaylist(routeId, id, quality), HlsPlaylistType, requireHls: true, cancellationToken));

        hls.MapGet("t/{transcodeId}/{quality}.m3u8", (string routeId, string transcodeId, string quality, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeAsync(job, response, routeId, transcodeId, id => job.Media.Paths.ResolveHlsPlaylist(routeId, id, quality), HlsPlaylistType, requireHls: true, cancellationToken));

        hls.MapGet("{segment}", (string routeId, string segment, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeSegmentAsync(job, response, routeId, null, id => job.Media.Paths.ResolveHlsSegment(routeId, id, segment), segment, MediaPaths.IsHlsSegmentName, HlsSegmentType(segment), requireHls: true, cancellationToken));

        hls.MapGet("t/{transcodeId}/{segment}", (string routeId, string transcodeId, string segment, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeSegmentAsync(job, response, routeId, transcodeId, id => job.Media.Paths.ResolveHlsSegment(routeId, id, segment), segment, MediaPaths.IsHlsSegmentName, HlsSegmentType(segment), requireHls: true, cancellationToken));

        // —— DASH —————————————————————————————————————————————————————————————

        var dash = app.MapGroup("api/dash/{routeId}").WithTags("Streaming");

        dash.MapGet("manifest.mpd", (string routeId, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeAsync(job, response, routeId, null, id => job.Media.Paths.ResolveDashManifest(routeId, id), DashManifestType, requireHls: false, cancellationToken));

        dash.MapGet("t/{transcodeId}/manifest.mpd", (string routeId, string transcodeId, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeAsync(job, response, routeId, transcodeId, id => job.Media.Paths.ResolveDashManifest(routeId, id), DashManifestType, requireHls: false, cancellationToken));

        dash.MapGet("{segment}", (string routeId, string segment, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeSegmentAsync(job, response, routeId, null, id => job.Media.Paths.ResolveDashSegment(routeId, id, segment), segment, MediaPaths.IsDashSegmentName, "video/mp4", requireHls: false, cancellationToken));

        dash.MapGet("t/{transcodeId}/{segment}", (string routeId, string transcodeId, string segment, Job job, HttpResponse response, CancellationToken cancellationToken) =>
            ServeSegmentAsync(job, response, routeId, transcodeId, id => job.Media.Paths.ResolveDashSegment(routeId, id, segment), segment, MediaPaths.IsDashSegmentName, "video/mp4", requireHls: false, cancellationToken));
    }

    // —— Shared ———————————————————————————————————————————————————————————

    /// <summary>
    /// HLS segments are fMP4 now; <c>.ts</c> remains for runs packaged before the switch, and each
    /// must be served with its own type or MSE rejects the append.
    /// </summary>
    private static string HlsSegmentType(string segment) =>
        segment.EndsWith(".ts", StringComparison.OrdinalIgnoreCase) ? "video/mp2t" : "video/mp4";

    private static async Task<IResult> ServeAsync(
        Job job,
        HttpResponse response,
        string routeId,
        string? transcodeId,
        Func<Guid, string?> resolveFile,
        string contentType,
        bool requireHls,
        CancellationToken cancellationToken) {
        var resolved = await ResolveTranscodeIdAsync(job, routeId, transcodeId, requireHls, cancellationToken);
        if (resolved == null) {
            return ProblemResults.NotFound();
        }

        var filePath = resolveFile(resolved.Value);
        if (filePath == null) {
            return ProblemResults.NotFound();
        }

        ApplyCachePolicy(response, transcodeId);
        return TypedResults.PhysicalFile(filePath, contentType);
    }

    /// <summary>
    /// Segments answer 400 rather than 404 when the name is not a segment at all — this route is
    /// the catch-all for its prefix, so a bad path lands here.
    /// </summary>
    private static async Task<IResult> ServeSegmentAsync(
        Job job,
        HttpResponse response,
        string routeId,
        string? transcodeId,
        Func<Guid, string?> resolveFile,
        string segment,
        Func<string, bool> isSegmentName,
        string contentType,
        bool requireHls,
        CancellationToken cancellationToken) {
        var resolved = await ResolveTranscodeIdAsync(job, routeId, transcodeId, requireHls, cancellationToken);
        var filePath = resolved == null ? null : resolveFile(resolved.Value);

        if (filePath == null) {
            return isSegmentName(segment)
                ? ProblemResults.NotFound()
                : Results.Text("Invalid segment", "text/plain; charset=utf-8", statusCode: StatusCodes.Status400BadRequest);
        }

        ApplyCachePolicy(response, transcodeId);
        return TypedResults.PhysicalFile(filePath, contentType);
    }

    /// <summary>
    /// Explicit caching instead of the browser's heuristic, which kept these files for a tenth of their
    /// age and let repeated benchmark runs play from cache without touching the shaped network.
    /// </summary>
    /// <remarks>
    /// Files addressed by transcode id never change once packaged, so viewers may keep them for a day.
    /// The routes without an id serve whichever ladder is currently active, which changes when a
    /// derived ladder finishes, so those are revalidated. Benchmark runs add a per-run query token on
    /// the client and therefore miss the cache either way.
    /// </remarks>
    private static void ApplyCachePolicy(HttpResponse response, string? transcodeId) {
        response.Headers.CacheControl = string.IsNullOrWhiteSpace(transcodeId)
            ? "no-cache"
            : "public, max-age=86400";
    }

    private static async Task<Guid?> ResolveTranscodeIdAsync(
        Job job,
        string routeId,
        string? requestedTranscodeId,
        bool requireHls,
        CancellationToken cancellationToken) {
        Guid? parsed = null;
        if (!string.IsNullOrWhiteSpace(requestedTranscodeId)) {
            if (!Guid.TryParse(requestedTranscodeId, out var guid)) {
                return null;
            }

            parsed = guid;
        }

        return await VideoCatalogService.ResolveStreamTranscodeIdAsync(
            job,
            routeId,
            parsed,
            requireHls: requireHls,
            requireDash: !requireHls,
            cancellationToken);
    }
}
