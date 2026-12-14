import { describe, expect, it } from "vite-plus/test";

import {
  bufferedByRung,
  reachedEndOfMedia,
  recordSegment,
  type BufferedSegment,
} from "@/lib/bufferedRungs";

describe("the end of the video", () => {
  // Violet over DASH: 31.16 s of media buffered, a reported duration of 31.6 s.
  const atEnd = {
    bufferedEndSec: 31.16,
    lastSegmentEndSec: 31.16,
    durationSec: 31.6,
    segmentSec: 6,
  };

  it("is reached when the last segment is in and the playhead is at the buffered end", () => {
    expect(reachedEndOfMedia({ ...atEnd, currentSec: 31.15 })).toBe(true);
  });

  it("is not reached while buffered media is still ahead of the playhead", () => {
    expect(reachedEndOfMedia({ ...atEnd, currentSec: 30 })).toBe(false);
  });

  it("is not reached while a segment is still to come", () => {
    expect(
      reachedEndOfMedia({ ...atEnd, bufferedEndSec: 24, lastSegmentEndSec: 24, currentSec: 24 }),
    ).toBe(false);
  });

  it("needs the source file's buffer to reach the duration itself", () => {
    const source = { segmentSec: 0, durationSec: 31.6, currentSec: 31 };
    expect(reachedEndOfMedia({ ...source, bufferedEndSec: 31, lastSegmentEndSec: 31 })).toBe(false);
    expect(
      reachedEndOfMedia({
        ...source,
        bufferedEndSec: 31.5,
        lastSegmentEndSec: 31.5,
        currentSec: 31.45,
      }),
    ).toBe(true);
  });
});

const segment = (startSec: number, bitrate: number, label: string): BufferedSegment => ({
  startSec,
  endSec: startSec + 6,
  bitrate,
  label,
});

describe("the buffer split by rung", () => {
  // Segment 0 at 1080p, segments 1 to 4 at 720p: what the player holds after a 4G start.
  const segments = [
    segment(0, 950_000, "1080p"),
    ...[6, 12, 18, 24].map((s) => segment(s, 520_000, "720p")),
  ];

  it("counts the seconds of each rung between the playhead and the end of the buffer", () => {
    expect(bufferedByRung(segments, 2, 30)).toEqual([
      { bitrate: 520_000, label: "720p", seconds: 24 },
      { bitrate: 950_000, label: "1080p", seconds: 4 },
    ]);
  });

  it("leaves out what has already played and what is beyond the buffer", () => {
    expect(bufferedByRung(segments, 8, 14)).toEqual([
      { bitrate: 520_000, label: "720p", seconds: 6 },
    ]);
  });

  it("replaces a segment fetched again at another rung", () => {
    const refetched = recordSegment(segments, segment(12, 950_000, "1080p"));
    expect(refetched).toHaveLength(5);
    expect(bufferedByRung(refetched, 12, 18)).toEqual([
      { bitrate: 950_000, label: "1080p", seconds: 6 },
    ]);
  });
});
