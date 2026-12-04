using System.Globalization;
using static WebWVideoStreamingAPI.Analysis.AnalysisNodes;
using static WebWVideoStreamingAPI.Analysis.MediaFormatting;

namespace WebWVideoStreamingAPI.Analysis;

/// <summary>
/// Takes x264's animation tune apart. Encodes a subset of the grid under the default encoder, under
/// the tune, under its parameters added one at a time and under candidate recipes, scores every
/// sample against the source, and compares each recipe with the default encoder.
/// </summary>
/// <remarks>
/// <para>
/// At preset medium the tune sets five things. Two more B-frames (5), twice the reference frames
/// (6), deblocking 1:1, psy-rd 0.4 and AQ strength 0.6. A control sample checks that on the encoder
/// build that runs, by encoding the five written out next to the tune itself. They must give the
/// same bitrate and the same VMAF, or the parameters are not the whole tune and the run stops.
/// </para>
/// <para>
/// The chain S, SD, SDP adds one parameter at a time, so each step measures a parameter given the
/// ones before it. Q measures the AQ cut alone. If Q and the step from SDP to the tune differ in
/// size, the parameters interact. The candidates use AQ mode 3, which spends more bits on dark flat
/// areas, where banding appears.
/// </para>
/// <para>
/// AQ mode 3 raises the bitrate at a given CRF, so recipes are compared at equal bitrate only. That
/// is BD-rate per resolution on harmonic VMAF and on NEG, and CAMBI read off each curve at the
/// animation ladder's top rung. The run changes no ladder. Each sample is stored as soon as it is
/// scored, so a run cut off midway resumes from where it stopped.
/// </para>
/// </remarks>
public static class TuneAblation {
    internal const string SectionId = "tuneAblation";
    internal const string DefaultKey = "D";
    internal const string TuneKey = "A";

    internal static readonly int[] Heights = [1080, 720, 432];
    internal static readonly int[] Crfs = [20, 24, 28, 32];

    // The tune's settings at preset medium, so they hold only at Transcoder.Preset = "medium".
    private const string Structure = "bframes=5:ref=6";
    private const string Deblock = Structure + ":deblock=1,1";
    private const string Psy = Deblock + ":psy-rd=0.4,0";

    /// <summary>The tune's five parameters written out, the control's recipe.</summary>
    internal const string TuneWrittenOut = Psy + ":aq-strength=0.6";

    private const int ControlHeight = 720;
    private const int ControlCrf = 24;

    internal sealed record Recipe(string Key, string Description, string? Tune, string? X264Params) {
        public EncodeRecipe Encode => EncodeRecipe.Default with { Tune = Tune, X264Params = X264Params };
    }

    /// <summary>In the order they are run. The tune first, because the control is checked against it.</summary>
    internal static readonly IReadOnlyList<Recipe> Recipes = [
        new(TuneKey, "x264's animation tune", "animation", null),
        new(DefaultKey, "x264 defaults at preset medium", null, null),
        new("S", "two more B-frames and twice the references", null, Structure),
        new("SD", "S with deblocking 1:1", null, Deblock),
        new("SDP", "SD with psy-rd 0.4, the tune without its AQ cut", null, Psy),
        new("Q", "AQ strength 0.6 alone, the tune's AQ cut", null, "aq-strength=0.6"),
        new("SDP3", "SDP with AQ mode 3", null, Psy + ":aq-mode=3"),
        new("SP3", "SDP with AQ mode 3 at strength 0.8", null, Psy + ":aq-mode=3:aq-strength=0.8"),
        new("SP3-06", "SDP with AQ mode 3 at strength 0.6", null, Psy + ":aq-mode=3:aq-strength=0.6"),
        new("SP3d0", "SP3 with deblocking 0:0", null, Structure + ":deblock=0,0:psy-rd=0.4,0:aq-mode=3:aq-strength=0.8")
    ];

    /// <summary>Every recipe on every resolution and CRF of the subset, plus the control sample.</summary>
    internal static int TotalSamples => Recipes.Count * Heights.Length * Crfs.Length + 1;

    private static ILogger Log(Job job) => job.Logger(typeof(TuneAblation));

    public static async Task<TuneAblationDocument> RunAsync(
        Job job,
        Guid staticTranscodeId,
        string sourcePath,
        TuneAblationDocument? stored,
        DerivedLadderVariant? topRung,
        LadderRules rules,
        CancellationToken cancellationToken = default) {
        var document = Resume(stored);
        document.TopRungLabel = topRung?.Label;
        document.TopRungHeight = topRung != null ? ParseResolution(topRung.Resolution)?.Height : null;
        document.TopRungBitrateBps = topRung?.BitrateBps;

        var tempRoot = NewTempDir("tune-ablation");
        try {
            var reference = await EncodeGrid.ResolveReferenceResolutionAsync(job, sourcePath, cancellationToken);
            if (reference == null) {
                document.Error = "Could not read the source resolution";
                await SaveAsync(job, staticTranscodeId, document, cancellationToken);
                return document;
            }

            async Task<EncodeGridPoint> SampleAsync(Recipe recipe, int height, int crf) {
                var variant = TranscodeProfile.Default.Variants.Single(item => ParseResolution(item.Resolution)?.Height == height);
                return await EncodeGrid.SampleAsync(
                    job, sourcePath, tempRoot, variant, crf, reference.Value, recipe.Encode, 0, cancellationToken);
            }

            async Task TakeAsync(Recipe recipe, int height, int crf) {
                var points = document.Recipes.Single(item => item.Key == recipe.Key).Points;
                if (points.Any(point => point.Height == height && point.Crf == crf && Usable(point))) {
                    return;
                }

                points.RemoveAll(point => point.Height == height && point.Crf == crf);
                points.Add(await SampleAsync(recipe, height, crf));
                await SaveAsync(job, staticTranscodeId, document, cancellationToken);
            }

            if (document.Control is not { Matches: true }) {
                await TakeAsync(Recipes[0], ControlHeight, ControlCrf);
                var tune = document.Recipes[0].Points.Single(point => point.Height == ControlHeight && point.Crf == ControlCrf);
                var written = await SampleAsync(new Recipe("control", "", null, TuneWrittenOut), ControlHeight, ControlCrf);
                document.Control = Control(tune, written);

                if (!document.Control.Matches) {
                    document.Error = tune.Error ?? written.Error ??
                        "The tune's parameters written out do not reproduce the tune, so the ablation would attribute effects to the wrong parameters";
                    await SaveAsync(job, staticTranscodeId, document, cancellationToken);
                    Log(job).LogWarning("Tune ablation stopped: {Error}", document.Error);
                    return document;
                }

                await SaveAsync(job, staticTranscodeId, document, cancellationToken);
            }

            foreach (var recipe in Recipes) {
                foreach (var crf in Crfs) {
                    foreach (var height in Heights) {
                        cancellationToken.ThrowIfCancellationRequested();
                        await TakeAsync(recipe, height, crf);
                    }
                }
            }

            document.Results = Compare(document, rules.QualityFloor);
            document.Completed = true;
            await SaveAsync(job, staticTranscodeId, document, cancellationToken);

            foreach (var result in document.Results) {
                Log(job).LogInformation(
                    "Tune ablation {Key}: BD-rate {BdRate:0.##} %, NEG {Neg:0.##} %, ΔCAMBI at the top rung {Cambi:0.###}",
                    result.Key, result.BdRatePercent, result.BdRateNegPercent, result.CambiDeltaAtTopRung);
            }

            return document;
        } catch (Exception ex) when (ex is not OperationCanceledException) {
            Log(job).LogWarning(ex, "Tune ablation failed for {TranscodeId}", staticTranscodeId);
            document.Error = ex.Message;
            await SaveAsync(job, staticTranscodeId, document, CancellationToken.None);
            return document;
        } finally {
            TryDeleteDirectory(tempRoot, Log(job));
        }
    }

    /// <summary>
    /// A fresh document holding the stored samples still valid under the current recipes. A recipe
    /// whose parameters changed starts again, and samples outside the subset are dropped.
    /// </summary>
    internal static TuneAblationDocument Resume(TuneAblationDocument? stored) {
        var document = new TuneAblationDocument { Heights = [.. Heights], Crfs = [.. Crfs] };

        foreach (var recipe in Recipes) {
            var previous = stored?.Recipes.FirstOrDefault(item =>
                item.Key == recipe.Key && item.Tune == recipe.Tune && item.X264Params == recipe.X264Params);
            document.Recipes.Add(new TuneAblationRecipe {
                Key = recipe.Key,
                Description = recipe.Description,
                Tune = recipe.Tune,
                X264Params = recipe.X264Params,
                Points = previous?.Points.Where(point => Heights.Contains(point.Height) && Crfs.Contains(point.Crf)).ToList() ?? []
            });
        }

        if (stored?.Control is { X264Params: TuneWrittenOut } control) {
            document.Control = control;
        }

        return document;
    }

    internal static TuneAblationControl Control(EncodeGridPoint tune, EncodeGridPoint written) => new() {
        Label = tune.Label,
        Crf = tune.Crf,
        X264Params = TuneWrittenOut,
        TuneBitrateBps = tune.BitrateBps,
        ParamsBitrateBps = written.BitrateBps,
        TuneVmaf = tune.VmafMean,
        ParamsVmaf = written.VmafMean,
        Matches = Usable(tune) && Usable(written) &&
                  tune.BitrateBps == written.BitrateBps &&
                  Math.Abs(tune.VmafMean - written.VmafMean) < 1e-6
    };

    /// <summary>Every recipe against the default encoder, at equal bitrate.</summary>
    internal static List<TuneAblationResult> Compare(TuneAblationDocument document, double qualityFloor) {
        var baseline = document.Recipes.FirstOrDefault(recipe => recipe.Key == DefaultKey)?.Points.Where(Usable).ToList() ?? [];
        if (baseline.Count == 0) {
            return [];
        }

        var baselineCambi = CambiAt(baseline, document.TopRungHeight, document.TopRungBitrateBps);
        var results = new List<TuneAblationResult>();

        foreach (var recipe in document.Recipes.Where(recipe => recipe.Key != DefaultKey)) {
            var points = recipe.Points.Where(Usable).ToList();
            var (bdRate, _) = TuningComparison.BdRateByResolution(baseline, points, point => point.RawQuality, qualityFloor);
            var (bdRateNeg, _) = TuningComparison.BdRateByResolution(
                baseline, points, point => point.VmafNegHarmonicMean is > 0 ? point.VmafNegHarmonicMean : null, qualityFloor);
            var cambi = CambiAt(points, document.TopRungHeight, document.TopRungBitrateBps);

            results.Add(new TuneAblationResult {
                Key = recipe.Key,
                BdRatePercent = bdRate.Count > 0 ? bdRate.Values.Average() : null,
                BdRateByResolution = bdRate.Count > 0 ? bdRate : null,
                BdRateNegPercent = bdRateNeg.Count > 0 ? bdRateNeg.Values.Average() : null,
                BdRateNegByResolution = bdRateNeg.Count > 0 ? bdRateNeg : null,
                CambiAtTopRung = cambi,
                CambiDeltaAtTopRung = cambi - baselineCambi
            });
        }

        return results;
    }

    /// <summary>
    /// CAMBI on one resolution's curve at a bitrate, linear in log₂ bitrate between the two samples
    /// around it. Null outside the sampled range, where a curve that is not monotonic cannot be
    /// extrapolated.
    /// </summary>
    internal static double? CambiAt(IReadOnlyList<EncodeGridPoint> points, int? height, long? bitrateBps) {
        if (height == null || bitrateBps is not > 0) {
            return null;
        }

        var curve = points
            .Where(point => point.Height == height && point.Cambi != null && point.BitrateBps > 0)
            .OrderBy(point => point.BitrateBps)
            .ToList();
        var target = Math.Log2(bitrateBps.Value);

        for (var i = 0; i + 1 < curve.Count; i++) {
            var (low, high) = (Math.Log2(curve[i].BitrateBps), Math.Log2(curve[i + 1].BitrateBps));
            if (target < low || target > high) {
                continue;
            }

            var t = high - low < 1e-12 ? 0 : (target - low) / (high - low);
            return curve[i].Cambi!.Value + t * (curve[i + 1].Cambi!.Value - curve[i].Cambi!.Value);
        }

        return null;
    }

    private static bool Usable(EncodeGridPoint point) =>
        string.IsNullOrEmpty(point.Error) && point.BitrateBps > 0 && point.VmafMean > 0;

    private static async Task SaveAsync(Job job, Guid staticTranscodeId, TuneAblationDocument document, CancellationToken cancellationToken) {
        await job.Store.MergeSeriesAsync(
            AnalysisOwner.Transcode,
            staticTranscodeId,
            new AnalysisSeriesDocument { TuneAblation = document },
            cancellationToken);

        await job.Store.UpsertSectionAsync(AnalysisOwner.Transcode, staticTranscodeId, BuildSection(document), cancellationToken);
    }

    internal static AnalysisTreeNode BuildSection(TuneAblationDocument document) {
        var taken = document.Recipes.Sum(recipe => recipe.Points.Count(Usable)) + (document.Control != null ? 1 : 0);
        var children = new List<AnalysisTreeNode> {
            Leaf($"{SectionId}.samples", "Samples", $"{taken} of {TotalSamples}")
        };

        if (document.Control is { } control) {
            children.Add(Leaf(
                $"{SectionId}.control",
                "Tune written out",
                control.Matches
                    ? $"same bitrate and VMAF as the tune at {control.Label} CRF {control.Crf}"
                    : Invariant($"{control.Label} CRF {control.Crf} differs: {FormatBitrate(control.ParamsBitrateBps)} against {FormatBitrate(control.TuneBitrateBps)}, VMAF {control.ParamsVmaf:0.###} against {control.TuneVmaf:0.###}")));
        }

        foreach (var result in document.Results ?? []) {
            var description = document.Recipes.FirstOrDefault(recipe => recipe.Key == result.Key)?.Description;
            var cambi = result.CambiDeltaAtTopRung is { } delta && document.TopRungBitrateBps is { } rate
                ? Invariant($", ΔCAMBI {Signed(delta)} at {document.TopRungLabel} {FormatBitrate(rate)}")
                : "";
            children.Add(Leaf(
                $"{SectionId}.{result.Key}",
                $"{result.Key}, {description}",
                $"BD-rate {Percent(result.BdRatePercent)}, NEG {Percent(result.BdRateNegPercent)}{cambi}"));
        }

        var status = document.Error != null
            ? AnalysisSectionStatus.Failed
            : document.Completed ? AnalysisSectionStatus.Completed : AnalysisSectionStatus.Running;

        return Section(SectionId, "Animation tune taken apart", "tune-ablation", status, document.Error, children);

        static string Invariant(FormattableString text) => text.ToString(CultureInfo.InvariantCulture);
        static string Signed(double value) => value.ToString("+0.###;-0.###;0", CultureInfo.InvariantCulture);
        static string Percent(double? value) => value is { } number ? Signed(number) + " %" : "—";
    }
}
