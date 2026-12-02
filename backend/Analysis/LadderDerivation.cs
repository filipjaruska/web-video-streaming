using System.Globalization;
using static WebWVideoStreamingAPI.Analysis.AnalysisNodes;

namespace WebWVideoStreamingAPI.Analysis;

/// <summary>What distinguishes one derivation run from another.</summary>
/// <param name="ProfileName">Name stamped on the emitted profile and used as its provenance.</param>
/// <param name="Recipe">Encoder settings the grid was measured under and packaging must repeat.</param>
/// <param name="CambiPenaltyWeight">
/// VMAF points deducted per unit of CAMBI when ranking candidates. Zero leaves selection on VMAF
/// alone; the animation run raises it so banding on flat cel-shaded areas — which VMAF scarcely
/// registers — actually costs a candidate something.
/// </param>
/// <param name="SeriesKey">Which series field the result is stored under.</param>
/// <param name="Pooled">
/// Derive from this run's grid and the default grid together, each sample tagged with the setting
/// it was encoded under, so every rung can take whichever setting does better at its rate.
/// </param>
/// <param name="CambiLimit">Which rungs must keep their predicted CAMBI under the limit.</param>
public sealed record LadderDerivationOptions(
    string ProfileName,
    EncodeRecipe Recipe,
    double CambiPenaltyWeight = 0,
    string SeriesKey = "derivedLadder",
    bool Pooled = false,
    CambiLimitMode CambiLimit = CambiLimitMode.Off) {
    public static readonly LadderDerivationOptions Dynamic =
        new("vmaf-crossover", EncodeRecipe.Default);

    public static readonly LadderDerivationOptions Animation =
        new("animation-pooled", EncodeRecipe.Animation, CambiPenaltyWeight: 0.5, SeriesKey: "animationLadder", Pooled: true);
}

/// <summary>Which rungs the CAMBI limit (<see cref="LadderDerivation.MaxPredictedCambi"/>) applies to.</summary>
public enum CambiLimitMode {
    Off,
    TopRung,
    AtLeast720p
}

/// <summary>Configuration section <c>LadderDerivation</c>.</summary>
public sealed class LadderDerivationSettings {
    public const string SectionName = "LadderDerivation";

    /// <summary>Which rungs of the animation ladder are held to the CAMBI limit.</summary>
    public CambiLimitMode CambiLimit { get; set; } = CambiLimitMode.Off;
}

public sealed class LadderDerivationResult {
    public bool Success { get; init; }
    public string? ErrorMessage { get; init; }
    public TranscodeProfile? Profile { get; init; }
    public DerivedLadderDocument? Document { get; init; }
}

/// <summary>
/// Derives a content-specific bitrate ladder from encode-grid RD points: one rung per resolution,
/// every rung taken at a shared hull slope λ and held inside the bitrate window where its
/// resolution is actually the best choice.
/// </summary>
/// <remarks>
/// The window constraint is what makes this a convex-hull ladder rather than a set of independent
/// per-resolution picks. Selecting each resolution at λ in isolation, and only asking whether a
/// <em>lower</em> resolution beats the result, does not stop a low resolution being placed above
/// the bitrate where the next one up takes over — such a rung sits off the hull, where a higher
/// resolution is several VMAF points better at the same rate, and the ladder loses to a fixed one.
/// </remarks>
public static partial class LadderDerivation {
    /// <summary>
    /// The trade-off the whole ladder is built at, in harmonic-mean VMAF per doubling of bitrate.
    /// </summary>
    /// <remarks>
    /// λ is the primary control, not a derived quantity, and in log-rate space it has a directly
    /// readable meaning: keep buying bits while doubling the bitrate still returns at least this
    /// much quality, and stop once it does not. That is what makes the ladder content-adaptive —
    /// a curve that saturates early stops early and lands cheap, while one that keeps climbing is
    /// followed further up. Driving selection off an absolute quality target instead inverts this:
    /// on hard content the target is only reachable far past the point of diminishing returns, and
    /// the ladder dutifully pays for it.
    /// </remarks>
    private const double LambdaBaseSlope = 4.0;

    /// <summary>
    /// Quality range the top rung is kept inside regardless of slope. The ceiling stops λ paying
    /// for quality no viewer can distinguish; the floor stops exceptionally hard
    /// content from shipping a top rung that is visibly poor when the hull could do better.
    /// </summary>
    private const double TopRungCeiling = 95.0;

    private const double TopRungFloor = 88.0;

    /// <summary>
    /// Harmonic-mean VMAF below which a grid sample is left out of hull construction.
    /// </summary>
    /// <remarks>
    /// VMAF is clipped at zero, so below roughly 20 the harmonic mean is driven by clipped frames
    /// (the lowest resolutions at high CRF score a harmonic mean well under 1) and the curve's slope
    /// measures clipping rather than rate. Such points would also anchor the convex hull and produce
    /// crossovers that describe nothing real. The floor stays low on purpose: under the HD model the
    /// lowest resolutions top out in the 40s and win only between roughly 25 and 45, so a higher
    /// floor would delete a resolution by fiat instead of letting the envelope decide.
    /// </remarks>
    internal const double QualityFloor = 20.0;

    /// <summary>
    /// Predicted CAMBI a rung held to the limit may not exceed. Netflix's CAMBI documentation puts
    /// the point where banding starts to become slightly annoying at around 5.
    /// </summary>
    internal const double MaxPredictedCambi = 5.0;

    /// <summary>
    /// Adjacent rungs must differ by at least this factor in bitrate. Two rungs a few percent
    /// apart give an ABR algorithm nothing to choose between while costing a full extra encode.
    /// </summary>
    private const double MinRungSpacing = 1.5;

    /// <summary>
    /// Widest step allowed between adjacent rungs; a wider one gets a rung inserted at its geometric
    /// mean (<see cref="Placements.Gap"/>). Just above ×2 the halves come out at about ×1.41, a little
    /// under <see cref="MinRungSpacing"/>, which governs only where λ places a rung.
    /// </summary>
    internal const double MaxRungGap = 2.0;

    /// <summary>Adjacent rungs further apart than this are reported: one rung per resolution cannot fill the gap.</summary>
    private const double GapRatioWarning = 2.5;

    private const double GapQualityWarning = 20.0;

    /// <summary>
    /// Lowest bitrate a rung is shipped at — the lower bound of every admissible interval. Enforced
    /// during selection, with the rung's quality predicted at the rate it ships at: raising the
    /// shipped number afterwards left the prediction at the lower rate, and several rungs raised to
    /// the same floor collapsed into identical bitrates.
    /// </summary>
    internal const long BitrateFloorBps = 100_000;

    /// <summary>
    /// Rounding applied to the shipped bitrates. Kept fine: 50 kb/s steps would be ±7 % on a
    /// 370 kb/s rung — about 2.6 VMAF on a curve climbing 26 points per doubling.
    /// </summary>
    private const int RoundToKbps = 10;

    /// <summary>How <see cref="ChooseLambda"/> arrived at λ, stored so the value can be traced back to its rule.</summary>
    internal static class LambdaRules {
        /// <summary>The base slope already put the top rung inside its quality range.</summary>
        public const string Base = "base";

        /// <summary>
        /// At the base slope the top rung exceeded the ceiling; λ was raised as far as it goes while the
        /// top rung still reaches it — onto the cheapest measured sample at or above the ceiling — or,
        /// when even the bottom of its window lies above the ceiling, just far enough to pin it there.
        /// </summary>
        public const string Ceiling = "ceiling";

        /// <summary>At the base slope the top rung fell under the floor; λ was lowered until it clears it.</summary>
        public const string Floor = "floor";

        /// <summary>As <see cref="Floor"/>, but the top resolution never reaches the floor, so λ was lowered to its best sample.</summary>
        public const string Reachable = "reachable";
    }

    /// <summary>
    /// Which rule put a rung at its bitrate. Every rung is taken at its resolution's λ point; when
    /// that point lies outside the rung's admissible interval, the rung goes to the nearest end of
    /// the interval instead, named by the bound that set that end.
    /// </summary>
    internal static class Placements {
        /// <summary>The λ point lies inside the interval.</summary>
        public const string Lambda = "lambda";

        /// <summary>Raised to the bitrate where its resolution starts to be the best one.</summary>
        public const string Window = "window";

        /// <summary>Lowered to the crossover above which the next resolution up is the better one.</summary>
        public const string Cap = "cap";

        /// <summary>Lowered to ×<see cref="MinRungSpacing"/> below the rung above.</summary>
        public const string Spacing = "spacing";

        /// <summary>Raised to <see cref="BitrateFloorBps"/>.</summary>
        public const string Floor = "floor";

        /// <summary>Raised to the lowest rate whose predicted CAMBI stays within <see cref="MaxPredictedCambi"/>.</summary>
        public const string Cambi = "cambi";

        /// <summary>
        /// A resolution the ladder did not have, inserted at the geometric mean of a gap wider than
        /// ×<see cref="MaxRungGap"/> between the rungs either side.
        /// </summary>
        public const string Gap = "gap";

        /// <summary>
        /// The highest resolution, put in the top rung's slot although it never wins on the envelope:
        /// every ladder includes it. Taken at the lowest rate, from the displaced rung's up, where its
        /// own curve keeps that rung's decision quality (at least <see cref="TopRungFloor"/>), then
        /// raised for the CAMBI limit when it applies.
        /// </summary>
        public const string Top = "top";
    }

    /// <summary>What the CAMBI limit did to a rung it applies to.</summary>
    internal static class CambiLimitStatus {
        /// <summary>The rung's own placement already meets the limit.</summary>
        public const string Met = "met";

        /// <summary>The limit raised the rung — its placement is <see cref="Placements.Cambi"/>.</summary>
        public const string Binding = "binding";

        /// <summary>No rate inside the interval meets the limit; the rung stays where the other rules put it.</summary>
        public const string Unmet = "cambi-unmet";
    }

    /// <summary>How finely the log-rate axis is scanned to find where each resolution wins.</summary>
    private const int EnvelopeSamples = 4000;

    /// <summary>Relative slack on bitrate comparisons against window bounds, which are computed in floating point.</summary>
    private const double RateTolerance = 1e-6;

    private static ILogger Log(Job job) => job.Logger(typeof(LadderDerivation));

    /// <param name="points">This run's own grid — the one stored with the ladder.</param>
    /// <param name="defaultGrid">
    /// The default grid, pooled with <paramref name="points"/> when <see cref="LadderDerivationOptions.Pooled"/>
    /// is set. Read through tagged copies, so the default ladder's stored grid is left as it was.
    /// </param>
    public static async Task<LadderDerivationResult> DeriveAsync(
        Job job,
        Guid staticTranscodeId,
        IReadOnlyList<EncodeGridPoint> points,
        LadderDerivationOptions options,
        IReadOnlyList<EncodeGridPoint>? defaultGrid = null,
        CancellationToken cancellationToken = default) {
        // Persisted with the points, so the stored grid reproduces exactly the decisions made here.
        foreach (var point in points) {
            point.CambiPenaltyWeight = options.CambiPenaltyWeight;
        }

        try {
            var candidates = options.Pooled && defaultGrid is { Count: > 0 }
                ? Pool(points, defaultGrid, options.CambiPenaltyWeight)
                : points;

            var plan = Plan(candidates, cambiLimit: options.CambiLimit);
            if (plan.Error != null) {
                return Fail(plan.Error);
            }

            MarkGlobalHull(plan.PooledHull, points);

            foreach (var rung in plan.Rungs) {
                Log(job).LogInformation(
                    "{Name} {Label}: {Bitrate} kb/s by {Placement} rule{CambiLimit}, setting {Setting} — λ point {LambdaPoint} kb/s, interval [{Low}, {High}] kb/s, predicted harm. VMAF {Predicted:0.##}, CAMBI {Cambi:0.##}",
                    options.ProfileName,
                    rung.Hull.Label,
                    rung.BitrateBps / 1000,
                    rung.Placement,
                    rung.CambiLimit == CambiLimitStatus.Unmet ? " (cambi-unmet)" : "",
                    rung.Prediction.Setting ?? "own",
                    rung.LambdaPoint.BitrateBps / 1000,
                    Math.Round(rung.IntervalLowBps / 1000),
                    rung.IntervalHighBps is { } high ? Math.Round(high / 1000).ToString(CultureInfo.InvariantCulture) : "∞",
                    rung.Prediction.VmafHarmonicMean,
                    rung.Prediction.Cambi);
            }

            var (variants, derivedVariants) = BuildVariants(plan, candidates, options.Recipe.Tune);

            var profile = new TranscodeProfile {
                Name = options.ProfileName,
                Variants = variants,
                VideoCodec = TranscodeProfile.Default.VideoCodec,
                AudioCodec = TranscodeProfile.Default.AudioCodec,
                AudioBitrate = TranscodeProfile.Default.AudioBitrate,
                SegmentDurationSeconds = TranscodeProfile.Default.SegmentDurationSeconds,
                // Packaging must repeat the settings the grid was measured under: a pooled ladder
                // carries each rung's tune on the rung itself, every other ladder on the profile.
                Tune = options.Pooled ? null : options.Recipe.Tune,
                Decimate = options.Recipe.Decimate
            };

            var document = BuildDocument(plan, profile.Name, derivedVariants, options.CambiPenaltyWeight);
            document.Pooled = !ReferenceEquals(candidates, points);
            document.CambiLimit = options.CambiLimit == CambiLimitMode.Off ? null : options.CambiLimit.ToString();
            document.MaxPredictedCambi = options.CambiLimit == CambiLimitMode.Off ? null : MaxPredictedCambi;
            var sensitivity = options.CambiPenaltyWeight > 0 ? Sensitivity(candidates, options.CambiLimit) : null;

            var animation = options.SeriesKey != "derivedLadder";
            await job.Store.MergeSeriesAsync(
                AnalysisOwner.Transcode,
                staticTranscodeId,
                animation
                    ? new AnalysisSeriesDocument {
                        EncodeGridAnimation = points.ToList(),
                        AnimationLadder = document,
                        AnimationLadderSensitivity = sensitivity
                    }
                    : new AnalysisSeriesDocument { EncodeGrid = points.ToList(), DerivedLadder = document },
                cancellationToken);

            await job.Store.UpsertSectionAsync(
                AnalysisOwner.Transcode,
                staticTranscodeId,
                BuildSection(document, options),
                cancellationToken);

            Log(job).LogInformation(
                "Derived {Name} ladder with {Count} rungs at lambda={Lambda:0.###} for static transcode {TranscodeId}; dropped: {Dropped}; warnings: {Warnings}",
                options.ProfileName,
                plan.Rungs.Count,
                plan.Lambda,
                staticTranscodeId,
                plan.Dropped.Count == 0 ? "none" : string.Join(", ", plan.Dropped.Keys),
                plan.Warnings.Count);

            return new LadderDerivationResult {
                Success = true,
                Profile = profile,
                Document = document
            };
        } catch (Exception ex) {
            Log(job).LogWarning(ex, "Ladder derivation failed for {TranscodeId}", staticTranscodeId);
            return Fail(ex.Message);
        }
    }

    /// <param name="ownTune">The tune of the grid being derived from — what every rung not taken under the default setting is encoded with.</param>
    private static (List<TranscodeVariant> Variants, List<DerivedLadderVariant> Derived) BuildVariants(
        LadderPlan plan,
        IReadOnlyList<EncodeGridPoint> allPoints,
        string? ownTune = null) {
        var variants = new List<TranscodeVariant>();
        var derived = new List<DerivedLadderVariant>();

        // A label names a rung's files, playlist and scores, so it must be unique. A resolution's
        // λ-placed rung keeps the plain label; a gap rung repeating that resolution is named by its
        // bitrate as well.
        var labels = plan.Rungs
            .OrderBy(rung => rung.Placement == Placements.Gap)
            .ThenByDescending(rung => rung.BitrateBps)
            .Aggregate(new Dictionary<PlannedRung, string>(), (assigned, rung) => {
                var plain = rung.Hull.Label;
                assigned[rung] = assigned.ContainsValue(plain) ? $"{plain}-{rung.BitrateBps / 1000}k" : plain;
                return assigned;
            });

        foreach (var rung in plan.Rungs.OrderByDescending(item => item.BitrateBps)) {
            var bitrate = $"{rung.BitrateBps / 1000}k";
            var resolution = $"{rung.Hull.Width}:{rung.Hull.Height}";
            var prediction = rung.Prediction;
            var label = labels[rung];

            // Each rung is encoded with the setting its prediction was read from.
            var tune = prediction.Setting == EncodeSettings.Default ? null : ownTune;
            variants.Add(new TranscodeVariant(resolution, bitrate, label, tune));
            derived.Add(new DerivedLadderVariant {
                Label = label,
                Resolution = resolution,
                Bitrate = bitrate,
                BitrateBps = rung.BitrateBps,
                PredictedVmaf = Round(prediction.VmafMean),
                PredictedVmafHarmonic = Round(prediction.VmafHarmonicMean),
                PredictedVmafMin = Round(prediction.VmafMin),
                PredictedCambi = Round(prediction.Cambi),
                Setting = prediction.Setting,
                CambiLimit = rung.CambiLimit,
                Crf = prediction.OnVertex ? prediction.Vertex.Crf : null,
                InterpolatedBetweenCrf = prediction.OnVertex ? null : [prediction.Lower.Crf, prediction.Upper.Crf],
                HullSlope = rung.Slope,
                OnEnvelope = true,
                HullDeficit = Math.Round(rung.HullDeficit, 3),
                Placement = rung.Placement,
                LambdaPointBps = rung.LambdaPoint.BitrateBps,
                IntervalLowBps = (long)Math.Round(rung.IntervalLowBps),
                IntervalHighBps = rung.IntervalHighBps is { } high ? (long)Math.Round(high) : null,
                AtGridBoundary = rung.AtGridBoundary
            });
        }

        static double? Round(double? value) => value is { } v ? Math.Round(v, 3) : null;

        // A default rung is re-added only for a resolution that produced no measurement at all.
        // A resolution that was measured and dropped is left out on purpose — re-adding it would
        // put back exactly the off-envelope rung the envelope rule removed.
        var measuredHeights = allPoints
            .Where(point => string.IsNullOrEmpty(point.Error) && point.BitrateBps > 0)
            .Select(point => point.Height)
            .ToHashSet();

        foreach (var fallback in TranscodeProfile.Default.Variants) {
            if (variants.Any(variant => string.Equals(variant.Label, fallback.Label, StringComparison.OrdinalIgnoreCase))) {
                continue;
            }

            if (MediaFormatting.ParseResolution(fallback.Resolution) is { } size && measuredHeights.Contains(size.Height)) {
                continue;
            }

            variants.Add(fallback);
            derived.Add(new DerivedLadderVariant {
                Label = fallback.Label,
                Resolution = fallback.Resolution,
                Bitrate = fallback.Bitrate,
                BitrateBps = TranscodeProfile.ParseBitrateKbps(fallback.Bitrate) * 1000L,
                Fallback = true
            });
        }

        // Highest bitrate first. With one rung per resolution that is also highest resolution first;
        // with a repeated resolution only bitrate orders the ladder.
        return (
            variants.OrderByDescending(variant => TranscodeProfile.ParseBitrateKbps(variant.Bitrate)).ToList(),
            derived.OrderByDescending(variant => variant.BitrateBps).ToList()
        );
    }

    private static DerivedLadderDocument BuildDocument(
        LadderPlan plan,
        string name,
        List<DerivedLadderVariant> variants,
        double cambiPenaltyWeight) {
        var crossovers = plan.Envelope.Crossovers;

        return new DerivedLadderDocument {
            Name = name,
            Variants = variants,
            Lambda = plan.Lambda,
            LambdaRule = plan.LambdaRule,
            LambdaBase = LambdaBaseSlope,
            TopRungFloor = TopRungFloor,
            TopRungCeiling = TopRungCeiling,
            BitrateFloorBps = BitrateFloorBps,
            CrossoverBps = crossovers.Count > 0
                ? crossovers.GroupBy(item => item.Key).ToDictionary(group => group.Key, group => group.Last().BitrateBps)
                : null,
            Crossovers = crossovers.Count > 0
                ? crossovers.Select(item => new CrossoverInfo {
                    Key = item.Key,
                    BitrateBps = item.BitrateBps,
                    Extrapolated = item.Extrapolated
                }).ToList()
                : null,
            Dropped = plan.Dropped.Count > 0 ? new Dictionary<string, string>(plan.Dropped) : null,
            Warnings = plan.Warnings.Count > 0 ? plan.Warnings.ToList() : null,
            QualityFloor = QualityFloor,
            CambiPenaltyWeight = cambiPenaltyWeight
        };
    }

    private static AnalysisTreeNode BuildSection(
        DerivedLadderDocument document,
        LadderDerivationOptions options) {
        var key = options.SeriesKey;

        var children = document.Variants
            .Select(variant => Leaf(
                $"{key}.{variant.Label}",
                variant.Label,
                variant.PredictedVmafHarmonic != null
                    ? $"{variant.Bitrate} — {DescribePlacement(variant.Placement)} " +
                      $"({(variant.Setting != null ? $"{variant.Setting} setting, " : "")}" +
                      $"{(variant.Crf is { } crf ? $"CRF {crf}" : $"between CRF {variant.InterpolatedBetweenCrf?[0]} and {variant.InterpolatedBetweenCrf?[1]}")}, " +
                      $"pred. harm. VMAF {Format(variant.PredictedVmafHarmonic)}" +
                      $"{(variant.PredictedCambi != null ? $", CAMBI {Format(variant.PredictedCambi)}" : "")})" +
                      (variant.AtGridBoundary == true ? ", at grid edge" : "") +
                      (variant.CambiLimit == CambiLimitStatus.Unmet ? $", CAMBI limit {MaxPredictedCambi:0.#} unmet inside its interval" : "")
                    : variant.Fallback == true
                        ? $"{variant.Bitrate} (default — no measurement)"
                        : variant.Bitrate))
            .ToList();

        children.Insert(0, Leaf($"{key}.lambda", "Hull slope (λ)", Format(document.Lambda)));
        children.Insert(1, Leaf($"{key}.lambdaRule", "λ rule", DescribeLambdaRule(document)));
        children.Insert(2, Leaf($"{key}.floor", "Quality floor (harm. VMAF)", Format(document.QualityFloor)));

        if (options.CambiPenaltyWeight > 0) {
            children.Insert(3, Leaf(
                $"{key}.cambiPenalty",
                "CAMBI penalty",
                $"{Format(options.CambiPenaltyWeight)} VMAF per CAMBI unit"));
        }

        if (options.CambiLimit != CambiLimitMode.Off) {
            children.Insert(options.CambiPenaltyWeight > 0 ? 4 : 3, Leaf(
                $"{key}.cambiLimit",
                "CAMBI limit",
                $"predicted CAMBI ≤ {MaxPredictedCambi:0.#} on " +
                (options.CambiLimit == CambiLimitMode.TopRung ? "the top rung" : "every rung at 720p and above")));
        }

        foreach (var crossover in document.Crossovers ?? []) {
            children.Add(Leaf(
                $"{key}.crossover.{crossover.Key}",
                $"Crossover {crossover.Key.Replace(">", " → ")}",
                MediaFormatting.FormatBitrate(crossover.BitrateBps) + (crossover.Extrapolated ? " (extrapolated)" : "")));
        }

        foreach (var (droppedLabel, reason) in document.Dropped ?? []) {
            children.Add(Leaf($"{key}.dropped.{droppedLabel}", $"{droppedLabel} dropped", reason));
        }

        var index = 0;
        foreach (var warning in document.Warnings ?? []) {
            children.Add(Leaf($"{key}.warning.{index++}", "Warning", warning));
        }

        var label = options.Pooled
            ? $"Animation ladder (default + {options.Recipe.Tune} pooled)"
            : options.Recipe.Tune == null
                ? "Derived ladder (VMAF crossover)"
                : $"Animation-tuned ladder ({options.Recipe.Tune})";

        return Section(
            key,
            label,
            "ladder-derivation",
            AnalysisSectionStatus.Completed,
            children: children);

        static string Format(double? value) =>
            value?.ToString("0.##", CultureInfo.InvariantCulture) ?? "—";
    }

    internal static string DescribePlacement(string? placement) => placement switch {
        Placements.Window => "raised to the bottom of its window",
        Placements.Cap => "lowered to the crossover above",
        Placements.Spacing => $"lowered to ×{MinRungSpacing} below the rung above",
        Placements.Floor => "raised to the bitrate floor",
        Placements.Cambi => $"raised until its predicted CAMBI stays within {MaxPredictedCambi:0.#}",
        Placements.Gap => $"inserted at the geometric mean of a gap wider than ×{MaxRungGap:0.#}",
        Placements.Top => string.Create(
            CultureInfo.InvariantCulture,
            $"the highest resolution in the top rung's slot, at the lowest rate that keeps the displaced rung's decision quality (at least {TopRungFloor:0.#}) and meets the CAMBI limit"),
        _ => "at the λ point"
    };

    private static string DescribeLambdaRule(DerivedLadderDocument document) {
        var range = string.Create(
            CultureInfo.InvariantCulture,
            $"harm. VMAF {document.TopRungFloor:0.##}–{document.TopRungCeiling:0.##}");
        var start = string.Create(CultureInfo.InvariantCulture, $"base slope {document.LambdaBase:0.##}");

        return document.LambdaRule switch {
            LambdaRules.Ceiling => $"raised from the {start}: the top rung there exceeded {range}, so it moves to the cheapest sample still reaching the ceiling",
            LambdaRules.Floor => $"lowered from the {start}: the top rung there fell short of {range}",
            LambdaRules.Reachable => $"lowered from the {start} to the top resolution's best sample, which stays under {range}",
            _ => $"{start}: the top rung already lies inside {range}"
        };
    }

    private static LadderDerivationResult Fail(string message) =>
        new() { Success = false, ErrorMessage = message };
}
