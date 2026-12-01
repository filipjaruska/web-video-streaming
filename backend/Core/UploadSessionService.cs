using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using WebWVideoStreamingAPI.Analysis;

namespace WebWVideoStreamingAPI.Core;

public sealed class SessionUploadResult {
    public bool Success { get; init; }
    public string? ErrorCode { get; init; }
    public string? Message { get; init; }
    public string[]? AllowedExtensions { get; init; }
    public UploadSession? Session { get; init; }
    public Guid? VideoId { get; init; }
}

public static class UploadSessionService {
    private static readonly string[] AllowedExtensions = [".mp4", ".mov", ".avi", ".mkv", ".webm"];

    private static ILogger Log(Job job) => job.Logger(typeof(UploadSessionService));

    public static async Task<UploadSession> CreateSessionAsync(Job job, UploadOptions options, CancellationToken cancellationToken = default) {
        await ExpireAbandonedSessionsAsync(job, cancellationToken);

        var now = DateTime.UtcNow;
        var video = new Video {
            Id = Guid.NewGuid(),
            RouteId = await GenerateUniqueRouteIdAsync(job, cancellationToken),
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };

        var session = new UploadSession {
            Id = Guid.NewGuid(),
            VideoId = video.Id,
            Video = video,
            Status = UploadSessionStatus.AwaitingUpload,
            ProgressPercent = 0,
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
            ExpiresAtUtc = now.Add(options.AwaitingUploadTtl)
        };

        job.Db.Videos.Add(video);
        job.Db.UploadSessions.Add(session);
        await job.Db.SaveChangesAsync(cancellationToken);

        Log(job).LogInformation(
            "Created upload session {SessionId} for draft video {VideoId} ({RouteId})",
            session.Id,
            video.Id,
            video.RouteId);
        return session;
    }

    public static async Task<UploadSession?> GetSessionAsync(Job job, Guid sessionId, CancellationToken cancellationToken = default) {
        await ExpireAbandonedSessionsAsync(job, cancellationToken);
        return await FindLiveSessionAsync(job, sessionId, cancellationToken);
    }

    public static async Task<UploadSession?> UpdateVideoMetadataAsync(
        Job job,
        Guid sessionId,
        string? title,
        string? description,
        CancellationToken cancellationToken = default) {
        await ExpireAbandonedSessionsAsync(job, cancellationToken);

        var session = await FindLiveSessionAsync(job, sessionId, cancellationToken);
        if (session == null) {
            return null;
        }

        var now = DateTime.UtcNow;
        session.Video.Title = Trim(title, 200);
        session.Video.Description = Trim(description, 4000);
        session.Video.UpdatedAtUtc = now;
        session.UpdatedAtUtc = now;

        await job.Db.SaveChangesAsync(cancellationToken);
        return session;
    }

    public static async Task<SessionUploadResult> UploadFileAsync(
        Job job,
        Guid sessionId,
        Stream content,
        string fileName,
        long fileSize,
        string? contentType,
        CancellationToken cancellationToken = default) {
        await ExpireAbandonedSessionsAsync(job, cancellationToken);

        var session = await FindLiveSessionAsync(job, sessionId, cancellationToken);
        if (session == null) {
            return Fail("NotFound", "Upload session not found");
        }

        if (session.Status is not (UploadSessionStatus.AwaitingUpload or UploadSessionStatus.Failed)) {
            return Fail("InvalidState", $"Session cannot accept uploads in status {session.Status}", session);
        }

        if (fileSize == 0) {
            return Fail("NoFile", "No file uploaded", session);
        }

        if (fileSize > UploadOptions.MaxBytes) {
            return Fail(
                "TooLarge",
                $"File size exceeds maximum limit of {UploadOptions.MaxBytes / (1024 * 1024)} MB",
                session);
        }

        if (!AllowedExtensions.Contains(Path.GetExtension(fileName).ToLowerInvariant())) {
            return new SessionUploadResult {
                Success = false,
                ErrorCode = "InvalidType",
                Message = "Invalid file type",
                AllowedExtensions = AllowedExtensions,
                Session = session
            };
        }

        session.Status = UploadSessionStatus.Uploading;
        session.ProgressPercent = 5;
        session.CurrentStep = "Uploading file";
        session.UpdatedAtUtc = DateTime.UtcNow;
        await job.Db.SaveChangesAsync(cancellationToken);

        try {
            await job.Media.Paths.SaveSourceAsync(session.Video.RouteId, content, cancellationToken);

            var uploadedAt = DateTime.UtcNow;
            // Processing starts when the worker reaches this video, which sets the status itself.
            session.Status = UploadSessionStatus.Queued;
            session.ProgressPercent = ProcessingEta.PercentFor(PipelineStep.Starting);
            session.CurrentStep = "Waiting for processing";
            // A retry after a failed run starts over; the earlier run's timing describes nothing now.
            session.ProcessingStartedAtUtc = null;
            session.CompletedAtUtc = null;
            session.EstimatedRemainingSeconds = null;
            session.UploadedAtUtc = uploadedAt;
            session.UpdatedAtUtc = uploadedAt;
            session.Video.OriginalFileName = Path.GetFileName(fileName);
            session.Video.SourceContentType = string.IsNullOrWhiteSpace(contentType) ? "video/mp4" : contentType;
            session.Video.SourceSizeBytes = fileSize;
            session.Video.PublishedAtUtc = uploadedAt;
            session.Video.UpdatedAtUtc = uploadedAt;

            await job.Db.SaveChangesAsync(cancellationToken);

            Log(job).LogInformation(
                "Uploaded source for session {SessionId} route {RouteId} ({Size} bytes)",
                session.Id,
                session.Video.RouteId,
                fileSize);

            return new SessionUploadResult {
                Success = true,
                Session = session,
                VideoId = session.Video.Id
            };
        } catch (Exception ex) {
            Log(job).LogError(ex, "Upload failed for session {SessionId}", sessionId);
            session.Status = UploadSessionStatus.Failed;
            session.CurrentStep = null;
            session.EstimatedRemainingSeconds = null;
            session.UpdatedAtUtc = DateTime.UtcNow;
            await job.Db.SaveChangesAsync(cancellationToken);
            return Fail("UploadFailed", ex.Message, session);
        }
    }

    /// <summary>
    /// How many videos the worker takes before this one: the one processing and every video queued
    /// earlier. Null when the session is not queued.
    /// </summary>
    public static async Task<int?> QueuePositionAsync(Job job, UploadSession session, CancellationToken cancellationToken = default) {
        if (session.Status != UploadSessionStatus.Queued) {
            return null;
        }

        // The worker drains its queue in upload order.
        return await job.Db.UploadSessions.CountAsync(
            other => other.Id != session.Id &&
                     (other.Status == UploadSessionStatus.Processing ||
                      (other.Status == UploadSessionStatus.Queued && other.UploadedAtUtc < session.UploadedAtUtc)),
            cancellationToken);
    }

    private static Task<UploadSession?> FindLiveSessionAsync(Job job, Guid sessionId, CancellationToken cancellationToken) {
        return job.Db.UploadSessions
            .Include(session => session.Video)
            .FirstOrDefaultAsync(
                session => session.Id == sessionId && session.Status != UploadSessionStatus.Expired,
                cancellationToken);
    }

    /// <summary>Reaps sessions that were created but never uploaded to, deleting their draft video.</summary>
    private static async Task ExpireAbandonedSessionsAsync(Job job, CancellationToken cancellationToken) {
        var now = DateTime.UtcNow;
        var stale = await job.Db.UploadSessions
            .Include(session => session.Video)
            .Where(session =>
                session.Status == UploadSessionStatus.AwaitingUpload &&
                session.ExpiresAtUtc <= now)
            .ToListAsync(cancellationToken);

        if (stale.Count == 0) {
            return;
        }

        foreach (var session in stale) {
            job.Media.Paths.DeleteVideoTree(session.Video.RouteId);
        }

        // Analysis reports have no FK, so they are removed explicitly before the cascade. A draft
        // that was never uploaded to should have none, but a crashed run could have left one.
        await job.Store.DeleteForVideosAsync(
            stale.Select(session => session.VideoId),
            [],
            cancellationToken);

        job.Db.UploadSessions.RemoveRange(stale);
        job.Db.Videos.RemoveRange(stale.Select(session => session.Video));
        await job.Db.SaveChangesAsync(cancellationToken);

        Log(job).LogInformation("Expired {Count} abandoned upload sessions", stale.Count);
    }

    private static async Task<string> GenerateUniqueRouteIdAsync(Job job, CancellationToken cancellationToken) {
        for (var attempt = 0; attempt < 10; attempt++) {
            var candidate = CreateRouteId();
            if (!await job.Db.Videos.AnyAsync(video => video.RouteId == candidate, cancellationToken)) {
                return candidate;
            }
        }

        throw new InvalidOperationException("Failed to generate a unique video route ID.");
    }

    /// <summary>11-character URL-safe base64 id, the shape route ids have always had.</summary>
    private static string CreateRouteId() {
        Span<byte> bytes = stackalloc byte[8];
        RandomNumberGenerator.Fill(bytes);

        return Convert.ToBase64String(bytes)
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');
    }

    private static string? Trim(string? value, int maxLength) {
        if (string.IsNullOrWhiteSpace(value)) {
            return null;
        }

        var trimmed = value.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }

    private static SessionUploadResult Fail(string errorCode, string message, UploadSession? session = null) {
        return new SessionUploadResult {
            Success = false,
            ErrorCode = errorCode,
            Message = message,
            Session = session
        };
    }
}
