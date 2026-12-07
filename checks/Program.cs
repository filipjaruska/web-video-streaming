// Record-and-compare checks for the backend refactor: same inputs, same outputs as before.
// Nothing here asserts what the right answer is. Each case prints what the code computes today and
// the run fails when that text changes.
//
//   dotnet run --project checks -- freeze <apiUrl>   copy every video's analysis document from a
//                                                    running backend into data/inputs/ (once)
//   dotnet run --project checks                      compare every case with data/snapshots/
//   dotnet run --project checks -- --update          accept the current output as the new snapshot
//   dotnet run --project checks -- normalize <log> <storageRoot>
//                                                    mask paths and ids in a PROCESS_LOG command log;
//                                                    checks/run-commands.ps1 drives the whole run
//   dotnet run --project checks -- documents <db>    dump every stored analysis document with ids and
//                                                    timestamps masked, sorted, to <db>.docs
//
// `vp run checks` is the same as the second line. Everything under checks/data/ is measurement data
// and stays out of git. The inputs are frozen on purpose: re-recording the API goldens must never
// move what these checks compute from.

using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using WebWVideoStreamingAPI.Analysis;
using WebWVideoStreamingAPI.Core;
using WebWVideoStreamingAPI.Data;

var data = Path.Combine(RepoRoot(), "checks", "data");
var inputs = Path.Combine(data, "inputs");
var snapshots = Path.Combine(data, "snapshots");

var dump = new JsonSerializerOptions(AnalysisSchema.Json) {
    WriteIndented = true,
    NumberHandling = JsonNumberHandling.AllowNamedFloatingPointLiterals
};

if (args is ["freeze", var apiUrl]) {
    return await Freeze(apiUrl.TrimEnd('/'));
}

if (args is ["normalize", var logPath, var storageRoot]) {
    return Normalize(logPath, storageRoot);
}

if (args is ["documents", var dbPath]) {
    return Documents(dbPath);
}

var update = args.Contains("--update");
var videos = LoadVideos();
if (videos.Count == 0) {
    Console.Error.WriteLine($"No inputs in {inputs}. Run `freeze <apiUrl>` against a backend first.");
    return 2;
}

Directory.CreateDirectory(snapshots);
int passed = 0, changed = 0, recorded = 0;
foreach (var (name, run) in Cases()) {
    var text = run();
    var path = Path.Combine(snapshots, name + ".txt");
    var actual = Path.Combine(snapshots, name + ".actual.txt");

    if (!File.Exists(path) || update) {
        var same = File.Exists(path) && File.ReadAllText(path) == text;
        File.WriteAllText(path, text);
        File.Delete(actual);
        if (!same) {
            recorded++;
            Console.WriteLine($"RECORDED {name}");
        } else {
            passed++;
        }
        continue;
    }

    if (File.ReadAllText(path) == text) {
        File.Delete(actual);
        passed++;
    } else {
        File.WriteAllText(actual, text);
        changed++;
        Console.WriteLine($"CHANGED  {name}  (diff {name}.txt {name}.actual.txt)");
    }
}

Console.WriteLine($"{passed} same, {changed} changed, {recorded} recorded — {snapshots}");
return changed == 0 ? 0 : 1;

// ---- Cases ---------------------------------------------------------------------------------

IEnumerable<(string Name, Func<string> Run)> Cases() {
    yield return ("rules.default", () => Dump(LadderRules.Default));
    var vmafRequest = new VmafRequest {
        ReferencePath = "ref.mp4",
        DistortedPath = "dist.mp4",
        ReferenceWidth = 1920,
        ReferenceHeight = 1080
    };
    yield return ("vmaf.arguments.normalized", () =>
        VmafAnalyzer.Arguments(vmafRequest, VmafAnalyzer.DefaultModels, "24000/1001", true, "vmaf.json", 8) + "\n");
    yield return ("vmaf.arguments.plain", () =>
        VmafAnalyzer.Arguments(vmafRequest, VmafAnalyzer.DefaultModels, null, true, "vmaf.json", 8) + "\n");
    yield return ("vmaf.arguments.primaryOnly", () =>
        VmafAnalyzer.Arguments(vmafRequest, [VmafAnalyzer.DefaultModels[0]], "24", false, "vmaf.json", 4) + "\n");
    yield return ("vmaf.parse", () => {
        using var log = JsonDocument.Parse(VmafLogSample);
        return Dump(VmafAnalyzer.ParseLog(log.RootElement, VmafAnalyzer.DefaultModels));
    }
    );
    yield return ("vmaf.parse.features", () => {
        using var log = JsonDocument.Parse(VmafLogWithFeatures);
        return Dump(VmafAnalyzer.ParseLog(log.RootElement, VmafAnalyzer.DefaultModels).Summary);
    }
    );
    yield return ("edge.arguments", () =>
        EdgeErrorAnalyzer.Arguments("dist.mp4", "ref.mp4", 1920, 1080, "24000/1001") + "\n");
    // Four frames with masks of 3 %, 4 %, 0.05 % and 2 % and edge errors of 12, 12.75 and 12 code
    // values. The third frame's mask is under the minimum share and must be left out.
    yield return ("edge.summarize", () => Dump(EdgeErrorAnalyzer.Summarize(
        EdgeErrorAnalyzer.ReadValues(
            "frame:0    pts:0       pts_time:0\nlavfi.psnr.mse.y=4.320000\n" +
            "frame:1    pts:1       pts_time:0.0417\nlavfi.psnr.mse.y=6.502500\n" +
            "frame:2    pts:2       pts_time:0.0834\nlavfi.psnr.mse.y=0.010000\n" +
            "frame:3    pts:3       pts_time:0.125\nlavfi.psnr.mse.y=2.880000\n"),
        EdgeErrorAnalyzer.ReadValues(
            "lavfi.psnr.mse.y=1950.750000\nlavfi.psnr.mse.y=2601.000000\nlavfi.psnr.mse.y=32.512500\nlavfi.psnr.mse.y=1300.500000\n"))));
    // Forced keyframes on synthetic 13 s, 24 fps packet lists, with 6 s segments.
    const double frame = 1 / 24.0;
    var times = Enumerable.Range(0, 13 * 24).Select(i => i * frame).ToList();
    var gap = times.Where((_, i) => i is not (144 or 145)).ToList();
    foreach (var (caseName, second) in new (string, List<VideoPacket>?)[] {
                 ("aligned", Packets(times, times[0], times[144], times[288])),
                 ("missingBoundary", Packets(times, times[0], times[288])),
                 ("shifted", Packets(gap, times[0], times[146], times[288])),
                 ("unreadable", null)
             }) {
        yield return ($"integrity.forcedKeyframes.{caseName}", () => {
            var document = new PackagingIntegrityDocument {
                Rungs = [new PackagingIntegrityRung { Label = "720p" }, new PackagingIntegrityRung { Label = "360p" }]
            };
            PackagingIntegrity.CheckForcedKeyframes(document, [
                PackagingIntegrity.ForcedKeyframes("720p", Packets(times, times[0], times[144], times[288]), 6, frame),
                PackagingIntegrity.ForcedKeyframes("360p", second, 6, frame)
            ], frame);
            return Dump(document);
        }
        );
    }

    // Ten frames over two 2 s segments at 2.5 fps. The second segment holds a frame scored 0, which
    // libvmaf's form of the harmonic mean keeps finite.
    yield return ("hints.segmentVmaf", () => Dump(LadderHints.SegmentVmaf(
        [90, 92, 94, 96, 98, 80, 0, 85, 90, 95], [2.0, 2.0])));

    // The grid's resolutions with 648p added, and 720p named again, which must not be added twice.
    yield return ("grid.variants.extra", () =>
        Dump(EncodeGrid.GridVariants(LadderRules.Default with { ExtraGridHeights = [648, 720] })));

    yield return ("args.keyframes", () => Transcoder.KeyframeArgs(6) + "\n" + Transcoder.KeyframeArgs(2) + "\n");

    var profiles = new (string Name, TranscodeProfile Profile, string? RungTune)[] {
        ("default", TranscodeProfile.Default, null),
        ("profileTune", WithProfile(tune: "animation", decimate: false), null),
        ("rungTune", TranscodeProfile.Default, "animation"),
        ("decimate", WithProfile(tune: null, decimate: true), null)
    };
    foreach (var (profileName, profile, rungTune) in profiles) {
        yield return ($"args.rendition.{profileName}", () => string.Join("\n", profile.Variants.Select(variant =>
            Transcoder.RenditionArguments("in.mp4", rungTune == null ? variant : variant with { Tune = rungTune }, profile))) + "\n");
    }

    foreach (var (recipeName, recipe) in new[] {
                 ("default", EncodeRecipe.Default),
                 ("animation", EncodeRecipe.Animation),
                 ("x264Params", EncodeRecipe.Default with { X264Params = "bframes=5:ref=6:deblock=1,1" })
             }) {
        yield return ($"args.crf.{recipeName}", () =>
            Transcoder.CrfArguments("in.mp4", "out.mp4", "1280:720", 24, recipe) + "\n");
    }

    foreach (var (id, series, source) in videos) {
        var grid = series.EncodeGrid ?? [];
        var animation = series.EncodeGridAnimation ?? [];
        var pooled = LadderDerivation.Pool(animation, grid, LadderDerivationOptions.Animation.CambiPenaltyWeight);

        // Dynamic runs with the limit off; prod's animation pass takes LadderDerivation:CambiLimit = TopRung.
        yield return ($"{id}.plan.dynamic", () => Dump(LadderDerivation.Plan(grid, cambiLimit: CambiLimitMode.Off)));
        foreach (var weight in LadderDerivation.SensitivityWeights) {
            yield return ($"{id}.plan.animation.w{weight.ToString(CultureInfo.InvariantCulture)}", () => Dump(
                LadderDerivation.Plan(LadderDerivation.Pool(animation, grid, weight), cambiLimit: CambiLimitMode.TopRung)));
        }

        yield return ($"{id}.sensitivity", () => Dump(LadderDerivation.Sensitivity(pooled, CambiLimitMode.TopRung)));

        // Both derived ladders with the top rung raised toward decision quality 95.
        var targeted = LadderRules.Default with { TopRungTarget = 95 };
        yield return ($"{id}.plan.dynamic.target95", () => Dump(LadderDerivation.Plan(grid, cambiLimit: CambiLimitMode.Off, rules: targeted)));
        yield return ($"{id}.plan.animation.target95", () => Dump(LadderDerivation.Plan(pooled, cambiLimit: CambiLimitMode.TopRung, rules: targeted)));

        yield return ($"{id}.nextTargets.dynamic", () => Dump(EncodeGrid.NextTargets(
            grid, LadderDerivation.Plan(grid), TranscodeProfile.Default.Variants)));
        yield return ($"{id}.nextTargets.animation", () => Dump(EncodeGrid.NextTargets(
            pooled, LadderDerivation.Plan(pooled, cambiLimit: CambiLimitMode.TopRung), TranscodeProfile.Default.Variants)));

        yield return ($"{id}.tuning", () => Dump(TuningComparison.Build(grid, animation, EncodeRecipe.Animation)));

        // The ablation's comparison on the stored default and tuned samples of its subset.
        yield return ($"{id}.ablation.compare", () => {
            var document = TuneAblation.Resume(null);
            var topRung = series.AnimationLadder?.Variants.Where(variant => variant.Fallback != true).MaxBy(variant => variant.BitrateBps);
            document.TopRungHeight = topRung?.Resolution is { } resolution ? MediaFormatting.ParseResolution(resolution)?.Height : null;
            document.TopRungBitrateBps = topRung?.BitrateBps;
            foreach (var (key, points) in new[] { (TuneAblation.DefaultKey, grid), (TuneAblation.TuneKey, animation) }) {
                document.Recipes.Single(recipe => recipe.Key == key).Points = points
                    .Where(point => point.Setting == null && TuneAblation.Heights.Contains(point.Height) && TuneAblation.Crfs.Contains(point.Crf))
                    .ToList();
            }

            return Dump(new { document.TopRungHeight, document.TopRungBitrateBps, Results = TuneAblation.Compare(document, LadderRules.Default.QualityFloor) });
        }
        );

        if (series.LadderComparison is { } comparison) {
            yield return ($"{id}.ladderComparison", () => Dump(comparison.Ladders
                .Select(entry => LadderComparison.BuildEntry(KindOf(entry.LadderKind), comparison.StaticPoints, entry.Points))
                .ToList()));
        }

        if (source.Siti is { } siti) {
            yield return ($"{id}.duplicateFrameShare", () => Dump(SitiAnalyzer.DuplicateFrameShare(siti)));
        }

        // The static ladder's hints from its stored packaging check and per-frame scores. The segment
        // files are not frozen with the inputs, so the byte fields stay empty here.
        if (series.PackagingIntegrity is { } integrity) {
            yield return ($"{id}.hints.static", () => Dump(LadderHints.Build(
                Guid.Empty, 6, integrity, series.VmafByFormat?.Hls ?? series.VmafByFormat?.Dash,
                new Dictionary<string, LadderHints.RungFiles>(), audioAvgBps: null)));
        }
    }

    yield return ("reproduction", Reproduction);
}

// ---- Reproduction --------------------------------------------------------------------------

// Recomputes what the pipeline stored from the stored grids and compares the two. The app claims
// the ladders follow from the measured grids; a DIFF on untouched code means the code has drifted
// from the measured data. The report is a snapshot like any other: it does not fail by itself, but a
// refactor that moves a line from MATCH to DIFF (or the reverse) shows up as a change.
string Reproduction() {
    var lines = new List<string>();

    foreach (var (id, series, source) in videos) {
        var grid = series.EncodeGrid ?? [];
        var animation = series.EncodeGridAnimation ?? [];
        var pooled = LadderDerivation.Pool(animation, grid, LadderDerivationOptions.Animation.CambiPenaltyWeight);

        void Compare(string item, object? computed, object? stored) {
            var difference = FirstDifference(
                JsonSerializer.SerializeToNode(computed, dump),
                JsonSerializer.SerializeToNode(stored, dump),
                "$");
            lines.Add(difference == null ? $"MATCH  {id} {item}" : $"DIFF   {id} {item}  at {difference}");
        }

        // The weight-0 entry of a sweep over the dynamic grid is the dynamic ladder itself.
        var dynamic = LadderDerivation.Sensitivity(grid, CambiLimitMode.Off).Single(entry => entry.Weight == 0);
        Compare("derivedLadder.lambda", dynamic.Lambda, series.DerivedLadder?.Lambda);
        Compare("derivedLadder.variants", dynamic.Variants, series.DerivedLadder?.Variants.Where(variant => variant.Fallback != true));

        var sweep = LadderDerivation.Sensitivity(pooled, CambiLimitMode.TopRung);
        var chosen = sweep.Single(entry => entry.Weight == LadderDerivationOptions.Animation.CambiPenaltyWeight);
        Compare("animationLadder.lambda", chosen.Lambda, series.AnimationLadder?.Lambda);
        Compare("animationLadder.variants", chosen.Variants, series.AnimationLadder?.Variants.Where(variant => variant.Fallback != true));
        Compare("animationLadderSensitivity", sweep, series.AnimationLadderSensitivity);

        Compare("tuningComparison", TuningComparison.Build(grid, animation, EncodeRecipe.Animation), series.TuningComparison);

        foreach (var entry in series.LadderComparison?.Ladders ?? []) {
            Compare(
                $"ladderComparison.{entry.LadderKind}",
                LadderComparison.BuildEntry(KindOf(entry.LadderKind), series.LadderComparison!.StaticPoints, entry.Points),
                entry);
        }

        if (source.Siti is { } siti) {
            Compare("duplicateFrameShare", SitiAnalyzer.DuplicateFrameShare(siti), source.DuplicateFrameShare);
        }
    }

    var differ = lines.Count(line => line.StartsWith("DIFF", StringComparison.Ordinal));
    Console.WriteLine($"reproduction: {lines.Count - differ} match, {differ} differ (snapshots/reproduction.txt)");
    return string.Join("\n", lines) + "\n";
}

static string? FirstDifference(JsonNode? computed, JsonNode? stored, string path) {
    if (JsonNode.DeepEquals(computed, stored)) {
        return null;
    }

    if (computed is JsonObject a && stored is JsonObject b) {
        foreach (var key in a.Select(pair => pair.Key).Union(b.Select(pair => pair.Key))) {
            if (FirstDifference(a[key], b[key], $"{path}.{key}") is { } found) {
                return found;
            }
        }
    }

    if (computed is JsonArray left && stored is JsonArray right) {
        if (left.Count != right.Count) {
            return $"{path}: {left.Count} items, stored {right.Count}";
        }

        for (var i = 0; i < left.Count; i++) {
            if (FirstDifference(left[i], right[i], $"{path}[{i}]") is { } found) {
                return found;
            }
        }
    }

    return $"{path}: computed {Short(computed)}, stored {Short(stored)}";

    static string Short(JsonNode? node) {
        var text = node?.ToJsonString() ?? "absent";
        return text.Length <= 120 ? text : text[..117] + "...";
    }
}

// ---- Inputs --------------------------------------------------------------------------------

async Task<int> Freeze(string apiUrl) {
    using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(5) };
    using var catalogue = JsonDocument.Parse(await http.GetStringAsync($"{apiUrl}/api/videos"));
    var routeIds = catalogue.RootElement.GetProperty("videos").EnumerateArray()
        .Select(video => video.GetProperty("routeId").GetString()!)
        .ToList();

    foreach (var routeId in routeIds) {
        var dir = Path.Combine(inputs, routeId);
        Directory.CreateDirectory(dir);
        var body = await http.GetStringAsync($"{apiUrl}/api/videos/{routeId}/analysis");
        await File.WriteAllTextAsync(Path.Combine(dir, "analysis.json"), body);
        Console.WriteLine($"froze {routeId} ({body.Length:N0} chars)");
    }

    return routeIds.Count > 0 ? 0 : 1;
}

List<(string Id, AnalysisSeriesDocument Series, AnalysisSeriesDocument Source)> LoadVideos() {
    if (!Directory.Exists(inputs)) {
        return [];
    }

    return Directory.GetDirectories(inputs)
        .Order(StringComparer.Ordinal)
        .Select(dir => (Id: Path.GetFileName(dir), File: Path.Combine(dir, "analysis.json")))
        .Where(item => File.Exists(item.File))
        .Select(item => {
            var response = JsonSerializer.Deserialize<VideoAnalysisResponse>(File.ReadAllText(item.File), AnalysisSchema.Json)!;
            // The grids, ladders and comparisons are stored on the static packaging run, SI/TI on the source.
            var packaged = response.Targets.Single(target => target is { Kind: "transcode", LadderKind: "static" });
            var source = response.Targets.Single(target => target.Kind == "source");
            return (item.Id, packaged.Series, source.Series);
        })
        .ToList();
}

// ---- Command log ---------------------------------------------------------------------------

// Masks what legitimately differs between two runs over the same upload — where the media lives,
// generated ids, the temp folder — so the rest can be compared as text. Writes <log>.norm.
int Normalize(string logPath, string storageRoot) {
    var text = File.ReadAllText(logPath);

    foreach (var (path, placeholder) in new[] {
                 (Path.GetFullPath(storageRoot), "<media>"),
                 (Path.GetFullPath(Path.GetTempPath()), "<temp>")
             }) {
        var trimmed = path.TrimEnd('\\', '/');
        var forward = trimmed.Replace('\\', '/');
        // Longest form first: the lavfi-escaped one (movie= and VMAF filter arguments) contains the others' tail.
        foreach (var form in new[] { forward.Replace(":", "\\:"), trimmed, forward }) {
            text = text.Replace(form, placeholder, StringComparison.OrdinalIgnoreCase);
        }
    }

    text = Regex.Replace(text, @"<media>([\\/])[A-Za-z0-9_-]{11}(?=[\\/""'])", "<media>$1<route>");
    text = Regex.Replace(text, @"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", "<guid>");
    text = Regex.Replace(text, @"(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])", "<guid>");

    File.WriteAllText(logPath + ".norm", text);
    Console.WriteLine($"{text.Count(c => c == '\n')} commands -> {logPath}.norm");
    return 0;
}

// ---- Stored documents --------------------------------------------------------------------

// What the pipeline stored, in a form two runs over the same upload can be compared in: every
// analysis row's tree and series pretty-printed, ids and timestamps masked, keys that measure the
// run rather than the media masked, rows sorted because their ids differ. Writes <db>.docs.
int Documents(string dbPath) {
    using var connection = new SqliteConnection(new SqliteConnectionStringBuilder {
        DataSource = Path.GetFullPath(dbPath),
        Mode = SqliteOpenMode.ReadOnly
    }.ToString());
    connection.Open();
    using var command = connection.CreateCommand();
    command.CommandText = "SELECT Owner, TreeJson, SeriesJson FROM AnalysisReports";
    using var reader = command.ExecuteReader();

    var blocks = new List<string>();
    while (reader.Read()) {
        var owner = reader.GetString(0);
        var tree = Pretty(reader.GetString(1));
        var series = reader.IsDBNull(2) ? "null" : Pretty(reader.GetString(2));
        blocks.Add($"==== {owner}\n{tree}\n---- series\n{series}\n");
    }

    blocks.Sort(StringComparer.Ordinal);
    var text = string.Concat(blocks);
    File.WriteAllText(dbPath + ".docs", text);
    Console.WriteLine($"{blocks.Count} documents -> {dbPath}.docs");
    return 0;

    string Pretty(string json) {
        var node = JsonNode.Parse(json);
        Mask(node);
        var pretty = node?.ToJsonString(new JsonSerializerOptions {
            WriteIndented = true,
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
        }) ?? "null";
        pretty = Regex.Replace(pretty, @"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", "<guid>");
        pretty = Regex.Replace(pretty, @"(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])", "<guid>");
        pretty = Regex.Replace(pretty, @"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?", "<time>");
        return pretty;
    }

    void Mask(JsonNode? node) {
        switch (node) {
            case JsonObject obj:
                if (obj["id"] is JsonValue id && id.TryGetValue<string>(out var nodeId) &&
                    obj.ContainsKey("value") && MaskedNodes.IsMatch(nodeId)) {
                    obj["value"] = "<masked>";
                }

                foreach (var key in obj.Select(pair => pair.Key).ToList()) {
                    if (MaskedKeys.Contains(key)) {
                        obj[key] = "<masked>";
                    } else {
                        Mask(obj[key]);
                    }
                }
                break;
            case JsonArray array:
                foreach (var item in array) {
                    Mask(item);
                }
                break;
        }
    }
}

// ---- Helpers -------------------------------------------------------------------------------

string Dump(object? value) => JsonSerializer.Serialize(value, dump) + "\n";

static TranscodeProfile WithProfile(string? tune, bool decimate) => new() {
    Name = "checks",
    Variants = TranscodeProfile.Default.Variants,
    Tune = tune,
    Decimate = decimate
};

static List<VideoPacket> Packets(List<double> times, params double[] keyframes) =>
    times.Select(time => new VideoPacket(time, 1 / 24.0, 1000, keyframes.Contains(time))).ToList();

static LadderKind KindOf(string token) => token switch {
    "dynamic" => LadderKind.Dynamic,
    "animation" => LadderKind.AnimationTuned,
    _ => throw new InvalidOperationException($"Unknown ladder kind '{token}'")
};

static string RepoRoot() {
    for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir != null; dir = dir.Parent) {
        if (File.Exists(Path.Combine(dir.FullName, "web-video-streaming.sln"))) {
            return dir.FullName;
        }
    }

    throw new InvalidOperationException("Run from inside the repository: web-video-streaming.sln not found above the build output.");
}

// What differs between two runs of unchanged code over the same upload, found by comparing two such
// runs (doc1, doc2). Wall-clock timings, obviously. And everything measured on the packaged
// renditions: their two-pass, bitrate-targeted x264 encodes are not bit-reproducible — the same
// command twice gives a different bitstream — so their hashes, byte-derived rates, VMAF and SI/TI,
// and the ladder comparison built from those, move a little from run to run. The encode grid (CRF,
// single pass) is reproducible, so its VMAF, the derived ladders and the tuning comparison stay
// compared, as do the integrity checks' outcomes: packet counts, segment tables, keyframes, problems.
partial class Program {
    // Shaped like libvmaf 3's JSON log: per-frame metrics under each model's name and CAMBI's, a frame
    // without metrics (skipped), pooled metrics per model and for CAMBI.
    const string VmafLogSample = """
        {
          "frames": [
            { "frameNum": 0, "metrics": { "vmaf": 91.5, "neg": 89.25, "cambi": 1.5 } },
            { "frameNum": 1, "metrics": { "vmaf": 88.0, "neg": 86.5, "cambi": 2.25 } },
            { "frameNum": 2 },
            { "frameNum": 3, "metrics": { "vmaf": 95.0, "neg": 93.0, "cambi": 0.75 } }
          ],
          "pooled_metrics": {
            "vmaf": { "min": 88.0, "max": 95.0, "mean": 91.5, "harmonic_mean": 91.36 },
            "neg": { "min": 86.5, "max": 93.0, "mean": 89.58, "harmonic_mean": 89.45 },
            "cambi": { "min": 0.75, "max": 2.25, "mean": 1.5 }
          }
        }
        """;

    // The pooled part of a real libvmaf 3 log, features included. The NEG model's _egl_1 copies must
    // not land in the features, which are the plain ones.
    const string VmafLogWithFeatures = """
        {
          "frames": [ { "frameNum": 0, "metrics": { "vmaf": 80.0, "neg": 78.0 } } ],
          "pooled_metrics": {
            "integer_motion2": { "min": 0.0, "max": 4.1, "mean": 2.05 },
            "integer_adm2": { "min": 0.83, "max": 0.85, "mean": 0.84 },
            "integer_adm2_egl_1": { "min": 0.8, "max": 0.82, "mean": 0.81 },
            "integer_adm_scale0": { "mean": 0.71 },
            "integer_adm_scale0_egl_1": { "mean": 0.69 },
            "integer_adm_scale1": { "mean": 0.77 },
            "integer_adm_scale2": { "mean": 0.86 },
            "integer_adm_scale3": { "mean": 0.92 },
            "integer_vif_scale0": { "mean": 0.31 },
            "integer_vif_scale1": { "mean": 0.55 },
            "integer_vif_scale2": { "mean": 0.66 },
            "integer_vif_scale3": { "mean": 0.74 },
            "vmaf": { "min": 80.0, "max": 80.0, "mean": 80.0, "harmonic_mean": 80.0 },
            "neg": { "min": 78.0, "max": 78.0, "mean": 78.0, "harmonic_mean": 78.0 }
          }
        }
        """;

    static readonly HashSet<string> MaskedKeys = [
        "elapsedMs", "stageTimings",
        "sitiByFormat", "vmafByFormat", "ladderComparison",
        "renditionSha256", "hlsSha256", "dashSha256",
        "averageBps", "peakSegmentBps", "hlsBandwidthBps", "hlsAverageBandwidthBps", "dashBandwidthBps"
    ];

    // Tree leaves showing the same run-dependent values; matched on the node id.
    static readonly Regex MaskedNodes = new(
        @"^(general\.complete_name|ladderComparison\..*|(hls|dash)\.(siti|vmaf)\..*|" +
        @"(hls|dash)\.\d+p\.(bitrate|peak_bitrate|declared_\w+)|(hls|dash)\.integrity\.\d+p\.(bandwidth|bitstream))$");
}
