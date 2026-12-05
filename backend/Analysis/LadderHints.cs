using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;

namespace WebWVideoStreamingAPI.Analysis;

/// <summary>
/// What the pipeline measured about one packaged ladder, in the form a player can use: each rung's
/// declared and average bitrate and quality, and for every segment its size on disk and its quality.
/// </summary>
/// <remarks>
/// The players only see the manifests, which carry one declared bandwidth per rung, the peak segment
/// rate plus audio. That overstates what most segments weigh and says nothing about quality. These
/// hints carry what was measured instead. They are built on request from files and documents that
/// exist once a ladder is packaged and scored, so no encode or score is repeated to produce them.
/// </remarks>
public sealed class LadderHintsDocument {
    [JsonPropertyName("transcodeId")]
    public Guid TranscodeId { get; set; }

    /// <summary>The nominal segment length the ladder was packaged at, seconds.</summary>
    [JsonPropertyName("segmentSec")]
    public int SegmentSec { get; set; }

    /// <summary>Every segment's real duration, seconds, in order. The same in every rung.</summary>
    [JsonPropertyName("segmentsSec")]
    public List<double> SegmentsSec { get; set; } = [];

    /// <summary>Average bitrate of the shared audio track as packaged, which shares the link with the video.</summary>
    [JsonPropertyName("audioAvgBps")]
    public long? AudioAvgBps { get; set; }

    /// <summary>Rungs ascending by declared bandwidth.</summary>
    [JsonPropertyName("rungs")]
    public List<LadderHintsRung> Rungs { get; set; } = [];
}

public sealed class LadderHintsRung {
    [JsonPropertyName("label")]
    public string Label { get; set; } = "";

    [JsonPropertyName("height")]
    public int Height { get; set; }

    /// <summary>The bandwidth the manifests declare, the key players report a level by.</summary>
    [JsonPropertyName("declaredBps")]
    public long? DeclaredBps { get; set; }

    /// <summary>Measured average bitrate of the video stream.</summary>
    [JsonPropertyName("avgBps")]
    public long? AvgBps { get; set; }

    /// <summary>Harmonic mean VMAF of the whole rung, as pooled by libvmaf.</summary>
    [JsonPropertyName("vmaf")]
    public double? Vmaf { get; set; }

    [JsonPropertyName("segments")]
    public List<LadderHintsSegment> Segments { get; set; } = [];
}

public sealed class LadderHintsSegment {
    /// <summary>Size of the HLS media segment file, bytes. Video only, container included.</summary>
    [JsonPropertyName("hlsBytes")]
    public long? HlsBytes { get; set; }

    /// <summary>Size of the DASH media segment file, bytes. Video only, container included.</summary>
    [JsonPropertyName("dashBytes")]
    public long? DashBytes { get; set; }

    /// <summary>Harmonic mean VMAF over the frames of this segment.</summary>
    [JsonPropertyName("vmaf")]
    public double? Vmaf { get; set; }
}

public static class LadderHints {
    /// <summary>The bytes of every media segment of one rung, per protocol, in segment order.</summary>
    internal sealed record RungFiles(IReadOnlyList<long>? Hls, IReadOnlyList<long>? Dash);

    /// <summary>
    /// Builds the hints from what is stored about a ladder. Null when the packaging check left no
    /// segment table to cut the video by.
    /// </summary>
    internal static LadderHintsDocument? Build(
        Guid transcodeId,
        int segmentSec,
        PackagingIntegrityDocument integrity,
        IReadOnlyDictionary<string, VmafSeriesData>? vmaf,
        IReadOnlyDictionary<string, RungFiles> files,
        long? audioAvgBps) {
        var table = integrity.Rungs
            .Select(rung => rung.HlsSegmentsSec ?? rung.DashSegmentsSec)
            .FirstOrDefault(segments => segments is { Count: > 0 });
        if (table == null) {
            return null;
        }

        var document = new LadderHintsDocument {
            TranscodeId = transcodeId,
            SegmentSec = segmentSec,
            SegmentsSec = table,
            AudioAvgBps = audioAvgBps
        };

        foreach (var check in integrity.Rungs) {
            VmafSeriesData? series = null;
            vmaf?.TryGetValue(check.Label, out series);
            files.TryGetValue(check.Label, out var rungFiles);
            var perSegment = series is { Scores.Count: > 0 } ? SegmentVmaf(series.Scores, table) : null;

            var rung = new LadderHintsRung {
                Label = check.Label,
                Height = series?.Summary.Height ?? ParseHeight(check.Label),
                DeclaredBps = check.HlsBandwidthBps ?? check.DashBandwidthBps,
                AvgBps = check.AverageBps,
                Vmaf = series is { Summary.HarmonicMean: > 0 } ? series.Summary.HarmonicMean : null
            };

            for (var i = 0; i < table.Count; i++) {
                rung.Segments.Add(new LadderHintsSegment {
                    HlsBytes = At(rungFiles?.Hls, i, table.Count),
                    DashBytes = At(rungFiles?.Dash, i, table.Count),
                    Vmaf = perSegment?[i]
                });
            }

            document.Rungs.Add(rung);
        }

        document.Rungs = document.Rungs.OrderBy(rung => rung.DeclaredBps ?? rung.AvgBps ?? 0).ToList();
        return document;

        // A file list that does not have one entry per segment cannot be matched to the table.
        static long? At(IReadOnlyList<long>? sizes, int index, int count) =>
            sizes != null && sizes.Count == count ? sizes[index] : null;

        static int ParseHeight(string label) =>
            int.TryParse(label.TrimEnd('p', 'P'), out var height) ? height : 0;
    }

    /// <summary>
    /// The harmonic mean VMAF of each segment's frames, in libvmaf's form, one value per segment.
    /// </summary>
    /// <remarks>
    /// The per-frame scores sit on the reference's constant frame grid, the timeline VMAF puts both
    /// inputs on, so frame <c>i</c> shows at <c>i / fps</c>. The frame rate is read off the scores
    /// themselves, their count over the table's total duration, which places every boundary within
    /// one frame without probing the source. The last segment takes every frame that remains.
    /// libvmaf pools the harmonic mean as <c>n / Σ 1/(s+1) − 1</c>, which stays finite for a frame
    /// scored zero, and the same form here keeps a segment's value comparable with the rung's.
    /// </remarks>
    internal static List<double?> SegmentVmaf(IReadOnlyList<double> scores, IReadOnlyList<double> segmentsSec) {
        var total = segmentsSec.Sum();
        var fps = total > 0 ? scores.Count / total : 0;
        var result = new List<double?>(segmentsSec.Count);
        var start = 0.0;

        for (var k = 0; k < segmentsSec.Count; k++) {
            var end = start + segmentsSec[k];
            var first = Math.Min(scores.Count, (int)Math.Round(start * fps));
            var last = k == segmentsSec.Count - 1 ? scores.Count : Math.Min(scores.Count, (int)Math.Round(end * fps));
            result.Add(last > first ? HarmonicMean(scores, first, last) : null);
            start = end;
        }

        return result;
    }

    private static double HarmonicMean(IReadOnlyList<double> scores, int first, int last) {
        double sum = 0;
        for (var i = first; i < last; i++) {
            sum += 1.0 / (scores[i] + 1.0);
        }

        return (last - first) / sum - 1.0;
    }

    /// <summary>
    /// The hints for a packaged ladder of a published video. Null when the video, the ladder or its
    /// packaging check is not there.
    /// </summary>
    public static async Task<LadderHintsDocument?> LoadAsync(
        Job job,
        string routeId,
        Guid transcodeId,
        CancellationToken cancellationToken = default) {
        var resolved = await VideoCatalogService.ResolveStreamTranscodeIdAsync(
            job, routeId, transcodeId, requireHls: false, requireDash: false, cancellationToken);
        if (resolved == null) {
            return null;
        }

        var stored = await job.Store.TryGetAsync(AnalysisOwner.Transcode, transcodeId, cancellationToken);
        if (stored?.Series.PackagingIntegrity is not { } integrity) {
            return null;
        }

        var hlsDir = job.Media.Paths.HlsDir(routeId, transcodeId);
        var dashDir = job.Media.Paths.DashDir(routeId, transcodeId);
        var files = new Dictionary<string, RungFiles>(StringComparer.OrdinalIgnoreCase);

        // Packaging maps the rungs in order, so the n-th video rung is DASH representation n and the
        // shared audio follows them. The integrity check lists the rungs in that same order.
        for (var index = 0; index < integrity.Rungs.Count; index++) {
            var label = integrity.Rungs[index].Label;
            files[label] = new RungFiles(
                HlsSegmentSizes(hlsDir, label),
                DashSegmentSizes(dashDir, index.ToString(CultureInfo.InvariantCulture)));
        }

        var audio = HlsSegmentSizes(hlsDir, MediaNames.HlsAudioName)
                    ?? DashSegmentSizes(dashDir, integrity.Rungs.Count.ToString(CultureInfo.InvariantCulture));
        var table = integrity.Rungs.Select(rung => rung.HlsSegmentsSec ?? rung.DashSegmentsSec).FirstOrDefault(segments => segments is { Count: > 0 });
        var seconds = table?.Sum() ?? 0;
        long? audioAvgBps = audio is { Count: > 0 } && seconds > 0 ? (long)Math.Round(audio.Sum() * 8 / seconds) : null;

        var profileSegment = await job.Db.Transcodes
            .Where(transcode => transcode.Id == transcodeId)
            .Select(transcode => transcode.ProfileJson)
            .FirstOrDefaultAsync(cancellationToken);

        return Build(
            transcodeId,
            ReadSegmentSeconds(profileSegment),
            integrity,
            stored.Value.Series.VmafByFormat?.Hls ?? stored.Value.Series.VmafByFormat?.Dash,
            files,
            audioAvgBps);
    }

    /// <summary>The segment length a ladder was packaged at, from its stored profile; 6 s when not recorded.</summary>
    private static int ReadSegmentSeconds(string? profileJson) {
        if (string.IsNullOrWhiteSpace(profileJson)) {
            return 6;
        }

        try {
            using var json = JsonDocument.Parse(profileJson);
            return json.RootElement.TryGetProperty("segmentDurationSeconds", out var value) && value.TryGetInt32(out var seconds)
                ? seconds
                : 6;
        } catch (JsonException) {
            return 6;
        }
    }

    /// <summary>Media segment sizes in playlist order, or null when the playlist or a segment is missing.</summary>
    private static List<long>? HlsSegmentSizes(string hlsDir, string name) {
        var playlist = Path.Combine(hlsDir, MediaNames.HlsPlaylist(name));
        if (!File.Exists(playlist)) {
            return null;
        }

        var sizes = new List<long>();
        foreach (var line in File.ReadLines(playlist)) {
            if (line.Length == 0 || line.StartsWith('#')) {
                continue;
            }

            var file = new FileInfo(Path.Combine(hlsDir, line.Trim()));
            if (!file.Exists) {
                return null;
            }

            sizes.Add(file.Length);
        }

        return sizes;
    }

    /// <summary>Media segment sizes in segment number order, or null when the representation has none.</summary>
    private static List<long>? DashSegmentSizes(string dashDir, string representationId) {
        if (!Directory.Exists(dashDir)) {
            return null;
        }

        // The number is zero-padded in the file name, so name order is segment order.
        var chunks = Directory.GetFiles(dashDir, MediaNames.DashChunkGlob(representationId))
            .OrderBy(path => path, StringComparer.Ordinal)
            .Select(path => new FileInfo(path).Length)
            .ToList();
        return chunks.Count > 0 ? chunks : null;
    }
}
