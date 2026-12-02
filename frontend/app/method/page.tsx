import Link from "next/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { Figure } from "@/components/figure";
import { PageShell } from "@/components/page-shell";
import { Section } from "@/components/section";
import { SectionIndex } from "@/components/section-index";
import { DataCell, DataHead, DataRow, DataTable } from "@/components/ui/data-table";
import { BrowserCapabilities } from "@/feature/method/browser-capabilities";
import { Cite, ReferenceList } from "@/feature/method/cite";
import { HullDiagram } from "@/feature/method/hull-diagram";
import { NETWORK_PROFILE_SHORT, VARIABLE_NETWORK_SCHEDULE } from "@/lib/benchmark/types";
import { loadCatalogue, perRequest } from "@/lib/serverCache";
import { METHOD_COPY } from "@/lib/siteCopy";

export const metadata: Metadata = {
  title: METHOD_COPY.title,
  description: METHOD_COPY.description,
};

/**
 * The static ladder, mirroring `TranscodeProfile.Default` on the backend: Apple's HLS authoring
 * specification, one rung per resolution. Kept here so the page renders with an empty catalogue;
 * update it together with the backend default.
 */
const STATIC_LADDER = [
  { label: "1080p", resolution: "1920×1080", bitrate: "7.80" },
  { label: "720p", resolution: "1280×720", bitrate: "4.50" },
  { label: "540p", resolution: "960×540", bitrate: "2.00" },
  { label: "432p", resolution: "768×432", bitrate: "1.10" },
  { label: "360p", resolution: "640×360", bitrate: "0.365" },
  { label: "234p", resolution: "416×234", bitrate: "0.145" },
];

const NETWORKS = [
  { profile: "standard", rate: "unshaped", rtt: "—", loss: "—", purpose: "reference, no limit" },
  { profile: "fourG", rate: "20", rtt: "40 ms", loss: "1 %", purpose: "carries the top rung" },
  {
    profile: "threeG",
    rate: "2",
    rtt: "100 ms",
    loss: "5 %",
    purpose: "below all but three rungs",
  },
] as const;

const ABR_RULES = [
  {
    rule: "Throughput",
    how: "Highest rung that fits in 90 % of the throughput estimate to switch up; a rung is left once it no longer fits in 100 %.",
  },
  {
    rule: "Buffer (BOLA)",
    how: "BOLA-BASIC: chooses on buffer level alone, weighing each rung's utility against its segment size.",
  },
  {
    rule: "Hybrid",
    how: "Throughput until the buffer reaches half its target, then BOLA; back to throughput below a quarter. The arrangement of dash.js DYNAMIC.",
  },
  {
    rule: "Baseline",
    how: "Holds the top rung, no adaptation. The reference for what the network can carry.",
  },
];

const SECTIONS = [
  { id: "material", title: "Test material" },
  { id: "content", title: "Content analysis" },
  { id: "static", title: "The static ladder" },
  { id: "grid", title: "The encode grid" },
  { id: "derivation", title: "Deriving a ladder" },
  { id: "animation", title: "The animation-optimised ladder" },
  { id: "packaging", title: "Encoding and packaging" },
  { id: "quality", title: "Measuring quality" },
  { id: "comparisons", title: "Comparing ladders" },
  { id: "playback", title: "Playback and ABR" },
  { id: "networks", title: "Network emulation" },
  { id: "runs", title: "Measurement runs" },
  { id: "browser", title: "This browser" },
  { id: "references", title: "References" },
] as const;

/** Running text: the body of every section, set for reading rather than scanning. */
function Prose({ children }: { children: ReactNode }) {
  return <div className="max-w-prose space-y-4 leading-7 text-foreground/90">{children}</div>;
}

export default async function MethodPage() {
  // Links point at a real video, so "see it on a video" lands on measured data.
  const sample = await loadCatalogue()
    .then(({ videos }) => (videos.find((video) => video.status === "ready") ?? videos[0])?.routeId)
    .catch(() => perRequest(undefined));
  const onVideo = (section: string) =>
    sample ? (
      <Link href={`/${sample}/results#${section}`} className="text-sm underline underline-offset-4">
        See it on a video
      </Link>
    ) : undefined;

  return (
    <PageShell title={METHOD_COPY.title} description={METHOD_COPY.description}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 xl:grid-cols-[15rem_minmax(0,1fr)]">
        <SectionIndex sections={SECTIONS} />

        <div className="max-w-4xl">
          <Section id="material" title="Test material">
            <Prose>
              <p>
                Every video uploaded here goes through the same chain: it is analysed, encoded into
                three ladders, measured, packaged for HLS and DASH and then played back under
                controlled network conditions. The question behind the chain is whether a ladder
                fitted to one video beats a fixed industry ladder, and whether that holds for
                animation in particular. Fitting the ladder to the title is an established idea for
                film and series <Cite ids={["aaron2015"]} />. Animation is a harder and more
                interesting case: large flat areas, hard outlines, drawings held for several frames
                and smooth gradients that band easily, so it compresses unlike live action and fails
                differently when it does not <Cite ids={["sykora2005", "dale2017"]} />.
              </p>
              <p>
                The thesis measures four clips of about 30 s, cut from episodes of four series and
                chosen to differ: a detailed fight scene, fast motion, a quiet dialogue on smooth
                colour gradients and a calm scene with fine detail. All are 1920×1080 at 23.976
                frames per second in H.264, at 30 to 39 Mb/s. On upload, a source is rewritten into
                an MP4 with its index at the front, without re-encoding, so the original can be
                played back progressively as the non-adaptive reference and so every later step
                reads the same file.
              </p>
            </Prose>
          </Section>

          <Section id="content" title="Content analysis" actions={onVideo("content")}>
            <Prose>
              <p>
                Before anything is encoded, the source is described by the spatial and temporal
                information of ITU-T P.910 <Cite ids={["itu-p910"]} />. SI measures the edge energy
                within a frame, TI the change from the previous frame; both are computed for every
                frame, and the results report their mean and spread. The two together place a video
                on the plane commonly used to tell easy content from hard, and they predict
                compressibility only roughly <Cite ids={["robitza2021"]} />, which is why they
                describe the material here rather than drive the ladder.
              </p>
              <p>
                Two further numbers belong to animation. The share of duplicate frames counts frames
                whose TI is below 2, that is frames repeating the one before, as in a drawing held
                for two or three frames; the threshold sits just above the coding noise a held
                drawing still carries in a lossy master. The source&apos;s own CAMBI score records
                the banding already present before any encoding, so that banding added by
                compression can be told apart from banding the master came with.
              </p>
            </Prose>
          </Section>

          <Section id="static" title="The static ladder">
            <Prose>
              <p>
                The baseline every derived ladder is compared with is the H.264 ladder for 16:9 from
                Apple&apos;s HLS authoring specification <Cite ids={["apple-hls"]} />. Where the
                specification offers two rungs at one resolution (1080p, 720p, 432p), the higher is
                taken, so the baseline has one rung per resolution. Apple calls these values
                starting points for typical content that should be checked against the actual
                content; used unchanged, they stand for the general industry recommendation a
                content-adaptive ladder has to beat.
              </p>
            </Prose>
            <Figure
              title="Static ladder"
              note="Video bitrate; the 128 kb/s audio track comes on top."
            >
              <DataTable
                head={
                  <tr className="border-b border-foreground/20">
                    <DataHead>Rung</DataHead>
                    <DataHead>Resolution</DataHead>
                    <DataHead numeric>Bitrate (Mb/s)</DataHead>
                  </tr>
                }
              >
                {STATIC_LADDER.map((rung) => (
                  <DataRow key={rung.label}>
                    <DataCell>{rung.label}</DataCell>
                    <DataCell>{rung.resolution}</DataCell>
                    <DataCell numeric last>
                      {rung.bitrate}
                    </DataCell>
                  </DataRow>
                ))}
              </DataTable>
            </Figure>
          </Section>

          <Section id="grid" title="The encode grid">
            <Prose>
              <p>
                A derived ladder is predicted from trial encodes of the video itself. The grid
                encodes the whole source at each of the six resolutions of the static ladder over a
                sweep of constant-quality settings, CRF 20, 24, 28, 32, 36 and 40, with x264{" "}
                <Cite ids={["x264", "ffmpeg-h264"]} />. Each trial is scored with VMAF and CAMBI
                against the source, and its real bitrate is measured from the encoded video stream,
                the same way as for the finished rungs, so predicted and delivered points sit on the
                same basis.
              </p>
              <p>
                These 36 samples give every resolution a coarse rate–quality curve. Up to fifteen
                more then refine the curves where the ladder will be read from: after each sample a
                provisional ladder is derived, and the next sample is aimed at its rungs, at the
                crossovers between resolutions, below the lowest CRF when the top rung still sits on
                a steep part of its curve, and into quality gaps wider than 2.5 VMAF. A grid stops
                at 51 samples. The grid runs over the whole video rather than an excerpt: at 30 s,
                an excerpt would save little time and describe the video less well{" "}
                <Cite ids={["aaron2015"]} />.
              </p>
            </Prose>
          </Section>

          <Section id="derivation" title="Deriving a ladder" actions={onVideo("ladder")}>
            <Prose>
              <p>
                The ladder is read off the grid by the convex-hull approach of per-title encoding{" "}
                <Cite ids={["aaron2015", "ortega1998"]} />, with the harmonic mean of VMAF over
                frames as the quality. Each resolution gets its own upper convex hull on log
                bitrate: dominated points, which cost more for no more quality, drop out, and so do
                points below harmonic VMAF 20, where the score says little. The upper envelope of
                all hulls then tells which resolution is best at each bitrate; where the best
                resolution changes, the envelope has a crossover.
              </p>
              <p>
                Each rung is taken where its resolution&apos;s hull has the same slope λ, measured
                in VMAF per doubling of bitrate. One slope for every rung is the condition for the
                ladder to be optimal: no rung pays more for a point of quality than another{" "}
                <Cite ids={["ortega1998"]} />. λ starts at 4 and moves only to keep the quality of
                the top rung between 88 and 95. Below 88 the top rung would be poor where better is
                affordable; above 95 it would pay for differences a viewer no longer sees.
              </p>
              <p>
                A point of the right slope can fall outside the range where its resolution is best,
                so each rung is placed within an admissible interval: above the start of its
                resolution&apos;s window and 100 kb/s, below the crossover to the next resolution up
                and at least 1.5× under the rung above. Every ladder keeps 1080p. When 1080p never
                wins on the envelope, it takes the top rung&apos;s place at the lowest bitrate where
                it matches that rung&apos;s quality, so forcing the source resolution in costs
                bitrate, not quality. Where two neighbouring rungs end up more than 2× apart, a
                resolution the ladder does not have yet is added at their geometric mean; no
                resolution appears twice. Every rung records the rule that placed it.
              </p>
            </Prose>
            <Figure
              title="Rungs at equal slope"
              description="Each resolution's curve on log bitrate; every rung sits where its curve has the same slope λ, and the upper envelope switches resolution at the crossovers."
            >
              <HullDiagram />
            </Figure>
          </Section>

          <Section id="animation" title="The animation-optimised ladder">
            <Prose>
              <p>
                The static and the content-adaptive ladder use x264&apos;s default settings. The
                third ladder adds <code className="font-mono text-sm">-tune animation</code>, which
                strengthens deblocking, weakens psychovisual optimisation and adaptive quantisation,
                and allows more B-frames and reference frames — settings meant for flat areas with
                hard edges <Cite ids={["ffmpeg-h264"]} />. A second grid is measured with them over
                the same CRF values.
              </p>
              <p>
                The ladder is then derived from both grids pooled, so every rung is free to take
                whichever setting serves it better. The quality it is chosen on is harmonic VMAF
                minus half the mean CAMBI score. Banding is the artefact animation suffers most and
                VMAF barely registers <Cite ids={["sole2022", "tandon2021"]} />; it enters as a
                penalty rather than a target because it does not fall steadily with bitrate, first
                growing as quantisation coarsens and vanishing once a gradient is gone altogether.
                The top rung is in addition held below a predicted CAMBI of 5, around where the
                metric&apos;s documentation puts banding becoming slightly annoying{" "}
                <Cite ids={["cambi-docs"]} />. Both settings place keyframes on the same frames, so
                a ladder mixing them stays switchable.
              </p>
            </Prose>
          </Section>

          <Section id="packaging" title="Encoding and packaging">
            <Prose>
              <p>
                Every rung is encoded once, without audio, in two-pass VBR at its target bitrate,
                with the peak allowed to 1.5× the target and the decoder buffer at 3×{" "}
                <Cite ids={["ghasempour2025", "ffmpeg-h264"]} />. The grid is measured at constant
                quality, where the encoder spends more on hard scenes; the headroom lets a rung do
                the same, so its delivered quality matches the prediction. Preset, filters and
                keyframes are the same as in the grid. A keyframe is forced every 6 s, which is the
                segment length of both formats, the target duration Apple recommends{" "}
                <Cite ids={["apple-hls"]} />. The audio is encoded once to AAC at 128 kb/s and
                shared by every ladder and both formats.
              </p>
              <p>
                Both packages are cut from the same encoded rungs without re-encoding: HLS as
                fragmented MP4 segments with audio in its own group, DASH with templated segments
                and audio in its own adaptation set. The bandwidth each manifest declares is the
                rung&apos;s measured peak segment rate plus audio, the same number in both, so the
                ABR rules compare their throughput estimate with what was really encoded. A check
                after packaging confirms that each package carries the encoded rung bit for bit,
                that all rungs and both formats cut their segments at the same instants and that
                keyframes line up across rungs.
              </p>
            </Prose>
          </Section>

          <Section id="quality" title="Measuring quality" actions={onVideo("vmaf")}>
            <Prose>
              <p>
                Quality is VMAF, a full-reference score from 0 to 100 that fuses several elementary
                measures into an estimate of perceived quality <Cite ids={["li2016"]} />. Each rung
                is scaled to the source&apos;s resolution and compared frame by frame, after both
                are put on one timeline: animation is often stored at a variable frame rate, an
                encoded rung at a constant one, and without that alignment frames would be compared
                with their neighbours. Two models run in the same pass, the standard vmaf_v0.6.1 and
                its NEG variant, which gives no credit for sharpening or contrast that does not
                restore detail from the source.
              </p>
              <p>
                Ladders are derived and compared on the harmonic mean over frames rather than the
                arithmetic one. It weighs low scores more, so a video is judged by its hard
                passages, and a short drop a viewer notices is not averaged away by a long easy
                stretch. CAMBI, a no-reference banding index where 0 means none, is computed in the
                same pass <Cite ids={["sole2022", "tandon2021"]} />.
              </p>
            </Prose>
          </Section>

          <Section id="comparisons" title="Comparing ladders">
            <Prose>
              <p>
                Each derived ladder is compared with the static one by BD-rate and BD-VMAF{" "}
                <Cite ids={["bjontegaard2001"]} />. Each ladder&apos;s packaged rungs form a curve
                of delivered video bitrate against harmonic VMAF; BD-rate is the mean bitrate
                difference at equal quality over the range both curves cover, negative being a
                saving, and BD-VMAF the mean quality difference at equal bitrate. BD-rate is
                reported twice, over the whole common range and from harmonic VMAF 60 up, where
                viewers are actually served. The curves are interpolated with Akima splines, or
                PCHIP where Akima is not monotone over the range; the method used is stored with
                every value <Cite ids={["herglotz2022"]} />.
              </p>
              <p>
                The effect of the animation settings is measured separately, on the two grids rather
                than on the two ladders, since each ladder chooses its own bitrates. Samples at the
                same resolution and CRF are paired; both grids encode the same normalised source, so
                a pair differs only in the encoder settings.
              </p>
            </Prose>
          </Section>

          <Section id="playback" title="Playback and ABR">
            <Prose>
              <p>
                The player plays HLS through hls.js, DASH through dash.js and the source through the
                browser&apos;s own video element. Both libraries are configured alike: a buffer
                target of 30 s (8 s in the variable-network test, see below) and an opening
                throughput estimate of 2 Mb/s. Every adaptive run starts on the same rung, the
                highest whose declared bitrate fits 90 % of that estimate, and holds it until the
                first segment has arrived, so the ladders being compared start equal.
              </p>
              <p>
                The adaptation rules are implemented once in this project and plugged into both
                players, replacing their own. hls.js and dash.js decide differently under rules of
                the same name, and comparing them would credit the protocol with a difference in the
                algorithm. The buffer rule is BOLA-BASIC <Cite ids={["spiteri2020"]} />. Below 4 s
                of buffer the three adaptive rules drop to the bottom rung.
              </p>
            </Prose>
            <Figure title="ABR rules">
              <DataTable headers={["Rule", "Decision"]}>
                {ABR_RULES.map((row) => (
                  <DataRow key={row.rule}>
                    <DataCell mono={false} className="font-medium whitespace-nowrap">
                      {row.rule}
                    </DataCell>
                    <DataCell mono={false} last>
                      {row.how}
                    </DataCell>
                  </DataRow>
                ))}
              </DataTable>
            </Figure>
          </Section>

          <Section id="networks" title="Network emulation">
            <Prose>
              <p>
                Network conditions are emulated by the server. Every request of a measured run
                carries the run&apos;s token and profile; its response starts one round trip late
                and is released in 16 kB blocks at the profile&apos;s rate. All requests of one run
                share that rate, so video and audio segments downloaded together split the link as
                they would on a real one, and an idle link earns no credit that could later burst
                above the rate. A server cannot drop TCP segments, so loss is emulated by its cost:
                a lost packet is sent twice and holds back the data behind it by one round trip.
              </p>
              <p>
                The rates are set against the static ladder. 4G carries even its top rung with peaks
                and audio; 3G sits below every rung but the lowest three, so every adaptive rule has
                to adapt. The variable profile runs{" "}
                {VARIABLE_NETWORK_SCHEDULE.map(
                  (phase) =>
                    `${NETWORK_PROFILE_SHORT[phase.profile]} from ${phase.fromMs / 1000} s`,
                ).join(", ")}
                , counted by the server from the moment the run starts, so a change reaches even a
                segment already downloading. It does not open unshaped: on an open link the player
                would fetch the whole clip in its first second and the later changes would have
                nothing left to affect. For the same reason its buffer target is 8 s, and its
                results are read only relative to the static ladder of the same video.
              </p>
            </Prose>
            <Figure title="Network profiles">
              <DataTable
                head={
                  <tr className="border-b border-foreground/20">
                    <DataHead>Profile</DataHead>
                    <DataHead numeric>Rate (Mb/s)</DataHead>
                    <DataHead numeric>Round trip</DataHead>
                    <DataHead numeric>Loss</DataHead>
                    <DataHead>Purpose</DataHead>
                  </tr>
                }
              >
                {NETWORKS.map((row) => (
                  <DataRow key={row.profile}>
                    <DataCell mono={false}>{NETWORK_PROFILE_SHORT[row.profile]}</DataCell>
                    <DataCell numeric>{row.rate}</DataCell>
                    <DataCell numeric>{row.rtt}</DataCell>
                    <DataCell numeric>{row.loss}</DataCell>
                    <DataCell mono={false} last>
                      {row.purpose}
                    </DataCell>
                  </DataRow>
                ))}
              </DataTable>
            </Figure>
          </Section>

          <Section id="runs" title="Measurement runs">
            <Prose>
              <p>
                A full measurement plays every combination of three ladders, two protocols, four
                rules and four network profiles, 32 cells per ladder, plus the progressive source in
                each profile. Each cell is played three times, which makes 300 playbacks per video.
                Every run carries a unique token, so nothing is served from the browser cache, and
                the player is mounted afresh. A run that has not started within 20 s is recorded as
                failed, and a run ends after three times the video&apos;s length, at least 60 s.
              </p>
              <p>
                The player is sampled once a second, and the session is summarised from that trace{" "}
                <Cite ids={["qin2019"]} />: time to start, the number and length of stalls, the
                buffering ratio (stalled time over the time from start to end), the mean buffer,
                quality switches and oscillations, the time-weighted bitrate, the share of time on
                the top rung and the delivered quality, the harmonic VMAF of each rung played
                weighted by how long it played. Time-weighted values count media time, so a stall
                does not lend weight to the rung it froze on. Delivered quality is also reported for
                the steady state, after the first segment, which every adaptive run plays on the
                same start rung whatever the ladder.
              </p>
            </Prose>
          </Section>

          <Section id="browser" title="This browser">
            <Prose>
              <p>
                Outside the measured runs, the player picks the delivery from what the browser
                supports, and it starts on the top rung until the first segment arrives, which the
                measured runs do not.
              </p>
            </Prose>
            <BrowserCapabilities />
          </Section>

          <Section id="references" title="References">
            <ReferenceList />
          </Section>
        </div>
      </div>
    </PageShell>
  );
}
