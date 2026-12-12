using System.Text.Json;
using static WebWVideoStreamingAPI.Analysis.MediaFormatting;

namespace WebWVideoStreamingAPI.Analysis;

public sealed class VmafRequest {
    public required string ReferencePath { get; init; }
    public required string DistortedPath { get; init; }
    public int ReferenceWidth { get; init; }
    public int ReferenceHeight { get; init; }
    public int? DistortedWidth { get; init; }
    public int? DistortedHeight { get; init; }
    public long? BitrateBps { get; init; }
    public long? TargetBitrateBps { get; init; }

    /// <summary>How reference and distorted frames are paired up. See <see cref="VmafFrameAlignment"/>.</summary>
    public VmafFrameAlignment FrameAlignment { get; init; } = VmafFrameAlignment.NormalizeToReference;

    /// <summary>
    /// Models to score, first one primary. libvmaf evaluates every model in a single pass, so a
    /// second model is essentially free — only the fusion regression runs twice, not the feature
    /// extraction. Null falls back to <see cref="VmafAnalyzer.DefaultModels"/>.
    /// </summary>
    public IReadOnlyList<VmafModel>? Models { get; init; }
}

/// <summary>A libvmaf built-in model and the key its scores appear under in the JSON log.</summary>
public sealed record VmafModel(string Version, string Name);

/// <summary>How the two inputs are put on a common timeline before libvmaf pairs their frames.</summary>
public enum VmafFrameAlignment {
    /// <summary>
    /// Resample both inputs to the reference's frame rate and renumber timestamps by frame index.
    /// </summary>
    /// <remarks>
    /// libvmaf's framesync pairs frames by timestamp rather than by order, so a variable-frame-rate
    /// reference scored against a constant-rate encode compares mismatched frames. Animation hits
    /// this constantly: content shot "on twos" has its duplicate frames dropped by the container,
    /// which is exactly what makes a source VFR. This is the correct default for every comparison,
    /// including one where the distorted side deliberately dropped duplicate frames to save bits —
    /// there, restoring a common timeline is what makes the saving measurable rather than fatal.
    /// </remarks>
    NormalizeToReference,

    /// <summary>
    /// Leave each input's own timestamps in place. Only meaningful when both sides are already known
    /// to share one timeline, and it will silently mis-pair frames when they do not.
    /// </summary>
    PreserveTimestamps
}

public sealed class VmafResult {
    public bool Success { get; init; }
    public string? ErrorMessage { get; init; }
    public VmafSeriesData? Series { get; init; }
}

/// <summary>Full-reference VMAF via ffmpeg libvmaf. Soft-fails when libvmaf is unavailable.</summary>
public static class VmafAnalyzer {
    /// <summary>
    /// The classic model plus NEG. NEG ("no enhancement gain") refuses to reward sharpening and
    /// contrast enhancement that raise the score without restoring source detail, so it is the
    /// more conservative of the two; scoring both lets the two be compared at no extra cost.
    /// The primary model is named <c>vmaf</c> so its scores land under the key libvmaf uses when
    /// no model is named at all.
    /// </summary>
    public static readonly IReadOnlyList<VmafModel> DefaultModels = [
        new("vmaf_v0.6.1", PrimaryModelName),
        new("vmaf_v0.6.1neg", NegModelName)
    ];

    public const string PrimaryModelName = "vmaf";
    public const string NegModelName = "neg";

    public static async Task<VmafResult> AnalyzeAsync(Media media, VmafRequest request, CancellationToken cancellationToken = default) {
        var logger = media.Logger(typeof(VmafAnalyzer));

        if (!File.Exists(request.ReferencePath)) {
            return Fail($"Reference file not found: {request.ReferencePath}");
        }

        if (!File.Exists(request.DistortedPath)) {
            return Fail($"Distorted file not found: {request.DistortedPath}");
        }

        if (request.ReferenceWidth <= 0 || request.ReferenceHeight <= 0) {
            return Fail("Reference resolution is required for VMAF scaling");
        }

        var tempDir = NewTempDir("vmaf");
        // Relative — absolute Windows paths (C:\...) break libvmaf's option parsing.
        const string logName = "vmaf.json";
        var logPath = Path.Combine(tempDir, logName);

        try {
            await media.Run.EnsureAvailableAsync("ffmpeg", cancellationToken);

            var models = request.Models is { Count: > 0 } ? request.Models : DefaultModels;

            var frameRate = request.FrameAlignment == VmafFrameAlignment.NormalizeToReference
                ? await TryGetFrameRateAsync(media, request.ReferencePath, cancellationToken)
                : null;

            if (frameRate == null && request.FrameAlignment == VmafFrameAlignment.NormalizeToReference) {
                logger.LogWarning(
                    "No frame rate readable from {Reference}; VMAF frames may not align",
                    request.ReferencePath);
            }

            var withCambi = true;
            var run = await RunAsync(media, request, models, frameRate, withCambi, tempDir, logName, cancellationToken);

            // Multi-model syntax and the CAMBI feature both need libvmaf 2.x, and the model option
            // survives some fiddly filter-option escaping. Rather than guess at the build, fall back
            // to the primary model with no extra feature and keep going with a usable score — NEG
            // and CAMBI are bonuses, not dependencies.
            if (!run.Success && (models.Count > 1 || withCambi)) {
                logger.LogWarning(
                    "Extended VMAF run failed, retrying with {Model} alone: {Error}",
                    models[0].Version,
                    DescribeFailure(run.ErrorMessage ?? run.StdErr));

                TryDeleteFile(logPath);
                models = [models[0]];
                withCambi = false;
                run = await RunAsync(media, request, models, frameRate, withCambi, tempDir, logName, cancellationToken);
            }

            if (!run.Success) {
                var message = DescribeFailure(run.ErrorMessage ?? run.StdErr);
                logger.LogWarning(
                    "VMAF failed for distorted={Distorted} ref={Reference}: {Error}",
                    request.DistortedPath,
                    request.ReferencePath,
                    message);
                return Fail(message);
            }

            if (!File.Exists(logPath)) {
                return Fail("libvmaf did not write a JSON log (is ffmpeg built with --enable-libvmaf?)");
            }

            var series = ReadLog(logPath, models);
            if (series.Scores.Count == 0) {
                return Fail("No VMAF frame scores found in libvmaf JSON log");
            }

            series.Summary.Model = models[0].Version;
            series.Summary.Width = request.DistortedWidth;
            series.Summary.Height = request.DistortedHeight;
            series.Summary.BitrateBps = request.BitrateBps;
            series.Summary.TargetBitrateBps = request.TargetBitrateBps;

            return new VmafResult { Success = true, Series = series };
        } catch (Exception ex) {
            logger.LogWarning(ex, "VMAF analysis threw for {Distorted}", request.DistortedPath);
            return Fail(ex.Message);
        } finally {
            TryDeleteDirectory(tempDir, logger);
        }
    }

    private static async Task<ProcessResult> RunAsync(
        Media media,
        VmafRequest request,
        IReadOnlyList<VmafModel> models,
        string? frameRate,
        bool withCambi,
        string tempDir,
        string logName,
        CancellationToken cancellationToken) {
        var threads = Math.Clamp(Environment.ProcessorCount, 1, 8);

        return await media.Run.RunAsync(
            "ffmpeg",
            Arguments(request, models, frameRate, withCambi, logName, threads),
            workingDirectory: tempDir,
            timeout: TimeSpan.FromMinutes(60),
            cancellationToken: cancellationToken);
    }

    private static VmafSeriesData ReadLog(string logPath, IReadOnlyList<VmafModel> models) {
        using var stream = File.OpenRead(logPath);
        using var doc = JsonDocument.Parse(stream);
        return ParseLog(doc.RootElement, models);
    }

    // ---- Pure: arguments and log parsing, no process and no file -----------------------------

    /// <summary>
    /// The ffmpeg arguments for one libvmaf run: distorted first (main), reference second, both
    /// scaled to the reference's resolution. libvmaf writes its JSON log to <paramref name="logName"/>,
    /// relative to the working directory the caller runs ffmpeg in.
    /// </summary>
    internal static string Arguments(
        VmafRequest request,
        IReadOnlyList<VmafModel> models,
        string? frameRate,
        bool withCambi,
        string logName,
        int threads) {
        // Zero each input's start offset, force both onto one constant frame rate, then renumber
        // timestamps from the frame index. All three steps are load-bearing, and skipping any of
        // them fails the same brutally quiet way: most frames score correctly while a large
        // fraction score ~0, dragging the mean down and the harmonic mean to nearly nothing.
        //
        // The frame rate handles a variable-rate source — which anime shot "on twos" typically is,
        // because duplicate frames get dropped — being matched against a constant-rate encode.
        // The leading PTS-STARTPTS handles a subtler case: containers routinely carry a small
        // non-zero video start time (an edit list, a seek offset), and an encode of that source
        // gets its own, different one. Since `fps` grids from its first input timestamp, two
        // different origins put the two streams a fraction of a frame out of phase — enough to
        // gut the score on fast motion. Measured on a clip whose source started at 0.021 s and
        // whose encode started at 0.041 s: 75.05 mean / 5.55 harmonic / 17 dead frames without it,
        // 94.44 / 94.41 / none with it.
        var sync = Timeline(frameRate);

        // Distorted first (main), reference second — both upscaled to reference resolution.
        var filter =
            $"[0:v]scale={request.ReferenceWidth}:{request.ReferenceHeight}:flags=bicubic,{sync}[dist];" +
            $"[1:v]scale={request.ReferenceWidth}:{request.ReferenceHeight}:flags=bicubic,{sync}[ref];" +
            $"[dist][ref]libvmaf=model={FormatModelOption(models)}{(withCambi ? ":feature=name=cambi" : "")}:" +
            $"log_fmt=json:log_path={logName}:n_threads={threads}";

        return
            $@"-hide_banner -y -i ""{request.DistortedPath}"" -i ""{request.ReferencePath}"" " +
            $@"-lavfi ""{filter}"" -f null -";
    }

    /// <summary>
    /// The filter chain that puts an input on the common timeline, used on both inputs of every
    /// full-reference comparison. See the comment in <see cref="Arguments"/> for why each step is there.
    /// </summary>
    internal static string Timeline(string? frameRate) => frameRate != null
        ? $"setpts=PTS-STARTPTS,fps={frameRate},settb=AVTB,setpts=N/FRAME_RATE/TB"
        : "settb=AVTB,setpts=PTS-STARTPTS";

    /// <summary>
    /// Builds libvmaf's <c>model</c> value: models separated by <c>|</c>, key/value pairs within a
    /// model by <c>:</c>. The colon also separates filter options, so it has to be escaped, and the
    /// whole value is single-quoted to keep the filtergraph parser out of it.
    /// </summary>
    private static string FormatModelOption(IReadOnlyList<VmafModel> models) =>
        "'" + string.Join("|", models.Select(model => $@"version={model.Version}\:name={model.Name}")) + "'";

    internal static VmafSeriesData ParseLog(JsonElement root, IReadOnlyList<VmafModel> models) {
        var series = new VmafSeriesData();
        var primary = models[0].Name;

        if (root.TryGetProperty("frames", out var frames)) {
            // Times are kept only when every frame has one. A frame number is not a time, and the
            // client spreads untimed frames over the video's duration instead.
            var times = new List<double>();
            var timed = true;
            foreach (var frame in frames.EnumerateArray()) {
                if (!TryGetFrameScore(frame, primary, out var score)) {
                    continue;
                }

                series.Scores.Add(score);
                if (ResolveFrameTime(frame) is { } time) {
                    times.Add(time);
                } else {
                    timed = false;
                }
            }

            series.TimeSec = timed && times.Count > 0 ? times : null;
        }

        if (root.TryGetProperty("pooled_metrics", out var pooled)) {
            foreach (var model in models) {
                if (!pooled.TryGetProperty(model.Name, out var metrics)) {
                    continue;
                }

                var summary = model.Name == primary ? series.Summary : new VmafSummary();
                ApplyPooledMetrics(metrics, summary);
                summary.Model = model.Version;

                series.SummaryByModel ??= [];
                series.SummaryByModel[model.Name] = summary;
            }

            // CAMBI is a feature, not a model, so it pools once regardless of how many models ran.
            if (pooled.TryGetProperty("cambi", out var cambi)) {
                if (cambi.TryGetProperty("mean", out var cambiMean) && TryReadDouble(cambiMean, out var cambiValue)) {
                    series.Summary.Cambi = cambiValue;
                }

                if (cambi.TryGetProperty("max", out var cambiMax) && TryReadDouble(cambiMax, out var cambiMaxValue)) {
                    series.Summary.CambiMax = cambiMaxValue;
                }
            }

            series.Summary.Features = ReadFeatures(pooled);
        }

        FillMissingSummary(series);
        return series;
    }

    private static bool TryGetFrameScore(JsonElement frame, string modelName, out double score) {
        score = 0;
        if (!frame.TryGetProperty("metrics", out var metrics)) {
            return false;
        }

        return (metrics.TryGetProperty(modelName, out var value) ||
                metrics.TryGetProperty("vmaf", out value)) &&
               TryReadDouble(value, out score);
    }

    /// <summary>Prefers an explicit timestamp, then the frame number, then the running index.</summary>
    /// <summary>The frame's presentation time in seconds, when libvmaf wrote one.</summary>
    private static double? ResolveFrameTime(JsonElement frame) {
        foreach (var name in (ReadOnlySpan<string>)["pts", "ptsTime", "time"]) {
            if (frame.TryGetProperty(name, out var element) && TryReadDouble(element, out var timeSec)) {
                return timeSec;
            }
        }

        return null;
    }

    private static void ApplyPooledMetrics(JsonElement vmaf, VmafSummary summary) {
        if (vmaf.TryGetProperty("mean", out var mean) && TryReadDouble(mean, out var meanValue)) {
            summary.Mean = meanValue;
        }

        // libvmaf has used both spellings across versions.
        if ((vmaf.TryGetProperty("harmonic_mean", out var harmonic) ||
             vmaf.TryGetProperty("harmonicMean", out harmonic)) &&
            TryReadDouble(harmonic, out var harmonicValue)) {
            summary.HarmonicMean = harmonicValue;
        }

        if (vmaf.TryGetProperty("min", out var min) && TryReadDouble(min, out var minValue)) {
            summary.Min = minValue;
        }

        if (vmaf.TryGetProperty("max", out var max) && TryReadDouble(max, out var maxValue)) {
            summary.Max = maxValue;
        }
    }

    /// <summary>
    /// The pooled means of the features under the keys libvmaf 3 logs them as. The NEG model logs
    /// its own copies with an <c>_egl_1</c> suffix, which are left out. Null when none is present.
    /// </summary>
    private static VmafFeatures? ReadFeatures(JsonElement pooled) {
        var found = false;
        var features = new VmafFeatures {
            Adm2 = Mean("integer_adm2"),
            AdmScale0 = Mean("integer_adm_scale0"),
            AdmScale1 = Mean("integer_adm_scale1"),
            AdmScale2 = Mean("integer_adm_scale2"),
            AdmScale3 = Mean("integer_adm_scale3"),
            VifScale0 = Mean("integer_vif_scale0"),
            VifScale1 = Mean("integer_vif_scale1"),
            VifScale2 = Mean("integer_vif_scale2"),
            VifScale3 = Mean("integer_vif_scale3"),
            Motion2 = Mean("integer_motion2")
        };
        return found ? features : null;

        double? Mean(string key) {
            if (pooled.TryGetProperty(key, out var feature) &&
                feature.TryGetProperty("mean", out var mean) &&
                TryReadDouble(mean, out var value)) {
                found = true;
                return value;
            }

            return null;
        }
    }

    /// <summary>Computes any summary field libvmaf's pooled metrics did not supply.</summary>
    private static void FillMissingSummary(VmafSeriesData series) {
        if (series.Scores.Count == 0) {
            return;
        }

        if (series.Summary.Mean == 0) {
            series.Summary.Mean = series.Scores.Average();
        }

        if (series.Summary.HarmonicMean == 0) {
            series.Summary.HarmonicMean = HarmonicMean(series.Scores);
        }

        if (series.Summary.Min == 0) {
            series.Summary.Min = series.Scores.Min();
        }

        if (series.Summary.Max == 0) {
            series.Summary.Max = series.Scores.Max();
        }
    }

    private static double HarmonicMean(IReadOnlyList<double> values) {
        double sum = 0;
        var count = 0;

        foreach (var value in values) {
            if (value <= 0) {
                continue;
            }

            sum += 1.0 / value;
            count++;
        }

        return count == 0 ? 0 : count / sum;
    }

    /// <summary>Turns ffmpeg's stderr into something worth showing in the analysis tree.</summary>
    private static string DescribeFailure(string? raw) {
        if (string.IsNullOrWhiteSpace(raw)) {
            return "ffmpeg libvmaf failed";
        }

        if (raw.Contains("No such filter: 'libvmaf'", StringComparison.OrdinalIgnoreCase) ||
            (raw.Contains("libvmaf", StringComparison.OrdinalIgnoreCase) &&
             raw.Contains("not found", StringComparison.OrdinalIgnoreCase))) {
            return "ffmpeg was built without libvmaf. Install an ffmpeg build with --enable-libvmaf (e.g. gyan/BtbN full builds on Windows).";
        }

        if (raw.Contains("Could not read model", StringComparison.OrdinalIgnoreCase) ||
            raw.Contains("problem during model initialization", StringComparison.OrdinalIgnoreCase)) {
            return "libvmaf rejected the requested model. This build may predate the built-in NEG model (libvmaf 2.x).";
        }

        if (raw.Contains("No option name near", StringComparison.OrdinalIgnoreCase) ||
            raw.Contains("Error parsing filterchain", StringComparison.OrdinalIgnoreCase)) {
            return "libvmaf filter graph failed to parse (often a Windows log_path issue, or the multi-model model= syntax).";
        }

        var useful = raw
            .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries)
            .Where(line =>
                line.Contains("error", StringComparison.OrdinalIgnoreCase) ||
                line.Contains("libvmaf", StringComparison.OrdinalIgnoreCase) ||
                line.Contains("Invalid", StringComparison.OrdinalIgnoreCase))
            .Take(3)
            .ToList();

        if (useful.Count > 0) {
            return string.Join(" | ", useful);
        }

        return raw.Length > 400 ? raw[..400] + "…" : raw;
    }

    private static VmafResult Fail(string message) =>
        new() { Success = false, ErrorMessage = message };
}
