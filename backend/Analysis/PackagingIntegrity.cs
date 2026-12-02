using System.Globalization;
using System.Text.RegularExpressions;

namespace WebWVideoStreamingAPI.Analysis;

/// <summary>
/// The decisions behind a <see cref="PackagingIntegrityDocument"/>, as functions over what
/// <see cref="TranscodeAnalysisCollector"/> measured — stream hashes, packet lists, segment tables.
/// No file, no process, no await: the collector probes, these decide.
/// </summary>
internal static class PackagingIntegrity {
    /// <summary>Two segment durations closer than this are the same cut — EXTINF is printed to microseconds.</summary>
    private const double SegmentToleranceSec = 0.002;

    /// <summary>One rung's forced keyframes, read off its packets, and what was wrong with them.</summary>
    /// <param name="Forced">The frame each forced boundary landed on; null when the packets could not be read.</param>
    internal sealed record RungKeyframes(string Label, List<double>? Forced, List<string> Problems);

    /// <summary>
    /// Checks one packaged format against the encoded rendition: the same bitstream, the same number
    /// of video packets, and audio not moved against video by more than a frame.
    /// </summary>
    internal static void CompareWithRendition(
        List<string> problems,
        PackagingIntegrityRung check,
        string format,
        string? hash,
        int? packets,
        double? avDeltaMs,
        double frameMs) {
        var label = check.Label;
        if (hash == null) {
            problems.Add($"{label}: {format} video could not be hashed");
        } else if (hash != check.RenditionSha256) {
            problems.Add($"{label}: {format} video differs from the encoded rendition");
        }

        if (packets != check.RenditionPackets) {
            problems.Add($"{label}: {format} carries {packets} video packets, the rendition {check.RenditionPackets}");
        }

        if (avDeltaMs is { } delta && Math.Abs(delta) > frameMs) {
            problems.Add($"{label}: {format} packaging moved audio against video by {delta.ToString("0.#", CultureInfo.InvariantCulture)} ms");
        }
    }

    /// <summary>Both manifests must declare the same bandwidth for a rung.</summary>
    internal static void CompareDeclaredBandwidth(List<string> problems, PackagingIntegrityRung check) {
        if (check.HlsBandwidthBps != check.DashBandwidthBps) {
            problems.Add($"{check.Label}: HLS declares {check.HlsBandwidthBps} b/s but the MPD {check.DashBandwidthBps} b/s");
        }
    }

    /// <summary>
    /// How far packaging moved the video's start against the audio's, in milliseconds, given the
    /// offset the two encoded inputs had; null when either side is unknown.
    /// </summary>
    internal static double? AvDeltaMs(IReadOnlyList<VideoPacket>? packets, double? audioStart, double? inputOffset) {
        double? delta = null;
        if (packets is { Count: > 0 } && audioStart != null && inputOffset != null) {
            delta = (packets.Min(packet => packet.PtsTime) - audioStart.Value - inputOffset.Value) * 1000;
        }

        return delta;
    }

    /// <summary>Every rung's HLS and DASH segment tables must cut at the same instants.</summary>
    internal static void CheckSegmentTables(PackagingIntegrityDocument document, double frameSec) {
        var tables = document.Rungs
            .SelectMany(rung => new[] { rung.HlsSegmentsSec, rung.DashSegmentsSec })
            .OfType<List<double>>()
            .Where(table => table.Count > 0)
            .ToList();

        document.SegmentTablesIdentical = tables.Count > 0 && tables.All(table => SameCuts(table, tables[0], frameSec));
        if (!document.SegmentTablesIdentical) {
            document.Problems.Add("Segment tables differ — " + string.Join("; ", document.Rungs.Select(rung =>
                $"{rung.Label} HLS {DescribeSegments(rung.HlsSegmentsSec)}, DASH {DescribeSegments(rung.DashSegmentsSec)}")));
        }
    }

    /// <summary>
    /// One rung's forced keyframes: for each segment boundary, the frame the encoder forced a
    /// keyframe on, and a problem for each boundary without one.
    /// </summary>
    internal static RungKeyframes ForcedKeyframes(string label, IReadOnlyList<VideoPacket>? packets, int segmentSeconds, double frameSec) {
        var problems = new List<string>();
        if (packets is not { Count: > 0 }) {
            problems.Add($"{label}: keyframes could not be read");
            return new RungKeyframes(label, null, problems);
        }

        var halfFrame = frameSec / 2;

        // Times on the rendition's own timeline, where the encoder forced its keyframes.
        var start = packets.Min(packet => packet.PtsTime);
        var frames = packets.Select(packet => packet.PtsTime - start).Order().ToList();
        var keyframes = packets.Where(packet => packet.Key).Select(packet => packet.PtsTime - start).ToList();

        var forced = new List<double>();
        for (var boundary = 0.0; boundary <= frames[^1]; boundary += segmentSeconds) {
            // The keyframe forced for this boundary is on the first frame at or after it — the
            // encoder's own rule (t ≥ n·segment); the epsilon only absorbs float noise.
            var frame = frames.First(time => time >= boundary - 1e-6);
            if (!keyframes.Any(time => Math.Abs(time - frame) < halfFrame)) {
                problems.Add($"{label}: no keyframe at the {boundary.ToString("0.###", CultureInfo.InvariantCulture)} s segment boundary");
            }

            forced.Add(Math.Round(frame, 6));
        }

        return new RungKeyframes(label, forced, problems);
    }

    /// <summary>
    /// Records every rung's forced keyframes, and checks they fall on the same instants in every
    /// rung — the frames an ABR switch lands on. Problems are listed rung by rung: its own, then
    /// how it differs from the first rung that could be read.
    /// </summary>
    internal static void CheckForcedKeyframes(PackagingIntegrityDocument document, IReadOnlyList<RungKeyframes> rungs, double frameSec) {
        var problems = document.Problems;
        var halfFrame = frameSec / 2;
        var before = problems.Count;
        List<double>? reference = null;
        string? referenceLabel = null;

        foreach (var rung in rungs) {
            problems.AddRange(rung.Problems);
            if (rung.Forced is not { } forced) {
                continue;
            }

            if (document.Rungs.FirstOrDefault(item => item.Label == rung.Label) is { } check) {
                check.ForcedKeyframesSec = forced;
            }

            if (reference == null) {
                (reference, referenceLabel) = (forced, rung.Label);
            } else if (forced.Count != reference.Count || forced.Zip(reference).Any(pair => Math.Abs(pair.First - pair.Second) >= halfFrame)) {
                problems.Add(
                    $"Forced keyframes differ between rungs — {referenceLabel} at {DescribeTimes(reference)}, " +
                    $"{rung.Label} at {DescribeTimes(forced)}");
            }
        }

        document.ForcedKeyframesAligned = problems.Count == before;

        static string DescribeTimes(List<double> times) =>
            string.Join(", ", times.Select(time => time.ToString("0.###", CultureInfo.InvariantCulture)));
    }

    /// <summary>SHA-256 of the first video stream from ffmpeg's <c>streamhash</c> output.</summary>
    /// <remarks>
    /// ffmpeg has two output formats for this. Up to 8.0 it prints <c>0,v,SHA256=&lt;hash&gt;</c>;
    /// later builds print a commented header followed by <c>0, &lt;size&gt;, &lt;hash&gt;</c>, where the
    /// header's <c>#extradata</c> line carries a hash of its own that must not be taken for the stream's.
    /// </remarks>
    internal static string? ParseStreamHash(string output) {
        foreach (var raw in output.Split('\n')) {
            var line = raw.Trim();
            if (line.Length == 0 || line.StartsWith('#')) {
                continue;
            }

            var legacy = Regex.Match(line, @"^0,\s*v,\s*SHA256=([0-9a-fA-F]{64})$");
            if (legacy.Success) {
                return legacy.Groups[1].Value.ToLowerInvariant();
            }

            var current = Regex.Match(line, @"^0,\s*\d+,\s*([0-9a-fA-F]{64})$");
            if (current.Success) {
                return current.Groups[1].Value.ToLowerInvariant();
            }
        }

        return null;
    }

    /// <summary>The EXTINF durations of a media playlist, in order.</summary>
    internal static List<double> ParseExtinf(IEnumerable<string> lines) {
        var durations = new List<double>();
        foreach (var line in lines) {
            if (!line.StartsWith("#EXTINF:", StringComparison.Ordinal)) {
                continue;
            }

            var value = line["#EXTINF:".Length..].Split(',')[0];
            if (double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var duration)) {
                durations.Add(Math.Round(duration, 6));
            }
        }

        return durations;
    }

    /// <summary>
    /// Whether two segment tables cut at the same instants. Every segment but the last must match;
    /// the last may differ by up to one frame, because the muxers disagree only on how they report
    /// it — the HLS muxer's final EXTINF stops at the last frame's timestamp, while DASH counts that
    /// frame's duration too (measured 4.171 s against 4.213 s on a one-segment clip).
    /// </summary>
    internal static bool SameCuts(IReadOnlyList<double> a, IReadOnlyList<double> b, double frameSec) {
        if (a.Count != b.Count || a.Count == 0) {
            return false;
        }

        for (var i = 0; i < a.Count - 1; i++) {
            if (Math.Abs(a[i] - b[i]) > SegmentToleranceSec) {
                return false;
            }
        }

        return Math.Abs(a[^1] - b[^1]) <= frameSec + SegmentToleranceSec;
    }

    /// <summary>"5 × 6.006 s + 0.626 s" — runs of equal durations collapsed.</summary>
    internal static string DescribeSegments(IReadOnlyList<double>? durations) {
        if (durations is not { Count: > 0 }) {
            return "—";
        }

        var parts = new List<string>();
        for (var i = 0; i < durations.Count;) {
            var j = i;
            while (j + 1 < durations.Count && Math.Abs(durations[j + 1] - durations[i]) <= SegmentToleranceSec) {
                j++;
            }

            var seconds = durations[i].ToString("0.###", CultureInfo.InvariantCulture);
            var count = j - i + 1;
            parts.Add(count > 1 ? $"{count} × {seconds} s" : $"{seconds} s");
            i = j + 1;
        }

        return string.Join(" + ", parts);
    }
}
