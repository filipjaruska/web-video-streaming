namespace WebWVideoStreamingAPI.Analysis;

// The pure planning entry points: grid points in, a ladder plan out, no store and no ffmpeg.
public static partial class LadderDerivation {
    /// <summary>CAMBI weights the animation ladder is re-derived under, to show how much the chosen weight matters.</summary>
    internal static readonly double[] SensitivityWeights = [0, 0.5, 1, 2];

    /// <summary>
    /// Decides the ladder from grid points without touching them or the store. The encode grid
    /// calls this between samples to aim its refinement at the rungs and crossovers the final
    /// derivation will read, so the two can never disagree about where the ladder is.
    /// </summary>
    internal static LadderPlan Plan(
        IReadOnlyList<EncodeGridPoint> points,
        CambiLimitMode cambiLimit = CambiLimitMode.Off,
        LadderRules? rules = null) {
        rules ??= LadderRules.Default;
        var usable = points.Where(point => IsUsable(point, rules.QualityFloor)).ToList();
        if (usable.Count < 2) {
            return LadderPlan.Failed("Need at least two successful encode-grid points above the quality floor to derive a ladder");
        }

        var hulls = BuildResolutionHulls(usable);
        if (hulls.Count == 0) {
            return LadderPlan.Failed("No resolution produced a usable rate-quality curve");
        }

        var envelope = MaxEnvelope(hulls);
        var top = hulls.FirstOrDefault(hull => envelope.Windows.ContainsKey(hull.Height));
        if (top == null) {
            return LadderPlan.Failed("No resolution wins anywhere on the envelope");
        }

        var pooledHull = UpperHull(hulls.SelectMany(hull => hull.Points).OrderBy(LogRate).ToList());

        // λ is judged on the top rung as it ships: raised into its window, to the floor, and —
        // when the limit covers it — to the rate its predicted CAMBI allows.
        var topWindow = envelope.Windows[top.Height];
        var topLow = Math.Max(topWindow.LowBps, rules.BitrateFloorBps);
        if (CambiLimitApplies(cambiLimit, top, isTopRung: true) &&
            CambiEdge(top, topLow, top.Points[^1].BitrateBps, rules) is { } topEdge) {
            topLow = Math.Max(topLow, topEdge);
        }

        var (lambda, lambdaRule) = ChooseLambda(top, topLow, rules);
        var dropped = new Dictionary<string, string>();
        var emptyWindows = new List<EnvelopeWindow>();
        var warnings = new List<string>();
        var rungs = new List<PlannedRung>();

        // Per setting: each setting's grid has its own lowest CRF.
        var lowestCrf = points
            .Where(point => string.IsNullOrEmpty(point.Error) && point.BitrateBps > 0)
            .GroupBy(point => (point.Height, point.Setting))
            .ToDictionary(group => group.Key, group => group.Min(point => point.Crf));

        // Top rung first, so each rung's spacing bound comes from the final rung above it.
        long? above = null;
        string? aboveLabel = null;

        foreach (var hull in hulls) {
            if (!envelope.Windows.TryGetValue(hull.Height, out var window)) {
                dropped[hull.Label] = "never the best resolution at any bitrate above the quality floor";
                continue;
            }

            if (window.Fragmented) {
                warnings.Add($"{hull.Label} wins in more than one disjoint bitrate range; the highest one is used.");
            }

            var (low, high) = AdmissibleInterval(window, above, aboveLabel, rules);
            var measuredTop = hull.Points[^1].BitrateBps;

            if (FallsShort(Math.Min(high.Bps, measuredTop), low.Bps)) {
                dropped[hull.Label] = low.Bps > measuredTop && high.Bps > measuredTop
                    ? $"its interval starts at {Mbps(low.Bps)} ({low.Describe}), above its highest grid sample at {Mbps(measuredTop)}"
                    : $"its admissible interval is empty: {low.Describe} at {Mbps(low.Bps)} lies above {high.Describe} at {Mbps(high.Bps)}";

                // The resolution would have room if its curve were sampled that far up.
                if (low.Bps > measuredTop && high.Bps > measuredTop) {
                    emptyWindows.Add(window with { LowBps = low.Bps });
                }

                continue;
            }

            // The CAMBI limit is one more lower edge of the interval. It never reaches past the
            // interval: when no rate inside it meets the limit, the other rules alone place the rung.
            string? cambiStatus = null;
            if (CambiLimitApplies(cambiLimit, hull, isTopRung: rungs.Count == 0)) {
                if (CambiEdge(hull, low.Bps, Math.Min(high.Bps, measuredTop), rules) is { } edge) {
                    cambiStatus = CambiLimitStatus.Met;
                    if (Exceeds(edge, low.Bps)) {
                        low = new Bound(edge, Placements.Cambi, $"predicted CAMBI ≤ {rules.MaxCambi:0.#}");
                    }
                } else {
                    cambiStatus = CambiLimitStatus.Unmet;
                }
            }

            var lambdaPoint = Optimal(hull, lambda);
            var (target, placement) =
                FallsShort(lambdaPoint.BitrateBps, low.Bps) ? (low.Bps, low.Rule)
                : Exceeds(lambdaPoint.BitrateBps, high.Bps) ? (high.Bps, high.Rule)
                : (lambdaPoint.BitrateBps, Placements.Lambda);

            if (placement == Placements.Cambi) {
                cambiStatus = CambiLimitStatus.Binding;
            }

            var bitrate = ShipBps(target, low.Bps, high.Bps, rules);
            var prediction = PredictAt(hull, bitrate);
            var slope = prediction.OnVertex ? LocalSlope(prediction.Curve, prediction.Vertex) : prediction.SegmentSlope;

            var atBoundary =
                placement == Placements.Lambda &&
                ReferenceEquals(lambdaPoint, hull.Points[^1]) &&
                lowestCrf.TryGetValue((hull.Height, lambdaPoint.Setting), out var minCrf) &&
                lambdaPoint.Crf == minCrf &&
                (slope == null || slope > lambda) &&
                !(ReferenceEquals(hull, top) && lambdaPoint.DecisionQuality >= rules.TopCeiling);

            rungs.Add(new PlannedRung(
                hull,
                bitrate,
                placement,
                prediction,
                lambdaPoint,
                slope,
                atBoundary,
                low.Bps,
                double.IsInfinity(high.Bps) ? null : high.Bps,
                window,
                HullDeficit(pooledHull, bitrate, prediction.DecisionQuality),
                cambiStatus));

            above = bitrate;
            aboveLabel = hull.Label;
        }

        if (rungs.Count == 0) {
            return LadderPlan.Failed("No operating point survived selection");
        }

        var displaced = KeepHighestResolution(rungs, hulls, lambda, pooledHull, dropped, warnings, cambiLimit, rules);
        RaiseTopRung(rungs, pooledHull, warnings, rules);
        FillGaps(rungs, hulls, envelope, pooledHull, warnings, rules);
        if (displaced != null && rungs.All(rung => rung.Hull.Height != displaced.Hull.Height)) {
            dropped[displaced.Hull.Label] =
                $"its top slot at {Mbps(displaced.BitrateBps)} went to {hulls[0].Label}, which every ladder includes, and the gap rule did not put it back lower down";
        }

        warnings.AddRange(GapWarnings(rungs));

        return new LadderPlan(null, lambda, lambdaRule, hulls, rungs, envelope, pooledHull, dropped, emptyWindows, warnings);
    }

    /// <summary>
    /// The ladder re-derived from the same grid under each alternative CAMBI weight. Pure
    /// computation over stored points — it costs no encoding — and it shows whether the chosen
    /// weight changes any decision at all.
    /// </summary>
    internal static List<LadderSensitivityEntry> Sensitivity(
        IReadOnlyList<EncodeGridPoint> points,
        CambiLimitMode cambiLimit = CambiLimitMode.Off,
        LadderRules? rules = null) {
        var entries = new List<LadderSensitivityEntry>();

        foreach (var weight in SensitivityWeights) {
            var weighted = points.Select(point => point.WithPenaltyWeight(weight)).ToList();
            var plan = Plan(weighted, cambiLimit: cambiLimit, rules: rules);
            if (plan.Error != null) {
                entries.Add(new LadderSensitivityEntry { Weight = weight, Error = plan.Error });
                continue;
            }

            var (_, derived) = BuildVariants(plan, weighted);
            entries.Add(new LadderSensitivityEntry {
                Weight = weight,
                Lambda = plan.Lambda,
                Variants = derived.Where(variant => variant.Fallback != true).ToList()
            });
        }

        return entries;
    }

    internal sealed record LadderPlan(
        string? Error,
        double Lambda,
        string LambdaRule,
        List<ResolutionHull> Hulls,
        // Ordered top rung first.
        List<PlannedRung> Rungs,
        Envelope Envelope,
        List<EncodeGridPoint> PooledHull,
        Dictionary<string, string> Dropped,
        List<EnvelopeWindow> EmptyWindows,
        List<string> Warnings) {
        internal static LadderPlan Failed(string error) =>
            new(error, 0, LambdaRules.Base, [], [], new Envelope(new Dictionary<int, EnvelopeWindow>(), []), [], new Dictionary<string, string>(), [], []);
    }
}
