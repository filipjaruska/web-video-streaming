namespace WebWVideoStreamingAPI.Analysis;

// Per-resolution upper convex hulls, pooling two grids, and reading quality off a hull.
public static partial class LadderDerivation {
    private static bool IsUsable(EncodeGridPoint point, double qualityFloor) =>
        string.IsNullOrEmpty(point.Error) &&
        point.BitrateBps > 0 &&
        point.RawQuality >= qualityFloor &&
        point.DecisionQuality > 0;

    /// <summary>
    /// One upper convex hull per resolution, in (log₂ bitrate, quality) space.
    /// </summary>
    /// <remarks>
    /// Log-rate is the standard rate-distortion domain: it is what makes a hull segment's slope
    /// mean "quality per doubling of bitrate", a quantity comparable across resolutions, and it is
    /// what BD-rate integrates over. Building the hull per resolution rather than over the pooled
    /// point cloud is also what keeps every resolution represented — a single global sweep lets a
    /// strong resolution shadow a weaker one entirely, leaving it with no operating point at all.
    /// </remarks>
    internal static List<ResolutionHull> BuildResolutionHulls(IReadOnlyList<EncodeGridPoint> usable) {
        return usable
            .GroupBy(point => point.Height)
            .Where(group => group.Any())
            .Select(group => new ResolutionHull(
                group.Key,
                group.First().Label,
                group.First().Width,
                UpperHull(group.OrderBy(point => point.BitrateBps).ToList()),
                group
                    .GroupBy(point => point.Setting ?? "")
                    .ToDictionary(
                        setting => setting.Key,
                        setting => UpperHull(setting.OrderBy(point => point.BitrateBps).ToList()))))
            .Where(hull => hull.Points.Count > 0)
            .OrderByDescending(hull => hull.Height)
            .ToList();
    }

    /// <summary>
    /// Andrew's monotone chain over (log₂ R, Q), keeping only the upper chain: the points no
    /// mixture of two other points beats. Dominated samples — more bits for less quality, which
    /// CRF sweeps do produce — fall out here.
    /// </summary>
    private static List<EncodeGridPoint> UpperHull(List<EncodeGridPoint> ordered) {
        var hull = new List<EncodeGridPoint>();

        foreach (var point in ordered) {
            // Same bitrate as the last kept point: keep whichever scores higher.
            if (hull.Count > 0 && Math.Abs(LogRate(point) - LogRate(hull[^1])) < 1e-9) {
                if (point.DecisionQuality > hull[^1].DecisionQuality) {
                    hull[^1] = point;
                }

                continue;
            }

            // A point costing more for no more quality is dominated and never optimal. Checked
            // before any popping, so a noisy sample cannot evict a good vertex on its way out.
            if (hull.Count > 0 && point.DecisionQuality <= hull[^1].DecisionQuality) {
                continue;
            }

            while (hull.Count >= 2 && !TurnsDown(hull[^2], hull[^1], point)) {
                hull.RemoveAt(hull.Count - 1);
            }

            hull.Add(point);
        }

        return hull;
    }

    /// <summary>True when b lies above the line a→c, i.e. the chain stays concave.</summary>
    private static bool TurnsDown(EncodeGridPoint a, EncodeGridPoint b, EncodeGridPoint c) {
        var cross =
            (LogRate(b) - LogRate(a)) * (c.DecisionQuality - a.DecisionQuality) -
            (b.DecisionQuality - a.DecisionQuality) * (LogRate(c) - LogRate(a));

        return cross < -1e-12;
    }

    internal static double LogRate(EncodeGridPoint point) => Math.Log2(point.BitrateBps);

    /// <summary>
    /// Flags every point of this run's own grid that lies on the pooled convex hull, so the
    /// analysis UI can draw the hull through the scatter. Matched by setting, resolution and CRF,
    /// since a pooled ladder plans on copies.
    /// </summary>
    private static void MarkGlobalHull(List<EncodeGridPoint> pooledHull, IReadOnlyList<EncodeGridPoint> own) {
        var onHull = pooledHull
            .Select(point => (point.Setting ?? EncodeSettings.Tuned, point.Height, point.Crf))
            .ToHashSet();

        foreach (var point in own) {
            point.OnHull = onHull.Contains((point.Setting ?? EncodeSettings.Tuned, point.Height, point.Crf));
        }
    }

    /// <summary>
    /// One candidate set from the tuned grid and the default grid: every sample copied, tagged with
    /// the setting it was encoded under and scored at the same CAMBI weight, so the two settings
    /// compete on one decision quality. Hulls, windows and λ are then built from the pool.
    /// </summary>
    /// <remarks>
    /// A sample in the tuned grid already tagged <see cref="EncodeSettings.Default"/> was taken under
    /// the default setting while that grid refined the pooled ladder, and keeps its tag.
    /// </remarks>
    internal static List<EncodeGridPoint> Pool(
        IReadOnlyList<EncodeGridPoint> tuned,
        IReadOnlyList<EncodeGridPoint> defaults,
        double weight) =>
        tuned.Select(point => point.Pooled(point.Setting ?? EncodeSettings.Tuned, weight))
            .Concat(defaults.Select(point => point.Pooled(EncodeSettings.Default, weight)))
            .ToList();

    /// <summary>
    /// Quality along a piecewise-linear curve at a given log-bitrate: undefined below its first
    /// vertex, flat past its last, interpolated between.
    /// </summary>
    private static double QualityAt(IReadOnlyList<EncodeGridPoint> points, double logRate) {
        if (points.Count == 0 || logRate < LogRate(points[0]) - 1e-12) {
            return double.NegativeInfinity;
        }

        if (logRate >= LogRate(points[^1])) {
            return points[^1].DecisionQuality;
        }

        for (var i = 0; i < points.Count - 1; i++) {
            var low = LogRate(points[i]);
            var high = LogRate(points[i + 1]);
            if (logRate < low || logRate > high) {
                continue;
            }

            var t = high - low < 1e-12 ? 0 : (logRate - low) / (high - low);
            return points[i].DecisionQuality + t * (points[i + 1].DecisionQuality - points[i].DecisionQuality);
        }

        return points[^1].DecisionQuality;
    }

    /// <summary>How far a rung sits below the pooled convex hull at its own bitrate — zero on the hull.</summary>
    private static double HullDeficit(List<EncodeGridPoint> pooledHull, double bitrateBps, double decisionQuality) {
        var hullQuality = QualityAt(pooledHull, Math.Log2(bitrateBps));
        return double.IsNegativeInfinity(hullQuality) ? 0 : Math.Max(0, hullQuality - decisionQuality);
    }

    /// <summary>
    /// What a resolution is predicted to deliver at a bitrate, under the setting that does better
    /// there: each setting's own curve read linearly in log-rate between the two of its samples
    /// either side, and the higher decision quality taken. Clamped to the sampled range, which the
    /// admissible interval keeps every rung inside.
    /// </summary>
    /// <remarks>
    /// With a single setting its curve is the hull itself, the same curve the λ point and the
    /// envelope are taken from. With two, a rung is never read off a pooled hull segment that joins
    /// a sample of one setting to a sample of the other: such a segment describes no encode anyone
    /// would make, while each setting's own curve describes the encode that ships.
    /// </remarks>
    internal static RungPrediction PredictAt(ResolutionHull hull, double bitrateBps) {
        if (hull.Curves.Count <= 1) {
            return Interpolate(hull.Points, bitrateBps, hull.Curves.Keys.FirstOrDefault());
        }

        var covering = hull.Curves
            .Where(curve =>
                !FallsShort(bitrateBps, curve.Value[0].BitrateBps) &&
                !Exceeds(bitrateBps, curve.Value[^1].BitrateBps))
            .ToList();

        return (covering.Count > 0 ? covering : hull.Curves.ToList())
            .Select(curve => Interpolate(curve.Value, bitrateBps, curve.Key))
            .MaxBy(prediction => prediction.DecisionQuality)!;
    }

    private static RungPrediction Interpolate(List<EncodeGridPoint> points, double bitrateBps, string? setting) {
        var tag = string.IsNullOrEmpty(setting) ? null : setting;
        if (bitrateBps <= points[0].BitrateBps) {
            return new RungPrediction(points, points[0], points[0], 0, tag);
        }

        for (var i = 0; i < points.Count - 1; i++) {
            if (bitrateBps > points[i + 1].BitrateBps) {
                continue;
            }

            var t = (Math.Log2(bitrateBps) - LogRate(points[i])) / (LogRate(points[i + 1]) - LogRate(points[i]));
            return new RungPrediction(points, points[i], points[i + 1], t, tag);
        }

        return new RungPrediction(points, points[^1], points[^1], 0, tag);
    }

    /// <summary>One resolution's rate-quality curve, reduced to its upper convex hull.</summary>
    /// <param name="Points">The hull over every sample, whatever its setting — what λ and the windows are taken from.</param>
    /// <param name="Curves">The upper hull of each setting's samples alone, keyed by setting ("" when untagged).</param>
    internal sealed record ResolutionHull(
        int Height,
        string Label,
        int Width,
        List<EncodeGridPoint> Points,
        IReadOnlyDictionary<string, List<EncodeGridPoint>> Curves);
}
