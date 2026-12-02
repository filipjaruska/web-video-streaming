using System.Security.Cryptography;
using System.Text;

namespace WebWVideoStreamingAPI.Api;

/// <summary>
/// Marks an endpoint as needing the site password, sent as <c>X-Action-Password</c>, when
/// <c>ACTION_PASSWORD</c> is set — the same variable the frontend prompts against. Unset (local
/// development), every request passes. <see cref="ActionPassword.UseActionPassword"/> does the check.
/// </summary>
/// <remarks>
/// Put on every endpoint that changes data or hands out the database. Reads and streaming stay
/// open: CORS does not protect an API from anything that is not a browser, so this is what keeps
/// a direct <c>curl -X DELETE</c> out.
/// </remarks>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Class)]
public sealed class RequireActionPasswordAttribute : Attribute {
    public const string HeaderName = "X-Action-Password";
    public const string ConfigKey = "ACTION_PASSWORD";
}

public static class ActionPassword {
    /// <summary>Requires the site password on this endpoint, or on every endpoint of a group.</summary>
    public static TBuilder RequireActionPassword<TBuilder>(this TBuilder builder) where TBuilder : IEndpointConventionBuilder =>
        builder.WithMetadata(new RequireActionPasswordAttribute());

    /// <summary>
    /// Answers 401 for a request to a marked endpoint without the right password. A middleware
    /// rather than an endpoint filter: it runs once routing has picked the endpoint but before any
    /// parameter is bound, so a refused upload is never read.
    /// </summary>
    public static IApplicationBuilder UseActionPassword(this IApplicationBuilder app) =>
        app.Use(async (context, next) => {
            if (context.GetEndpoint()?.Metadata.GetMetadata<RequireActionPasswordAttribute>() == null || IsAllowed(context)) {
                await next(context);
                return;
            }

            await Results.Json(new { message = "Password required" }, statusCode: StatusCodes.Status401Unauthorized)
                .ExecuteAsync(context);
        });

    private static bool IsAllowed(HttpContext context) {
        var expected = context.RequestServices.GetRequiredService<IConfiguration>()[RequireActionPasswordAttribute.ConfigKey]?.Trim();
        if (string.IsNullOrEmpty(expected)) {
            return true;
        }

        return Matches(expected, context.Request.Headers[RequireActionPasswordAttribute.HeaderName].ToString());
    }

    /// <summary>Constant-time comparison, so response timing says nothing about the password.</summary>
    private static bool Matches(string expected, string provided) {
        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        var providedBytes = Encoding.UTF8.GetBytes(provided);
        return expectedBytes.Length == providedBytes.Length
            && CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes);
    }
}
