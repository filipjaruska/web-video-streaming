using System.Text.RegularExpressions;
using WebWVideoStreamingAPI.Analysis;

namespace WebWVideoStreamingAPI.Core;

/// <summary>Every point the pipeline reports progress from, in the order the pipeline runs them.</summary>
/// <remarks>The order is load-bearing: the time estimate treats every step after the current one as still ahead.</remarks>
public enum PipelineStep {
    Starting,
    Subtitles,
    MediaInfo,
    SourceSiti,
    SourceCambi,
    Thumbnail,
    AudioEncode,
    StaticEncode,
    StaticPackage,
    StaticSiti,
    StaticVmaf,
    EncodeGrid,
    DeriveLadder,
    DynamicEncode,
    DynamicPackage,
    DynamicSiti,
    DynamicVmaf,
    AnimationGrid,
    AnimationDeriveLadder,
    AnimationEncode,
    AnimationPackage,
    AnimationSiti,
    AnimationVmaf,
    TuningComparison,
    LadderComparison
}

/// <summary>
/// The single table of pipeline steps: the label each reports, the percentage it starts at, and the
/// default cost the time estimate starts from before a run has told it anything.
/// </summary>
public static class ProcessingEta {
    /// <summary>Workload the default costs describe: a 30 s 1080p24 clip, 735 frames of 1920×1080.</summary>
    internal const long ReferenceFrames = 735;
    internal const long ReferencePixels = 1920L * 1080;

    /// <summary>Samples a grid is assumed to take until it reports its own count.</summary>
    internal const int ExpectedGridSamples = Analysis.EncodeGrid.MaxSamplesTotal;

    /// <summary>
    /// Label and default wall time, in seconds on the production server for the reference workload.
    /// Grid steps are per sample.
    /// </summary>
    /// <remarks>
    /// Measured on the production server on 2026-12-09, on a 30 s 1080p clip that took 106 min in
    /// all: 57 s per sample of the generic grid and 54 s of the animation one. Only the first run
    /// after the database is emptied uses these; every later run starts from the last finished
    /// run's measured timings. A faster development machine overestimates at first and corrects
    /// itself within minutes.
    /// </remarks>
    private static readonly Dictionary<PipelineStep, (string Label, double Seconds)> Steps = new() {
        [PipelineStep.Starting] = ("Preparing source", 2),
        [PipelineStep.Subtitles] = ("Extracting subtitles", 3),
        [PipelineStep.MediaInfo] = ("Reading media info", 1),
        [PipelineStep.SourceSiti] = ("SI/TI analysis", 54),
        [PipelineStep.SourceCambi] = ("Source banding (CAMBI)", 8),
        [PipelineStep.Thumbnail] = ("Generating thumbnail", 1),
        [PipelineStep.AudioEncode] = ("Encoding audio", 1),
        [PipelineStep.StaticEncode] = ("Encoding static ladder", 62),
        [PipelineStep.StaticPackage] = ("Packaging static ladder (HLS + DASH)", 1),
        [PipelineStep.StaticSiti] = ("Analyzing static ladder (SI/TI)", 95),
        [PipelineStep.StaticVmaf] = ("Static ladder VMAF", 61),
        [PipelineStep.EncodeGrid] = ("Encode grid", 57),
        [PipelineStep.DeriveLadder] = ("Deriving VMAF crossover ladder", 1),
        [PipelineStep.DynamicEncode] = ("Encoding dynamic ladder", 51),
        [PipelineStep.DynamicPackage] = ("Packaging dynamic ladder (HLS + DASH)", 1),
        [PipelineStep.DynamicSiti] = ("Analyzing dynamic ladder (SI/TI)", 92),
        [PipelineStep.DynamicVmaf] = ("Dynamic ladder VMAF", 57),
        [PipelineStep.AnimationGrid] = ("Encode grid — animation tuning", 54),
        [PipelineStep.AnimationDeriveLadder] = ("Deriving pooled animation ladder", 1),
        [PipelineStep.AnimationEncode] = ("Encoding animation ladder", 59),
        [PipelineStep.AnimationPackage] = ("Packaging animation ladder (HLS + DASH)", 1),
        [PipelineStep.AnimationSiti] = ("Analyzing animation ladder (SI/TI)", 94),
        [PipelineStep.AnimationVmaf] = ("Animation ladder VMAF", 50),
        [PipelineStep.TuningComparison] = ("Comparing codec tuning", 1),
        [PipelineStep.LadderComparison] = ("Comparing ladders (BD-rate)", 1)
    };

    internal static readonly PipelineStep[] Order = Enum.GetValues<PipelineStep>();

    /// <summary>
    /// Each step's starting percentage, proportional to the default time before it — so the bar moves
    /// at roughly constant speed instead of racing through the cheap steps and parking on the grids.
    /// </summary>
    private static readonly Dictionary<PipelineStep, int> Percents = BuildPercents();

    public static int PercentFor(PipelineStep step) => Percents[step];

    public static string LabelFor(PipelineStep step) => Steps[step].Label;

    /// <summary>Maps progress inside a step (grid samples, encoded rungs) onto that step's share of the bar.</summary>
    public static int SubPercent(PipelineStep step, int done, int total) {
        var start = PercentFor(step);
        var end = NextPercent(step);
        if (total <= 0) {
            return start;
        }

        var percent = start + (int)Math.Round((end - start) * (double)Math.Clamp(done, 0, total) / total);
        return Math.Clamp(percent, start, end);
    }

    public static string SubLabel(PipelineStep step, int done, int total) => $"{LabelFor(step)} ({done}/{total})";

    public const string InterruptedLabel = "Interrupted by a server restart";
    private const string InterruptedDuring = InterruptedLabel + " during ";

    /// <summary>
    /// The label of a session a restart cut short. It names the step it was on, and
    /// <see cref="ParseLabel"/> still reads that step from it, so the timeline keeps the progress made.
    /// </summary>
    public static string Interrupted(string? step) =>
        string.IsNullOrWhiteSpace(step) || ParseLabel(step) == null ? InterruptedLabel : InterruptedDuring + step;

    private static readonly Regex SubProgress = new(@"^(?<label>.*) \((?<done>\d+)/(?<total>\d+)\)$", RegexOptions.Compiled);

    /// <summary>
    /// Reads a stored step label back into its step and sub-progress, so clients get a stable key
    /// without the session having to store one. Null for labels outside the pipeline ("Uploading file").
    /// </summary>
    public static (PipelineStep Step, int? Done, int? Total)? ParseLabel(string? label) {
        if (string.IsNullOrWhiteSpace(label)) {
            return null;
        }

        if (label.StartsWith(InterruptedDuring, StringComparison.Ordinal)) {
            label = label[InterruptedDuring.Length..];
        }

        int? done = null, total = null;
        var match = SubProgress.Match(label);
        if (match.Success) {
            label = match.Groups["label"].Value;
            done = int.Parse(match.Groups["done"].Value);
            total = int.Parse(match.Groups["total"].Value);
        }

        foreach (var (step, entry) in Steps) {
            if (entry.Label == label) {
                return (step, done, total);
            }
        }

        return null;
    }

    internal static bool IsGrid(PipelineStep step) => step is PipelineStep.EncodeGrid or PipelineStep.AnimationGrid;

    internal static double DefaultSeconds(PipelineStep step) => Steps[step].Seconds;

    internal static double DefaultCost(PipelineStep step) =>
        IsGrid(step) ? DefaultSeconds(step) * ExpectedGridSamples : DefaultSeconds(step);

    /// <summary>
    /// The earlier step doing the same work on another ladder, whose measured time predicts this
    /// one better than any prior can: the three ladders encode, package and score the same clip.
    /// </summary>
    internal static PipelineStep? AnalogOf(PipelineStep step) => step switch {
        PipelineStep.DynamicEncode => PipelineStep.StaticEncode,
        PipelineStep.DynamicPackage => PipelineStep.StaticPackage,
        PipelineStep.DynamicSiti => PipelineStep.StaticSiti,
        PipelineStep.DynamicVmaf => PipelineStep.StaticVmaf,
        PipelineStep.AnimationEncode => PipelineStep.DynamicEncode,
        PipelineStep.AnimationPackage => PipelineStep.DynamicPackage,
        PipelineStep.AnimationSiti => PipelineStep.DynamicSiti,
        PipelineStep.AnimationVmaf => PipelineStep.DynamicVmaf,
        PipelineStep.AnimationGrid => PipelineStep.EncodeGrid,
        _ => null
    };

    private static int NextPercent(PipelineStep step) {
        var index = Array.IndexOf(Order, step);
        return index + 1 < Order.Length ? Percents[Order[index + 1]] : 99;
    }

    private static Dictionary<PipelineStep, int> BuildPercents() {
        var total = Order.Sum(DefaultCost);
        var percents = new Dictionary<PipelineStep, int>();
        double before = 0;

        foreach (var step in Order) {
            percents[step] = 1 + (int)Math.Floor(98 * before / total);
            before += DefaultCost(step);
        }

        return percents;
    }
}

/// <summary>
/// Time remaining for one pipeline run, predicted per step in seconds and corrected by the run itself.
/// </summary>
/// <remarks>
/// <para>
/// The prior is the last completed run's measured stage timings, else <see cref="ProcessingEta"/>'s
/// defaults, scaled by the source's frames × pixels. Converting progress percent into time at a
/// fixed rate does not work here: step costs differ by orders of magnitude and depend on the machine,
/// so an estimate has to be anchored in measured timings.
/// </para>
/// <para>
/// In-run corrections, in order of preference: a step whose analog on an earlier ladder has
/// finished is predicted from that step's actual time, and one whose analog is the grid still
/// running from that grid's pace so far; a grid refits its per-sample time once it has a few
/// samples; everything else is scaled by how completed steps compared with their prior, weighted by
/// how much evidence there is.
/// </para>
/// </remarks>
public sealed class ProcessingEtaTracker {
    private const double MinRatio = 0.33;
    private const double MaxRatio = 3.0;

    /// <summary>Seconds of completed prediction at which the run's own pace gets half the weight.</summary>
    private const double CalibrationHalfWeightSeconds = 120;

    /// <summary>Pseudo-samples of the prior blended into a grid's running per-sample time.</summary>
    private const int GridShrinkSamples = 3;

    private readonly IReadOnlyDictionary<string, StageTiming>? _prior;
    private readonly Dictionary<PipelineStep, CompletedStep> _completed = [];
    private readonly Dictionary<PipelineStep, long> _measurementMs = [];
    private long _frames = ProcessingEta.ReferenceFrames;
    private long _pixels = ProcessingEta.ReferencePixels;
    private PipelineStep? _current;
    private DateTime _currentStartedUtc;
    private int? _unitsDone;
    private int? _unitsTotal;

    /// <summary>Time spent in the current step as of the estimate being computed.</summary>
    private double _elapsedInCurrent;

    private sealed record CompletedStep(double Seconds, int? Units);

    public ProcessingEtaTracker(IReadOnlyDictionary<string, StageTiming>? prior = null) {
        _prior = prior;
    }

    public void SetWorkload(long frames, long pixelsPerFrame) {
        if (frames > 0 && pixelsPerFrame > 0) {
            _frames = frames;
            _pixels = pixelsPerFrame;
        }
    }

    /// <summary>Starts a step, closing the previous one. Re-reporting the current step is a no-op.</summary>
    public void Begin(PipelineStep step, DateTime utcNow) {
        if (_current == step) {
            return;
        }

        Close(utcNow);
        _current = step;
        _currentStartedUtc = utcNow;
        _unitsDone = null;
        _unitsTotal = null;
    }

    /// <summary>Progress inside the current step — grid samples or encoded rungs.</summary>
    public void Progress(int done, int total) {
        _unitsDone = done;
        _unitsTotal = total;
    }

    public void Finish(DateTime utcNow) {
        Close(utcNow);
        _current = null;
    }

    /// <summary>
    /// Records time inside a step that served only the measurement, so the step's cost can leave it
    /// out. The step's wall time, and the estimate built on it, stay whole.
    /// </summary>
    public void AddMeasurementTime(PipelineStep step, long milliseconds) {
        if (milliseconds > 0) {
            _measurementMs[step] = _measurementMs.GetValueOrDefault(step) + milliseconds;
        }
    }

    public int? EstimateRemainingSeconds(DateTime utcNow) {
        if (_current is not { } current) {
            return null;
        }

        var ratio = CalibrationRatio();
        var elapsed = Math.Max(0, (utcNow - _currentStartedUtc).TotalSeconds);
        _elapsedInCurrent = elapsed;
        var remaining = RemainingInCurrent(current, elapsed, ratio);

        foreach (var step in ProcessingEta.Order) {
            if (step > current && !_completed.ContainsKey(step)) {
                remaining += Predict(step, units: null, ratio);
            }
        }

        return (int)Math.Clamp(Math.Ceiling(remaining), 0, 24 * 60 * 60);
    }

    /// <summary>Measured wall time of every finished step, to be stored as the next run's prior.</summary>
    public Dictionary<string, StageTiming> Timings() =>
        _completed.ToDictionary(
            pair => pair.Key.ToString(),
            pair => new StageTiming {
                DurationMs = (long)Math.Round(pair.Value.Seconds * 1000),
                Frames = (int)_frames,
                Pixels = _pixels,
                Count = pair.Value.Units,
                MeasurementMs = _measurementMs.TryGetValue(pair.Key, out var measurement) ? measurement : null
            });

    private void Close(DateTime utcNow) {
        if (_current is not { } step) {
            return;
        }

        _completed[step] = new CompletedStep(Math.Max(0, (utcNow - _currentStartedUtc).TotalSeconds), _unitsTotal);
    }

    private double RemainingInCurrent(PipelineStep step, double elapsed, double ratio) {
        if (RunningPerSample(elapsed, ratio) is { } perSample && _unitsTotal is { } total) {
            return Math.Max(0, total - _unitsDone!.Value) * perSample;
        }

        return Math.Max(0, Predict(step, _unitsTotal, ratio) - elapsed);
    }

    /// <summary>
    /// The current grid's time per sample so far, blended with its prediction while it has few
    /// samples. Null when the current step is not a grid or has not finished a sample yet.
    /// </summary>
    private double? RunningPerSample(double elapsed, double ratio) {
        if (_current is not { } step || !ProcessingEta.IsGrid(step) ||
            _unitsDone is not { } done || done <= 0 ||
            _unitsTotal is not { } total || total <= 0) {
            return null;
        }

        // A step is never its own analog, so this cannot come back here.
        var predictedPerSample = Predict(step, total, ratio) / total;
        return (elapsed + GridShrinkSamples * predictedPerSample) / (done + GridShrinkSamples);
    }

    private double Predict(PipelineStep step, int? units, double ratio) {
        var prior = PriorSeconds(step, units);

        for (var analog = ProcessingEta.AnalogOf(step); analog is { } candidate; analog = ProcessingEta.AnalogOf(candidate)) {
            if (_completed.TryGetValue(candidate, out var finished)) {
                var analogPrior = PriorSeconds(candidate, finished.Units);
                return analogPrior > 0 ? finished.Seconds * prior / analogPrior : prior * ratio;
            }

            // The animation grid runs the same samples as the grid still in progress, so that
            // grid's pace so far predicts it far better than a default does.
            if (candidate == _current && RunningPerSample(_elapsedInCurrent, ratio) is { } perSample) {
                var analogPrior = PriorSeconds(candidate, _unitsTotal);
                return analogPrior > 0 ? perSample * _unitsTotal!.Value * prior / analogPrior : prior * ratio;
            }
        }

        return prior * ratio;
    }


    /// <summary>Actual over prior across finished steps, shrunk towards 1 while there is little evidence.</summary>
    private double CalibrationRatio() {
        double actual = 0;
        double predicted = 0;

        foreach (var (step, finished) in _completed) {
            var prior = PriorSeconds(step, finished.Units);
            if (prior < 1) {
                continue;
            }

            actual += finished.Seconds;
            predicted += prior;
        }

        if (predicted <= 0) {
            return 1;
        }

        var weight = predicted / (predicted + CalibrationHalfWeightSeconds);
        return Math.Clamp(1 + (actual / predicted - 1) * weight, MinRatio, MaxRatio);
    }

    private double PriorSeconds(PipelineStep step, int? units) {
        var perSample = ProcessingEta.IsGrid(step);

        if (_prior != null &&
            _prior.TryGetValue(step.ToString(), out var timing) &&
            timing.DurationMs > 0) {
            var seconds = timing.DurationMs / 1000.0 * Scale(timing.Frames, timing.Pixels);
            return perSample && timing.Count is > 0
                ? seconds / timing.Count.Value * (units ?? timing.Count.Value)
                : seconds;
        }

        var defaults = ProcessingEta.DefaultSeconds(step) * Scale(null, null);
        return perSample ? defaults * (units ?? ProcessingEta.ExpectedGridSamples) : defaults;
    }

    /// <summary>This run's frames × pixels over the prior's. Every heavy step is linear in both.</summary>
    private double Scale(int? frames, long? pixels) {
        var priorWork = (double)(frames ?? ProcessingEta.ReferenceFrames) * (pixels ?? ProcessingEta.ReferencePixels);
        return priorWork > 0 ? (double)_frames * _pixels / priorWork : 1;
    }
}
