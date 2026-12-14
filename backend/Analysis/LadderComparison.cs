using System.Globalization;
using static WebWVideoStreamingAPI.Analysis.AnalysisNodes;

namespace WebWVideoStreamingAPI.Analysis;

/// <summary>
/// Compares every derived ladder against the static one using the bitrates and VMAF scores actually
/// measured on their packaged renditions, and reports the BD-rate between them.
/// </summary>
/// <remarks>
/// This is the verification step: everything before it predicts what a ladder should achieve from
/// CRF samples, and this measures what the shipped ladder did achieve. Every curve comes from the
/// same collector against the same source, so the only difference between them is the ladder.
/// </remarks>
public static class LadderComparison {
    /// <summary>
    /// Lower edge of the band the second, restricted BD-rate is integrated over. Below it the rungs
    /// exist for bad networks, not for viewing, and on the full overlap they dominate the integral.
    /// </summary>
    internal const double HighBandFloorVmaf = 60;

    private static ILogger Log(Job job) => job.Logger(typeof(LadderComparison));

    /// <param name="candidates">Non-static ladders to score, in the order they should be reported.</param>
    public static async Task<LadderComparisonDocument?> CompareAsync(
        Job job,
        Guid staticTranscodeId,
        IReadOnlyList<(LadderKind Kind, Guid TranscodeId)> candidates,
        CancellationToken cancellationToken = default) {
        try {
            var document = new LadderComparisonDocument {
                StaticPoints = await LoadPointsAsync(job, staticTranscodeId, cancellationToken)
            };

            foreach (var (kind, transcodeId) in candidates) {
                var points = await LoadPointsAsync(job, transcodeId, cancellationToken);
                document.Ladders.Add(BuildEntry(kind, document.StaticPoints, points));
            }

            document.AnimationAgainstDynamic = AnimationAgainstDynamic(document);

            await job.Store.MergeSeriesAsync(
                AnalysisOwner.Transcode,
                staticTranscodeId,
                new AnalysisSeriesDocument { LadderComparison = document },
                cancellationToken);

            await job.Store.UpsertSectionAsync(
                AnalysisOwner.Transcode,
                staticTranscodeId,
                BuildSection(document),
                cancellationToken);

            foreach (var entry in document.Ladders) {
                if (entry.Error == null) {
                    Log(job).LogInformation(
                        "{Label} BD-rate vs static: {BdRate:0.##}% over VMAF [{Low:0.#}, {High:0.#}], {HighBand:0.##}% at VMAF ≥ {Floor}",
                        entry.Label,
                        entry.BdRatePercent,
                        entry.OverlapLowVmaf,
                        entry.OverlapHighVmaf,
                        entry.BdRateHighBandPercent,
                        HighBandFloorVmaf);
                } else {
                    Log(job).LogWarning("{Label} comparison unavailable: {Error}", entry.Label, entry.Error);
                }
            }

            if (document.AnimationAgainstDynamic is { Error: null } direct) {
                Log(job).LogInformation(
                    "Animation-optimised BD-rate vs content-adaptive: {BdRate:0.##}% over VMAF [{Low:0.#}, {High:0.#}]",
                    direct.BdRatePercent,
                    direct.OverlapLowVmaf,
                    direct.OverlapHighVmaf);
            }

            return document;
        } catch (Exception ex) {
            Log(job).LogWarning(ex, "Ladder comparison failed for {TranscodeId}", staticTranscodeId);
            return null;
        }
    }

    /// <summary>
    /// The animation-optimised ladder scored with the content-adaptive one as its reference: the
    /// same BD-rate, high band and interpolation rules as against static. Null when either ladder
    /// is missing or has no measured points.
    /// </summary>
    internal static LadderComparisonEntry? AnimationAgainstDynamic(LadderComparisonDocument document) {
        var dynamic = document.Ladders.FirstOrDefault(entry =>
            entry.LadderKind == AnalysisTargetBuilder.LadderToken(LadderKind.Dynamic));
        var animation = document.Ladders.FirstOrDefault(entry =>
            entry.LadderKind == AnalysisTargetBuilder.LadderToken(LadderKind.AnimationTuned));

        return dynamic is { Points.Count: > 0 } && animation is { Points.Count: > 0 }
            ? BuildEntry(LadderKind.AnimationTuned, dynamic.Points, animation.Points)
            : null;
    }

    /// <param name="referencePoints">The ladder the entry is scored against: static, or for the direct comparison the content-adaptive one.</param>
    internal static LadderComparisonEntry BuildEntry(
        LadderKind kind,
        List<LadderComparisonPoint> referencePoints,
        List<LadderComparisonPoint> points) {
        var entry = new LadderComparisonEntry {
            LadderKind = AnalysisTargetBuilder.LadderToken(kind),
            Label = AnalysisTargetBuilder.LadderLabel(kind),
            Points = points
        };

        var reference = referencePoints.Select(ToRateQuality).ToList();
        var test = points.Select(ToRateQuality).ToList();

        var result = BdRate.Compute(reference, test);
        if (!result.Success) {
            entry.Error = result.ErrorMessage;
            return entry;
        }

        entry.BdRatePercent = result.BdRatePercent;
        entry.OverlapLowVmaf = result.OverlapLowQuality;
        entry.OverlapHighVmaf = result.OverlapHighQuality;
        entry.BitrateSavingPercent = result.BitrateSavingPercent;
        entry.VmafGainAtEqualBitrate = result.QualityGainAtEqualBitrate;
        entry.BdVmaf = result.BdQuality;
        entry.BdRateInterpolation = result.Interpolation;
        entry.VmafGainInterpolation = result.QualityGainInterpolation;

        var highBand = BdRate.Compute(reference, test, HighBandFloorVmaf);
        if (highBand.Success) {
            entry.BdRateHighBandPercent = highBand.BdRatePercent;
            entry.BdRateHighBandInterpolation = highBand.Interpolation;
        }

        return entry;

        static RateQualityPoint ToRateQuality(LadderComparisonPoint point) =>
            new(point.BitrateBps, point.VmafHarmonicMean);
    }

    /// <summary>
    /// Reads one ladder's measured rungs. HLS and DASH carry the same encoded rendition byte for
    /// byte — the collector verifies it — so either format's scores describe both; HLS is read.
    /// </summary>
    private static async Task<List<LadderComparisonPoint>> LoadPointsAsync(
        Job job,
        Guid transcodeId,
        CancellationToken cancellationToken) {
        var stored = await job.Store.TryGetAsync(AnalysisOwner.Transcode, transcodeId, cancellationToken);
        var byRendition = stored?.Series.VmafByFormat?.Hls ?? stored?.Series.VmafByFormat?.Dash;

        if (byRendition == null) {
            return [];
        }

        return byRendition
            .Select(entry => new LadderComparisonPoint {
                Label = entry.Key,
                BitrateBps = entry.Value.Summary.BitrateBps ?? 0,
                VmafHarmonicMean = entry.Value.Summary.HarmonicMean,
                VmafMean = entry.Value.Summary.Mean,
                Cambi = entry.Value.Summary.Cambi
            })
            .Where(point => point.BitrateBps > 0 && point.VmafHarmonicMean > 0)
            .OrderBy(point => point.BitrateBps)
            .ToList();
    }

    private static AnalysisTreeNode BuildSection(LadderComparisonDocument document) {
        var children = new List<AnalysisTreeNode>();

        foreach (var entry in document.Ladders) {
            if (entry.Error != null) {
                children.Add(Leaf($"ladderComparison.{entry.LadderKind}", entry.Label, entry.Error));
                continue;
            }

            children.Add(Leaf(
                $"ladderComparison.{entry.LadderKind}.bdRate",
                $"{entry.Label} — BD-rate vs static",
                $"{Percent(entry.BdRatePercent)} ({entry.BdRateInterpolation})"));
            children.Add(Leaf(
                $"ladderComparison.{entry.LadderKind}.overlap",
                $"{entry.Label} — measured over harmonic VMAF",
                $"{Number(entry.OverlapLowVmaf)} – {Number(entry.OverlapHighVmaf)}"));
            children.Add(Leaf(
                $"ladderComparison.{entry.LadderKind}.bdRateHigh",
                $"{entry.Label} — BD-rate at VMAF ≥ {Number(HighBandFloorVmaf)}",
                entry.BdRateHighBandPercent is { } high ? $"{Percent(high)} ({entry.BdRateHighBandInterpolation})" : "—"));
            children.Add(Leaf(
                $"ladderComparison.{entry.LadderKind}.saving",
                $"{entry.Label} — bitrate at equal quality",
                entry.BitrateSavingPercent is { } saving ? Percent(saving) : "—"));
            children.Add(Leaf(
                $"ladderComparison.{entry.LadderKind}.gain",
                $"{entry.Label} — VMAF at equal bitrate",
                entry.VmafGainAtEqualBitrate is { } gain
                    ? gain.ToString("+0.##;-0.##;0", CultureInfo.InvariantCulture)
                    : "—"));
        }

        if (document.AnimationAgainstDynamic is { } direct) {
            const string id = "ladderComparison.animationAgainstDynamic";
            const string label = "Animation-optimised against content-adaptive";
            if (direct.Error != null) {
                children.Add(Leaf(id, label, direct.Error));
            } else {
                children.Add(Leaf(
                    $"{id}.bdRate",
                    $"{label} — BD-rate",
                    $"{Percent(direct.BdRatePercent)} ({direct.BdRateInterpolation})"));
                children.Add(Leaf(
                    $"{id}.overlap",
                    $"{label} — measured over harmonic VMAF",
                    $"{Number(direct.OverlapLowVmaf)} – {Number(direct.OverlapHighVmaf)}"));
                children.Add(Leaf(
                    $"{id}.bdRateHigh",
                    $"{label} — BD-rate at VMAF ≥ {Number(HighBandFloorVmaf)}",
                    direct.BdRateHighBandPercent is { } high ? $"{Percent(high)} ({direct.BdRateHighBandInterpolation})" : "—"));
            }
        }

        var anyOk = document.Ladders.Any(entry => entry.Error == null);

        return Section(
            "ladderComparison",
            "Ladder comparison (BD-rate)",
            "bd-rate",
            anyOk ? AnalysisSectionStatus.Completed : AnalysisSectionStatus.Failed,
            anyOk ? null : "No ladder could be compared against the static baseline",
            children);

        static string Percent(double value) =>
            value.ToString("+0.##;-0.##;0", CultureInfo.InvariantCulture) + " %";

        static string Number(double value) =>
            value.ToString("0.##", CultureInfo.InvariantCulture);
    }
}
