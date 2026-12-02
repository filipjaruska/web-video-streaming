namespace WebWVideoStreamingAPI.Analysis;

// The maximum envelope over the resolution hulls: each resolution's window and the crossovers.
public static partial class LadderDerivation {
    /// <summary>
    /// The bitrate window in which each resolution delivers the highest quality, and the
    /// crossovers where one window hands over to the next.
    /// </summary>
    /// <remarks>
    /// Found by scanning log-rate and asking which resolution's hull is highest, then bisecting each
    /// change of winner to machine precision. That is the actual intersection of the curves; the
    /// earlier approach read crossovers off consecutive vertices of the pooled convex hull, which
    /// bridges concave stretches with a straight line and so reports hand-overs at bitrates where
    /// neither resolution was sampled.
    /// </remarks>
    internal static Envelope MaxEnvelope(List<ResolutionHull> hulls) {
        var low = hulls.Min(hull => LogRate(hull.Points[0]));
        var high = hulls.Max(hull => LogRate(hull.Points[^1]));
        var steps = high - low < 1e-9 ? 0 : EnvelopeSamples;
        var runs = new List<Run>();

        for (var i = 0; i <= steps; i++) {
            var x = steps == 0 ? low : low + (high - low) * i / steps;
            var winner = WinnerAt(hulls, x);
            if (winner == null) {
                continue;
            }

            if (runs.Count > 0 && runs[^1].Height == winner.Value) {
                runs[^1].End = x;
                continue;
            }

            if (runs.Count == 0) {
                runs.Add(new Run { Height = winner.Value, Start = x, End = x });
                continue;
            }

            var previous = runs[^1];
            var boundary = Bisect(previous.End, x, candidate => WinnerAt(hulls, candidate) == previous.Height);
            previous.End = boundary;
            runs.Add(new Run { Height = winner.Value, Start = boundary, End = x });
        }

        var windows = new Dictionary<int, EnvelopeWindow>();
        foreach (var group in runs.GroupBy(run => run.Height)) {
            // A resolution that wins in two disjoint ranges keeps the higher one: the lower range
            // is where a noisy sample briefly edged ahead, not where it belongs in a ladder.
            var kept = group.MaxBy(run => run.End)!;
            var hull = hulls.First(item => item.Height == group.Key);
            windows[group.Key] = new EnvelopeWindow(
                group.Key,
                hull.Label,
                Math.Pow(2, kept.Start),
                kept.End >= high - 1e-12 ? double.PositiveInfinity : Math.Pow(2, kept.End),
                group.Count() > 1);
        }

        var ordered = windows.Values.OrderBy(window => window.LowBps).ToList();
        var crossovers = new List<Crossover>();
        for (var i = 0; i + 1 < ordered.Count; i++) {
            var lower = ordered[i];
            var upper = ordered[i + 1];
            var lowerTop = hulls.First(hull => hull.Height == lower.Height).Points[^1].BitrateBps;

            crossovers.Add(new Crossover(
                $"{upper.Label}>{lower.Label}",
                upper.Height,
                lower.Height,
                (long)Math.Round(upper.LowBps),
                // Past the lower curve's last sample its quality is extended flat, so a crossover
                // there rests on that assumption rather than on a measurement.
                upper.LowBps > lowerTop * (1 + RateTolerance)));
        }

        return new Envelope(windows, crossovers);
    }

    private static int? WinnerAt(List<ResolutionHull> hulls, double logRate) {
        int? best = null;
        var bestQuality = double.NegativeInfinity;

        // Hulls are ordered highest resolution first, so an exact tie keeps the higher one.
        foreach (var hull in hulls) {
            var quality = QualityAt(hull.Points, logRate);
            if (quality > bestQuality + 1e-9) {
                bestQuality = quality;
                best = hull.Height;
            }
        }

        return double.IsNegativeInfinity(bestQuality) ? null : best;
    }

    private static double Bisect(double left, double right, Func<double, bool> isLeft) {
        for (var i = 0; i < 60; i++) {
            var mid = (left + right) / 2;
            if (isLeft(mid)) {
                left = mid;
            } else {
                right = mid;
            }
        }

        return (left + right) / 2;
    }

    /// <summary>The bitrate range in which one resolution delivers the highest quality.</summary>
    internal sealed record EnvelopeWindow(int Height, string Label, double LowBps, double HighBps, bool Fragmented);

    internal sealed record Crossover(string Key, int UpperHeight, int LowerHeight, long BitrateBps, bool Extrapolated);

    internal sealed record Envelope(Dictionary<int, EnvelopeWindow> Windows, List<Crossover> Crossovers);

    private sealed class Run {
        public int Height { get; init; }
        public double Start { get; init; }
        public double End { get; set; }
    }
}
