using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Json;

namespace WebWVideoStreamingAPI.Api;

/// <summary>
/// Gives a JSON response an ETag (a hash of its body) and <c>Cache-Control: no-cache</c>, and
/// answers <c>304 Not Modified</c> when the request already holds that version.
/// </summary>
/// <remarks>
/// For the documents pages poll while a video is processing — megabytes each — so a poll between
/// pipeline steps transfers headers only. The body is serialized once here and sent as is; nothing
/// is cached on the server, so a changed document is never answered with an old tag.
/// </remarks>
public static class ConditionalJson {
    public static RouteHandlerBuilder WithConditionalJson(this RouteHandlerBuilder builder) =>
        builder.AddEndpointFilter(async (context, next) => {
            var result = await next(context);
            if (result is not IValueHttpResult { Value: { } value } ||
                result is IStatusCodeHttpResult { StatusCode: not (null or StatusCodes.Status200OK) }) {
                return result;
            }

            var http = context.HttpContext;
            var options = http.RequestServices.GetRequiredService<IOptions<JsonOptions>>().Value.SerializerOptions;
            var body = JsonSerializer.SerializeToUtf8Bytes(value, value.GetType(), options);
            var etag = $"\"{Convert.ToBase64String(SHA256.HashData(body)[..16]).TrimEnd('=')}\"";

            http.Response.Headers.ETag = etag;
            http.Response.Headers.CacheControl = "no-cache";

            var ifNoneMatch = http.Request.Headers.IfNoneMatch;
            return ifNoneMatch.Any(header => header != null && header.Split(',').Any(tag => tag.Trim() == etag))
                ? Results.StatusCode(StatusCodes.Status304NotModified)
                : Results.Bytes(body, "application/json; charset=utf-8");
        });
}
