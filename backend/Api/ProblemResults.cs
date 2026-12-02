namespace WebWVideoStreamingAPI.Api;

/// <summary>Answers MVC's <c>[ApiController]</c> gave a body of its own, kept for the minimal endpoints.</summary>
internal static class ProblemResults {
    /// <summary>
    /// 404 with a problem-details body (type, title, status, trace id), which is what a bare
    /// <c>NotFound()</c> answered under <c>[ApiController]</c>.
    /// </summary>
    public static IResult NotFound() => Results.Problem(statusCode: StatusCodes.Status404NotFound);
}
