using System.Globalization;
using Microsoft.EntityFrameworkCore;
using WebWVideoStreamingAPI.Analysis;
using static WebWVideoStreamingAPI.Analysis.AnalysisNodes;

namespace WebWVideoStreamingAPI.Core;

public sealed class ProcessingResult {
    public bool Success { get; init; }
    public Guid? TranscodeId { get; init; }
    public Guid? DynamicTranscodeId { get; init; }
    public string? ErrorMessage { get; init; }
    public bool HasHls { get; init; }
    public bool HasDash { get; init; }
}

/// <summary>
/// Post-upload pipeline: source analysis and the shared audio track, then the static ladder, then
/// for each derived ladder an encode grid, crossover derivation, and a packaging pass of its own.
/// </summary>
/// <remarks>
/// Every packaging pass encodes each rung once and stream-copies it into both HLS and DASH, then
/// verifies and scores the rungs once — see <see cref="Transcoder"/> and
/// <see cref="TranscodeAnalysisCollector"/>.
/// </remarks>
public static class ProcessingPipeline {
    /// <summary>
    /// What one run carries from step to step: the scope's <see cref="Job"/>, the ladder rules and
    /// the run's time estimate. Created by each public entry point and never kept beyond it.
    /// </summary>
    private sealed class PipelineRun(Job job, LadderRules rules) {
        public Job Job { get; } = job;
        public LadderRules Rules { get; } = rules;

        /// <summary>Replaced once the run knows its video, by one seeded with the last run's stage timings.</summary>
        public ProcessingEtaTracker Eta { get; set; } = new();
    }

    private static ILogger Log(PipelineRun run) => run.Job.Logger(typeof(ProcessingPipeline));

    /// <summary>
    /// What a run knows so far. Each step takes it and returns it with what that step added; nothing
    /// else passes from one step to the next.
    /// </summary>
    private sealed record RunState(Video Video, string SourcePath) {
        /// <summary>Sizes the time estimate and the encode timeouts.</summary>
        public SourceFacts Facts { get; init; } = SourceFacts.Unknown;

        /// <summary>The soft failures so far, joined — the run's error message.</summary>
        public string? Error { get; init; }

        /// <summary>The audio every ladder shares; null without audio, or when encoding it failed.</summary>
        public EncodedAudio? Audio { get; init; }

        /// <summary>The static ladder. Whether it succeeded is whether the run did.</summary>
        public PackageResult? Static { get; init; }

        /// <summary>The derived ladders; null when the static ladder failed, so none were attempted.</summary>
        public DerivedLadderOutcome? Derived { get; init; }
    }

    private delegate Task<RunState> RunStep(PipelineRun run, RunState state, CancellationToken cancellationToken);

    /// <summary>
    /// A full run, in order. Each step handles its own failures: a source step marks its section
    /// failed and the run goes on, a failed ladder is recorded on its transcode, and only an
    /// exception a step does not catch ends the run.
    /// </summary>
    private static readonly RunStep[] Steps = [
        // Subtitles have to be lifted out first. Normalization maps only video and audio and passes
        // -sn, then overwrites the source in place, so any subtitle stream not taken before it runs
        // is gone for good — and MP4 cannot carry the text codecs anyway, which is why the tracks
        // are served as separate WebVTT side-cars.
        ExtractSubtitlesAsync,

        // Must run before anything measures the source: it rewrites the file in place, and every
        // later step (probe, SI/TI, VMAF reference, packaging) should see the normalized copy.
        NormalizeSourceAsync,

        ReadSourceFactsAsync,
        AnalyzeSourceAsync,
        EncodeSharedAudioAsync,
        PackageStaticLadderAsync,
        RunDerivedLaddersAsync
    ];

    public static async Task<ProcessingResult> RunAsync(
        Job job,
        LadderRules rules,
        Guid videoId,
        CancellationToken cancellationToken = default) {
        var run = new PipelineRun(job, rules);
        var video = await run.Job.Db.Videos
            .Include(item => item.UploadSessions)
            .FirstOrDefaultAsync(item => item.Id == videoId, cancellationToken);

        if (video == null) {
            return new ProcessingResult { Success = false, ErrorMessage = "Video not found" };
        }

        var sourcePath = run.Job.Media.Paths.ResolveSource(video.RouteId);
        if (sourcePath == null) {
            return new ProcessingResult { Success = false, ErrorMessage = "Source video not found" };
        }

        run.Eta = new ProcessingEtaTracker(await LoadEtaPriorAsync(run, video.Id, cancellationToken));

        try {
            await ReportAsync(run, video, PipelineStep.Starting, cancellationToken);

            var state = new RunState(video, sourcePath);
            foreach (var step in Steps) {
                state = await step(run, state, cancellationToken);
            }

            var staticPackage = state.Static ?? throw new InvalidOperationException("The run ended without a static ladder");
            run.Eta.Finish(DateTime.UtcNow);
            await CompleteSessionsAsync(run, video, staticPackage.Succeeded, cancellationToken);

            return new ProcessingResult {
                Success = staticPackage.Succeeded,
                TranscodeId = staticPackage.Transcode.Id,
                DynamicTranscodeId = state.Derived?.AnimationTranscodeId ?? state.Derived?.DynamicTranscodeId,
                ErrorMessage = state.Error,
                HasHls = staticPackage.HasHls,
                HasDash = staticPackage.HasDash
            };
        } finally {
            run.Eta.Finish(DateTime.UtcNow);
            await PersistStageTimingsAsync(run, video);
        }
    }

    // —— Source facts ——————————————————————————————————————————————————————

    /// <summary>What the rest of the run is sized by: the time estimate's workload and the encode timeouts.</summary>
    private sealed record SourceFacts(int Width, int Height, double DurationSec, long Frames) {
        public static readonly SourceFacts Unknown = new(0, 0, 0, 0);
    }

    private static async Task<RunState> ReadSourceFactsAsync(PipelineRun run, RunState state, CancellationToken cancellationToken) {
        var facts = await ReadSourceFactsAsync(run, state.SourcePath, cancellationToken);
        run.Eta.SetWorkload(facts.Frames, (long)facts.Width * facts.Height);
        return state with { Facts = facts };
    }

    private static async Task<SourceFacts> ReadSourceFactsAsync(PipelineRun run, string sourcePath, CancellationToken cancellationToken) {
        var probe = await MediaProbe.ProbeAsync(run.Job.Media, sourcePath, cancellationToken);
        if (!probe.Success || probe.ProbeData == null) {
            return SourceFacts.Unknown;
        }

        using (probe.ProbeData) {
            var root = probe.ProbeData.RootElement;
            MediaFormatting.TryGetVideoResolution(probe.ProbeData, out var width, out var height);

            var duration = root.TryGetProperty("format", out var format)
                ? MediaFormatting.GetDouble(format, "duration") ?? 0
                : 0;

            long frames = 0;
            if (root.TryGetProperty("streams", out var streams)) {
                foreach (var stream in streams.EnumerateArray()) {
                    if (MediaFormatting.GetString(stream, "codec_type") != "video") {
                        continue;
                    }

                    frames = MediaFormatting.GetLong(stream, "nb_frames") ?? 0;
                    if (frames <= 0 && ParseRate(MediaFormatting.GetString(stream, "avg_frame_rate")) is { } rate) {
                        frames = (long)Math.Round(duration * rate);
                    }

                    break;
                }
            }

            return new SourceFacts(width, height, duration, frames);
        }
    }

    private static double? ParseRate(string? rate) {
        var parts = rate?.Split('/');
        if (parts is not { Length: 2 } ||
            !double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var numerator) ||
            !double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var denominator) ||
            denominator <= 0) {
            return null;
        }

        return numerator / denominator;
    }

    /// <summary>Per-pass encode timeout: generous, and proportional to the source so long uploads are not cut off.</summary>
    private static TimeSpan PassTimeout(SourceFacts facts) =>
        TimeSpan.FromMinutes(10) + TimeSpan.FromSeconds(Math.Max(facts.DurationSec, 60) * 12);

    // —— Source normalization ——————————————————————————————————————————————

    /// <summary>
    /// Rewrites the upload as a faststart MP4 so the browser can play it progressively. The video
    /// and audio bitstreams are copied, so this changes no measurement downstream.
    /// </summary>
    private static async Task<RunState> NormalizeSourceAsync(PipelineRun run, RunState state, CancellationToken cancellationToken) {
        var video = state.Video;
        if (!await Transcoder.NormalizeSourceAsync(run.Job.Media, state.SourcePath, cancellationToken)) {
            Log(run).LogWarning(
                "Source for {RouteId} could not be normalized to MP4; progressive playback may not work",
                video.RouteId);
            return state;
        }

        // The stored type describes what is on disk, not what was uploaded — the httprange
        // endpoint serves this header, and it must now say MP4.
        video.SourceContentType = "video/mp4";
        video.UpdatedAtUtc = DateTime.UtcNow;
        await run.Job.Db.SaveChangesAsync(cancellationToken);
        return state;
    }

    // —— Source analysis ——————————————————————————————————————————————————

    /// <summary>
    /// Pulls every soft text subtitle track out to a WebVTT side-car, before normalization strips
    /// the streams. Soft-fails like the other source steps, so a video with unreadable subtitles
    /// still processes.
    /// </summary>
    private static async Task<RunState> ExtractSubtitlesAsync(PipelineRun run, RunState state, CancellationToken cancellationToken) {
        var (video, sourcePath) = (state.Video, state.SourcePath);
        await ReportAsync(run, video, PipelineStep.Subtitles, cancellationToken);
        await RunSourceStepAsync(run, video, "subtitles", "Subtitles", "ffmpeg-webvtt", async ct => {
            var result = await SubtitleExtractor.ExtractAsync(run.Job.Media, video.RouteId, sourcePath, ct);
            var sections = result.Section != null ? new List<AnalysisTreeNode> { result.Section } : null;
            return result.Success
                ? StepOutcome.Ok(sections)
                : StepOutcome.Failed(result.ErrorMessage ?? "Subtitle extraction failed", sections);
        }, cancellationToken);
        return state;
    }

    /// <summary>
    /// Media info, SI/TI, the source's CAMBI and the thumbnail. Each is soft on its own; anything
    /// that escapes them still only adds to the run's error.
    /// </summary>
    private static async Task<RunState> AnalyzeSourceAsync(PipelineRun run, RunState state, CancellationToken cancellationToken) {
        var error = await AnalyzeSourceAsync(run, state.Video, state.SourcePath, state.Facts, cancellationToken);
        return state with { Error = Combine(state.Error, error) };
    }

    private static async Task<string?> AnalyzeSourceAsync(
        PipelineRun run,
        Video video,
        string sourcePath,
        SourceFacts facts,
        CancellationToken cancellationToken) {
        try {
            await ReportAsync(run, video, PipelineStep.MediaInfo, cancellationToken);
            await RunSourceStepAsync(run, video, "general", "General", "ffprobe", async ct => {
                var probe = await MediaProbe.ProbeAsync(run.Job.Media, sourcePath, ct);
                if (!probe.Success || probe.ProbeData == null) {
                    return StepOutcome.Failed(probe.ErrorMessage ?? "Media probe failed");
                }

                using (probe.ProbeData) {
                    return StepOutcome.Ok(MediaInfoTree.BuildSections(probe.ProbeData, sourcePath, video));
                }
            }, cancellationToken);

            await ReportAsync(run, video, PipelineStep.SourceSiti, cancellationToken);
            await RunSourceStepAsync(run, video, "siti", "SI/TI Analysis", "ffmpeg-siti", async ct => {
                var result = await SitiAnalyzer.AnalyzeAsync(run.Job.Media, sourcePath, ct);
                if (!result.Success || result.Series == null || result.Section == null) {
                    return StepOutcome.Failed(result.ErrorMessage ?? "SI/TI analysis failed");
                }

                return StepOutcome.Ok([result.Section], new AnalysisSeriesDocument {
                    Siti = result.Series,
                    DuplicateFrameShare = SitiAnalyzer.DuplicateFrameShare(result.Series)
                });
            }, cancellationToken);

            await ReportAsync(run, video, PipelineStep.SourceCambi, cancellationToken);
            await RunSourceStepAsync(
                run,
                video,
                "cambi",
                "Banding (CAMBI)",
                "ffmpeg-libvmaf",
                ct => MeasureSourceCambiAsync(run, sourcePath, facts, ct),
                cancellationToken);

            await ReportAsync(run, video, PipelineStep.Thumbnail, cancellationToken);
            await ExtractThumbnailAsync(run, video, sourcePath, cancellationToken);

            return null;
        } catch (Exception ex) {
            Log(run).LogError(ex, "Source analysis failed for video {VideoId}", video.Id);
            return ex.Message;
        }
    }

    /// <summary>
    /// CAMBI of the source scored against itself. CAMBI is no-reference, so this is the banding the
    /// encoder was handed — the baseline without which a rendition's CAMBI cannot say how much
    /// banding compression added.
    /// </summary>
    private static async Task<StepOutcome> MeasureSourceCambiAsync(PipelineRun run, string sourcePath, SourceFacts facts, CancellationToken cancellationToken) {
        if (facts.Width <= 0 || facts.Height <= 0) {
            return StepOutcome.Failed("Source resolution unknown");
        }

        var result = await VmafAnalyzer.AnalyzeAsync(
            run.Job.Media,
            new VmafRequest {
                ReferencePath = sourcePath,
                DistortedPath = sourcePath,
                ReferenceWidth = facts.Width,
                ReferenceHeight = facts.Height,
                DistortedWidth = facts.Width,
                DistortedHeight = facts.Height,
                Models = [VmafAnalyzer.DefaultModels[0]]
            },
            cancellationToken);

        var summary = result.Series?.Summary;
        if (!result.Success || summary?.Cambi is not { } cambi) {
            return StepOutcome.Failed(result.ErrorMessage ?? "libvmaf returned no CAMBI score (needs libvmaf 2.x)");
        }

        var section = Section("cambi", "Banding (CAMBI)", "ffmpeg-libvmaf", AnalysisSectionStatus.Completed, children: [
            StatLeaf("cambi.mean", "Mean CAMBI", cambi),
            summary.CambiMax is { } max ? StatLeaf("cambi.max", "Max CAMBI", max) : Leaf("cambi.max", "Max CAMBI", "—"),
            Leaf("cambi.reading", "Reading", "Banding already present in the source, 0 = none. Each rendition's CAMBI is read against this floor.")
        ]);

        return StepOutcome.Ok([section], new AnalysisSeriesDocument {
            SourceCambi = cambi,
            SourceCambiMax = summary.CambiMax
        });
    }

    /// <summary>
    /// What one source-analysis step produced: sections to graft into the tree, an optional series
    /// patch, and whether it worked.
    /// </summary>
    private sealed record StepOutcome(
        bool Success,
        string? ErrorMessage,
        IReadOnlyList<AnalysisTreeNode>? Sections,
        AnalysisSeriesDocument? Series) {
        public static StepOutcome Ok(IReadOnlyList<AnalysisTreeNode>? sections, AnalysisSeriesDocument? series = null) =>
            new(true, null, sections, series);

        public static StepOutcome Failed(string message, IReadOnlyList<AnalysisTreeNode>? sections = null) =>
            new(false, message, sections, null);
    }

    /// <summary>
    /// Runs one source-analysis step: mark the section running, do the work, then write what it
    /// produced or mark it failed. Every step shares this shape, including when it throws.
    /// </summary>
    private static async Task RunSourceStepAsync(
        PipelineRun run,
        Video video,
        string sectionId,
        string label,
        string source,
        Func<CancellationToken, Task<StepOutcome>> work,
        CancellationToken cancellationToken) {
        try {
            await run.Job.Store.MarkRunningAsync(AnalysisOwner.Source, video.Id, sectionId, label, source, cancellationToken);

            var outcome = await work(cancellationToken);

            if (outcome.Sections is { Count: > 0 }) {
                await run.Job.Store.UpsertSectionsAsync(AnalysisOwner.Source, video.Id, outcome.Sections, cancellationToken);
            }

            if (outcome.Series != null) {
                await run.Job.Store.MergeSeriesAsync(AnalysisOwner.Source, video.Id, outcome.Series, cancellationToken);
            }

            if (!outcome.Success) {
                await run.Job.Store.MarkFailedAsync(
                    AnalysisOwner.Source,
                    video.Id,
                    sectionId,
                    label,
                    source,
                    outcome.ErrorMessage ?? $"{label} failed",
                    cancellationToken);
                Log(run).LogWarning("{Step} failed for {RouteId}: {Error}", label, video.RouteId, outcome.ErrorMessage);
                return;
            }

            Log(run).LogInformation("{Step} succeeded for {RouteId}", label, video.RouteId);
        } catch (Exception ex) {
            Log(run).LogWarning(ex, "{Step} failed for {RouteId}", label, video.RouteId);
            await run.Job.Store.MarkFailedAsync(
                AnalysisOwner.Source,
                video.Id,
                sectionId,
                label,
                source,
                ex.Message,
                cancellationToken);
        }
    }

    private static async Task ExtractThumbnailAsync(PipelineRun run, Video video, string sourcePath, CancellationToken cancellationToken) {
        try {
            var result = await Transcoder.ExtractThumbnailAsync(
                run.Job.Media,
                sourcePath,
                run.Job.Media.Paths.ThumbnailFile(video.RouteId),
                cancellationToken: cancellationToken);

            if (!result.Success) {
                Log(run).LogWarning("Thumbnail step failed for {RouteId}: {Error}", video.RouteId, result.ErrorMessage);
                return;
            }

            video.ThumbnailUrl = $"/api/videos/{video.RouteId}/thumbnail";
            Log(run).LogInformation("Thumbnail step succeeded for {RouteId}", video.RouteId);
        } catch (Exception ex) {
            Log(run).LogWarning(ex, "Thumbnail step failed for {RouteId}", video.RouteId);
        }
    }

    // —— Shared audio —————————————————————————————————————————————————————

    /// <summary>
    /// The audio track every ladder and both formats share, with its measured rate for the manifests.
    /// Null when the source has no audio — or when encoding it failed, in which case the ladders
    /// still package, silently, rather than failing the whole run.
    /// </summary>
    private static async Task<RunState> EncodeSharedAudioAsync(PipelineRun run, RunState state, CancellationToken cancellationToken) {
        await ReportAsync(run, state.Video, PipelineStep.AudioEncode, cancellationToken);
        return state with { Audio = await EncodeSharedAudioAsync(run, state.Video, state.SourcePath, cancellationToken) };
    }

    private static async Task<EncodedAudio?> EncodeSharedAudioAsync(PipelineRun run, Video video, string sourcePath, CancellationToken cancellationToken) {
        var profile = TranscodeProfile.Default;
        var path = run.Job.Media.Paths.SharedAudioFile(video.RouteId);
        var result = await Transcoder.EncodeAudioAsync(run.Job.Media, sourcePath, path, profile.AudioBitrate, cancellationToken);

        if (!result.Success) {
            Log(run).LogError("Audio encode failed for {RouteId}; packaging without audio: {Error}", video.RouteId, result.ErrorMessage);
            return null;
        }

        if (!result.HasAudio) {
            return null;
        }

        var rate = await MediaFormatting.MeasureStreamRateAsync(run.Job.Media, path, "a:0", cancellationToken, profile.SegmentDurationSeconds);
        var nominal = TranscodeProfile.ParseBitrateKbps(profile.AudioBitrate) * 1000L;

        return new EncodedAudio(
            path,
            rate is { AverageBps: > 0 } ? rate.AverageBps : nominal,
            rate is { PeakSegmentBps: > 0 } ? rate.PeakSegmentBps : nominal);
    }

    // —— Packaging ————————————————————————————————————————————————————————

    /// <summary>The four progress steps one ladder's packaging pass reports.</summary>
    private sealed record LadderSteps(PipelineStep Encode, PipelineStep Package, PipelineStep Siti, PipelineStep Vmaf);

    private static readonly LadderSteps StaticSteps = new(
        PipelineStep.StaticEncode, PipelineStep.StaticPackage, PipelineStep.StaticSiti, PipelineStep.StaticVmaf);

    /// <summary>
    /// The fixed reference ladder. It serves as soon as it is packaged; whether it succeeded is
    /// whether the run did.
    /// </summary>
    private static async Task<RunState> PackageStaticLadderAsync(PipelineRun run, RunState state, CancellationToken cancellationToken) {
        var package = await PackageAndAnalyzeAsync(
            run,
            state.Video,
            state.SourcePath,
            LadderKind.Static,
            TranscodeProfile.Default,
            derivedFrom: null,
            StaticSteps,
            state.Audio,
            state.Facts,
            cancellationToken);

        if (package.Succeeded) {
            state.Video.ActiveTranscodeId = package.Transcode.Id;
            await run.Job.Db.SaveChangesAsync(cancellationToken);
        }

        return state with { Static = package, Error = Combine(state.Error, package.ErrorMessage) };
    }

    private sealed record PackageResult(
        Transcode Transcode,
        bool Succeeded,
        bool HasHls,
        bool HasDash,
        string? ErrorMessage);

    private static async Task<PackageResult> PackageAndAnalyzeAsync(
        PipelineRun run,
        Video video,
        string sourcePath,
        LadderKind ladderKind,
        TranscodeProfile profile,
        Guid? derivedFrom,
        LadderSteps steps,
        EncodedAudio? audio,
        SourceFacts facts,
        CancellationToken cancellationToken) {
        var now = DateTime.UtcNow;
        var transcode = new Transcode {
            Id = Guid.NewGuid(),
            VideoId = video.Id,
            Status = TranscodeStatus.Running,
            LadderKind = ladderKind,
            ProfileJson = profile.ToJson(),
            DerivedFromTranscodeId = derivedFrom,
            CreatedAtUtc = now,
            StartedAtUtc = now
        };

        run.Job.Db.Transcodes.Add(transcode);
        await run.Job.Db.SaveChangesAsync(cancellationToken);

        var hasHls = false;
        var hasDash = false;
        string? error = null;

        try {
            await ReportAsync(run, video, steps.Encode, cancellationToken);
            var (renditions, encodeError) = await EncodeRenditionsAsync(
                run,
                video, transcode.Id, sourcePath, profile, steps.Encode, facts, cancellationToken);
            error = Combine(error, encodeError);

            if (renditions.Count > 0) {
                await ReportAsync(run, video, steps.Package, cancellationToken);

                var hls = await Transcoder.PackageHlsAsync(
                    run.Job.Media,
                    renditions, audio, run.Job.Media.Paths.HlsDir(video.RouteId, transcode.Id), profile, cancellationToken);
                hasHls = hls.Success;
                error = Combine(error, hls.ErrorMessage);

                var dash = await Transcoder.PackageDashAsync(
                    run.Job.Media,
                    renditions, audio, run.Job.Media.Paths.DashDir(video.RouteId, transcode.Id), profile, cancellationToken);
                hasDash = dash.Success;
                error = Combine(error, dash.ErrorMessage);
            }

            if (hasHls || hasDash) {
                await ReportAsync(run, video, steps.Siti, cancellationToken);
                await TranscodeAnalysisCollector.CollectAsync(run.Job, video.RouteId, transcode.Id, hasHls, hasDash, profile, cancellationToken);

                await ReportAsync(run, video, steps.Vmaf, cancellationToken);
                await TranscodeAnalysisCollector.CollectVmafAsync(run.Job, video.RouteId, transcode.Id, hasHls, hasDash, profile, cancellationToken);
            }
        } catch (Exception ex) {
            Log(run).LogError(ex, "{Ladder} packaging failed for video {VideoId}", ladderKind, video.Id);
            error = ex.Message;
        }

        var succeeded = hasHls || hasDash;
        transcode.HasHls = hasHls;
        transcode.HasDash = hasDash;
        transcode.CompletedAtUtc = DateTime.UtcNow;
        transcode.ErrorMessage = error;
        transcode.Status = succeeded ? TranscodeStatus.Succeeded : TranscodeStatus.Failed;
        await run.Job.Db.SaveChangesAsync(cancellationToken);

        return new PackageResult(transcode, succeeded, hasHls, hasDash, error);
    }

    /// <summary>
    /// Encodes the ladder's rungs one after another — x264 already saturates every core, so running
    /// them in parallel only makes them contend — measuring each as it lands.
    /// </summary>
    private static async Task<(List<EncodedRendition> Encoded, string? Error)> EncodeRenditionsAsync(
        PipelineRun run,
        Video video,
        Guid transcodeId,
        string sourcePath,
        TranscodeProfile profile,
        PipelineStep step,
        SourceFacts facts,
        CancellationToken cancellationToken) {
        var encoded = new List<EncodedRendition>();
        string? error = null;
        var timeout = PassTimeout(facts);
        var total = profile.Variants.Count;

        for (var i = 0; i < total; i++) {
            await ReportSubAsync(run, video, step, i, total, cancellationToken);

            var variant = profile.Variants[i];
            var output = run.Job.Media.Paths.RenditionFile(video.RouteId, transcodeId, variant.Label);
            var result = await Transcoder.EncodeRenditionAsync(
                run.Job.Media,
                sourcePath,
                output,
                run.Job.Media.Paths.WorkDir(video.RouteId, transcodeId, variant.Label),
                variant,
                profile,
                timeout,
                cancellationToken);

            if (!result.Success) {
                Log(run).LogWarning("Rendition {Label} failed for {RouteId}: {Error}", variant.Label, video.RouteId, result.ErrorMessage);
                error = Combine(error, result.ErrorMessage);
                continue;
            }

            var rate = await MediaFormatting.MeasureVideoRateAsync(run.Job.Media, output, cancellationToken, profile.SegmentDurationSeconds);
            encoded.Add(new EncodedRendition(variant, output, rate));

            Log(run).LogInformation(
                "Encoded {Label} for {RouteId}: target {Target}, measured {Average} average / {Peak} peak segment",
                variant.Label,
                video.RouteId,
                variant.Bitrate,
                MediaFormatting.FormatBitrate(rate?.AverageBps),
                MediaFormatting.FormatBitrate(rate?.PeakSegmentBps));
        }

        await ReportSubAsync(run, video, step, total, total, cancellationToken);
        TryDeleteDirectory(run, run.Job.Media.Paths.WorkRoot(video.RouteId, transcodeId));

        return (encoded, error);
    }

    // —— Derived ladders ———————————————————————————————————————————————————

    /// <summary>Steps and settings that distinguish one derived-ladder pass from another.</summary>
    private sealed record DerivedLadderPass(
        LadderKind Kind,
        LadderDerivationOptions Options,
        PipelineStep GridStep,
        PipelineStep DeriveStep,
        LadderSteps Steps,
        string GridSectionId,
        double CambiPenaltyWeight);

    private static readonly DerivedLadderPass DynamicPass = new(
        LadderKind.Dynamic, LadderDerivationOptions.Dynamic,
        PipelineStep.EncodeGrid, PipelineStep.DeriveLadder,
        new LadderSteps(PipelineStep.DynamicEncode, PipelineStep.DynamicPackage, PipelineStep.DynamicSiti, PipelineStep.DynamicVmaf),
        "encodeGrid", 0);

    private static readonly DerivedLadderPass AnimationPass = new(
        LadderKind.AnimationTuned, LadderDerivationOptions.Animation,
        PipelineStep.AnimationGrid, PipelineStep.AnimationDeriveLadder,
        new LadderSteps(PipelineStep.AnimationEncode, PipelineStep.AnimationPackage, PipelineStep.AnimationSiti, PipelineStep.AnimationVmaf),
        "encodeGridAnimation", LadderDerivationOptions.Animation.CambiPenaltyWeight);

    /// <summary>
    /// Runs each derived ladder over the full source: sweep the grid, derive, package, verify. Then
    /// compares the codec tunings and every ladder against the static baseline.
    /// </summary>
    /// <remarks>
    /// Both grids score against the identical source, so their matched (resolution, CRF) samples
    /// isolate the encoder settings — that pairing is the entire basis of the tuning comparison.
    /// Entirely soft-fail: the static ladder is already serving, so anything here that goes wrong
    /// is logged and the run still counts as a success.
    /// </remarks>
    private static async Task<RunState> RunDerivedLaddersAsync(PipelineRun run, RunState state, CancellationToken cancellationToken) {
        if (state.Static is not { Succeeded: true } staticPackage) {
            return state;
        }

        return state with {
            Derived = await RunDerivedLaddersAsync(
                run,
                state.Video,
                state.SourcePath,
                staticPackage.Transcode.Id,
                state.Audio,
                state.Facts,
                cancellationToken)
        };
    }

    private static async Task<DerivedLadderOutcome> RunDerivedLaddersAsync(
        PipelineRun run,
        Video video,
        string sourcePath,
        Guid staticTranscodeId,
        EncodedAudio? audio,
        SourceFacts facts,
        CancellationToken cancellationToken) {
        Guid? dynamicId = null;
        Guid? animationId = null;

        try {
            var (dynamicPackage, baseGrid) = await RunPassAsync(
                run,
                video, sourcePath, staticTranscodeId, DynamicPass, audio, facts, defaultGrid: null, cancellationToken);
            dynamicId = dynamicPackage?.Transcode.Id;

            // The animation ladder pools its tuned grid with the default one just measured, under
            // the configured CAMBI limit.
            var animationPass = AnimationPass with {
                Options = AnimationPass.Options with { CambiLimit = run.Rules.AnimationCambiLimit }
            };

            var (animationPackage, tunedGrid) = await RunPassAsync(
                run,
                video, sourcePath, staticTranscodeId, animationPass, audio, facts, defaultGrid: baseGrid, cancellationToken);
            animationId = animationPackage?.Transcode.Id;

            if (baseGrid != null && tunedGrid != null) {
                await ReportAsync(run, video, PipelineStep.TuningComparison, cancellationToken);
                await TuningComparison.CompareAsync(
                    run.Job,
                    staticTranscodeId, baseGrid, tunedGrid, AnimationPass.Options.Recipe, run.Rules, cancellationToken);
            }

            // Best available ladder serves: animation, then dynamic, then the static already set.
            var active = animationPackage?.Succeeded == true ? animationPackage
                : dynamicPackage?.Succeeded == true ? dynamicPackage
                : null;

            if (active != null) {
                video.ActiveTranscodeId = active.Transcode.Id;
                await run.Job.Db.SaveChangesAsync(cancellationToken);
            }

            var candidates = new List<(LadderKind, Guid)>();
            if (dynamicPackage?.Succeeded == true) {
                candidates.Add((LadderKind.Dynamic, dynamicPackage.Transcode.Id));
            }

            if (animationPackage?.Succeeded == true) {
                candidates.Add((LadderKind.AnimationTuned, animationPackage.Transcode.Id));
            }

            if (candidates.Count > 0) {
                await ReportAsync(run, video, PipelineStep.LadderComparison, cancellationToken);
                await LadderComparison.CompareAsync(run.Job, staticTranscodeId, candidates, cancellationToken);
            }

            return new DerivedLadderOutcome(dynamicId, animationId);
        } catch (Exception ex) {
            Log(run).LogWarning(ex, "Derived ladder path failed for {RouteId}", video.RouteId);
            return new DerivedLadderOutcome(dynamicId, animationId);
        }
    }

    private sealed record DerivedLadderOutcome(Guid? DynamicTranscodeId, Guid? AnimationTranscodeId);

    /// <summary>Grid, derivation and packaging for one ladder. Returns null on any soft failure.</summary>
    /// <param name="defaultGrid">The default grid, for a pass whose ladder pools it with its own.</param>
    private static async Task<(PackageResult? Package, List<EncodeGridPoint>? Grid)> RunPassAsync(
        PipelineRun run,
        Video video,
        string sourcePath,
        Guid staticTranscodeId,
        DerivedLadderPass pass,
        EncodedAudio? audio,
        SourceFacts facts,
        IReadOnlyList<EncodeGridPoint>? defaultGrid,
        CancellationToken cancellationToken) {
        await ReportAsync(run, video, pass.GridStep, cancellationToken);

        var grid = await EncodeGrid.RunAsync(
            run.Job,
            video.RouteId,
            staticTranscodeId,
            sourcePath,
            pass.Options.Recipe,
            run.Rules,
            pass.CambiPenaltyWeight,
            pass.GridSectionId,
            onProgress: (done, total, ct) => ReportSubAsync(run, video, pass.GridStep, done, total, ct),
            defaultGrid: pass.Options.Pooled ? defaultGrid : null,
            cambiLimit: pass.Options.CambiLimit,
            cancellationToken: cancellationToken);

        // The edge error is measured on every sample for the comparison, not for the ladder.
        run.Eta.AddMeasurementTime(pass.GridStep, grid.Points.Sum(point => point.EdgeErrorMs ?? 0));

        if (!grid.Success) {
            Log(run).LogWarning(
                "{Ladder} encode grid failed for {RouteId}: {Error}",
                pass.Kind, video.RouteId, grid.ErrorMessage);
            return (null, null);
        }

        await ReportAsync(run, video, pass.DeriveStep, cancellationToken);
        var derived = await LadderDerivation.DeriveAsync(
            run.Job,
            staticTranscodeId,
            grid.Points,
            pass.Options,
            run.Rules,
            defaultGrid,
            cancellationToken);

        if (!derived.Success || derived.Profile == null) {
            Log(run).LogWarning(
                "{Ladder} derivation failed for {RouteId}: {Error}",
                pass.Kind, video.RouteId, derived.ErrorMessage);
            return (null, grid.Points);
        }

        var package = await PackageAndAnalyzeAsync(
            run,
            video,
            sourcePath,
            pass.Kind,
            derived.Profile,
            derivedFrom: staticTranscodeId,
            pass.Steps,
            audio,
            facts,
            cancellationToken);

        if (!package.Succeeded) {
            Log(run).LogWarning(
                "{Ladder} packaging failed for {RouteId}: {Error}",
                pass.Kind, video.RouteId, package.ErrorMessage);
        }

        return (package, grid.Points);
    }

    // —— Re-deriving a derived ladder ——————————————————————————————————————

    /// <summary>The error a stored-state action returns for a route id no video has.</summary>
    public const string VideoNotFound = "Video not found";

    /// <summary>The stored state a re-derivation or re-refinement works from.</summary>
    private sealed record StoredLadderContext(
        Video Video,
        string SourcePath,
        List<Transcode> Transcodes,
        Transcode StaticTranscode,
        AnalysisSeriesDocument Series) {
        public Transcode? Latest(LadderKind kind) => Transcodes
            .Where(transcode => transcode.LadderKind == kind && transcode.Status == TranscodeStatus.Succeeded)
            .MaxBy(transcode => transcode.CreatedAtUtc);
    }

    private static async Task<(StoredLadderContext? Context, string? Error)> LoadStoredLadderContextAsync(
        PipelineRun run,
        string routeId,
        CancellationToken cancellationToken) {
        var video = await run.Job.Db.Videos
            .Include(item => item.UploadSessions)
            .FirstOrDefaultAsync(item => item.RouteId == routeId, cancellationToken);
        if (video == null) {
            return (null, VideoNotFound);
        }

        var sourcePath = run.Job.Media.Paths.ResolveSource(video.RouteId);
        if (sourcePath == null) {
            return (null, "Source video not found");
        }

        var transcodes = await run.Job.Db.Transcodes
            .Where(transcode => transcode.VideoId == video.Id)
            .ToListAsync(cancellationToken);

        var staticTranscode = transcodes
            .Where(transcode => transcode.LadderKind == LadderKind.Static && transcode.Status == TranscodeStatus.Succeeded)
            .MaxBy(transcode => transcode.CreatedAtUtc);
        if (staticTranscode == null) {
            return (null, "No static ladder to derive from");
        }

        var stored = await run.Job.Store.TryGetAsync(AnalysisOwner.Transcode, staticTranscode.Id, cancellationToken);
        return stored is { } found
            ? (new StoredLadderContext(video, sourcePath, transcodes, staticTranscode, found.Series), null)
            : (null, "No stored analysis for the static ladder");
    }

    /// <summary>The pass that builds a derived ladder, with the configured CAMBI limit on the animation one.</summary>
    private static DerivedLadderPass PassFor(PipelineRun run, LadderKind kind) => kind == LadderKind.AnimationTuned
        ? AnimationPass with { Options = AnimationPass.Options with { CambiLimit = run.Rules.AnimationCambiLimit } }
        : DynamicPass;

    /// <summary>
    /// Re-runs the refinement of a derived ladder's grid from its stored coarse samples, under the
    /// current derivation and settings, and stores the refined grid. The coarse samples are kept as
    /// measured; only the samples refinement chose are taken again. Re-derive afterwards to package
    /// a ladder from it.
    /// </summary>
    public static async Task<ProcessingResult> RefineGridAsync(
        Job job,
        LadderRules rules,
        string routeId,
        LadderKind kind,
        CancellationToken cancellationToken = default) {
        var run = new PipelineRun(job, rules);
        var (context, error) = await LoadStoredLadderContextAsync(run, routeId, cancellationToken);
        if (context == null) {
            return new ProcessingResult { Success = false, ErrorMessage = error };
        }

        var pass = PassFor(run, kind);
        var stored = kind == LadderKind.AnimationTuned ? context.Series.EncodeGridAnimation : context.Series.EncodeGrid;
        var coarse = (stored ?? [])
            .Where(point => point.Setting == null && pass.Options.Recipe.CoarseCrfs.Contains(point.Crf))
            .ToList();
        if (coarse.Count == 0) {
            return new ProcessingResult { Success = false, ErrorMessage = "No stored coarse samples to refine from" };
        }

        var grid = await EncodeGrid.RunAsync(
            run.Job,
            context.Video.RouteId,
            context.StaticTranscode.Id,
            context.SourcePath,
            pass.Options.Recipe,
            run.Rules,
            pass.CambiPenaltyWeight,
            pass.GridSectionId,
            defaultGrid: pass.Options.Pooled ? context.Series.EncodeGrid : null,
            cambiLimit: pass.Options.CambiLimit,
            seed: coarse,
            cancellationToken: cancellationToken);

        Log(run).LogInformation(
            "Re-refined the {Ladder} grid for {RouteId}: {Coarse} coarse samples kept, {Total} in all",
            kind, routeId, coarse.Count, grid.Points.Count);

        return new ProcessingResult { Success = grid.Success, ErrorMessage = grid.ErrorMessage };
    }

    /// <summary>
    /// Derives a derived ladder again from the grids stored with the video's static ladder,
    /// packages and verifies it, and replaces the previous ladder of that kind. No grid is re-run:
    /// for a change to the derivation that leaves the measured grids valid as they are.
    /// </summary>
    public static async Task<ProcessingResult> RederiveLadderAsync(
        Job job,
        LadderRules rules,
        string routeId,
        LadderKind kind,
        CancellationToken cancellationToken = default) {
        var run = new PipelineRun(job, rules);
        if (kind is not (LadderKind.Dynamic or LadderKind.AnimationTuned)) {
            return new ProcessingResult { Success = false, ErrorMessage = "Only derived ladders can be re-derived" };
        }

        var (context, error) = await LoadStoredLadderContextAsync(run, routeId, cancellationToken);
        if (context == null) {
            return new ProcessingResult { Success = false, ErrorMessage = error };
        }

        var video = context.Video;
        var pass = PassFor(run, kind);
        var grid = kind == LadderKind.AnimationTuned ? context.Series.EncodeGridAnimation : context.Series.EncodeGrid;
        if (grid is not { Count: > 0 }) {
            return new ProcessingResult { Success = false, ErrorMessage = $"No stored {kind} grid" };
        }

        var facts = await ReadSourceFactsAsync(run, context.SourcePath, cancellationToken);
        var audio = await EncodeSharedAudioAsync(run, video, context.SourcePath, cancellationToken);

        var derived = await LadderDerivation.DeriveAsync(
            run.Job,
            context.StaticTranscode.Id,
            grid,
            pass.Options,
            run.Rules,
            pass.Options.Pooled ? context.Series.EncodeGrid : null,
            cancellationToken);
        if (!derived.Success || derived.Profile == null) {
            return new ProcessingResult { Success = false, ErrorMessage = derived.ErrorMessage ?? "Derivation failed" };
        }

        var package = await PackageAndAnalyzeAsync(
            run,
            video, context.SourcePath, kind, derived.Profile, context.StaticTranscode.Id, pass.Steps, audio, facts, cancellationToken);
        if (!package.Succeeded) {
            return new ProcessingResult { Success = false, ErrorMessage = package.ErrorMessage ?? "Packaging failed" };
        }

        // The ladder it replaces goes entirely: row, analysis and files.
        var previous = context.Transcodes
            .Where(transcode => transcode.LadderKind == kind && transcode.Id != package.Transcode.Id)
            .ToList();
        foreach (var transcode in previous) {
            TryDeleteDirectory(run, run.Job.Media.Paths.TranscodeDir(video.RouteId, transcode.Id));
        }

        await run.Job.Store.DeleteForVideosAsync([], previous.Select(transcode => transcode.Id), cancellationToken);
        run.Job.Db.Transcodes.RemoveRange(previous);
        context.Transcodes.RemoveAll(previous.Contains);
        context.Transcodes.Add(package.Transcode);

        // Best available ladder serves, as after a full run: animation, then dynamic.
        video.ActiveTranscodeId = (context.Latest(LadderKind.AnimationTuned) ?? context.Latest(LadderKind.Dynamic) ?? context.StaticTranscode).Id;
        await run.Job.Db.SaveChangesAsync(cancellationToken);

        var candidates = new List<(LadderKind, Guid)>();
        foreach (var candidate in new[] { LadderKind.Dynamic, LadderKind.AnimationTuned }) {
            if (context.Latest(candidate) is { } latest) {
                candidates.Add((candidate, latest.Id));
            }
        }

        await LadderComparison.CompareAsync(run.Job, context.StaticTranscode.Id, candidates, cancellationToken);

        Log(run).LogInformation(
            "Re-derived the {Ladder} ladder for {RouteId}: {New} replaces {Old}",
            kind,
            video.RouteId,
            package.Transcode.Id,
            string.Join(", ", previous.Select(transcode => transcode.Id)));

        // TranscodeId is the new ladder here, not the static one.
        return new ProcessingResult {
            Success = true,
            TranscodeId = package.Transcode.Id,
            HasHls = package.HasHls,
            HasDash = package.HasDash
        };
    }

    /// <summary>
    /// Recomputes the ladder and tuning comparisons from the measurements stored with the video's
    /// ladders and grids. Nothing is encoded or packaged: for a change to how the comparisons are
    /// computed.
    /// </summary>
    public static async Task<ProcessingResult> RecomputeComparisonsAsync(
        Job job,
        LadderRules rules,
        string routeId,
        CancellationToken cancellationToken = default) {
        var run = new PipelineRun(job, rules);
        var (context, error) = await LoadStoredLadderContextAsync(run, routeId, cancellationToken);
        if (context == null) {
            return new ProcessingResult { Success = false, ErrorMessage = error };
        }

        if (context.Series.EncodeGrid is { Count: > 0 } baseGrid && context.Series.EncodeGridAnimation is { Count: > 0 } tunedGrid) {
            await TuningComparison.CompareAsync(
                run.Job,
                context.StaticTranscode.Id, baseGrid, tunedGrid, AnimationPass.Options.Recipe, run.Rules, cancellationToken);
        }

        var candidates = new List<(LadderKind, Guid)>();
        foreach (var candidate in new[] { LadderKind.Dynamic, LadderKind.AnimationTuned }) {
            if (context.Latest(candidate) is { } latest) {
                candidates.Add((candidate, latest.Id));
            }
        }

        var comparison = candidates.Count > 0
            ? await LadderComparison.CompareAsync(run.Job, context.StaticTranscode.Id, candidates, cancellationToken)
            : null;

        return new ProcessingResult {
            Success = comparison != null,
            ErrorMessage = comparison == null ? "No derived ladder could be compared" : null,
            TranscodeId = context.StaticTranscode.Id
        };
    }

    // —— Taking the animation tune apart ———————————————————————————————————

    /// <summary>
    /// Why a video's tune ablation cannot run, or null when it can: the video, its source and its
    /// static ladder must exist. Checked before the job is queued, so the caller hears it at once.
    /// </summary>
    public static async Task<string?> TuneAblationBlockerAsync(
        Job job,
        LadderRules rules,
        string routeId,
        CancellationToken cancellationToken = default) {
        var (_, error) = await LoadStoredLadderContextAsync(new PipelineRun(job, rules), routeId, cancellationToken);
        return error;
    }

    /// <summary>
    /// Runs <see cref="TuneAblation"/> on a published video from its stored source, resuming from
    /// the samples stored by an earlier run. The CAMBI comparison is read at the top rung of the
    /// video's current animation ladder. No ladder changes.
    /// </summary>
    public static async Task<ProcessingResult> RunTuneAblationAsync(
        Job job,
        LadderRules rules,
        string routeId,
        CancellationToken cancellationToken = default) {
        var run = new PipelineRun(job, rules);
        var (context, error) = await LoadStoredLadderContextAsync(run, routeId, cancellationToken);
        if (context == null) {
            return new ProcessingResult { Success = false, ErrorMessage = error };
        }

        var topRung = context.Series.AnimationLadder?.Variants
            .Where(variant => variant.Fallback != true)
            .MaxBy(variant => variant.BitrateBps);

        Log(run).LogInformation("Tune ablation for {RouteId} started", routeId);
        var document = await TuneAblation.RunAsync(
            run.Job, context.StaticTranscode.Id, context.SourcePath, context.Series.TuneAblation, topRung, run.Rules, cancellationToken);

        return new ProcessingResult {
            Success = document.Completed,
            ErrorMessage = document.Error,
            TranscodeId = context.StaticTranscode.Id
        };
    }

    // —— Session progress ——————————————————————————————————————————————————

    private static Task ReportAsync(PipelineRun run, Video video, PipelineStep step, CancellationToken cancellationToken) {
        run.Eta.Begin(step, DateTime.UtcNow);
        return WriteProgressAsync(run, video, ProcessingEta.PercentFor(step), ProcessingEta.LabelFor(step), cancellationToken);
    }

    /// <summary>Progress inside a step — grid samples or encoded rungs.</summary>
    private static Task ReportSubAsync(PipelineRun run, Video video, PipelineStep step, int done, int total, CancellationToken cancellationToken) {
        run.Eta.Begin(step, DateTime.UtcNow);
        run.Eta.Progress(done, total);
        return WriteProgressAsync(
            run,
            video,
            ProcessingEta.SubPercent(step, done, total),
            ProcessingEta.SubLabel(step, done, total),
            cancellationToken);
    }

    private static async Task WriteProgressAsync(
        PipelineRun run,
        Video video,
        int progressPercent,
        string currentStep,
        CancellationToken cancellationToken) {
        var now = DateTime.UtcNow;
        var remaining = run.Eta.EstimateRemainingSeconds(now);

        foreach (var session in video.UploadSessions.Where(session =>
                     session.Status is UploadSessionStatus.Queued
                         or UploadSessionStatus.Processing
                         or UploadSessionStatus.Uploading)) {
            session.Status = UploadSessionStatus.Processing;
            session.ProgressPercent = Math.Max(session.ProgressPercent, progressPercent);
            session.CurrentStep = currentStep;
            session.UpdatedAtUtc = now;
            session.ProcessingStartedAtUtc ??= now;
            session.EstimatedRemainingSeconds = remaining;
        }

        video.UpdatedAtUtc = now;
        await run.Job.Db.SaveChangesAsync(cancellationToken);
    }

    private static async Task CompleteSessionsAsync(PipelineRun run, Video video, bool succeeded, CancellationToken cancellationToken) {
        var completedAt = DateTime.UtcNow;
        video.UpdatedAtUtc = completedAt;

        foreach (var session in video.UploadSessions.Where(session =>
                     session.Status is UploadSessionStatus.Processing or UploadSessionStatus.Queued)) {
            session.Status = succeeded ? UploadSessionStatus.Completed : UploadSessionStatus.Failed;
            session.ProgressPercent = succeeded ? 100 : session.ProgressPercent;
            session.CurrentStep = succeeded ? null : session.CurrentStep;
            session.EstimatedRemainingSeconds = null;
            session.CompletedAtUtc = completedAt;
            session.UpdatedAtUtc = completedAt;
        }

        await run.Job.Db.SaveChangesAsync(cancellationToken);
    }

    // —— Time estimate prior ——————————————————————————————————————————————

    /// <summary>Stage timings of the most recent completed run on this machine, or null for the built-in defaults.</summary>
    private static async Task<IReadOnlyDictionary<string, StageTiming>?> LoadEtaPriorAsync(PipelineRun run, Guid currentVideoId, CancellationToken cancellationToken) {
        try {
            var recent = await run.Job.Db.UploadSessions
                .Where(session =>
                    session.Status == UploadSessionStatus.Completed &&
                    session.VideoId != currentVideoId &&
                    session.CompletedAtUtc != null)
                .OrderByDescending(session => session.CompletedAtUtc)
                .Select(session => session.VideoId)
                .Take(10)
                .ToListAsync(cancellationToken);

            foreach (var videoId in recent.Distinct()) {
                var stored = await run.Job.Store.TryGetAsync(AnalysisOwner.Source, videoId, cancellationToken);
                if (stored?.Series.StageTimings is { Count: > 0 } timings) {
                    return timings;
                }
            }
        } catch (Exception ex) {
            Log(run).LogDebug(ex, "No time-estimate prior available; using defaults");
        }

        return null;
    }

    private static async Task PersistStageTimingsAsync(PipelineRun run, Video video) {
        try {
            var timings = run.Eta.Timings();
            if (timings.Count == 0) {
                return;
            }

            await run.Job.Store.MergeSeriesAsync(
                AnalysisOwner.Source,
                video.Id,
                new AnalysisSeriesDocument { StageTimings = timings },
                CancellationToken.None);
        } catch (Exception ex) {
            Log(run).LogWarning(ex, "Could not store stage timings for {RouteId}", video.RouteId);
        }
    }

    private static void TryDeleteDirectory(PipelineRun run, string path) {
        try {
            if (Directory.Exists(path)) {
                Directory.Delete(path, recursive: true);
            }
        } catch (Exception ex) {
            Log(run).LogDebug(ex, "Could not remove {Path}", path);
        }
    }

    private static string? Combine(string? existing, string? addition) {
        if (string.IsNullOrEmpty(addition)) {
            return existing;
        }

        return string.IsNullOrEmpty(existing) ? addition : $"{existing}; {addition}";
    }
}
