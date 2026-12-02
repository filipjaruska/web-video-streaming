using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace WebWVideoStreamingAPI.Api.Database;

public static class DatabaseEndpoints {
    public static void Map(IEndpointRouteBuilder app) {
        app.MapGroup("api/database").WithTags("Database")
            .MapGet("export", ExportAsync)
            .RequireActionPassword()
            .Produces(StatusCodes.Status200OK);
    }

    /// <summary>
    /// Downloads a snapshot of the whole SQLite database.
    /// </summary>
    /// <remarks>
    /// The live file is never served or touched directly. EF runs SQLite in WAL mode, so recent
    /// commits may still sit in <c>-wal</c> rather than the main file, and copying <c>app.db</c> alone
    /// would hand out a stale or torn database. Instead SQLite's online backup API copies every page
    /// through a read-only connection into a temporary file — readers never block writers in WAL
    /// mode, so a running pipeline keeps writing — and that copy is streamed and deleted on close.
    /// </remarks>
    private static async Task<IResult> ExportAsync(
        AppDbContext db,
        ILoggerFactory loggers,
        HttpResponse response,
        CancellationToken cancellationToken) {
        var logger = loggers.CreateLogger(typeof(DatabaseEndpoints));
        var source = new SqliteConnectionStringBuilder(db.Database.GetConnectionString()) {
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        };
        var snapshotPath = Path.Combine(Path.GetTempPath(), $"db-export-{Guid.NewGuid():N}.db");
        var destination = new SqliteConnectionStringBuilder {
            DataSource = snapshotPath,
            Pooling = false
        };

        try {
            await Task.Run(() => {
                using var sourceConnection = new SqliteConnection(source.ToString());
                using var destinationConnection = new SqliteConnection(destination.ToString());
                sourceConnection.Open();
                destinationConnection.Open();
                sourceConnection.BackupDatabase(destinationConnection);
            }, cancellationToken);
        } catch (Exception ex) {
            File.Delete(snapshotPath);
            logger.LogError(ex, "Failed to snapshot the database");
            return Results.Json(new { message = "Failed to export the database" }, statusCode: StatusCodes.Status500InternalServerError);
        }

        var snapshot = new FileStream(
            snapshotPath,
            FileMode.Open,
            FileAccess.Read,
            FileShare.None,
            bufferSize: 81920,
            FileOptions.DeleteOnClose | FileOptions.Asynchronous);

        logger.LogInformation("Exporting database snapshot ({Bytes} bytes)", snapshot.Length);
        response.Headers.CacheControl = "no-store";
        return Results.File(snapshot, "application/vnd.sqlite3", $"app-{DateTime.UtcNow:yyyyMMdd-HHmmss}Z.db");
    }
}
