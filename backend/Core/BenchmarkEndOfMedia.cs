using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using WebWVideoStreamingAPI.Analysis;

namespace WebWVideoStreamingAPI.Core;

public sealed class EndOfMediaRescoreResult {
    public required string RouteId { get; init; }

    /// <summary>Runs whose final wait was the end of the video and were scored again.</summary>
    public required int Rescored { get; init; }

    /// <summary>Runs with a trace that were looked at.</summary>
    public required int Checked { get; init; }
}

/// <summary>
/// Scores stored runs again where their final wait was the end of the video rather than a stall, or
/// where the player started the video over after reaching its end.
/// </summary>
/// <remarks>
/// <para>
/// About one DASH run in ten never received "ended": the whole video had played or was buffered,
/// the buffer drained in the last second, the element fired "waiting", and the runner waited until
/// its timeout. Each such run was stored with a stall of about a minute that the viewer never sat
/// through, and with the bitrate of its last rung weighted over that minute too.
/// </para>
/// <para>
/// The rule is the one in <c>frontend/lib/benchmark/metrics.ts</c> (<c>endOfMediaAt</c>), which the
/// results pages apply to the traces as they read them: a stall still open when the run ended, no
/// "ended" event, and the last sample before it had played and buffered the media to within
/// <see cref="SlackSec"/> of the video's end. Such a run ends where that wait began, and its stalls,
/// buffering ratio, time-weighted bitrate and session length are computed again from the trace up
/// to there, the way the runner computed them. The trace itself is kept as recorded.
/// </para>
/// <para>
/// Some DASH runs reached the end, jumped back to the start and played the video again, two or three
/// times. Such a trace is first cut at the jump (<c>restartAt</c> in the frontend), and the rule above
/// then applies to what is left.
/// </para>
/// <para>
/// Every value is computed from the trace, never from the stored one, so running it twice changes
/// nothing more.
/// </para>
/// </remarks>
public static class BenchmarkEndOfMedia {
    /// <summary>Matches <c>END_OF_MEDIA_SLACK_SEC</c> in the frontend.</summary>
    internal const double SlackSec = 1;

    private static ILogger Log(Job job) => job.Logger(typeof(BenchmarkEndOfMedia));

    public static async Task<EndOfMediaRescoreResult?> RescoreAsync(
        Job job,
        string routeId,
        CancellationToken cancellationToken = default) {
        var video = await job.Db.Videos.FirstOrDefaultAsync(item => item.RouteId == routeId, cancellationToken);
        if (video == null) {
            return null;
        }

        var source = await job.Store.TryGetAsync(AnalysisOwner.Source, video.Id, cancellationToken);
        var mediaEndSec = MediaEndSec(source?.Series.Siti?.TimeSec);

        var rows = await job.Db.PlaybackBenchmarks
            .Where(benchmark => benchmark.VideoId == video.Id && !benchmark.Failed && benchmark.TraceJson != null)
            .ToListAsync(cancellationToken);

        var rungsByTranscode = new Dictionary<Guid, List<Rung>?>();
        var rescored = 0;

        foreach (var row in rows) {
            var recorded = Trace.Parse(row.TraceJson);
            if (recorded == null || mediaEndSec is not { } end) {
                continue;
            }

            var restart = RestartAt(recorded, end);
            var trace = restart is { } cutAt ? recorded.CutAt(cutAt) : recorded;
            var endAt = EndAt(trace, end);
            if (restart == null && endAt == null) {
                continue;
            }

            List<Rung>? rungs = null;
            if (row.TranscodeId is { } transcodeId) {
                if (!rungsByTranscode.TryGetValue(transcodeId, out rungs)) {
                    rungs = await LoadRungsAsync(job, transcodeId, cancellationToken);
                    rungsByTranscode[transcodeId] = rungs;
                }
            }

            var ended = endAt is { } waitAt ? trace.EndedAt(waitAt) : trace;
            var (count, stalledMs) = Rebuffering(ended);
            var startup = ended.Startup ?? 0;
            var window = Math.Max(0, ended.DurationMs - startup);

            row.RebufferCount = count;
            row.RebufferMs = stalledMs;
            row.BufferingRatio = window > 0 ? Math.Clamp(stalledMs / window, 0, 1) : 0;
            row.TimeWeightedBitrateBps = TimeWeightedBitrate(ended, rungs);
            row.TraceJson = WithSessionMs(row.TraceJson!, ended.DurationMs);
            rescored++;
        }

        await job.Db.SaveChangesAsync(cancellationToken);
        Log(job).LogInformation(
            "Rescored {Rescored} of {Checked} runs of {RouteId} that waited at the end of the video or started it over",
            rescored,
            rows.Count,
            routeId);

        return new EndOfMediaRescoreResult { RouteId = routeId, Rescored = rescored, Checked = rows.Count };
    }

    /// <summary>The video's end: the last frame's time plus one frame, from the source's SI/TI times.</summary>
    internal static double? MediaEndSec(IReadOnlyList<double>? frameTimes) {
        if (frameTimes is not { Count: > 1 }) {
            return null;
        }

        var frame = (frameTimes[^1] - frameTimes[0]) / (frameTimes.Count - 1);
        return frameTimes[^1] + frame;
    }

    /// <summary>Matches <c>RESTART_BELOW_SEC</c> in the frontend.</summary>
    internal const double RestartBelowSec = 1;

    /// <summary>
    /// When the run started the video over after reaching its end, the moment of the first sample
    /// after the jump; otherwise null. As the frontend's <c>restartAt</c>: a sample whose position
    /// falls from within <see cref="SlackSec"/> of the end to below <see cref="RestartBelowSec"/>.
    /// </summary>
    internal static double? RestartAt(Trace trace, double mediaEndSec) {
        for (var i = 1; i < trace.Samples.Count; i++) {
            if (trace.Samples[i - 1].PlaybackSec >= mediaEndSec - SlackSec && trace.Samples[i].PlaybackSec < RestartBelowSec) {
                return trace.Samples[i].AtMs;
            }
        }

        return null;
    }

    /// <summary>When the final wait was the end of the video, the moment it began; otherwise null.</summary>
    internal static double? EndAt(Trace trace, double mediaEndSec) {
        if (trace.Events.Any(item => item.Kind == "ended")) {
            return null;
        }

        double? openedAt = null;
        foreach (var item in trace.Events) {
            if (item.Kind == "rebufferStart" && openedAt == null) {
                openedAt = item.AtMs;
            } else if (item.Kind == "rebufferEnd") {
                openedAt = null;
            }
        }

        if (openedAt is not { } start) {
            return null;
        }

        var last = trace.Samples.LastOrDefault(sample => sample.AtMs <= start);
        return last != null && last.PlaybackSec + last.BufferSec >= mediaEndSec - SlackSec ? start : null;
    }

    /// <summary>Stalls after the first frame and their total length, as the frontend's <c>measureRebuffering</c>.</summary>
    internal static (int Count, double TotalMs) Rebuffering(Trace trace) {
        if (trace.Startup is not { } startup) {
            return (0, 0);
        }

        var count = 0;
        var total = 0.0;
        double? openedAt = null;
        foreach (var item in trace.Events) {
            if (item.Kind == "rebufferStart" && openedAt == null) {
                openedAt = item.AtMs;
            } else if (item.Kind == "rebufferEnd" && openedAt is { } opened) {
                var start = Math.Max(opened, startup);
                if (item.AtMs > start) {
                    count++;
                    total += item.AtMs - start;
                }

                openedAt = null;
            }
        }

        if (openedAt is { } open) {
            var start = Math.Max(open, startup);
            if (trace.DurationMs > start) {
                count++;
                total += trace.DurationMs - start;
            }
        }

        return (count, total);
    }

    /// <summary>
    /// Bitrate weighted by how long each sample's rung was held, at the rung's measured bitrate
    /// where it can be placed, as the frontend's <c>timeWeightedBitrate</c>.
    /// </summary>
    internal static double TimeWeightedBitrate(Trace trace, List<Rung>? rungs) {
        var weighted = 0.0;
        var total = 0.0;
        for (var i = 0; i < trace.Samples.Count; i++) {
            var until = i + 1 < trace.Samples.Count ? trace.Samples[i + 1].AtMs : trace.DurationMs;
            var dt = until - trace.Samples[i].AtMs;
            if (dt <= 0) {
                continue;
            }

            var sample = trace.Samples[i];
            weighted += (RungOf(sample, rungs)?.BitrateBps ?? sample.BitrateBps) * dt;
            total += dt;
        }

        return total > 0 ? weighted / total : 0;
    }

    /// <summary>
    /// The rung a sample was played on: by height, and among rungs of one height by the declared
    /// bandwidth nearest the one the player reported, as the frontend's <c>rungOf</c>.
    /// </summary>
    private static Rung? RungOf(Sample sample, List<Rung>? rungs) {
        if (rungs == null || sample.Height <= 0) {
            return null;
        }

        var candidates = rungs.Where(rung => rung.Height == sample.Height).ToList();
        if (candidates.Count <= 1) {
            return candidates.FirstOrDefault();
        }

        return sample.BitrateBps <= 0
            ? null
            : candidates.MinBy(rung => Math.Abs(Math.Log(rung.DeclaredBps / sample.BitrateBps)));
    }

    /// <summary>
    /// The packaged rungs with their declared and measured bitrates, as the frontend's ladder quality
    /// reads them. Null when a rung has no declared bandwidth, since the runner then had no ladder
    /// either and weighted each sample at the bitrate the player reported.
    /// </summary>
    private static async Task<List<Rung>?> LoadRungsAsync(Job job, Guid transcodeId, CancellationToken cancellationToken) {
        var stored = await job.Store.TryGetAsync(AnalysisOwner.Transcode, transcodeId, cancellationToken);
        var byRung = stored?.Series.VmafByFormat?.Hls ?? stored?.Series.VmafByFormat?.Dash;
        if (byRung == null) {
            return null;
        }

        var declared = (stored?.Series.PackagingIntegrity?.Rungs ?? [])
            .Where(rung => rung.HlsBandwidthBps != null)
            .ToDictionary(rung => rung.Label, rung => (double)rung.HlsBandwidthBps!.Value);

        var rungs = new List<Rung>();
        foreach (var (label, series) in byRung) {
            var height = series.Summary.Height ?? (int.TryParse(new string(label.TakeWhile(char.IsDigit).ToArray()), out var parsed) ? parsed : 0);
            if (height <= 0) {
                continue;
            }

            if (!declared.TryGetValue(label, out var declaredBps)) {
                return null;
            }

            rungs.Add(new Rung(
                height,
                declaredBps,
                series.Summary.BitrateBps is > 0 and var measured ? measured : null));
        }

        return rungs;
    }

    /// <summary>The trace with its summary's session length set to the moment the run really ended.</summary>
    private static string WithSessionMs(string traceJson, double sessionMs) {
        var node = JsonNode.Parse(traceJson);
        if (node is not JsonObject root || root["summary"] is not JsonObject summary) {
            return traceJson;
        }

        summary["sessionMs"] = sessionMs;
        return root.ToJsonString();
    }

    /// <summary>A packaged rung: its height, the bandwidth it declares and its measured average bitrate.</summary>
    internal sealed record Rung(int Height, double DeclaredBps, double? BitrateBps);

    internal sealed record Sample(double AtMs, double PlaybackSec, double BufferSec, double BitrateBps, int Height);

    internal sealed record Event(string Kind, double AtMs);

    /// <summary>The parts of a stored trace the scores are computed from.</summary>
    internal sealed record Trace(List<Sample> Samples, List<Event> Events, double DurationMs) {
        public double? Startup => Events.FirstOrDefault(item => item.Kind == "startup")?.AtMs;

        /// <summary>
        /// The trace up to a jump back to the start, as the frontend's <c>cutAtRestart</c>: samples
        /// and events from the jump on are dropped, and so is the end of a stall that only the jump
        /// ended, which leaves a wait at the end of the video open for <see cref="EndAt"/>.
        /// </summary>
        public Trace CutAt(double cutAt) {
            var samples = Samples.Where(sample => sample.AtMs < cutAt).ToList();
            var lastSampleAt = samples.Count > 0 ? samples[^1].AtMs : 0;
            return new Trace(
                samples,
                Events.Where(item => item.AtMs < cutAt && !(item.Kind == "rebufferEnd" && item.AtMs > lastSampleAt)).ToList(),
                cutAt);
        }

        /// <summary>The trace ending where the final wait began, without that wait.</summary>
        public Trace EndedAt(double endAt) => new(
            Samples.Where(sample => sample.AtMs <= endAt).ToList(),
            Events.Where(item => item.AtMs < endAt || item.Kind != "rebufferStart").ToList(),
            endAt);

        public static Trace? Parse(string? json) {
            if (string.IsNullOrWhiteSpace(json)) {
                return null;
            }

            try {
                using var document = JsonDocument.Parse(json);
                var root = document.RootElement;
                if (!root.TryGetProperty("samples", out var samples) ||
                    !root.TryGetProperty("events", out var events) ||
                    !root.TryGetProperty("durationMs", out var duration)) {
                    return null;
                }

                return new Trace(
                    samples.EnumerateArray().Select(item => new Sample(
                        Number(item, "atMs"),
                        Number(item, "playbackSec"),
                        Number(item, "bufferSec"),
                        Number(item, "bitrateBps"),
                        (int)Number(item, "height"))).ToList(),
                    events.EnumerateArray().Select(item => new Event(
                        item.TryGetProperty("kind", out var kind) ? kind.GetString() ?? "" : "",
                        Number(item, "atMs"))).ToList(),
                    duration.GetDouble());
            } catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException) {
                return null;
            }

            static double Number(JsonElement element, string name) =>
                element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetDouble() : 0;
        }
    }
}
