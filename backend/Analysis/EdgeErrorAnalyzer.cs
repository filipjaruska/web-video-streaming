using System.Globalization;
using static WebWVideoStreamingAPI.Analysis.MediaFormatting;

namespace WebWVideoStreamingAPI.Analysis;

/// <summary>
/// The error on the reference's outlines. The root mean square luma difference between the
/// distorted video and the reference, taken only over the pixels on and next to the reference's
/// edges.
/// </summary>
/// <remarks>
/// <para>
/// Outlines are where line art breaks first when bits run short, and they are a few percent of the
/// picture, so a score averaged over every pixel barely sees them. This one looks nowhere else.
/// </para>
/// <para>
/// The mask is the reference's Canny edges, found after each frame's contrast is stretched to the
/// full range, set to 0 or 255, then widened by one pixel so an outline that scaling moved by half
/// a pixel still lands in it. Without the stretch a fixed edge threshold misses dark outlines on
/// dark fills. Measured on a night scene, the edges covered 0.2 % of the picture without it and
/// 4.1 % with it. With the widening the mask covers 4 to 14 % of the picture on animation.
/// <c>edgedetect</c> draws its lines in shades of grey, which is why the mask is made binary
/// before it is used to select pixels.
/// </para>
/// <para>
/// Both the error and the mask's share are read from <c>psnr</c>'s per-frame mean squared error,
/// against the masked reference and against black. It costs a fraction of <c>signalstats</c>, and
/// the whole pass about one and a half VMAF passes, most of it in <c>edgedetect</c>.
/// </para>
/// <para>
/// The difference is taken on the luma as it is, in 8-bit code values. A dark scene's outlines
/// have less contrast to lose, so values are compared within one video, not across videos. Frames
/// whose mask covers less than <see cref="MinMaskShare"/> of the picture, such as fades and flat
/// frames, are left out. Both inputs go through the same timeline chain as VMAF.
/// </para>
/// </remarks>
public static class EdgeErrorAnalyzer {
    /// <summary>The smallest share of the picture a frame's mask must cover for the frame to count.</summary>
    internal const double MinMaskShare = 0.001;

    // Relative, like the VMAF log, because an absolute Windows path breaks filter option parsing.
    private const string ErrorFile = "edge-error.txt";
    private const string MaskFile = "edge-mask.txt";

    public static async Task<EdgeErrorSummary?> AnalyzeAsync(
        Media media,
        string referencePath,
        string distortedPath,
        int referenceWidth,
        int referenceHeight,
        CancellationToken cancellationToken = default) {
        var logger = media.Logger(typeof(EdgeErrorAnalyzer));
        var tempDir = NewTempDir("edge-error");

        try {
            var frameRate = await TryGetFrameRateAsync(media, referencePath, cancellationToken);
            var run = await media.Run.RunAsync(
                "ffmpeg",
                Arguments(distortedPath, referencePath, referenceWidth, referenceHeight, frameRate),
                workingDirectory: tempDir,
                timeout: TimeSpan.FromMinutes(60),
                cancellationToken: cancellationToken);

            var errorPath = Path.Combine(tempDir, ErrorFile);
            var maskPath = Path.Combine(tempDir, MaskFile);
            if (!run.Success || !File.Exists(errorPath) || !File.Exists(maskPath)) {
                logger.LogWarning("Edge error failed for {Distorted}: {Error}", distortedPath, run.ErrorMessage ?? run.StdErr);
                return null;
            }

            return Summarize(
                ReadValues(await File.ReadAllTextAsync(errorPath, cancellationToken)),
                ReadValues(await File.ReadAllTextAsync(maskPath, cancellationToken)));
        } catch (Exception ex) when (ex is not OperationCanceledException) {
            logger.LogWarning(ex, "Edge error threw for {Distorted}", distortedPath);
            return null;
        } finally {
            TryDeleteDirectory(tempDir, logger);
        }
    }

    /// <summary>
    /// One ffmpeg pass. The distorted input is upscaled to the reference's resolution as for VMAF.
    /// Both inputs are masked, and psnr's mean squared error between them goes to one file. The
    /// mask against black goes to the other, which is 255² times its share of the picture.
    /// </summary>
    internal static string Arguments(
        string distortedPath,
        string referencePath,
        int referenceWidth,
        int referenceHeight,
        string? frameRate) {
        var sync = VmafAnalyzer.Timeline(frameRate);
        var filter =
            $"[0:v]scale={referenceWidth}:{referenceHeight}:flags=bicubic,{sync},format=gray[dist];" +
            $"[1:v]{sync},format=gray,split=2[edges][ref];" +
            "[edges]normalize=smoothing=0:independence=0,format=gray,edgedetect=low=0.1:high=0.3," +
            "lut=y='if(gt(val,0),255,0)',dilation,split=3[mask1][mask2][mask3];" +
            "[dist][mask1]blend=all_mode=multiply[distedges];" +
            "[ref][mask2]blend=all_mode=multiply[refedges];" +
            $"[distedges][refedges]psnr,metadata=print:key=lavfi.psnr.mse.y:file={ErrorFile}[out];" +
            "[mask3]split=2[mask][blank];[blank]lut=y=0[black];" +
            $"[mask][black]psnr,metadata=print:key=lavfi.psnr.mse.y:file={MaskFile},nullsink";

        return
            $@"-hide_banner -y -i ""{distortedPath}"" -i ""{referencePath}"" " +
            $@"-filter_complex ""{filter}"" -map ""[out]"" -f null -";
    }

    /// <summary>The per-frame values from a metadata log, in frame order.</summary>
    internal static List<double> ReadValues(string log) {
        const string key = "lavfi.psnr.mse.y=";
        var values = new List<double>();

        foreach (var line in log.Split('\n')) {
            var index = line.IndexOf(key, StringComparison.Ordinal);
            if (index >= 0 &&
                double.TryParse(line[(index + key.Length)..].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var value)) {
                values.Add(value);
            }
        }

        return values;
    }

    /// <summary>
    /// A frame's masked mean squared error divided by its mask's share is the mean squared error per
    /// edge pixel, and its root is the frame's value. Pooled as the mean and the 95th percentile
    /// over the frames that count. Held frames are on screen longest and have no motion to hide
    /// damage, so the percentile is closer to what a viewer notices. Null when no frame counts.
    /// </summary>
    internal static EdgeErrorSummary? Summarize(IReadOnlyList<double> errorMse, IReadOnlyList<double> maskMse) {
        var frames = Math.Min(errorMse.Count, maskMse.Count);
        var perFrame = new List<double>(frames);
        double shareSum = 0;

        for (var i = 0; i < frames; i++) {
            var share = maskMse[i] / (255.0 * 255.0);
            shareSum += share;
            if (share >= MinMaskShare) {
                perFrame.Add(Math.Sqrt(errorMse[i] / share));
            }
        }

        if (perFrame.Count == 0) {
            return null;
        }

        perFrame.Sort();
        return new EdgeErrorSummary {
            Mean = perFrame.Average(),
            P95 = perFrame[(int)Math.Ceiling(0.95 * perFrame.Count) - 1],
            MaskShare = shareSum / frames,
            Frames = perFrame.Count
        };
    }
}
