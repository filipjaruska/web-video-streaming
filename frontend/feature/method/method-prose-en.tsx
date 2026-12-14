import type { ReactNode } from "react";

import { Cite } from "@/feature/method/cite";

import type { MethodSection } from "./method-sections";

/**
 * The method page's running text in English, one block per section. The Czech text in
 * `method-prose-cs.tsx` has the same sections; the tables and figures stay in the page.
 */
export function methodProseEn({
  schedule,
}: {
  schedule: string;
}): Record<MethodSection, ReactNode> {
  return {
    overview: (
      <>
        <p>
          Every uploaded video goes through the same chain. It is analysed, encoded into three
          ladders, measured, packaged for HLS and DASH and then played back under controlled network
          conditions. The chain asks whether a ladder fitted to one video beats a fixed industry
          ladder, and whether this holds for animation in particular. Fitting the ladder to the
          title is an established idea for film and series <Cite ids={["aaron2015"]} />. Animation
          is a harder case. It has large flat areas, hard outlines, drawings held for several frames
          and smooth gradients that band easily. It compresses differently from live action and it
          fails differently when the bitrate is too low <Cite ids={["sykora2005", "dale2017"]} />.
        </p>
        <p>
          After the upload the source is rewritten into an MP4 file with its index at the front.
          Nothing is re-encoded in this step. The picture and the sound stay bit for bit the same.
          The original can then be played back progressively as the non-adaptive reference, and
          every later step reads the same file. Subtitle tracks are taken out before this step and
          served as separate WebVTT files.
        </p>
      </>
    ),
    content: (
      <>
        <p>
          Before anything is encoded, the source is described by the spatial and temporal
          information of ITU-T P.910 <Cite ids={["itu-p910"]} />. SI measures the edge energy within
          a frame and TI the change from the previous frame. Both are computed for every frame, and
          the results show their mean and their spread. Together they place the video on the plane
          that is commonly used to tell easy content from hard. They predict compressibility only
          roughly <Cite ids={["robitza2021"]} />, so here they describe the video and do not drive
          the ladder.
        </p>
        <p>
          Two more numbers matter for animation. The share of duplicate frames counts the frames
          whose TI is below 2, which are frames that repeat the one before, as when a drawing is
          held for two or three frames. The threshold sits just above the coding noise that a held
          drawing still carries in a lossy master. The source's CAMBI score records the banding that
          is already there before any encoding, so the banding added by compression can be told
          apart from the banding of the master.
        </p>
      </>
    ),
    static: (
      <>
        <p>
          Every derived ladder is compared with the H.264 ladder for 16:9 video from Apple's HLS
          authoring specification <Cite ids={["apple-hls"]} />. Where the specification offers two
          rungs at one resolution, which happens at 1080p, 720p and 432p, the higher one is taken,
          so the static ladder has one rung per resolution. Apple calls these values starting points
          for typical content that should be checked against the actual content. Used unchanged,
          they stand for the general industry recommendation that a content-adaptive ladder has to
          beat.
        </p>
      </>
    ),
    grid: (
      <>
        <p>
          A derived ladder is predicted from trial encodes of the video itself. The grid encodes the
          whole source at each of the six resolutions of the static ladder with x264 at the
          constant-quality settings CRF 20, 24, 28, 32, 36 and 40{" "}
          <Cite ids={["x264", "ffmpeg-h264"]} />. Every trial is scored with VMAF and CAMBI against
          the source. Its real bitrate is measured from the encoded video stream in the same way as
          for the finished rungs, so the predicted points and the delivered ones are directly
          comparable.
        </p>
        <p>
          These 36 samples give every resolution a coarse curve of quality against bitrate. Up to
          fifteen more samples then refine the curves where the ladder will be read from. After each
          sample a provisional ladder is derived, and the next sample is aimed at its rungs, at the
          crossovers between resolutions, below the lowest CRF when the top rung still sits on a
          steep part of its curve, and into gaps in quality wider than 2.5 VMAF. A grid stops at 51
          samples. It runs over the whole video and not over an excerpt, because for a short video
          an excerpt saves little time and describes the video less well{" "}
          <Cite ids={["aaron2015"]} />.
        </p>
      </>
    ),
    derivation: (
      <>
        <p>
          The ladder is read off the grid with the convex hull approach of per-title encoding{" "}
          <Cite ids={["aaron2015", "ortega1998"]} />. The quality it works with is the harmonic mean
          of VMAF over all frames. Each resolution gets its own upper convex hull on a log scale of
          bitrate. Points that cost more for no more quality drop out, and so do points below a
          harmonic VMAF of 20, where the score says little. The upper envelope of all hulls then
          shows which resolution is best at each bitrate. Where the best resolution changes, the
          envelope has a crossover.
        </p>
        <p>
          Each rung is taken where its resolution's hull has the same slope λ, measured in VMAF per
          doubling of bitrate. One slope for every rung makes the ladder optimal, because no rung
          then pays more for a point of quality than another rung <Cite ids={["ortega1998"]} />. λ
          starts at 4 and moves only to keep the top rung's quality between 88 and 95. Below 88 the
          top rung would be poor where a better one is affordable. Above 95 it would pay for
          differences that a viewer no longer sees.
        </p>
        <p>
          A point with the right slope can fall outside the range where its resolution is best, so
          each rung is placed within an admissible interval. The interval starts at its resolution's
          window and at 100 kb/s, and it ends at the crossover to the next higher resolution and at
          least 1.5 times below the rung above. Every ladder keeps 1080p. When 1080p never wins on
          the envelope, it takes the place of the top rung at the lowest bitrate where it matches
          that rung's quality, so keeping the source resolution costs bitrate and not quality. The
          top rung is then bought on quality rather than on slope. A viewer with bandwidth to spare
          pays almost nothing for its extra bits, so it is raised along its own curve toward a VMAF
          of 94, by at most 2.5 times its bitrate and never past the measured samples. When two
          neighbouring rungs end up more than two times apart, a resolution that the ladder does not
          have yet is added at their geometric mean. No resolution appears twice. Every rung records
          the rule that placed it.
        </p>
      </>
    ),
    animation: (
      <>
        <p>
          The static and the content-adaptive ladder use x264's default settings. The third ladder
          adds <code className="font-mono text-sm">-tune animation</code>, which makes deblocking
          stronger, makes psychovisual optimisation and adaptive quantisation weaker, and allows
          more B-frames and reference frames. These settings are meant for flat areas with hard
          edges <Cite ids={["ffmpeg-h264"]} />. A second grid is measured with them over the same
          CRF values.
        </p>
        <p>
          The ladder is then derived from both grids together, so every rung can take whichever
          setting serves it better. The quality it is chosen by is harmonic VMAF minus half of the
          mean CAMBI score. Banding is the artefact that hurts animation the most, and VMAF barely
          registers it <Cite ids={["sole2022", "tandon2021"]} />. It enters as a penalty and not as
          a target, because it does not fall steadily with bitrate. It first grows as quantisation
          gets coarser and disappears once a gradient is gone altogether. The top rung is also held
          below a predicted CAMBI of 5, which is around where the metric's documentation places
          banding that starts to be slightly annoying <Cite ids={["cambi-docs"]} />. Both settings
          put keyframes on the same frames, so a ladder that mixes them stays switchable.
        </p>
      </>
    ),
    packaging: (
      <>
        <p>
          Every rung is encoded once, without audio, in two-pass VBR at its target bitrate. The peak
          may reach 1.5 times the target and the decoder buffer is 3 times the target{" "}
          <Cite ids={["ghasempour2025", "ffmpeg-h264"]} />. The grid is measured at constant
          quality, where the encoder spends more on hard scenes. The headroom lets a rung do the
          same, so its delivered quality matches the prediction. The preset, the filters and the
          keyframes are the same as in the grid. A keyframe is forced every 6 s, which is also the
          segment length in both formats and the target duration that Apple recommends{" "}
          <Cite ids={["apple-hls"]} />. The audio is encoded once to AAC at 128 kb/s and is shared
          by every ladder and by both formats.
        </p>
        <p>
          Both packages are cut from the same encoded rungs without re-encoding. HLS uses fragmented
          MP4 segments with the audio in its own group, and DASH uses templated segments with the
          audio in its own adaptation set. The bandwidth that each manifest declares is the measured
          peak segment rate of the rung plus the audio. It is the same number in both formats, so
          the ABR rules compare their throughput estimate with what was really encoded. A check
          after packaging confirms that each package carries the encoded rung bit for bit, that all
          rungs and both formats cut their segments at the same moments and that the keyframes line
          up across the rungs.
        </p>
      </>
    ),
    quality: (
      <>
        <p>
          Quality is measured with VMAF, a full-reference score from 0 to 100 that combines several
          simpler measures into an estimate of perceived quality <Cite ids={["li2016"]} />. Each
          rung is scaled to the source resolution and compared with it frame by frame. Before that,
          both are put on one timeline. Animation is often stored with a variable frame rate and an
          encoded rung has a constant one, so without this step frames would be compared with their
          neighbours. Two models run in the same pass. One is the standard vmaf_v0.6.1. The other is
          its NEG variant, which gives no credit for sharpening or contrast that does not restore
          detail from the source.
        </p>
        <p>
          Ladders are derived and compared on the harmonic mean over frames and not on the
          arithmetic one. The harmonic mean weighs low scores more, so a video is judged by its hard
          passages, and a short drop that a viewer notices is not averaged away by a long easy part.
          CAMBI is computed in the same pass. It is a banding index that needs no reference, and 0
          means no banding <Cite ids={["sole2022", "tandon2021"]} />.
        </p>
      </>
    ),
    comparisons: (
      <>
        <p>
          Each derived ladder is compared with the static one by BD-rate and BD-VMAF{" "}
          <Cite ids={["bjontegaard2001"]} />. The packaged rungs of each ladder form a curve of
          delivered video bitrate against harmonic VMAF. BD-rate is the mean difference in bitrate
          at equal quality over the range that both curves cover, and a negative value is a saving.
          BD-VMAF is the mean difference in quality at equal bitrate. BD-rate is reported twice,
          once over the whole common range and once from a harmonic VMAF of 60 up, where viewers are
          actually served. The curves are interpolated with Akima splines, or with PCHIP where Akima
          is not monotone over the range, and the method used is stored with every value{" "}
          <Cite ids={["herglotz2022"]} />.
        </p>
        <p>
          The effect of the animation settings is measured separately, on the two grids and not on
          the two ladders, because each ladder chooses its own bitrates. Samples with the same
          resolution and the same CRF are paired. Both grids encode the same source, so the two
          samples of a pair differ only in the encoder settings.
        </p>
      </>
    ),
    playback: (
      <>
        <p>
          The player plays HLS through hls.js, DASH through dash.js and the source through the
          browser's video element. Both libraries are configured the same way. The buffer target is
          30 s, or 8 s in the variable network described below, and the first throughput estimate is
          2 Mb/s. Every adaptive run starts on the same rung, the highest one whose declared bitrate
          fits in 90 % of that estimate, and stays on it until the first segment has arrived. The
          ladders being compared therefore start from the same point.
        </p>
        <p>
          The adaptation rules are implemented once in this app and plugged into both players, where
          they replace the players' own rules. The rules of hls.js and dash.js decide differently
          even when they share a name, and comparing them would blame the protocol for a difference
          in the algorithm. The buffer rule is BOLA-BASIC <Cite ids={["spiteri2020"]} />. Below 4 s
          of buffer the three adaptive rules drop to the lowest rung.
        </p>
        <p>
          The throughput and buffer rules are kept as published and see only the manifest. The
          hybrid rule is the optimised one and also reads what the pipeline measured about the
          ladder. For every segment of every rung the player is given its size on disk. The declared
          bandwidth is the peak segment rate, which is well above what most segments weigh, so a
          rule that compares it with the throughput estimate passes over rungs the link would carry.
          The hybrid rule compares the real size of the next segment instead and opens on the rung
          whose average bitrate fits.
        </p>
      </>
    ),
    networks: (
      <>
        <p>
          Network conditions are emulated by the server. Every request of a measured run carries the
          run's token and its profile's name. Its response starts one round trip late and is sent in
          blocks of 16 kB at the profile's rate. All requests of one run share that rate, so video
          and audio segments downloaded at the same time split the link as they would on a real one.
          An idle link earns no credit that could later burst above the rate. A server cannot drop
          TCP segments, so loss is emulated by its cost. A lost packet is sent twice and holds back
          the data behind it by one round trip.
        </p>
        <p>
          The rates are set against the static ladder. 4G carries even its top rung with its peaks
          and the audio. 3G sits below every rung except the three lowest, so every adaptive rule
          has to adapt. The variable profile runs {schedule}, counted by the server from the moment
          the run starts, so a change reaches even a segment that is already downloading. It does
          not start unshaped, because on an open link the player would fetch a short video in its
          first second and the later changes would have nothing left to affect. For the same reason
          its buffer target is 8 s, and its results are read only relative to the static ladder of
          the same video.
        </p>
      </>
    ),
    runs: (
      <>
        <p>
          A full benchmark of a video plays every combination of the three ladders, the two
          protocols, the four rules and the four network profiles, which is 32 cells per ladder,
          plus the progressive source in each profile. Each cell is played three times, which makes
          300 playbacks per video. Every run carries a unique token, so nothing is served from the
          browser's cache, and the player is mounted again for every run. A run that has not started
          within 20 s is recorded as failed, and a run ends after three times the length of the
          video, but not before 60 s. A DASH player can report a video slightly longer than its last
          segment and then wait for media that does not exist. A run that waits like this with the
          whole video played or buffered ends where the wait began, and the wait does not count as a
          stall.
        </p>
        <p>
          The player is sampled once a second and the session is summarised from that trace{" "}
          <Cite ids={["qin2019"]} />. The summary holds the time to start, the number and the length
          of stalls, the buffering ratio, which is the stalled time over the time from start to end,
          the mean buffer, the quality switches and oscillations, the time-weighted bitrate, the
          share of time on the top rung and the delivered quality. The delivered quality credits
          each second played with the harmonic VMAF of the segment that was on screen, at the rung
          it was played at. A rung's mean over the whole video would hide how quality moves along
          it. Time-weighted values count media time, so a stall does not add weight to the rung it
          froze on. The delivered quality is also reported for the steady state after the first
          segment, because every adaptive run plays that segment on the same start rung whatever the
          ladder.
        </p>
      </>
    ),
    browser: (
      <>
        <p>
          Outside the measured runs, the player picks the delivery from what the browser supports.
          It also starts on the top rung until the first segment arrives, which the measured runs do
          not do.
        </p>
      </>
    ),
  };
}
