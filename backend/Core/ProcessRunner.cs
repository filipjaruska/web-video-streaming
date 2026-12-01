using System.Diagnostics;

namespace WebWVideoStreamingAPI.Core;

public sealed class ProcessResult {
    public bool Success { get; set; }
    public int ExitCode { get; set; }
    public string StdOut { get; set; } = string.Empty;
    public string StdErr { get; set; } = string.Empty;
    public string? ErrorMessage { get; set; }
}

/// <summary>
/// The only place this app starts a child process. Both ffmpeg and ffprobe go through here —
/// pass the executable name as the first argument.
/// </summary>
public sealed class ProcessRunner {
    /// <summary>
    /// When set, every command line is appended to this file before it runs. Since every external
    /// effect of the pipeline goes through here, two runs over the same upload are the same run
    /// exactly when their logs agree — which is how checks/ verifies that a refactor changed nothing.
    /// </summary>
    private static readonly string? CommandLogPath = Environment.GetEnvironmentVariable("PROCESS_LOG") is { Length: > 0 } path
        ? Path.GetFullPath(path)
        : null;

    private static readonly SemaphoreSlim CommandLogLock = new(1, 1);

    private readonly ILogger<ProcessRunner> _logger;

    public ProcessRunner(ILogger<ProcessRunner> logger) {
        _logger = logger;
    }

    public async Task EnsureAvailableAsync(string executable, CancellationToken cancellationToken = default) {
        try {
            var result = await RunAsync(executable, "-version", timeout: TimeSpan.FromSeconds(10), cancellationToken: cancellationToken);
            if (!result.Success) {
                throw new InvalidOperationException($"{executable} is not available");
            }
        } catch (Exception ex) when (ex is not InvalidOperationException) {
            throw new InvalidOperationException($"{executable} not found or not working: {ex.Message}", ex);
        }
    }

    public async Task<ProcessResult> RunAsync(
        string executable,
        string arguments,
        string? workingDirectory = null,
        TimeSpan? timeout = null,
        CancellationToken cancellationToken = default) {
        if (CommandLogPath != null) {
            await CommandLogLock.WaitAsync(cancellationToken);
            try {
                await File.AppendAllTextAsync(CommandLogPath, $"{executable} {arguments}\n", cancellationToken);
            } finally {
                CommandLogLock.Release();
            }
        }

        var result = new ProcessResult();

        var processInfo = new ProcessStartInfo {
            FileName = executable,
            Arguments = arguments,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };

        if (!string.IsNullOrEmpty(workingDirectory)) {
            processInfo.WorkingDirectory = workingDirectory;
        }

        _logger.LogInformation("Starting {Executable}: {Executable} {Args}", executable, executable, arguments);

        using var process = Process.Start(processInfo);
        if (process == null) {
            result.Success = false;
            result.ErrorMessage = $"Failed to start {executable} process";
            return result;
        }

        var outputTask = process.StandardOutput.ReadToEndAsync(cancellationToken);
        var errorTask = process.StandardError.ReadToEndAsync(cancellationToken);

        try {
            if (timeout.HasValue) {
                using var timeoutCts = new CancellationTokenSource(timeout.Value);
                using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCts.Token);

                try {
                    await process.WaitForExitAsync(linkedCts.Token);
                } catch (OperationCanceledException) when (timeoutCts.IsCancellationRequested && !cancellationToken.IsCancellationRequested) {
                    process.Kill(true);
                    await process.WaitForExitAsync(CancellationToken.None);
                    throw new TimeoutException($"{executable} timed out after {timeout.Value.TotalMinutes:0.##} minutes");
                }
            } else {
                await process.WaitForExitAsync(cancellationToken);
            }
        } catch (OperationCanceledException) {
            if (!process.HasExited) {
                process.Kill(true);
                await process.WaitForExitAsync(CancellationToken.None);
            }

            throw;
        }

        result.StdOut = await outputTask;
        result.StdErr = await errorTask;
        result.ExitCode = process.ExitCode;
        result.Success = process.ExitCode == 0;

        if (!result.Success) {
            result.ErrorMessage = $"{executable} failed (exit code {process.ExitCode}): {result.StdErr}";
            _logger.LogError("{Executable} error (exit code {ExitCode}): {Error}", executable, process.ExitCode, result.StdErr);
        } else {
            _logger.LogInformation("{Executable} completed successfully", executable);
        }

        return result;
    }
}

public static class LavfiPath {
    /// <summary>Escape a file path for use inside a lavfi `movie=` filter argument.</summary>
    public static string EscapeForMovieFilter(string path) {
        var normalized = Path.GetFullPath(path).Replace('\\', '/');
        return normalized
            .Replace("\\", "\\\\")
            .Replace("'", "'\\''")
            .Replace(":", "\\:");
    }
}
