using System.Globalization;

namespace WebWVideoStreamingAPI.Analysis;

// Where each rung goes: λ, the admissible interval, the top slot, the gap rule and the CAMBI edge.
public static partial class LadderDerivation {
    /// <summary>
    /// Keeps the highest resolution in the ladder when the envelope left it out: it takes the top
    /// rung's slot (<see cref="Placements.Top"/>). The rung there is taken out, and the highest
    /// resolution goes in at the lowest rate, from that rung's bitrate up, from which its own predicted
    /// decision quality stays at the displaced rung's, or at <see cref="LadderRules.TopFloor"/> when that is
    /// higher. When the limit covers the top rung it is then raised until its predicted CAMBI stays
    /// within <see cref="LadderRules.MaxCambi"/>. Returns the rung displaced, or null when the highest
    /// resolution already had a rung.
    /// </summary>
    /// <remarks>
    /// Every ladder must offer the source resolution, the static ladder's top rung, so the ladders
    /// stay comparable at the top. On flat content a lower resolution can beat it at every measured
    /// rate (Tatami: 720p over 1080p), and the envelope alone would then drop it. Forcing it in costs
    /// bitrate, never quality: taken at the displaced rung's rate, or held only to the floor, it shipped
    /// below the quality the envelope's top rung had, and right at the floor, which VBR's undershoot at
    /// low rates then measured under. Displaced, the lower resolution is free for
    /// <see cref="FillGaps"/> to put back below. λ is still judged on the envelope's top resolution.
    /// The rung is read off its own curves like every other, so its prediction is as measured as theirs.
    /// </remarks>
    private static PlannedRung? KeepHighestResolution(
        List<PlannedRung> rungs,
        List<ResolutionHull> hulls,
        double lambda,
        List<EncodeGridPoint> pooledHull,
        Dictionary<string, string> dropped,
        List<string> warnings,
        CambiLimitMode cambiLimit,
        LadderRules rules) {
        var highest = hulls[0];
        if (rungs.Any(rung => rung.Hull.Height == highest.Height)) {
            return null;
        }

        var displaced = rungs.MaxBy(rung => rung.BitrateBps)!;
        rungs.Remove(displaced);

        double start = displaced.BitrateBps;
        var measuredTop = highest.Points[^1].BitrateBps;
        var high = Math.Max(start, measuredTop);
        var displacedQuality = displaced.Prediction.DecisionQuality;
        var targetQuality = Math.Max(displacedQuality, rules.TopFloor);
        var target = start;
        var reached = true;

        // Past its highest sample the curve reads flat, so a quality not reached there is never reached.
        if (Edge(highest, start, high, prediction => prediction.DecisionQuality >= targetQuality - 1e-9) is { } qualityEdge) {
            target = Math.Max(target, qualityEdge);
        } else {
            target = high;
            reached = false;
            warnings.Add(string.Create(
                CultureInfo.InvariantCulture,
                $"{highest.Label} never reaches decision quality {targetQuality:0.##}; the top rung is taken at its best sample."));
        }

        string? cambiStatus = null;
        if (CambiLimitApplies(cambiLimit, highest, isTopRung: true)) {
            if (CambiEdge(highest, start, high, rules) is { } cambiEdge) {
                cambiStatus = Exceeds(cambiEdge, target) ? CambiLimitStatus.Binding : CambiLimitStatus.Met;
                target = Math.Max(target, cambiEdge);
            } else {
                cambiStatus = CambiLimitStatus.Unmet;
            }
        }

        if (Exceeds(target, measuredTop)) {
            warnings.Add(
                $"{highest.Label} takes the top slot at {Mbps(target)}, above its highest grid sample at {Mbps(measuredTop)}; its prediction is extrapolated.");
        }

        // Rounded up from the edge, never under it: rounding down would ship below the quality kept.
        var bitrate = ShipBps(target, target, double.PositiveInfinity, rules);
        var prediction = PredictAt(highest, bitrate);
        dropped.Remove(highest.Label);
        rungs.Insert(0, new PlannedRung(
            highest,
            bitrate,
            Placements.Top,
            prediction,
            Optimal(highest, lambda),
            prediction.OnVertex ? LocalSlope(prediction.Curve, prediction.Vertex) : prediction.SegmentSlope,
            false,
            start,
            null,
            new EnvelopeWindow(highest.Height, highest.Label, start, double.PositiveInfinity, false),
            HullDeficit(pooledHull, bitrate, prediction.DecisionQuality),
            cambiStatus));
        var kept = displacedQuality >= rules.TopFloor
            ? $"{displaced.Hull.Label}'s quality"
            : string.Create(CultureInfo.InvariantCulture, $"the top rung's floor of {rules.TopFloor:0.#}");
        var landing = cambiStatus == CambiLimitStatus.Binding
            ? string.Create(CultureInfo.InvariantCulture, $"raised until its predicted CAMBI stays within {rules.MaxCambi:0.#}")
            : reached ? $"the lowest rate from which it keeps {kept}" : "its best sample";
        warnings.Add(string.Create(
            CultureInfo.InvariantCulture,
            $"{highest.Label} never wins on the envelope; since every ladder includes the highest resolution, it replaces the top rung, {displaced.Hull.Label} at {Mbps(start)} with decision quality {displacedQuality:0.##}, and lands at {Mbps(bitrate)} with {prediction.DecisionQuality:0.##}, {landing}."));

        return displaced;
    }

    /// <summary>
    /// Raises the top rung toward the VMAF of <see cref="LadderRules.TopRungTarget"/>, once every other rule has
    /// placed it: to the lowest rate on its own curve that reaches the target, or, when that costs
    /// more than <see cref="LadderRules.TopRungMaxCostFactor"/> times its rate or lies beyond its
    /// measured samples, as far as the cost factor and the samples allow.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Raising part of the way matters on content whose highest resolution levels off below the
    /// target. Tatami Galaxy's 1080p never passes about 92 within its samples, so an all-or-nothing
    /// target left its top rung at 0.69 Mb/s with CAMBI 4.1, where 1.7 Mb/s on the same curve gives
    /// 1.5 more VMAF and CAMBI 1.6. The cost stays bounded by the factor either way.
    /// </para>
    /// <para>
    /// Runs after <see cref="KeepHighestResolution"/>, so it raises the rung that ships, and before
    /// <see cref="FillGaps"/>, so a wider step under the raised rung can be filled. The rung keeps its
    /// hull: raising it only moves it along the curves it was read from, never past the samples.
    /// </para>
    /// </remarks>
    private static void RaiseTopRung(
        List<PlannedRung> rungs,
        List<EncodeGridPoint> pooledHull,
        List<string> warnings,
        LadderRules rules) {
        if (rules.TopRungTarget is not { } target || rungs.Count == 0) {
            return;
        }

        var top = rungs.MaxBy(rung => rung.BitrateBps)!;
        // Raw VMAF, not decision quality: the target is not specific to animation, so it holds every
        // ladder to the same picture quality. On the animation ladder decision quality subtracts half
        // the CAMBI, and a target on it asked that ladder for about 1.4 more VMAF than the
        // content-adaptive one, a third charge for banding on top of the penalty in λ and the limit.
        if (top.Prediction.RawQuality >= target - 1e-9) {
            return;
        }

        var hull = top.Hull;
        double start = top.BitrateBps;
        var limit = Math.Min(start * rules.TopRungMaxCostFactor, hull.Points[^1].BitrateBps);
        if (!Exceeds(limit, start)) {
            return;
        }

        var reach = Edge(hull, start, limit, prediction => prediction.RawQuality >= target - 1e-9);
        // Rounded up from the edge so the rung ships at the quality reached, or down from the limit
        // so it never costs more than the factor allows.
        var bitrate = reach is { } edge
            ? ShipBps(edge, edge, double.PositiveInfinity, rules)
            : ShipBps(limit, start, limit, rules);
        var prediction = PredictAt(hull, bitrate);
        rungs[rungs.IndexOf(top)] = top with {
            BitrateBps = bitrate,
            Placement = Placements.Target,
            Prediction = prediction,
            Slope = prediction.OnVertex ? LocalSlope(prediction.Curve, prediction.Vertex) : prediction.SegmentSlope,
            AtGridBoundary = false,
            HullDeficit = HullDeficit(pooledHull, bitrate, prediction.DecisionQuality)
        };
        warnings.Add(reach != null
            ? string.Create(
                CultureInfo.InvariantCulture,
                $"The top rung, {hull.Label}, is raised from {Mbps(start)} with VMAF {top.Prediction.RawQuality:0.00#} to {Mbps(bitrate)} with {prediction.RawQuality:0.00#}, {bitrate / start:0.##}× the rate, to reach the target of {target:0.#}.")
            : string.Create(
                CultureInfo.InvariantCulture,
                $"The top rung, {hull.Label}, is raised from {Mbps(start)} with VMAF {top.Prediction.RawQuality:0.00#} to {Mbps(bitrate)} with {prediction.RawQuality:0.00#}, as far as ×{rules.TopRungMaxCostFactor:0.#} and its samples allow. The target of {target:0.#} lies beyond."));
    }

    /// <summary>
    /// Closes gaps wider than ×<see cref="LadderRules.MaxGap"/> between adjacent rungs with resolutions the
    /// ladder does not have yet: a rung goes in at the geometric-mean bitrate, at the resolution best
    /// on the hull there among those between the two rungs' resolutions, and the setting whose own
    /// curve does better for it.
    /// </summary>
    /// <remarks>
    /// One rung per resolution, in resolution order, is the rule: a resolution is never repeated, and
    /// an insert always sits between the resolutions of the rungs around it. A resolution displaced
    /// from the top slot by <see cref="KeepHighestResolution"/> is free again, and is usually the one
    /// that fills the gap it left. A gap with no resolution free stays open and is reported
    /// (<see cref="GapWarnings"/>). The insert is read off
    /// the same per-setting curves as every other rung, so its prediction is as measured as theirs.
    /// </remarks>
    private static void FillGaps(
        List<PlannedRung> rungs,
        List<ResolutionHull> hulls,
        Envelope envelope,
        List<EncodeGridPoint> pooledHull,
        List<string> warnings,
        LadderRules rules) {
        var unfillable = new HashSet<(int Upper, int Lower)>();

        for (var guard = 0; guard < 32; guard++) {
            rungs.Sort((a, b) => b.BitrateBps.CompareTo(a.BitrateBps));

            var gapAt = -1;
            for (var i = 0; i + 1 < rungs.Count; i++) {
                if (rungs[i].BitrateBps > rungs[i + 1].BitrateBps * rules.MaxGap * (1 + RateTolerance) &&
                    !unfillable.Contains((rungs[i].Hull.Height, rungs[i + 1].Hull.Height))) {
                    gapAt = i;
                    break;
                }
            }

            if (gapAt < 0) {
                return;
            }

            var (upper, lower) = (rungs[gapAt], rungs[gapAt + 1]);
            var target = Math.Sqrt((double)upper.BitrateBps * lower.BitrateBps);
            var bitrate = ShipBps(target, lower.BitrateBps * 1.0001, upper.BitrateBps * 0.9999, rules);

            // Among the resolutions the ladder lacks that lie between the two rungs' resolutions and
            // were sampled across this rate, the one best on the hull there — the envelope's choice,
            // on the same pooled hulls the windows come from. The setting is then whichever of its
            // own curves does better at the rate. Choosing resolution and setting together off the
            // per-setting curves would disagree with the windows: a pooled hull segment that bridges
            // two settings lies above both curves.
            var used = rungs.Select(rung => rung.Hull.Height).ToHashSet();
            var hull = hulls
                .Where(candidate =>
                    !used.Contains(candidate.Height) &&
                    candidate.Height < upper.Hull.Height &&
                    candidate.Height > lower.Hull.Height &&
                    !FallsShort(bitrate, candidate.Points[0].BitrateBps) &&
                    !Exceeds(bitrate, candidate.Points[^1].BitrateBps))
                .MaxBy(candidate => QualityAt(candidate.Points, Math.Log2(bitrate)));

            if (hull == null) {
                unfillable.Add((upper.Hull.Height, lower.Hull.Height));
                continue;
            }

            var prediction = PredictAt(hull, bitrate);
            var window = envelope.Windows.TryGetValue(hull.Height, out var own)
                ? own
                : new EnvelopeWindow(hull.Height, hull.Label, lower.BitrateBps, upper.BitrateBps, false);

            rungs.Add(new PlannedRung(
                hull,
                bitrate,
                Placements.Gap,
                prediction,
                prediction.Vertex,
                prediction.OnVertex ? LocalSlope(prediction.Curve, prediction.Vertex) : prediction.SegmentSlope,
                false,
                lower.BitrateBps,
                upper.BitrateBps,
                window,
                HullDeficit(pooledHull, bitrate, prediction.DecisionQuality)));
        }

        warnings.Add("Gap filling stopped after 32 inserts.");
    }

    /// <summary>One end of a rung's admissible interval and the rule that set it.</summary>
    private readonly record struct Bound(double Bps, string Rule, string Describe);

    /// <summary>
    /// The bitrates a rung may take: no lower than where its resolution starts to win or the floor,
    /// no higher than where the next resolution up takes over or ×<see cref="LadderRules.MinSpacing"/>
    /// below the rung above, whichever bound is tighter on each side.
    /// </summary>
    private static (Bound Low, Bound High) AdmissibleInterval(EnvelopeWindow window, long? above, string? aboveLabel, LadderRules rules) {
        var low = window.LowBps >= rules.BitrateFloorBps
            ? new Bound(window.LowBps, Placements.Window, $"the bottom of its {window.Label} window")
            : new Bound(rules.BitrateFloorBps, Placements.Floor, "the bitrate floor");

        var high = new Bound(window.HighBps, Placements.Cap, "the crossover above it");
        if (above is { } upper && upper / rules.MinSpacing < high.Bps) {
            high = new Bound(upper / rules.MinSpacing, Placements.Spacing, $"×{rules.MinSpacing} below {aboveLabel}");
        }

        return (low, high);
    }

    /// <summary>
    /// <paramref name="bps"/> rounded to <see cref="LadderRules.RoundToKbps"/> and kept inside the interval —
    /// or to whole kb/s when the interval is too narrow to hold a multiple of the coarser step, so
    /// rounding never pushes a rung past its own bounds.
    /// </summary>
    private static long ShipBps(double bps, double low, double high, LadderRules rules) {
        foreach (var step in new[] { rules.RoundToKbps * 1000.0, 1000.0 }) {
            var lowest = Math.Ceiling(low * (1 - RateTolerance) / step) * step;
            var highest = Math.Floor(high * (1 + RateTolerance) / step) * step;
            if (lowest <= highest) {
                return (long)Math.Clamp(Math.Round(bps / step) * step, lowest, highest);
            }
        }

        // Narrower than 1 kb/s: as good as a single point.
        return (long)Math.Round(bps);
    }

    private static bool CambiLimitApplies(CambiLimitMode mode, ResolutionHull hull, bool isTopRung) => mode switch {
        CambiLimitMode.TopRung => isTopRung,
        CambiLimitMode.AtLeast720p => hull.Height >= 720,
        _ => false
    };

    /// <summary>
    /// The lowest rate in [<paramref name="lowBps"/>, <paramref name="highBps"/>] from which the
    /// predicted CAMBI stays within <see cref="LadderRules.MaxCambi"/> all the way up to
    /// <paramref name="highBps"/> — or null when it is already over the limit at the top, so no
    /// rate inside the interval meets it.
    /// </summary>
    /// <remarks>
    /// Read off the same per-setting curves the rung's prediction comes from, so the setting that
    /// wins at each rate is the one whose CAMBI counts. Banding is not monotonic in rate at the low
    /// end, which is why the edge is where it stays within the limit, not merely where it first dips.
    /// </remarks>
    private static double? CambiEdge(ResolutionHull hull, double lowBps, double highBps, LadderRules rules) =>
        Edge(hull, lowBps, highBps, prediction => prediction.Cambi is { } cambi && cambi <= rules.MaxCambi);

    /// <summary>
    /// The lowest rate in [<paramref name="lowBps"/>, <paramref name="highBps"/>] from which the
    /// prediction meets <paramref name="meets"/> all the way up to <paramref name="highBps"/>, or
    /// null when it fails at the top already.
    /// </summary>
    private static double? Edge(ResolutionHull hull, double lowBps, double highBps, Func<RungPrediction, bool> meets) {
        const int steps = 400;

        bool Meets(double bps) => meets(PredictAt(hull, bps));

        if (!Meets(highBps)) {
            return null;
        }

        var ratio = highBps / lowBps;
        var met = highBps;
        for (var i = steps - 1; i >= 0; i--) {
            var bps = lowBps * Math.Pow(ratio, (double)i / steps);
            if (!Meets(bps)) {
                // Between the last rate that failed and the first that held: bisect for the edge.
                var (fail, hold) = (bps, met);
                for (var j = 0; j < 40; j++) {
                    var mid = Math.Sqrt(fail * hold);
                    if (Meets(mid)) {
                        hold = mid;
                    } else {
                        fail = mid;
                    }
                }

                return hold;
            }

            met = bps;
        }

        return lowBps;
    }

    /// <summary>
    /// A rate to three significant digits. Fixed decimals would print a floor of 0.1 Mb/s and a
    /// crossover just under it both as "0.1", and a note that one lies above the other would then
    /// read as nonsense.
    /// </summary>
    private static string Mbps(double bps) =>
        string.Create(CultureInfo.InvariantCulture, $"{bps / 1_000_000.0:G3} Mb/s");

    private static bool Exceeds(double bps, double bound) => bps > bound * (1 + RateTolerance);

    private static bool FallsShort(double bps, double bound) => bps < bound * (1 - RateTolerance);

    /// <summary>
    /// Picks the Lagrange multiplier λ: the base slope, pulled back only far enough to keep the top
    /// rung inside its quality range. Returns which of those cases applied, so a λ other than the
    /// base can be traced to the bound that moved it.
    /// </summary>
    /// <remarks>
    /// For a given λ, maximizing Q − λ·log₂(R) on a concave hull lands on the vertex where the
    /// local slope crosses λ, so one λ across every resolution makes all rungs share the same
    /// quality-per-bit trade-off. That equal-slope condition is the actual optimality criterion
    /// behind convex-hull ladder design: picking each rung at a fixed target score instead spends
    /// bits unevenly, over-paying wherever that resolution's curve happens to be flat.
    /// </remarks>
    /// <param name="low">The lower edge of the top rung's interval. The top rung that ships is its λ
    /// point raised to that edge when it falls below — the bottom of its window, the floor, or the
    /// CAMBI limit — so λ is judged on that rung; judging it on the unclamped point would let the two
    /// disagree. Because the edge is applied first, the CAMBI limit takes precedence over the
    /// ceiling: λ can pin the top rung at the edge but never pull it under.</param>
    internal static (double Lambda, string Rule) ChooseLambda(ResolutionHull top, double low, LadderRules rules) {
        var reachable = top.Points.Max(point => point.DecisionQuality);
        var lambda = rules.LambdaBase;

        // Larger λ prices bits higher, so it selects a cheaper, lower-quality rung.
        if (TopQuality(lambda) > rules.TopCeiling) {
            // Pinned to the bottom of its window, the top rung may stay above the ceiling at any λ.
            // λ is then raised only as far as it takes to pin it there: beyond that it would squeeze
            // the lower rungs without moving the top one.
            var pinned = TopQuality(lambda * 64);
            return pinned >= rules.TopCeiling
                ? (Smallest(candidate => TopQuality(candidate) <= pinned + 1e-9, lambda, lambda * 64), LambdaRules.Ceiling)
                : (Largest(candidate => TopQuality(candidate) >= rules.TopCeiling, lambda, lambda * 64), LambdaRules.Ceiling);
        }

        if (TopQuality(lambda) < Math.Min(rules.TopFloor, reachable)) {
            return reachable < rules.TopFloor
                ? (Largest(candidate => TopQuality(candidate) >= reachable, lambda / 64, lambda), LambdaRules.Reachable)
                : (Largest(candidate => TopQuality(candidate) >= rules.TopFloor, lambda / 64, lambda), LambdaRules.Floor);
        }

        return (lambda, LambdaRules.Base);

        double TopQuality(double candidate) =>
            PredictAt(top, Math.Max(Optimal(top, candidate).BitrateBps, low)).DecisionQuality;

        // The top rung's quality falls as λ rises, so both predicates flip once over the range.
        static double Largest(Func<double, bool> holds, double low, double high) {
            for (var i = 0; i < 60; i++) {
                var mid = (low + high) / 2;
                if (holds(mid)) {
                    low = mid;
                } else {
                    high = mid;
                }
            }

            return low;
        }

        static double Smallest(Func<double, bool> holds, double low, double high) {
            for (var i = 0; i < 60; i++) {
                var mid = (low + high) / 2;
                if (holds(mid)) {
                    high = mid;
                } else {
                    low = mid;
                }
            }

            return high;
        }
    }

    /// <summary>The hull vertex maximizing Q − λ·log₂(R).</summary>
    private static EncodeGridPoint Optimal(ResolutionHull hull, double lambda) => hull.Points
        .OrderByDescending(point => point.DecisionQuality - lambda * LogRate(point))
        .ThenBy(point => point.BitrateBps)
        .First();

    private static IEnumerable<string> GapWarnings(List<PlannedRung> rungs) {
        for (var i = 1; i < rungs.Count; i++) {
            var upper = rungs[i - 1];
            var lower = rungs[i];
            var ratio = (double)upper.BitrateBps / lower.BitrateBps;
            var qualityGap = upper.Prediction.RawQuality - lower.Prediction.RawQuality;

            if (ratio > GapRatioWarning || qualityGap > GapQualityWarning) {
                yield return string.Create(
                    CultureInfo.InvariantCulture,
                    $"Gap between {rungs[i - 1].Hull.Label} and {rungs[i].Hull.Label}: ×{ratio:0.0} in bitrate, {qualityGap:0.#} VMAF. One rung per resolution cannot fill it.");
            }
        }
    }

    private static double? LocalSlope(IReadOnlyList<EncodeGridPoint> curve, EncodeGridPoint point) {
        var index = curve.ToList().IndexOf(point);
        if (index < 0 || curve.Count < 2) {
            return null;
        }

        var (a, b) = index == 0
            ? (curve[0], curve[1])
            : (curve[index - 1], curve[index]);

        var run = LogRate(b) - LogRate(a);
        return run > 1e-9 ? (b.DecisionQuality - a.DecisionQuality) / run : null;
    }

    /// <summary>
    /// A chosen rung. Grid points are referenced, never written to, so the measured RD data stays
    /// exactly as it was measured.
    /// </summary>
    /// <param name="BitrateBps">The rate it ships at, rounded to <see cref="LadderRules.RoundToKbps"/>.</param>
    /// <param name="Placement">The rule that put it there — see <see cref="Placements"/>.</param>
    /// <param name="Prediction">Its quality read off the hull at <paramref name="BitrateBps"/>.</param>
    /// <param name="LambdaPoint">Its resolution's λ point, where it sits unless clamped.</param>
    /// <param name="IntervalHighBps">Upper end of its admissible interval; null for the top rung.</param>
    /// <param name="CambiLimit">What the CAMBI limit did to it (see <see cref="CambiLimitStatus"/>); null when the limit does not cover it.</param>
    internal sealed record PlannedRung(
        ResolutionHull Hull,
        long BitrateBps,
        string Placement,
        RungPrediction Prediction,
        EncodeGridPoint LambdaPoint,
        double? Slope,
        bool AtGridBoundary,
        double IntervalLowBps,
        double? IntervalHighBps,
        EnvelopeWindow Window,
        double HullDeficit,
        string? CambiLimit = null) {
        /// <summary>The grid sample nearest the shipped rate.</summary>
        public EncodeGridPoint Anchor => Prediction.Vertex;
    }

    /// <summary>
    /// Quality at a bitrate between two neighbouring vertices of one setting's curve,
    /// <paramref name="T"/> of the way from <paramref name="Lower"/> to <paramref name="Upper"/> in
    /// log-rate.
    /// </summary>
    /// <param name="Curve">The curve read — one setting's samples only.</param>
    /// <param name="Setting">That setting, or null when the ladder has only one.</param>
    internal sealed record RungPrediction(
        IReadOnlyList<EncodeGridPoint> Curve,
        EncodeGridPoint Lower,
        EncodeGridPoint Upper,
        double T,
        string? Setting = null) {
        private const double VertexTolerance = 1e-6;

        /// <summary>True when the rate is a grid sample's own, so no interpolation was needed.</summary>
        public bool OnVertex => ReferenceEquals(Lower, Upper) || T < VertexTolerance || T > 1 - VertexTolerance;

        /// <summary>The nearer of the two samples — the rung's own sample when <see cref="OnVertex"/>.</summary>
        public EncodeGridPoint Vertex => T < 0.5 ? Lower : Upper;

        public double DecisionQuality => Mix(Lower.DecisionQuality, Upper.DecisionQuality);
        public double RawQuality => Mix(Lower.RawQuality, Upper.RawQuality);
        public double VmafMean => Mix(Lower.VmafMean, Upper.VmafMean);

        public double? VmafHarmonicMean =>
            Lower.VmafHarmonicMean is { } a && Upper.VmafHarmonicMean is { } b ? Mix(a, b) : null;

        public double? VmafMin => Lower.VmafMin is { } a && Upper.VmafMin is { } b ? Mix(a, b) : null;

        public double? Cambi => Lower.Cambi is { } a && Upper.Cambi is { } b ? Mix(a, b) : null;

        /// <summary>Slope of the hull segment the rate falls on, in decision quality per doubling.</summary>
        public double? SegmentSlope {
            get {
                var run = LogRate(Upper) - LogRate(Lower);
                return run > 1e-9 ? (Upper.DecisionQuality - Lower.DecisionQuality) / run : null;
            }
        }

        private double Mix(double a, double b) => OnVertex ? (T < 0.5 ? a : b) : a + (b - a) * T;
    }
}
