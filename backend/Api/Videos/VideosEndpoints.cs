using System.Text.Json;
using WebWVideoStreamingAPI.Analysis;

namespace WebWVideoStreamingAPI.Api.Videos;

public sealed class SubtitleTrackDto {
    public required string Id { get; init; }
    public required string Language { get; init; }
    public required string Label { get; init; }
    public required string Url { get; init; }
}

public sealed class SkippedSubtitleDto {
    public required string Id { get; init; }
    public required string Language { get; init; }
    public required string Label { get; init; }
    public required string Reason { get; init; }
}

public sealed class VideoSubtitlesResponse {
    public required string RouteId { get; init; }
    public required IReadOnlyList<SubtitleTrackDto> Tracks { get; init; }
    public required IReadOnlyList<SkippedSubtitleDto> Skipped { get; init; }
}

public sealed class UpdateVideoRequest {
    public string? Title { get; set; }
    public string? Description { get; set; }
}

public sealed class UpdateVideoResponse {
    public required string RouteId { get; init; }
    public string? Title { get; init; }
    public string? Description { get; init; }
}

public static class VideosEndpoints {
    private static readonly JsonSerializerOptions ManifestJson = new() { PropertyNameCaseInsensitive = true };

    public static void Map(IEndpointRouteBuilder app) {
        var group = app.MapGroup("api/videos").WithTags("Videos");

        group.MapGet("", ListVideosAsync)
            .WithConditionalJson()
            .Produces<ListVideosResponse>();

        group.MapGet("{routeId}/transcodes", ListTranscodesAsync)
            .WithConditionalJson()
            .Produces<VideoTranscodesResponse>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapGet("{routeId}/transcodes/{transcodeId:guid}/hints", GetLadderHintsAsync)
            .Produces<LadderHintsDocument>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapGet("{routeId}/analysis", GetAnalysisAsync)
            .WithConditionalJson()
            .Produces<VideoAnalysisResponse>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapGet("{routeId}/benchmarks", ListBenchmarksAsync)
            .WithConditionalJson()
            .Produces<VideoBenchmarksResponse>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapGet("{routeId}/benchmarks/traces", ListBenchmarkTracesAsync)
            .WithConditionalJson()
            .Produces<VideoBenchmarkTracesResponse>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapGet("{routeId}/subs", ListSubtitlesAsync)
            .Produces<VideoSubtitlesResponse>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapGet("{routeId}/subs/{fileName}", GetSubtitleFileAsync)
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status404NotFound);

        group.MapGet("{routeId}/thumbnail", GetThumbnailAsync)
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status404NotFound);

        group.MapPatch("{routeId}", UpdateVideoAsync)
            .RequireActionPassword()
            .Produces<UpdateVideoResponse>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapPost("{routeId}/ladders/{ladder}/rederive", RederiveLadderAsync)
            .RequireActionPassword()
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest);

        group.MapPost("{routeId}/ladders/{ladder}/refine-grid", RefineGridAsync)
            .RequireActionPassword()
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest);

        group.MapPost("{routeId}/ablation", QueueTuneAblationAsync)
            .RequireActionPassword()
            .Produces(StatusCodes.Status202Accepted)
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound);

        group.MapPost("{routeId}/comparisons/recompute", RecomputeComparisonsAsync)
            .RequireActionPassword()
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status400BadRequest);

        group.MapPost("{routeId}/benchmarks/rescore-end-of-media", RescoreEndOfMediaAsync)
            .RequireActionPassword()
            .Produces<EndOfMediaRescoreResult>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapDelete("{routeId}", DeleteVideoAsync)
            .RequireActionPassword()
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status404NotFound);
    }

    private static async Task<IResult> ListVideosAsync(Job job, CancellationToken cancellationToken) =>
        Results.Ok(await VideoCatalogService.ListPublishedAsync(job, cancellationToken));

    private static async Task<IResult> ListTranscodesAsync(string routeId, Job job, CancellationToken cancellationToken) {
        var response = await VideoCatalogService.ListTranscodesAsync(job, routeId, cancellationToken);
        return response == null ? Results.NotFound(new { message = "Video not found" }) : Results.Ok(response);
    }

    /// <summary>
    /// A packaged ladder's hints. Cached for a day once every rung has been scored, since packaged
    /// files never change; revalidated before that, because the scores arrive after packaging.
    /// </summary>
    private static async Task<IResult> GetLadderHintsAsync(
        string routeId,
        Guid transcodeId,
        Job job,
        HttpResponse response,
        CancellationToken cancellationToken) {
        var hints = await LadderHints.LoadAsync(job, routeId, transcodeId, cancellationToken);
        if (hints == null) {
            return Results.NotFound(new { message = "Ladder not found" });
        }

        var complete = hints.Rungs.Count > 0 && hints.Rungs.All(rung =>
            rung.Vmaf != null && rung.Segments.All(segment => segment.Vmaf != null));
        response.Headers.CacheControl = complete ? "public, max-age=86400" : "no-cache";
        return Results.Ok(hints);
    }

    private static async Task<IResult> GetAnalysisAsync(string routeId, Job job, CancellationToken cancellationToken) {
        var response = await job.Store.GetByRouteIdAsync(routeId, cancellationToken);
        return response == null ? Results.NotFound(new { message = "Video not found" }) : Results.Ok(response);
    }

    private static async Task<IResult> ListBenchmarksAsync(string routeId, Job job, CancellationToken cancellationToken) {
        var response = await PlaybackBenchmarkStore.ListAsync(job, routeId, cancellationToken);
        return response == null ? Results.NotFound(new { message = "Video not found" }) : Results.Ok(response);
    }

    private static async Task<IResult> ListBenchmarkTracesAsync(string routeId, Job job, CancellationToken cancellationToken) {
        var response = await PlaybackBenchmarkStore.ListTracesAsync(job, routeId, cancellationToken);
        return response == null ? Results.NotFound(new { message = "Video not found" }) : Results.Ok(response);
    }

    private static async Task<IResult> ListSubtitlesAsync(string routeId, Job job, CancellationToken cancellationToken) {
        var video = await VideoCatalogService.GetByRouteIdAsync(job, routeId, cancellationToken);
        if (video == null) {
            return Results.NotFound(new { message = "Video not found" });
        }

        var manifestPath = job.Media.Paths.ResolveSubsManifest(routeId);
        if (manifestPath == null) {
            return Results.Ok(new VideoSubtitlesResponse { RouteId = routeId, Tracks = [], Skipped = [] });
        }

        SubtitleManifest manifest;
        await using (var stream = File.OpenRead(manifestPath)) {
            manifest = await JsonSerializer.DeserializeAsync<SubtitleManifest>(stream, ManifestJson, cancellationToken)
                ?? new SubtitleManifest();
        }

        return Results.Ok(new VideoSubtitlesResponse {
            RouteId = routeId,
            // The URL is derived from the route, not stored, so it is built here.
            Tracks = manifest.Tracks.Select(track => new SubtitleTrackDto {
                Id = track.Id,
                Language = track.Language,
                Label = track.Label,
                Url = $"/api/videos/{routeId}/subs/{track.FileName}"
            }).ToList(),
            Skipped = manifest.Skipped.Select(item => new SkippedSubtitleDto {
                Id = item.Id,
                Language = item.Language,
                Label = item.Label,
                Reason = item.Reason
            }).ToList()
        });
    }


    private static async Task<IResult> GetSubtitleFileAsync(
        string routeId,
        string fileName,
        Job job,
        HttpResponse response,
        CancellationToken cancellationToken) {
        var video = await VideoCatalogService.GetByRouteIdAsync(job, routeId, cancellationToken);
        if (video == null) {
            return ProblemResults.NotFound();
        }

        var path = job.Media.Paths.ResolveSubtitle(routeId, fileName);
        if (path == null) {
            return ProblemResults.NotFound();
        }

        response.Headers.CacheControl = "public, max-age=3600";
        return TypedResults.PhysicalFile(path, "text/vtt; charset=utf-8");
    }

    private static async Task<IResult> GetThumbnailAsync(
        string routeId,
        Job job,
        HttpResponse response,
        CancellationToken cancellationToken) {
        var video = await VideoCatalogService.GetByRouteIdAsync(job, routeId, cancellationToken);
        if (video == null) {
            return ProblemResults.NotFound();
        }

        var path = job.Media.Paths.ResolveThumbnail(routeId);
        if (path == null) {
            return ProblemResults.NotFound();
        }

        var contentType = path.EndsWith(".webp", StringComparison.OrdinalIgnoreCase)
            ? "image/webp"
            : "image/jpeg";
        // Written once per video, from its source, so it never changes under its URL. A day is kept
        // without asking; after that Last-Modified makes the check a 304.
        response.Headers.CacheControl = "public, max-age=86400";
        return TypedResults.PhysicalFile(path, contentType);
    }

    /// <summary>
    /// Edits a published video's title and description.
    /// </summary>
    /// <remarks>
    /// The upload-session route can only reach a video through the session that created it, which
    /// is not exposed once the video is published — so this is the only way to rename a clip after
    /// the fact.
    /// </remarks>
    private static async Task<IResult> UpdateVideoAsync(
        string routeId,
        UpdateVideoRequest request,
        Job job,
        CancellationToken cancellationToken) {
        var video = await VideoCatalogService.UpdateMetadataAsync(
            job,
            routeId,
            request.Title,
            request.Description,
            cancellationToken);

        if (video == null) {
            return Results.NotFound(new { message = "Video not found" });
        }

        return Results.Ok(new UpdateVideoResponse {
            RouteId = video.RouteId,
            Title = video.Title,
            Description = video.Description
        });
    }

    /// <summary>
    /// Re-derives and re-packages a derived ladder ("dynamic" or "animation") from the grids already
    /// stored, replacing the previous one — for a change to the derivation, without re-running the
    /// grids. Synchronous: the response comes once the new ladder is packaged and verified.
    /// </summary>
    private static async Task<IResult> RederiveLadderAsync(
        string routeId,
        string ladder,
        Job job,
        IOptions<LadderRules> ladderRules,
        CancellationToken cancellationToken) {
        if (DerivedLadderKind(ladder) is not { } kind) {
            return Results.BadRequest(new { message = "ladder must be 'dynamic' or 'animation'" });
        }

        var result = await ProcessingPipeline.RederiveLadderAsync(job, ladderRules.Value, routeId, kind, cancellationToken);
        return result.Success
            ? Results.Ok(new { routeId, ladder, transcodeId = result.TranscodeId?.ToString("N") })
            : Results.BadRequest(new { message = result.ErrorMessage });
    }

    /// <summary>
    /// Re-runs the refinement of a derived ladder's grid from its stored coarse samples under the
    /// current derivation and settings. Re-derive afterwards to package a ladder from it.
    /// </summary>
    private static async Task<IResult> RefineGridAsync(
        string routeId,
        string ladder,
        Job job,
        IOptions<LadderRules> ladderRules,
        CancellationToken cancellationToken) {
        if (DerivedLadderKind(ladder) is not { } kind) {
            return Results.BadRequest(new { message = "ladder must be 'dynamic' or 'animation'" });
        }

        var result = await ProcessingPipeline.RefineGridAsync(job, ladderRules.Value, routeId, kind, cancellationToken);
        return result.Success
            ? Results.Ok(new { routeId, ladder })
            : Results.BadRequest(new { message = result.ErrorMessage });
    }

    /// <summary>
    /// Queues the animation tune taken apart on a published video. It runs after any processing
    /// already queued and takes about two encode grids, so the response only says it is queued.
    /// Progress and results appear in the video's analysis under the static ladder. Asking again
    /// resumes from the samples already stored.
    /// </summary>
    private static async Task<IResult> QueueTuneAblationAsync(
        string routeId,
        Job job,
        ProcessingQueue queue,
        IOptions<LadderRules> ladderRules,
        CancellationToken cancellationToken) {
        var blocker = await ProcessingPipeline.TuneAblationBlockerAsync(job, ladderRules.Value, routeId, cancellationToken);
        if (blocker == ProcessingPipeline.VideoNotFound) {
            return Results.NotFound(new { message = blocker });
        }

        if (blocker != null) {
            return Results.BadRequest(new { message = blocker });
        }

        queue.Enqueue(new TuneAblationJob(routeId));
        return Results.Accepted(value: new { routeId, queued = true });
    }

    /// <summary>
    /// Recomputes the ladder and tuning comparisons (BD-rates) from the stored measurements, without
    /// encoding or packaging anything — for a change to how they are computed.
    /// </summary>
    private static async Task<IResult> RecomputeComparisonsAsync(
        string routeId,
        Job job,
        IOptions<LadderRules> ladderRules,
        CancellationToken cancellationToken) {
        var result = await ProcessingPipeline.RecomputeComparisonsAsync(job, ladderRules.Value, routeId, cancellationToken);
        return result.Success
            ? Results.Ok(new { routeId })
            : Results.BadRequest(new { message = result.ErrorMessage });
    }

    /// <summary>
    /// Scores again the stored runs whose final wait was the end of the video rather than a stall
    /// (see <see cref="BenchmarkEndOfMedia"/>). Nothing is played; the traces stay as recorded.
    /// </summary>
    private static async Task<IResult> RescoreEndOfMediaAsync(string routeId, Job job, CancellationToken cancellationToken) {
        var result = await BenchmarkEndOfMedia.RescoreAsync(job, routeId, cancellationToken);
        return result == null ? Results.NotFound(new { message = "Video not found" }) : Results.Ok(result);
    }

    private static LadderKind? DerivedLadderKind(string token) => token.ToLowerInvariant() switch {
        "dynamic" => LadderKind.Dynamic,
        "animation" => LadderKind.AnimationTuned,
        _ => null
    };

    private static async Task<IResult> DeleteVideoAsync(
        string routeId,
        Job job,
        ILoggerFactory loggers,
        CancellationToken cancellationToken) {
        try {
            var deleted = await VideoCatalogService.DeleteByRouteIdAsync(job, routeId, cancellationToken);
            if (!deleted) {
                return Results.NotFound(new { message = "Video not found" });
            }

            return Results.Ok(new { message = "Video and transcoded versions deleted successfully", routeId });
        } catch (Exception ex) {
            loggers.CreateLogger(typeof(VideosEndpoints)).LogError(ex, "Failed to delete video: {RouteId}", routeId);
            return Results.Json(new { message = "Failed to delete video" }, statusCode: StatusCodes.Status500InternalServerError);
        }
    }
}
