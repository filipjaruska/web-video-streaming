namespace WebWVideoStreamingAPI.Core;

/// <summary>
/// The stateless tools every media step uses: the process runner, the media root and logging. One
/// instance for the process, so the modules that take it hold no state of their own.
/// </summary>
public sealed record Media(ProcessRunner Run, MediaPaths Paths, ILoggerFactory Log) {
    /// <summary>
    /// A logger under the module's full type name — the category <c>ILogger&lt;T&gt;</c> gave the
    /// class the module used to be, so existing log filters keep matching.
    /// </summary>
    public ILogger Logger(Type module) => Log.CreateLogger(module);
}

/// <summary>
/// Everything a processing job or a request may touch: the media tools, the database and the
/// analysis store. One instance per DI scope — it holds the scope's <see cref="AppDbContext"/>, so it
/// must never be kept beyond that scope.
/// </summary>
public sealed record Job(Media Media, AppDbContext Db, Analysis.AnalysisStore Store) {
    /// <inheritdoc cref="Core.Media.Logger"/>
    public ILogger Logger(Type module) => Media.Logger(module);
}
