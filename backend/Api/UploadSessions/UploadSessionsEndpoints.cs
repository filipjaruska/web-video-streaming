using Microsoft.AspNetCore.Mvc;

namespace WebWVideoStreamingAPI.Api.UploadSessions;

public sealed class UpdateUploadSessionVideoRequest {
    public string? Title { get; set; }
    public string? Description { get; set; }
}

public sealed class UploadSessionStateDto {
    /// <summary>PascalCase enum name — the frontend compares these literally.</summary>
    public required string Status { get; init; }

    public int ProgressPercent { get; init; }
    public string? CurrentStep { get; init; }

    /// <summary>The pipeline step behind <see cref="CurrentStep"/> (a <see cref="PipelineStep"/> name), or null outside processing.</summary>
    public string? CurrentStepKey { get; init; }

    /// <summary>Progress inside the current step (grid samples, encoded rungs), when it reports any.</summary>
    public int? CurrentStepDone { get; init; }
    public int? CurrentStepTotal { get; init; }
    public DateTime CreatedAtUtc { get; init; }
    public DateTime UpdatedAtUtc { get; init; }
    public DateTime ExpiresAtUtc { get; init; }
    public DateTime? UploadedAtUtc { get; init; }
    public DateTime? CompletedAtUtc { get; init; }
    public DateTime? ProcessingStartedAtUtc { get; init; }
    public int? EstimatedRemainingSeconds { get; init; }

    /// <summary>Videos the worker takes before this one, while the status is Queued; otherwise null.</summary>
    public int? QueuePosition { get; init; }
}

public sealed class UploadSessionVideoDto {
    public required string RouteId { get; init; }
    public string? Title { get; init; }
    public string? Description { get; init; }
    public string? ThumbnailUrl { get; init; }
    public string? OriginalFileName { get; init; }
    public string? StorageKey { get; init; }
    public DateTime CreatedAtUtc { get; init; }
    public DateTime UpdatedAtUtc { get; init; }
    public DateTime? PublishedAtUtc { get; init; }
}

public sealed class UploadSessionResponse {
    public Guid SessionId { get; init; }
    public required string RedirectUrl { get; init; }
    public required UploadSessionStateDto Session { get; init; }
    public required UploadSessionVideoDto Video { get; init; }
}

public static class UploadSessionsEndpoints {
    private const string GetSessionRoute = "GetUploadSession";

    public static void Map(IEndpointRouteBuilder app) {
        var group = app.MapGroup("api/uploadSessions").WithTags("UploadSessions");

        group.MapPost("", CreateSessionAsync)
            .RequireActionPassword()
            .Produces<UploadSessionResponse>(StatusCodes.Status201Created);

        group.MapGet("{sessionId:guid}", GetSessionAsync)
            .WithName(GetSessionRoute)
            .Produces<UploadSessionResponse>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapPatch("{sessionId:guid}/video", UpdateVideoAsync)
            .RequireActionPassword()
            .Produces<UploadSessionResponse>()
            .Produces(StatusCodes.Status404NotFound);

        group.MapPost("{sessionId:guid}/upload", UploadFileAsync)
            .RequireActionPassword()
            .WithMetadata(new RequestSizeLimitAttribute(UploadOptions.MaxBytes))
            .Accepts<IFormFile>("multipart/form-data")
            .Produces<UploadSessionResponse>()
            .Produces(StatusCodes.Status400BadRequest)
            .Produces(StatusCodes.Status404NotFound)
            .Produces(StatusCodes.Status413PayloadTooLarge);
    }

    private static async Task<IResult> CreateSessionAsync(
        Job job,
        IOptions<UploadOptions> uploadOptions,
        CancellationToken cancellationToken) {
        var session = await UploadSessionService.CreateSessionAsync(job, uploadOptions.Value, cancellationToken);
        return Results.CreatedAtRoute(GetSessionRoute, new { sessionId = session.Id }, ToResponse(session, queuePosition: null));
    }

    private static async Task<IResult> GetSessionAsync(Guid sessionId, Job job, CancellationToken cancellationToken) {
        var session = await UploadSessionService.GetSessionAsync(job, sessionId, cancellationToken);
        return session == null
            ? Results.NotFound(new { message = "Upload session not found" })
            : Results.Ok(await RespondAsync(job, session, cancellationToken));
    }

    private static async Task<IResult> UpdateVideoAsync(
        Guid sessionId,
        UpdateUploadSessionVideoRequest request,
        Job job,
        CancellationToken cancellationToken) {
        var session = await UploadSessionService.UpdateVideoMetadataAsync(
            job,
            sessionId,
            request.Title,
            request.Description,
            cancellationToken);

        return session == null
            ? Results.NotFound(new { message = "Upload session not found" })
            : Results.Ok(await RespondAsync(job, session, cancellationToken));
    }

    /// <remarks>
    /// The form is read here rather than bound as an <see cref="IFormFile"/> parameter, to keep the
    /// answers the MVC action gave: a request without a body gets 400, where minimal API binding
    /// would answer 415 and add an antiforgery check MVC never made. A body of another type than
    /// <c>multipart/form-data</c> never gets here: <c>Accepts</c> has routing refuse it with 415,
    /// before the password check, as MVC's action selection did.
    /// </remarks>
    private static async Task<IResult> UploadFileAsync(
        Guid sessionId,
        HttpRequest request,
        Job job,
        ProcessingQueue queue,
        CancellationToken cancellationToken) {
        var file = request.HasFormContentType
            ? (await request.ReadFormAsync(cancellationToken)).Files.GetFile("file")
            : null;
        if (file == null) {
            return Results.BadRequest(new { message = "No file uploaded" });
        }

        await using var stream = file.OpenReadStream();
        var result = await UploadSessionService.UploadFileAsync(
            job,
            sessionId,
            stream,
            file.FileName,
            file.Length,
            file.ContentType,
            cancellationToken);

        if (!result.Success) {
            return result.ErrorCode switch {
                "NotFound" => Results.NotFound(new { message = result.Message }),
                "TooLarge" => Results.Json(new { message = result.Message }, statusCode: StatusCodes.Status413PayloadTooLarge),
                "InvalidType" => Results.BadRequest(new { message = result.Message, allowedTypes = result.AllowedExtensions }),
                _ => Results.BadRequest(new { message = result.Message })
            };
        }

        if (result.VideoId.HasValue) {
            queue.Enqueue(result.VideoId.Value);
        }

        return Results.Ok(await RespondAsync(job, result.Session!, cancellationToken));
    }

    private static async Task<UploadSessionResponse> RespondAsync(Job job, UploadSession session, CancellationToken cancellationToken) =>
        ToResponse(session, await UploadSessionService.QueuePositionAsync(job, session, cancellationToken));

    private static UploadSessionResponse ToResponse(UploadSession session, int? queuePosition) {
        var step = ProcessingEta.ParseLabel(session.CurrentStep);
        return new UploadSessionResponse {
            SessionId = session.Id,
            RedirectUrl = $"/upload/{session.Id}",
            Session = new UploadSessionStateDto {
                Status = session.Status.ToString(),
                ProgressPercent = session.ProgressPercent,
                CurrentStep = session.CurrentStep,
                CurrentStepKey = step?.Step.ToString(),
                CurrentStepDone = step?.Done,
                CurrentStepTotal = step?.Total,
                CreatedAtUtc = session.CreatedAtUtc,
                UpdatedAtUtc = session.UpdatedAtUtc,
                ExpiresAtUtc = session.ExpiresAtUtc,
                UploadedAtUtc = session.UploadedAtUtc,
                CompletedAtUtc = session.CompletedAtUtc,
                ProcessingStartedAtUtc = session.ProcessingStartedAtUtc,
                EstimatedRemainingSeconds = session.EstimatedRemainingSeconds,
                QueuePosition = queuePosition
            },
            Video = new UploadSessionVideoDto {
                RouteId = session.Video.RouteId,
                Title = session.Video.Title,
                Description = session.Video.Description,
                ThumbnailUrl = session.Video.ThumbnailUrl,
                OriginalFileName = session.Video.OriginalFileName,
                // Always equal to the route id; kept on the wire for the frontend's existing shape.
                StorageKey = session.Video.RouteId,
                CreatedAtUtc = session.Video.CreatedAtUtc,
                UpdatedAtUtc = session.Video.UpdatedAtUtc,
                PublishedAtUtc = session.Video.PublishedAtUtc
            }
        };
    }
}
