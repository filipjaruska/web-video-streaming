using System.Collections.Concurrent;

namespace WebWVideoStreamingAPI.Api.Streaming;

public static class HttpRangeEndpoints {
    /// <summary>
    /// Codec of the source's video stream, on the HEAD response. The browser does not expose the codec
    /// of a progressive file, so without this the player page could only guess it. Must be listed
    /// among the CORS exposed headers for the page to read it.
    /// </summary>
    public const string VideoCodecHeader = "X-Video-Codec";

    /// <summary>ffprobe once per source file version, not once per HEAD — a benchmark sends one per run.</summary>
    private static readonly ConcurrentDictionary<string, string> CodecCache = new();

    public static void Map(IEndpointRouteBuilder app) {
        app.MapMethods("api/httprange/{routeId}", [HttpMethods.Get, HttpMethods.Head], StreamVideoAsync)
            .WithTags("HttpRange");
    }

    private static async Task<IResult> StreamVideoAsync(
        string routeId,
        HttpContext context,
        Job job,
        ILoggerFactory loggers,
        CancellationToken cancellationToken) {
        var logger = loggers.CreateLogger(typeof(HttpRangeEndpoints));
        var response = context.Response;
        try {
            var video = await VideoCatalogService.GetByRouteIdAsync(job, routeId, cancellationToken);
            if (video == null || video.PublishedAtUtc == null) {
                logger.LogWarning("Video not found for {RouteId}", routeId);
                return Results.NotFound(new { message = "Video not found" });
            }

            var videoPath = job.Media.Paths.ResolveSource(routeId);
            if (videoPath == null) {
                logger.LogWarning("Source file missing for {RouteId}", routeId);
                return Results.NotFound(new { message = "Video not found" });
            }

            // Expose transferSize to cross-origin Resource Timing (stats panel).
            response.Headers["Timing-Allow-Origin"] = "*";

            var contentType = string.IsNullOrWhiteSpace(video.SourceContentType)
                ? "video/mp4"
                : video.SourceContentType;

            if (HttpMethods.IsHead(context.Request.Method)) {
                var file = new FileInfo(videoPath);
                if (await ReadVideoCodecAsync(job.Media, file, cancellationToken) is { } codec) {
                    response.Headers[VideoCodecHeader] = codec;
                }

                response.ContentType = contentType;
                response.ContentLength = file.Length;
                response.Headers.AcceptRanges = "bytes";
                return Results.Ok();
            }

            return Results.Stream(File.OpenRead(videoPath), contentType, enableRangeProcessing: true);
        } catch (Exception ex) {
            logger.LogError(ex, "Error streaming video {RouteId}", routeId);
            return Results.Json(new { message = "Error streaming video", error = ex.Message }, statusCode: StatusCodes.Status500InternalServerError);
        }
    }

    /// <summary>The first video stream's <c>codec_name</c> (h264, hevc, av1…), or null when unreadable.</summary>
    private static async Task<string?> ReadVideoCodecAsync(Media media, FileInfo file, CancellationToken cancellationToken) {
        var key = $"{file.FullName}|{file.Length}|{file.LastWriteTimeUtc.Ticks}";
        if (CodecCache.TryGetValue(key, out var cached)) {
            return cached;
        }

        var probe = await MediaProbe.ProbeAsync(media, file.FullName, cancellationToken);
        using var document = probe.ProbeData;
        if (document == null || !document.RootElement.TryGetProperty("streams", out var streams)) {
            return null;
        }

        foreach (var stream in streams.EnumerateArray()) {
            if (stream.TryGetProperty("codec_type", out var type) && type.GetString() == "video" &&
                stream.TryGetProperty("codec_name", out var name) && name.GetString() is { Length: > 0 } codec) {
                CodecCache[key] = codec;
                return codec;
            }
        }

        return null;
    }
}
