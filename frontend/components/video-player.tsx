"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type Hls from "hls.js";
import {
  MediaPlayer,
  MediaProvider,
  Poster,
  Track,
  isDASHProvider,
  isHLSProvider,
  isVideoProvider,
  type MediaPlayerInstance,
  type MediaProviderAdapter,
  type MediaProviderChangeEvent,
  type MediaProviderSetupEvent,
} from "@vidstack/react";
import { DefaultVideoLayout, defaultLayoutIcons } from "@vidstack/react/player/layouts/default";
import { useLocale } from "next-intl";
import type { AbrAlgorithm, StreamingMethod, CurrentStats, PlaybackEvent } from "@/types/streaming";
import {
  createHlsConfig,
  createDashSettings,
  SEGMENT_SEC,
  targetBufferFor,
  benchmarkRunToken,
  tagRunRequest,
  type RunRequestTag,
} from "@/lib/streamingConfig";
import {
  type AbrDriver,
  createRuleAbrController,
  dashAudioBandwidth,
  driveDash,
  openingIndex,
  pinHighestDash,
  pinHighestHls,
} from "@/lib/abr/driver";
import { cachedLadderHints, getLadderHints, type LadderHints } from "@/lib/ladderHintsApi";
import { getVideoUrl } from "@/lib/streamingLabels";
import { loadDashLibrary } from "@/lib/dashLibrary";
import { useVideoStatsTracking } from "@/hooks/useVideoStatsTracking";
import { ErrorBanner } from "@/components/error-banner";
import { errorText } from "@/lib/errorText";
import { CZECH_PLAYER_WORDS } from "@/lib/playerTranslations";
import type { SubtitleTrack } from "@/lib/videoSubtitlesApi";

import "@vidstack/react/player/styles/default/theme.css";
import "@vidstack/react/player/styles/default/layouts/video.css";

interface VideoPlayerProps {
  streamingMethod: StreamingMethod;
  abrAlgorithm: AbrAlgorithm;
  apiUrl: string;
  routeId: string;
  transcodeId?: string | null;
  subtitleTracks?: SubtitleTrack[];
  onStatsUpdate?: (stats: Partial<CurrentStats>) => void;
  /** Stall and lifecycle edges, forwarded from the tracking hook. */
  onPlaybackEvent?: (event: PlaybackEvent) => void;
  /**
   * Bumping this remounts the player even when nothing else changed.
   *
   * The remount key is otherwise built from protocol, ladder and algorithm alone, so repeating an
   * identical configuration — which is exactly what a repetition is — would reuse the existing
   * player and its warm buffer, and the second run would not be measuring the same thing.
   */
  runNonce?: number;
  /**
   * A fatal provider error. Reported rather than acted on: whether to retry over another protocol
   * is a policy question that depends on state this component does not own.
   */
  onFatalError?: (info: { method: StreamingMethod; message: string }) => void;
  /**
   * Best mode's fast start: open on the highest rung the connection allows and hold it until the
   * first segment is in. Presentation only — a benchmark sweep turns Best mode off, so no measured
   * run ever starts this way. See `pickFastStartLevel`.
   */
  fastStart?: boolean;
  /**
   * A benchmark run: every request this mount makes is stamped with a per-run token — so none can be
   * answered from the browser's HTTP cache — and with the network profile the server shapes it to.
   */
  benchmarkRun?: boolean;
  /** The network profile a request made now travels under. Read per request: it can change mid-run. */
  networkProfile?: () => string | null;
  /**
   * The image shown until playback starts. Left out on the Benchmark tab, where an extra request
   * could fall inside a measured run.
   */
  posterUrl?: string;
}

/** What a benchmark needs in order to drive playback rather than wait for a viewer. */
export interface VideoPlayerHandle {
  play: () => Promise<void>;
  pause: () => void;
  seekToStart: () => void;
  /** Media duration in seconds, or null before metadata has loaded. */
  getDuration: () => number | null;
}

export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(function VideoPlayer(
  {
    streamingMethod,
    abrAlgorithm,
    apiUrl,
    routeId,
    transcodeId = null,
    subtitleTracks = [],
    onStatsUpdate,
    onPlaybackEvent,
    runNonce = 0,
    onFatalError,
    fastStart = false,
    benchmarkRun = false,
    networkProfile,
    posterUrl,
  }: VideoPlayerProps,
  ref,
) {
  const locale = useLocale();
  const playerRef = useRef<MediaPlayerInstance>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [hlsInstance, setHlsInstance] = useState<Hls | null>(null);
  const [dashInstance, setDashInstance] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  // One token per benchmark run: the player remounts on every runNonce, so no two runs share a URL.
  const runToken = benchmarkRun ? benchmarkRunToken(runNonce) : null;
  // Read when each request is made, not when the player renders, so a request always carries the
  // profile of the run it belongs to.
  const networkProfileRef = useRef(networkProfile);
  // oxlint-disable-next-line react/refs -- set during render so `src` below tags the current profile
  networkProfileRef.current = networkProfile;
  const runTag = useCallback(
    (): RunRequestTag | null =>
      runToken ? { token: runToken, network: networkProfileRef.current?.() ?? null } : null,
    [runToken],
  );

  // The source is one URL for the whole run. Under the variable profile the server still changes its
  // pace mid-response, on the run's schedule.
  const src = useMemo(
    () =>
      tagRunRequest(
        getVideoUrl(
          streamingMethod,
          apiUrl,
          routeId,
          streamingMethod === "source" ? null : transcodeId,
        ),
        // oxlint-disable-next-line react/refs -- the URL must carry the profile the run starts on
        runTag(),
      ),
    [streamingMethod, apiUrl, routeId, transcodeId, runTag],
  );

  // Deferred load for adaptive streams; progressive can idle-load when visible — except in a
  // benchmark run, where it would start fetching before the run's clock does and flatter its
  // startup against HLS and DASH, and never load at all while the player is scrolled out of view.
  const loadStrategy =
    streamingMethod === "source" && !benchmarkRun ? ("visible" as const) : ("play" as const);

  useVideoStatsTracking({
    videoElement,
    streamingMethod,
    hlsInstance,
    dashInstance,
    onStatsUpdate,
    onPlaybackEvent,
    stopAtEnd: benchmarkRun,
  });

  useImperativeHandle(
    ref,
    () => ({
      play: async () => {
        // Adaptive sources use load="play", so nothing is fetched until playback is asked for —
        // an automated run has to ask, since no viewer will.
        await playerRef.current?.play();
      },
      pause: () => playerRef.current?.pause(),
      seekToStart: () => {
        if (playerRef.current) {
          playerRef.current.currentTime = 0;
        }
      },
      getDuration: () => {
        const duration = playerRef.current?.state.duration;
        return duration && Number.isFinite(duration) ? duration : null;
      },
    }),
    [],
  );

  // Fetched once the page is idle, so pressing play does not wait for the download. A benchmark
  // sweep loads it before its first run (`useBenchmarkRunner`), whatever has happened by then.
  useEffect(() => {
    if (streamingMethod !== "hls") {
      return;
    }
    const warm = () => void import("hls.js");
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(warm, 1500);
      return () => window.clearTimeout(timer);
    }
    const handle = window.requestIdleCallback(warm, { timeout: 3000 });
    return () => window.cancelIdleCallback(handle);
  }, [streamingMethod]);

  // A page the viewer leaves is hidden rather than unmounted (Cache Components keeps it for the way
  // back), and a hidden <video> keeps playing. Pausing on hide keeps the position.
  useLayoutEffect(() => () => videoElement?.pause(), [videoElement]);

  // The decision loop outlives neither the source nor the profile: switching either tears down the
  // player, so a driver left running would keep ticking against a detached instance.
  const driverRef = useRef<AbrDriver | null>(null);

  // What the pipeline measured about the ladder being played, read by the rules at every decision.
  // A sidecar of the measuring environment: fetched outside the run's shaped network, since a
  // production player would find the same figures in its manifest. Missing hints leave the rules
  // on the manifest alone.
  const hintsRef = useRef<LadderHints | null>(null);
  useEffect(() => {
    hintsRef.current = null;
    if (streamingMethod === "source" || !transcodeId) {
      return;
    }
    // A benchmark sweep has loaded them already, so they are in place before the first request.
    hintsRef.current = cachedLadderHints(apiUrl, routeId, transcodeId);
    if (hintsRef.current) {
      return;
    }
    let current = true;
    getLadderHints(apiUrl, routeId, transcodeId)
      .then((hints) => {
        if (current) {
          hintsRef.current = hints;
        }
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [apiUrl, routeId, transcodeId, streamingMethod]);
  const readHints = useCallback(() => hintsRef.current, []);

  useEffect(() => {
    setError(null);
    setHlsInstance(null);
    setDashInstance(null);

    return () => {
      driverRef.current?.stop();
      driverRef.current = null;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new source or ABR setup is the trigger: the player and its driver start over
  }, [src, abrAlgorithm, fastStart]);

  const onProviderChange = useCallback(
    (provider: MediaProviderAdapter | null, _nativeEvent: MediaProviderChangeEvent) => {
      if (!provider) {
        setVideoElement(null);
        setHlsInstance(null);
        setDashInstance(null);
        return;
      }

      // No casting: switched off on the element as soon as the provider exists, before loading.
      if (isVideoProvider(provider) || isHLSProvider(provider) || isDASHProvider(provider)) {
        provider.video.disableRemotePlayback = true;
      }

      // Fixed for the player's life: it remounts for every run, so this is the run's own profile.
      const targetBufferSec = targetBufferFor(networkProfileRef.current?.());

      if (isHLSProvider(provider)) {
        // hls.js is not in the page's bundle; it is loaded here, with the provider. Vidstack reads
        // `config` only once this loader has resolved, so the config is built in it: the rule
        // controller wraps hls.js's own default, which needs the library.
        let library: typeof Hls | null = null;
        provider.library = async () => {
          const loaded = await import("hls.js");
          library = loaded.default;
          provider.config = {
            ...createHlsConfig(targetBufferSec),
            // Vidstack `load="play"` already defers network; allow hls.js to fetch on attach.
            autoStartLoad: true,
            // The adaptive profiles answer hls.js's own per-fragment question with the shared
            // rules, opening rung included; the fixed-quality control keeps the stock controller
            // and is pinned once the manifest is in.
            ...(abrAlgorithm !== "baseline"
              ? {
                  abrController: createRuleAbrController(
                    library.DefaultConfig.abrController,
                    abrAlgorithm,
                    targetBufferSec,
                    { fastStart, hints: readHints },
                  ),
                }
              : {}),
            // Playlists and segments resolve relative to the manifest and lose its query string,
            // so every request hls.js makes is stamped, with the profile in force at that moment.
            ...(runToken
              ? {
                  xhrSetup: (xhr: XMLHttpRequest, url: string) =>
                    xhr.open("GET", tagRunRequest(url, runTag()), true),
                }
              : {}),
          };
          return loaded;
        };

        provider.onInstance((hls) => {
          setHlsInstance(hls);
          if (abrAlgorithm === "baseline" && library) {
            hls.on(library.Events.MANIFEST_PARSED, () => pinHighestHls(hls));
          }
        });
      }

      if (isDASHProvider(provider)) {
        provider.config = createDashSettings(abrAlgorithm, targetBufferSec);
        // Not `() => import("dashjs")`: see `loadDashLibrary` — that left Vidstack without a dash.js
        // instance while dash.js's auto-create played the stream with its own ABR. Vidstack's type
        // wants the constructor itself under `default`; its loader also accepts the namespace.
        provider.library = loadDashLibrary;
        provider.onInstance((dash) => {
          setDashInstance(dash);

          // Vidstack's quality menu still calls dash.js 4's setQualityFor, which dash.js 5 removed;
          // without this, picking a quality from the player's own menu would throw.
          const legacy = dash as unknown as {
            setQualityFor?: unknown;
            setRepresentationForTypeByIndex?: (
              type: string,
              index: number,
              forceReplace?: boolean,
            ) => void;
          };
          if (
            typeof legacy.setQualityFor !== "function" &&
            legacy.setRepresentationForTypeByIndex
          ) {
            legacy.setQualityFor = (type: string, index: number, forceReplace?: boolean) =>
              legacy.setRepresentationForTypeByIndex?.(type, index, forceReplace);
          }

          if (runToken) {
            // Segment URLs come from the MPD's template and carry no query, so every request is
            // stamped on its way out, with the profile in force at that moment. Registered before
            // Vidstack attaches the source.
            const interceptable = dash as unknown as {
              addRequestInterceptor?: (
                interceptor: (request: { url: string }) => Promise<{ url: string }>,
              ) => void;
            };
            interceptable.addRequestInterceptor?.((request) => {
              request.url = tagRunRequest(request.url, runTag());
              return Promise.resolve(request);
            });
          }

          const start = () => {
            if (abrAlgorithm === "baseline") {
              pinHighestDash(dash);
              return;
            }

            const representations: Array<{ index?: number; bandwidth?: number; height?: number }> =
              dash.getRepresentationsByType?.("video") ?? [];
            if (representations.length === 0) {
              return;
            }

            // Video plus audio, the figure an HLS BANDWIDTH declares, and chosen by the same
            // function as on HLS, hints included, so both protocols open on the same rung.
            const audio = dashAudioBandwidth(dash);
            const levels = representations.map((representation, position) => ({
              index: representation.index ?? position,
              bitrateBps: (representation.bandwidth ?? 0) + audio,
              height: representation.height ?? 0,
            }));
            const startAt = openingIndex(levels, abrAlgorithm, "dash", {
              fastStart,
              hints: readHints,
            });
            dash.setRepresentationForTypeByIndex?.("video", startAt ?? 0, true);

            driverRef.current?.stop();
            driverRef.current = driveDash(dash, abrAlgorithm, targetBufferSec, SEGMENT_SEC, {
              fastStart,
              hints: readHints,
            });
          };

          dash.on?.("streamInitialized", start);
        });
      }
    },
    [abrAlgorithm, fastStart, runToken, runTag, readHints],
  );

  const onProviderSetup = useCallback(
    (provider: MediaProviderAdapter, _nativeEvent: MediaProviderSetupEvent) => {
      if (isVideoProvider(provider) || isHLSProvider(provider) || isDASHProvider(provider)) {
        setVideoElement(provider.video);
      }
    },
    [],
  );

  return (
    <div className="relative space-y-3">
      {error && <ErrorBanner message={error} />}
      <MediaPlayer
        key={`${streamingMethod}:${transcodeId ?? "source"}:${abrAlgorithm}:${fastStart ? "fast" : "fixed"}:${runNonce}`}
        className="aspect-video w-full overflow-hidden rounded-md bg-black shadow-sm media-player"
        title="Video"
        src={src}
        viewType="video"
        streamType="on-demand"
        logLevel="warn"
        crossOrigin
        playsInline
        load={loadStrategy}
        // The poster loads on its own as soon as the player is on screen; the media still waits.
        posterLoad="visible"
        preload="none"
        ref={playerRef}
        onProviderChange={onProviderChange}
        onProviderSetup={onProviderSetup}
        onError={(detail) => {
          const message = (detail as { message?: string })?.message || errorText(detail);
          setError(message);
          // The player reports; the parent decides whether another protocol is worth trying. It
          // owns `streamingMethod` and knows whether a measurement is in flight.
          onFatalError?.({ method: streamingMethod, message });
        }}
      >
        <MediaProvider>
          {posterUrl && <Poster className="vds-poster" src={posterUrl} alt="" />}
          {subtitleTracks.map((track) => (
            <Track
              key={track.id}
              id={track.id}
              src={track.url}
              kind="subtitles"
              label={track.label}
              language={track.language || "und"}
              type="vtt"
            />
          ))}
        </MediaProvider>
        <DefaultVideoLayout
          icons={defaultLayoutIcons}
          slots={{ googleCastButton: null }}
          translations={locale === "cs" ? CZECH_PLAYER_WORDS : undefined}
        />
      </MediaPlayer>
    </div>
  );
});
