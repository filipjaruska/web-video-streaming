using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using WebWVideoStreamingAPI.Analysis;

namespace WebWVideoStreamingAPI.Core;

/// <summary>Work that runs ffmpeg for long enough to need the queue.</summary>
public abstract record QueuedWork;

/// <summary>The processing of an uploaded video.</summary>
public sealed record VideoProcessingJob(Guid VideoId) : QueuedWork;

/// <summary>
/// The animation tune taken apart on a published video. Not recovered after a restart: its samples
/// are stored as they are taken, so asking for it again resumes it.
/// </summary>
public sealed record TuneAblationJob(string RouteId) : QueuedWork;

/// <summary>In-process queue of post-upload processing and other long jobs.</summary>
public sealed class ProcessingQueue {
    private readonly Channel<QueuedWork> _channel =
        Channel.CreateUnbounded<QueuedWork>(new UnboundedChannelOptions {
            SingleReader = true,
            SingleWriter = false
        });

    public void Enqueue(Guid videoId) {
        _channel.Writer.TryWrite(new VideoProcessingJob(videoId));
    }

    public void Enqueue(QueuedWork work) {
        _channel.Writer.TryWrite(work);
    }

    public IAsyncEnumerable<QueuedWork> ReadAllAsync(CancellationToken cancellationToken) {
        return _channel.Reader.ReadAllAsync(cancellationToken);
    }
}

/// <summary>
/// Drains the processing queue one job at a time. Single-reader by design — the pipeline saturates
/// the CPU with ffmpeg, so running jobs concurrently would only make each one slower.
/// </summary>
public sealed class ProcessingWorker : BackgroundService {
    private readonly ProcessingQueue _queue;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<ProcessingWorker> _logger;

    public ProcessingWorker(
        ProcessingQueue queue,
        IServiceScopeFactory scopeFactory,
        ILogger<ProcessingWorker> logger) {
        _queue = queue;
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken) {
        _logger.LogInformation("Video processing worker started");

        try {
            await RecoverAsync(stoppingToken);
        } catch (Exception ex) when (ex is not OperationCanceledException) {
            _logger.LogError(ex, "Could not recover processing jobs from before the restart");
        }

        await foreach (var work in _queue.ReadAllAsync(stoppingToken)) {
            try {
                using var scope = _scopeFactory.CreateScope();
                var job = scope.ServiceProvider.GetRequiredService<Job>();
                var rules = scope.ServiceProvider.GetRequiredService<IOptions<LadderRules>>().Value;

                switch (work) {
                    case VideoProcessingJob processing:
                        await ProcessAsync(job, rules, processing.VideoId, stoppingToken);
                        break;
                    case TuneAblationJob ablation:
                        var result = await ProcessingPipeline.RunTuneAblationAsync(job, rules, ablation.RouteId, stoppingToken);
                        if (!result.Success) {
                            _logger.LogWarning("Tune ablation failed for {RouteId}: {Error}", ablation.RouteId, result.ErrorMessage);
                        }
                        break;
                }
            } catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) {
                break;
            } catch (Exception ex) {
                _logger.LogError(ex, "Queued work crashed: {Work}", work);
            }
        }

        _logger.LogInformation("Video processing worker stopped");
    }

    private async Task ProcessAsync(Job job, LadderRules rules, Guid videoId, CancellationToken stoppingToken) {
        var result = await ProcessingPipeline.RunAsync(job, rules, videoId, stoppingToken);

        if (result.Success) {
            _logger.LogInformation(
                "Video processing succeeded for {VideoId} (transcode {TranscodeId})",
                videoId,
                result.TranscodeId);
        } else {
            _logger.LogWarning(
                "Video processing failed for {VideoId}: {Error}",
                videoId,
                result.ErrorMessage);
        }
    }

    /// <summary>
    /// Puts back what a restart dropped. The queue lives in memory, so a restart forgets every job
    /// in it: videos still waiting are queued again, in upload order, and a run cut off midway is
    /// marked failed — its partial outputs are nothing to resume from, and the video can be uploaded
    /// again.
    /// </summary>
    private async Task RecoverAsync(CancellationToken cancellationToken) {
        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var now = DateTime.UtcNow;

        var sessions = await db.UploadSessions
            .Where(session => session.Status == UploadSessionStatus.Queued || session.Status == UploadSessionStatus.Processing)
            .OrderBy(session => session.UploadedAtUtc)
            .ToListAsync(cancellationToken);

        foreach (var session in sessions) {
            if (session.Status == UploadSessionStatus.Queued) {
                _queue.Enqueue(session.VideoId);
                continue;
            }

            session.Status = UploadSessionStatus.Failed;
            session.CurrentStep = ProcessingEta.Interrupted(session.CurrentStep);
            session.EstimatedRemainingSeconds = null;
            session.CompletedAtUtc = now;
            session.UpdatedAtUtc = now;
        }

        var transcodes = await db.Transcodes
            .Where(transcode => transcode.Status == TranscodeStatus.Running)
            .ToListAsync(cancellationToken);

        foreach (var transcode in transcodes) {
            transcode.Status = TranscodeStatus.Failed;
            transcode.ErrorMessage = ProcessingEta.InterruptedLabel;
            transcode.CompletedAtUtc = now;
        }

        await db.SaveChangesAsync(cancellationToken);

        var requeued = sessions.Count(session => session.Status == UploadSessionStatus.Queued);
        if (requeued > 0 || sessions.Count > requeued || transcodes.Count > 0) {
            _logger.LogInformation(
                "Recovered after restart: {Requeued} queued video(s) requeued, {Failed} interrupted run(s) marked failed",
                requeued,
                sessions.Count - requeued);
        }
    }
}
