using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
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

[ApiController]
[Route("api/videos")]
public class VideosController : ControllerBase {
    private static readonly JsonSerializerOptions ManifestJson = new() { PropertyNameCaseInsensitive = true };

    private readonly Job _job;
    private readonly AnalysisStore _analysis;
    private readonly MediaPaths _paths;
    private readonly ILogger<VideosController> _logger;

    public VideosController(
        Job job,
        AnalysisStore analysis,
        MediaPaths paths,
        ILogger<VideosController> logger) {
        _job = job;
        _analysis = analysis;
        _paths = paths;
        _logger = logger;
    }

    [HttpGet]
    [ProducesResponseType<ListVideosResponse>(StatusCodes.Status200OK)]
    [ConditionalJson]
    public async Task<IActionResult> ListVideos(CancellationToken cancellationToken) {
        return Ok(await VideoCatalogService.ListPublishedAsync(_job, cancellationToken));
    }

    [HttpGet("{routeId}/transcodes")]
    [ConditionalJson]
    [ProducesResponseType<VideoTranscodesResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ListTranscodes(string routeId, CancellationToken cancellationToken) {
        var response = await VideoCatalogService.ListTranscodesAsync(_job, routeId, cancellationToken);
        return response == null ? NotFound(new { message = "Video not found" }) : Ok(response);
    }

    [HttpGet("{routeId}/analysis")]
    [ConditionalJson]
    [ProducesResponseType<VideoAnalysisResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetAnalysis(string routeId, CancellationToken cancellationToken) {
        var response = await _analysis.GetByRouteIdAsync(routeId, cancellationToken);
        return response == null ? NotFound(new { message = "Video not found" }) : Ok(response);
    }

    [HttpGet("{routeId}/benchmarks")]
    [ConditionalJson]
    [ProducesResponseType<VideoBenchmarksResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ListBenchmarks(string routeId, CancellationToken cancellationToken) {
        var response = await PlaybackBenchmarkStore.ListAsync(_job, routeId, cancellationToken);
        return response == null ? NotFound(new { message = "Video not found" }) : Ok(response);
    }

    [HttpGet("{routeId}/benchmarks/traces")]
    [ConditionalJson]
    [ProducesResponseType<VideoBenchmarkTracesResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ListBenchmarkTraces(string routeId, CancellationToken cancellationToken) {
        var response = await PlaybackBenchmarkStore.ListTracesAsync(_job, routeId, cancellationToken);
        return response == null ? NotFound(new { message = "Video not found" }) : Ok(response);
    }

    [HttpGet("{routeId}/subs")]
    [ProducesResponseType<VideoSubtitlesResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ListSubtitles(string routeId, CancellationToken cancellationToken) {
        var video = await VideoCatalogService.GetByRouteIdAsync(_job, routeId, cancellationToken);
        if (video == null) {
            return NotFound(new { message = "Video not found" });
        }

        var manifestPath = _paths.ResolveSubsManifest(routeId);
        if (manifestPath == null) {
            return Ok(new VideoSubtitlesResponse { RouteId = routeId, Tracks = [], Skipped = [] });
        }

        SubtitleManifest manifest;
        await using (var stream = System.IO.File.OpenRead(manifestPath)) {
            manifest = await JsonSerializer.DeserializeAsync<SubtitleManifest>(stream, ManifestJson, cancellationToken)
                ?? new SubtitleManifest();
        }

        return Ok(new VideoSubtitlesResponse {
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

    [HttpGet("{routeId}/subs/{fileName}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetSubtitleFile(
        string routeId,
        string fileName,
        CancellationToken cancellationToken) {
        var video = await VideoCatalogService.GetByRouteIdAsync(_job, routeId, cancellationToken);
        if (video == null) {
            return NotFound();
        }

        var path = _paths.ResolveSubtitle(routeId, fileName);
        if (path == null) {
            return NotFound();
        }

        Response.Headers.CacheControl = "public, max-age=3600";
        return PhysicalFile(path, "text/vtt; charset=utf-8");
    }

    [HttpGet("{routeId}/thumbnail")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetThumbnail(string routeId, CancellationToken cancellationToken) {
        var video = await VideoCatalogService.GetByRouteIdAsync(_job, routeId, cancellationToken);
        if (video == null) {
            return NotFound();
        }

        var path = _paths.ResolveThumbnail(routeId);
        if (path == null) {
            return NotFound();
        }

        var contentType = path.EndsWith(".webp", StringComparison.OrdinalIgnoreCase)
            ? "image/webp"
            : "image/jpeg";
        // Written once per video, from its source, so it never changes under its URL. A day is kept
        // without asking; after that Last-Modified makes the check a 304.
        Response.Headers.CacheControl = "public, max-age=86400";
        return PhysicalFile(path, contentType);
    }

    /// <summary>
    /// Edits a published video's title and description.
    /// </summary>
    /// <remarks>
    /// The upload-session route can only reach a video through the session that created it, which
    /// is not exposed once the video is published — so this is the only way to rename a clip after
    /// the fact.
    /// </remarks>
    [RequireActionPassword]
    [HttpPatch("{routeId}")]
    [ProducesResponseType<UpdateVideoResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateVideo(
        string routeId,
        [FromBody] UpdateVideoRequest request,
        CancellationToken cancellationToken) {
        var video = await VideoCatalogService.UpdateMetadataAsync(
            _job,
            routeId,
            request.Title,
            request.Description,
            cancellationToken);

        if (video == null) {
            return NotFound(new { message = "Video not found" });
        }

        return Ok(new UpdateVideoResponse {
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
    [RequireActionPassword]
    [HttpPost("{routeId}/ladders/{ladder}/rederive")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> RederiveLadder(
        string routeId,
        string ladder,
        [FromServices] IOptions<LadderDerivationSettings> ladderSettings,
        CancellationToken cancellationToken) {
        if (DerivedLadderKind(ladder) is not { } kind) {
            return BadRequest(new { message = "ladder must be 'dynamic' or 'animation'" });
        }

        var result = await ProcessingPipeline.RederiveLadderAsync(_job, ladderSettings.Value, routeId, kind, cancellationToken);
        return result.Success
            ? Ok(new { routeId, ladder, transcodeId = result.TranscodeId?.ToString("N") })
            : BadRequest(new { message = result.ErrorMessage });
    }

    /// <summary>
    /// Re-runs the refinement of a derived ladder's grid from its stored coarse samples under the
    /// current derivation and settings. Re-derive afterwards to package a ladder from it.
    /// </summary>
    [RequireActionPassword]
    [HttpPost("{routeId}/ladders/{ladder}/refine-grid")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> RefineGrid(
        string routeId,
        string ladder,
        [FromServices] IOptions<LadderDerivationSettings> ladderSettings,
        CancellationToken cancellationToken) {
        if (DerivedLadderKind(ladder) is not { } kind) {
            return BadRequest(new { message = "ladder must be 'dynamic' or 'animation'" });
        }

        var result = await ProcessingPipeline.RefineGridAsync(_job, ladderSettings.Value, routeId, kind, cancellationToken);
        return result.Success
            ? Ok(new { routeId, ladder })
            : BadRequest(new { message = result.ErrorMessage });
    }

    /// <summary>
    /// Recomputes the ladder and tuning comparisons (BD-rates) from the stored measurements, without
    /// encoding or packaging anything — for a change to how they are computed.
    /// </summary>
    [RequireActionPassword]
    [HttpPost("{routeId}/comparisons/recompute")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> RecomputeComparisons(
        string routeId,
        [FromServices] IOptions<LadderDerivationSettings> ladderSettings,
        CancellationToken cancellationToken) {
        var result = await ProcessingPipeline.RecomputeComparisonsAsync(_job, ladderSettings.Value, routeId, cancellationToken);
        return result.Success
            ? Ok(new { routeId })
            : BadRequest(new { message = result.ErrorMessage });
    }

    private static LadderKind? DerivedLadderKind(string token) => token.ToLowerInvariant() switch {
        "dynamic" => LadderKind.Dynamic,
        "animation" => LadderKind.AnimationTuned,
        _ => null
    };

    [RequireActionPassword]
    [HttpDelete("{routeId}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> DeleteVideo(string routeId, CancellationToken cancellationToken) {
        try {
            var deleted = await VideoCatalogService.DeleteByRouteIdAsync(_job, routeId, cancellationToken);
            if (!deleted) {
                return NotFound(new { message = "Video not found" });
            }

            return Ok(new { message = "Video and transcoded versions deleted successfully", routeId });
        } catch (Exception ex) {
            _logger.LogError(ex, "Failed to delete video: {RouteId}", routeId);
            return StatusCode(500, new { message = "Failed to delete video" });
        }
    }
}
