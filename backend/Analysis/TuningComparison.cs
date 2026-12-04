using System.Globalization;
using static WebWVideoStreamingAPI.Analysis.AnalysisNodes;

namespace WebWVideoStreamingAPI.Analysis;

/// <summary>
/// Isolates the effect of the animation encoder settings by joining the two encode grids on the
/// samples they share.
/// </summary>
/// <remarks>
/// The join is on (resolution, CRF), and both grids are measured against the same full source, so
/// a matched pair differs in nothing but the encoder settings. Packaged renditions could not
/// support this comparison: the two ladders choose different bitrates by construction, so holding
/// the rung constant while varying the tune is impossible there. Both grids share one coarse CRF
/// range so that every coarse sample has a partner.
/// </remarks>
public static class TuningComparison {
    private static ILogger Log(Job job) => job.Logger(typeof(TuningComparison));

    public static async Task<TuningComparisonDocument?> CompareAsync(
        Job job,
        Guid staticTranscodeId,
        IReadOnlyList<EncodeGridPoint> baseGrid,
        IReadOnlyList<EncodeGridPoint> tunedGrid,
        EncodeRecipe recipe,
        LadderRules rules,
        CancellationToken cancellationToken = default) {
        try {
            var document = Build(baseGrid, tunedGrid, recipe, rules);

            await job.Store.MergeSeriesAsync(
                AnalysisOwner.Transcode,
                staticTranscodeId,
                new AnalysisSeriesDocument { TuningComparison = document },
                cancellationToken);

            await job.Store.UpsertSectionAsync(
                AnalysisOwner.Transcode,
                staticTranscodeId,
                BuildSection(document),
                cancellationToken);

            if (document.Error == null) {
                Log(job).LogInformation(
                    "Tuning comparison over {Pairs} matched samples: ΔVMAF={Vmaf:0.###}, ΔCAMBI={Cambi:0.###}, BD-rate={BdRate:0.##}% (mean of {Resolutions} resolutions)",
                    document.Pairs.Count,
                    document.MeanVmafDelta,
                    document.MeanCambiDelta,
                    document.BdRatePercent,
                    document.BdRateByResolution?.Count ?? 0);
            } else {
                Log(job).LogWarning("Tuning comparison unavailable: {Error}", document.Error);
            }

            return document;
        } catch (Exception ex) {
            Log(job).LogWarning(ex, "Tuning comparison failed for {TranscodeId}", staticTranscodeId);
            return null;
        }
    }

    internal static TuningComparisonDocument Build(
        IReadOnlyList<EncodeGridPoint> baseGrid,
        IReadOnlyList<EncodeGridPoint> tunedGrid,
        EncodeRecipe recipe,
        LadderRules? rules = null) {
        var floor = (rules ?? LadderRules.Default).QualityFloor;
        var document = new TuningComparisonDocument {
            Tune = recipe.Tune,
            Decimate = recipe.Decimate
        };

        var tuned = Usable(tunedGrid).ToDictionary(point => (point.Height, point.Crf));

        foreach (var basePoint in Usable(baseGrid)) {
            if (!tuned.TryGetValue((basePoint.Height, basePoint.Crf), out var tunedPoint)) {
                continue;
            }

            document.Pairs.Add(new TuningComparisonPair {
                Label = basePoint.Label,
                Height = basePoint.Height,
                Crf = basePoint.Crf,
                BaseVmaf = basePoint.VmafMean,
                TunedVmaf = tunedPoint.VmafMean,
                VmafDelta = tunedPoint.VmafMean - basePoint.VmafMean,
                BaseCambi = basePoint.Cambi,
                TunedCambi = tunedPoint.Cambi,
                BaseBitrateBps = basePoint.BitrateBps,
                TunedBitrateBps = tunedPoint.BitrateBps
            });
        }

        if (document.Pairs.Count == 0) {
            document.Error = "The two encode grids share no (resolution, CRF) samples to compare";
            return document;
        }

        document.Pairs = document.Pairs.OrderByDescending(pair => pair.Height).ThenBy(pair => pair.Crf).ToList();
        document.MeanVmafDelta = document.Pairs.Average(pair => pair.VmafDelta);

        var withCambi = document.Pairs.Where(pair => pair.BaseCambi != null && pair.TunedCambi != null).ToList();
        if (withCambi.Count > 0) {
            document.MeanCambiDelta = withCambi.Average(pair => pair.TunedCambi!.Value - pair.BaseCambi!.Value);
        }

        var (byResolution, interpolation) = BdRateByResolution(Usable(baseGrid), Usable(tunedGrid), point => point.RawQuality, floor);
        if (byResolution.Count > 0) {
            document.BdRateByResolution = byResolution;
            document.BdRateInterpolationByResolution = interpolation;
            document.BdRatePercent = byResolution.Values.Average();
        }

        return document;

        // The tuned grid also holds default-setting samples taken while refining the pooled ladder;
        // they are not the tune, so they are no part of a tune-against-default comparison.
        static IEnumerable<EncodeGridPoint> Usable(IReadOnlyList<EncodeGridPoint> grid) => grid
            .Where(point => string.IsNullOrEmpty(point.Error) && point.BitrateBps > 0 && point.VmafMean > 0)
            .Where(point => point.Setting != EncodeSettings.Default);
    }

    /// <summary>
    /// The BD-rate of each resolution's curve in <paramref name="test"/> against the same
    /// resolution's curve in <paramref name="reference"/>, keyed by the resolution's label, with the
    /// interpolation each used. Resolutions without enough points on both sides are left out.
    /// </summary>
    /// <remarks>
    /// Per resolution, so a setting is judged on rate-quality rather than on a per-sample VMAF delta
    /// that ignores the bitrate it was bought at. Each resolution's CRF sweep is a genuine
    /// rate-quality curve. The whole grid is not, because its resolutions interleave in bitrate, so
    /// one curve through all of them would measure nothing coherent. Points under
    /// <paramref name="floor"/> are left out, the same floor the ladder is derived above, since below
    /// it the harmonic mean measures clipping.
    /// </remarks>
    internal static (Dictionary<string, double> BdRate, Dictionary<string, string> Interpolation) BdRateByResolution(
        IEnumerable<EncodeGridPoint> reference,
        IEnumerable<EncodeGridPoint> test,
        Func<EncodeGridPoint, double?> quality,
        double floor) {
        var byResolution = new Dictionary<string, double>();
        var interpolation = new Dictionary<string, string>();
        var testPoints = test.Where(AboveFloor).ToList();

        foreach (var group in reference.Where(AboveFloor).GroupBy(point => point.Height).OrderByDescending(group => group.Key)) {
            var testCurve = testPoints
                .Where(point => point.Height == group.Key)
                .Select(ToRateQuality)
                .ToList();

            var result = BdRate.Compute(group.Select(ToRateQuality).ToList(), testCurve);
            if (result.Success) {
                byResolution[group.First().Label] = result.BdRatePercent;
                interpolation[group.First().Label] = result.Interpolation!;
            }
        }

        return (byResolution, interpolation);

        bool AboveFloor(EncodeGridPoint point) => quality(point) is { } value && value >= floor;

        RateQualityPoint ToRateQuality(EncodeGridPoint point) => new(point.BitrateBps, quality(point)!.Value);
    }

    private static AnalysisTreeNode BuildSection(TuningComparisonDocument document) {
        if (document.Error != null) {
            return Section(
                "tuningComparison",
                "Codec tuning (default vs animation)",
                "tuning-comparison",
                AnalysisSectionStatus.Failed,
                document.Error,
                children: []);
        }

        var children = new List<AnalysisTreeNode> {
            Leaf("tuningComparison.settings", "Settings",
                $"-tune {document.Tune}{(document.Decimate ? " + mpdecimate" : "")}"),
            Leaf("tuningComparison.pairs", "Matched samples", document.Pairs.Count.ToString()),
            Leaf("tuningComparison.vmaf", "Mean ΔVMAF", Signed(document.MeanVmafDelta)),
            Leaf("tuningComparison.cambi", "Mean ΔCAMBI (lower is better)", Signed(document.MeanCambiDelta)),
            Leaf("tuningComparison.bdRate", "BD-rate vs default (mean of resolutions)",
                document.BdRatePercent is { } bd ? Signed(bd) + " %" : "—")
        };

        foreach (var (label, bdRate) in document.BdRateByResolution ?? []) {
            children.Add(Leaf($"tuningComparison.bdRate.{label}", $"BD-rate · {label}", Signed(bdRate) + " %"));
        }

        return Section(
            "tuningComparison",
            "Codec tuning (default vs animation)",
            "tuning-comparison",
            AnalysisSectionStatus.Completed,
            children: children);

        static string Signed(double? value) =>
            value?.ToString("+0.###;-0.###;0", CultureInfo.InvariantCulture) ?? "—";
    }
}
