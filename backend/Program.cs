using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.EntityFrameworkCore;
using WebWVideoStreamingAPI.Analysis;
using WebWVideoStreamingAPI.Api.Streaming;

var builder = WebApplication.CreateBuilder(args);

builder.WebHost.ConfigureKestrel(options => {
    options.ListenAnyIP(int.Parse(Environment.GetEnvironmentVariable("PORT") ?? "5000"));
});

// —— Storage & database locations ——————————————————————————————————————————

var defaultAppData = Path.Combine(builder.Environment.ContentRootPath, "App_Data");
Directory.CreateDirectory(defaultAppData);

var storageRoot = Environment.GetEnvironmentVariable("VIDEO_STORAGE_ROOT")
    ?? builder.Configuration.GetSection(StorageOptions.SectionName)["RootPath"];
if (string.IsNullOrWhiteSpace(storageRoot)) {
    storageRoot = Path.Combine(defaultAppData, "media");
}

storageRoot = Path.GetFullPath(storageRoot);
Directory.CreateDirectory(storageRoot);

builder.Services.Configure<StorageOptions>(options => options.RootPath = storageRoot);
builder.Services.Configure<UploadOptions>(builder.Configuration.GetSection(UploadOptions.SectionName));
builder.Services.Configure<LadderDerivationSettings>(builder.Configuration.GetSection(LadderDerivationSettings.SectionName));

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connectionString)) {
    connectionString = $"Data Source={Path.Combine(defaultAppData, "app.db")}";
}

EnsureSqliteDirectory(connectionString);
// Every save reports what it changed, so the frontend's caches expire exactly when the data does.
builder.Services.AddHttpClient();
builder.Services.AddSingleton<FrontendCacheNotifier>();
builder.Services.AddHostedService(services => services.GetRequiredService<FrontendCacheNotifier>());
builder.Services.AddSingleton<FrontendCacheInterceptor>();
builder.Services.AddDbContext<AppDbContext>((services, options) => options
    .UseSqlite(connectionString)
    .AddInterceptors(services.GetRequiredService<FrontendCacheInterceptor>()));

// —— Services ——————————————————————————————————————————————————————————————

// Stateless wrappers around ffmpeg/ffprobe and the media root — safe to share.
builder.Services.AddSingleton<ProcessRunner>();
builder.Services.AddSingleton<MediaPaths>();
// The two together, handed to the static media modules.
builder.Services.AddSingleton<Media>();
builder.Services.AddSingleton<MediaProbe>();
builder.Services.AddSingleton<Transcoder>();
builder.Services.AddSingleton<SitiAnalyzer>();
builder.Services.AddSingleton<VmafAnalyzer>();
builder.Services.AddSingleton<ProcessingQueue>();
builder.Services.AddHostedService<ProcessingWorker>();
builder.Services.AddSingleton<NetworkLinks>();

// Everything below touches AppDbContext, so it follows the request/job scope.
builder.Services.AddScoped<AnalysisStore>();
// What a job or request may touch, for the static modules that read or write the database.
builder.Services.AddScoped<Job>();
builder.Services.AddScoped<UploadSessionService>();
builder.Services.AddScoped<VideoCatalogService>();
builder.Services.AddScoped<SubtitleExtractor>();
builder.Services.AddScoped<TranscodeAnalysisCollector>();
builder.Services.AddScoped<EncodeGrid>();
builder.Services.AddScoped<LadderDerivation>();
builder.Services.AddScoped<LadderComparison>();
builder.Services.AddScoped<TuningComparison>();
builder.Services.AddScoped<PlaybackBenchmarkStore>();
builder.Services.AddScoped<ProcessingPipeline>();

builder.Services.Configure<FormOptions>(options =>
    options.MultipartBodyLengthLimit = UploadOptions.MaxBytes);
builder.Services.Configure<KestrelServerOptions>(options =>
    options.Limits.MaxRequestBodySize = UploadOptions.MaxBytes);

var allowedOrigins = builder.Configuration.GetSection("AllowedOrigins").Get<string[]>()
    ?? ["http://localhost:3000"];

builder.Services.AddCors(options => {
    options.AddPolicy("AllowReactApp", policy => policy
        .WithOrigins(allowedOrigins)
        .AllowAnyHeader()
        .AllowAnyMethod()
        .WithExposedHeaders(HttpRangeController.VideoCodecHeader, "Content-Disposition"));
});

// JSON compresses well (the analysis document is over a megabyte). Media is not compressed: see
// the pipeline below.
builder.Services.AddResponseCompression(options => {
    options.EnableForHttps = true;
    options.Providers.Add<BrotliCompressionProvider>();
    options.Providers.Add<GzipCompressionProvider>();
});

// Railway's deploy healthcheck: traffic moves to a new instance only once it can reach its database.
builder.Services.AddHealthChecks().AddDbContextCheck<AppDbContext>();

builder.Services.AddControllers();
builder.Services.AddOpenApi();
builder.Services.AddSwaggerGen();

// —— Pipeline ——————————————————————————————————————————————————————————————

var app = builder.Build();

app.MapOpenApi();
app.UseSwagger();
app.UseSwaggerUI(options => {
    options.SwaggerEndpoint("/swagger/v1/swagger.json", "Video Streaming API v1");
    options.RoutePrefix = "swagger";
});

app.UseCors("AllowReactApp");
// Never on the streaming routes: their bytes are what the playback benchmark measures, through the
// network shaping below, and must stay exactly as packaged.
app.UseWhen(
    context => !IsStreamingPath(context.Request.Path),
    branch => branch.UseResponseCompression());
// After CORS, so a shaped response still carries its CORS headers; before the controllers it shapes.
app.UseMiddleware<NetworkShapingMiddleware>();
app.UseStaticFiles();

if (app.Environment.IsProduction()) {
    app.UseForwardedHeaders(new ForwardedHeadersOptions { ForwardedHeaders = ForwardedHeaders.All });
}

app.UseAuthorization();
app.MapControllers();
app.MapHealthChecks("/health");

using (var scope = app.Services.CreateScope()) {
    DatabaseBootstrapper.EnsureSchema(
        scope.ServiceProvider.GetRequiredService<AppDbContext>(),
        app.Logger);
}

app.Logger.LogInformation("Video storage root: {StorageRoot}", storageRoot);

app.Run();

static bool IsStreamingPath(PathString path) =>
    path.StartsWithSegments("/api/hls") ||
    path.StartsWithSegments("/api/dash") ||
    path.StartsWithSegments("/api/httprange");

static void EnsureSqliteDirectory(string connectionString) {
    const string prefix = "Data Source=";
    var start = connectionString.IndexOf(prefix, StringComparison.OrdinalIgnoreCase);
    if (start < 0) {
        return;
    }

    var pathPart = connectionString[(start + prefix.Length)..].Trim();
    var semicolon = pathPart.IndexOf(';');
    if (semicolon >= 0) {
        pathPart = pathPart[..semicolon];
    }

    pathPart = pathPart.Trim('"');
    if (string.IsNullOrWhiteSpace(pathPart) || pathPart.Equals(":memory:", StringComparison.OrdinalIgnoreCase)) {
        return;
    }

    var directory = Path.GetDirectoryName(Path.GetFullPath(pathPart));
    if (!string.IsNullOrWhiteSpace(directory)) {
        Directory.CreateDirectory(directory);
    }
}
