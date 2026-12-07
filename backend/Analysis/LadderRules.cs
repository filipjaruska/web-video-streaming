namespace WebWVideoStreamingAPI.Analysis;

/// <summary>
/// The design parameters every derived ladder is built under, bound from the configuration section
/// <c>LadderDerivation</c>. <see cref="Default"/> holds the values the measurements were taken with.
/// </summary>
/// <remarks>
/// One instance serves a whole processing run: the encode grid aims its refinement with
/// <see cref="LadderDerivation.Plan"/> under the same rules the final derivation uses, otherwise the
/// grid would refine toward a ladder other than the one derived. Re-deriving under different rules
/// needs no encoding — <c>Plan(points, rules: LadderRules.Default with { LambdaBase = 3 })</c> on a
/// stored grid.
/// </remarks>
public sealed record LadderRules {
    public const string SectionName = "LadderDerivation";

    public static readonly LadderRules Default = new();

    /// <summary>
    /// The trade-off the whole ladder is built at, in harmonic-mean VMAF per doubling of bitrate.
    /// </summary>
    /// <remarks>
    /// λ is the primary control, not a derived quantity, and in log-rate space it has a directly
    /// readable meaning: keep buying bits while doubling the bitrate still returns at least this
    /// much quality, and stop once it does not. That is what makes the ladder content-adaptive —
    /// a curve that saturates early stops early and lands cheap, while one that keeps climbing is
    /// followed further up. Driving selection off an absolute quality target instead inverts this:
    /// on hard content the target is only reachable far past the point of diminishing returns, and
    /// the ladder dutifully pays for it.
    /// </remarks>
    public double LambdaBase { get; init; } = 4.0;

    /// <summary>
    /// Quality range the top rung is kept inside regardless of slope. The ceiling stops λ paying
    /// for quality no viewer can distinguish; the floor stops exceptionally hard
    /// content from shipping a top rung that is visibly poor when the hull could do better.
    /// </summary>
    public double TopCeiling { get; init; } = 95.0;

    /// <inheritdoc cref="TopCeiling"/>
    public double TopFloor { get; init; } = 88.0;

    /// <summary>
    /// VMAF (harmonic mean) the top rung is raised toward after every other rule has placed it, or
    /// null to leave it where λ put it.
    /// </summary>
    /// <remarks>
    /// λ prices every rung by the same return per bit, which is right where the link is the limit.
    /// For a viewer with bandwidth to spare the top rung's extra bits cost nearly nothing, so it is
    /// bought on quality instead, as long as that costs at most <see cref="TopRungMaxCostFactor"/>
    /// times the rate it was placed at. Not specific to animation, so it measures raw VMAF and holds
    /// every derived ladder to the same bar; banding stays with the penalty in λ and
    /// <see cref="MaxCambi"/>. At 94 the four test videos' top rungs cost, on the mean, 2.99 Mb/s on
    /// the content-adaptive ladder and 3.04 on the animation one, which delivers 1.0 VMAF more.
    /// </remarks>
    public double? TopRungTarget { get; init; } = 94;

    /// <summary>
    /// The most the top rung may cost when raised toward <see cref="TopRungTarget"/>, as a multiple of
    /// the rate it was placed at. A target out of reach within it raises the rung as far as it allows.
    /// </summary>
    public double TopRungMaxCostFactor { get; init; } = 2.5;

    /// <summary>
    /// Heights the encode grid samples on top of the static ladder's six resolutions, 16:9, for
    /// gaps no static resolution can fill. Empty by default; the static ladder never changes.
    /// </summary>
    /// <remarks>
    /// With one rung per resolution a gap wider than <see cref="MaxGap"/> can be filled only with a
    /// resolution the ladder does not have yet. On Frieren every derived ladder jumps from 540p to 720p
    /// by about three times in bitrate and 17 to 19 VMAF, right where a 2 Mb/s link lands, and no
    /// static resolution lies between them. 648p does. Bound from the section's
    /// <c>ExtraGridHeights</c> array, for example <c>LadderDerivation__ExtraGridHeights__0=648</c>.
    /// </remarks>
    public int[] ExtraGridHeights { get; init; } = [];

    /// <summary>
    /// Harmonic-mean VMAF below which a grid sample is left out of hull construction.
    /// </summary>
    /// <remarks>
    /// VMAF is clipped at zero, so below roughly 20 the harmonic mean is driven by clipped frames
    /// (the lowest resolutions at high CRF score a harmonic mean well under 1) and the curve's slope
    /// measures clipping rather than rate. Such points would also anchor the convex hull and produce
    /// crossovers that describe nothing real. The floor stays low on purpose: under the HD model the
    /// lowest resolutions top out in the 40s and win only between roughly 25 and 45, so a higher
    /// floor would delete a resolution by fiat instead of letting the envelope decide.
    /// </remarks>
    public double QualityFloor { get; init; } = 20.0;

    /// <summary>
    /// Predicted CAMBI a rung held to the limit may not exceed. Netflix's CAMBI documentation puts
    /// the point where banding starts to become slightly annoying at around 5.
    /// </summary>
    public double MaxCambi { get; init; } = 5.0;

    /// <summary>
    /// Adjacent rungs must differ by at least this factor in bitrate. Two rungs a few percent
    /// apart give an ABR algorithm nothing to choose between while costing a full extra encode.
    /// </summary>
    public double MinSpacing { get; init; } = 1.5;

    /// <summary>
    /// Widest step allowed between adjacent rungs; a wider one gets a rung inserted at its geometric
    /// mean (<see cref="LadderDerivation.Placements.Gap"/>). Just above ×2 the halves come out at about ×1.41, a little
    /// under <see cref="MinSpacing"/>, which governs only where λ places a rung.
    /// </summary>
    public double MaxGap { get; init; } = 2.0;

    /// <summary>
    /// Lowest bitrate a rung is shipped at — the lower bound of every admissible interval. Enforced
    /// during selection, with the rung's quality predicted at the rate it ships at: raising the
    /// shipped number afterwards left the prediction at the lower rate, and several rungs raised to
    /// the same floor collapsed into identical bitrates.
    /// </summary>
    public long BitrateFloorBps { get; init; } = 100_000;

    /// <summary>
    /// Rounding applied to the shipped bitrates. Kept fine: 50 kb/s steps would be ±7 % on a
    /// 370 kb/s rung — about 2.6 VMAF on a curve climbing 26 points per doubling.
    /// </summary>
    public int RoundToKbps { get; init; } = 10;

    /// <summary>
    /// Which rungs of the animation ladder are held to <see cref="MaxCambi"/>. The dynamic ladder never
    /// is. Bound from the section's <c>CambiLimit</c> key.
    /// </summary>
    [ConfigurationKeyName("CambiLimit")]
    public CambiLimitMode AnimationCambiLimit { get; init; } = CambiLimitMode.Off;
}
