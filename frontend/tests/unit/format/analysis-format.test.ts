import { createTranslator } from "next-intl";
import { describe, expect, it } from "vite-plus/test";

import {
  formatBitrate,
  formatSigned,
  isLadderKind,
  parseResolutionHeight,
} from "@/lib/analysisFormat";
import { createLabels } from "@/lib/labels";
import cs from "@/messages/cs.json";
import en from "@/messages/en.json";

describe("formatBitrate", () => {
  it("writes every rate in Mb/s, low rungs included", () => {
    expect(formatBitrate(1_000_000)).toBe("1.00 Mb/s");
    expect(formatBitrate(7_800_000)).toBe("7.80 Mb/s");
    expect(formatBitrate(150_000)).toBe("0.15 Mb/s");
  });

  it("shows a dash for values that were never measured", () => {
    expect(formatBitrate(null)).toBe("—");
    expect(formatBitrate(0)).toBe("—");
    expect(formatBitrate(Number.NaN)).toBe("—");
  });
});

describe("formatSigned", () => {
  it("keeps the sign on a delta and a dash for missing values", () => {
    expect(formatSigned(0.4249)).toBe("+0.42");
    expect(formatSigned(-8.1, 1)).toBe("-8.1");
    expect(formatSigned(0)).toBe("0.00");
    expect(formatSigned(undefined)).toBe("—");
  });
});

describe("parseResolutionHeight", () => {
  it("reads both separators and returns null instead of NaN", () => {
    expect(parseResolutionHeight("1920:1080")).toBe(1080);
    expect(parseResolutionHeight("1280x720")).toBe(720);
    expect(parseResolutionHeight("720p")).toBeNull();
    expect(parseResolutionHeight(null)).toBeNull();
  });
});

describe("ladder kinds", () => {
  it("knows exactly the three packaging runs and never labels a fourth as static", () => {
    expect(["static", "dynamic", "animation"].every(isLadderKind)).toBe(true);
    expect(isLadderKind("animationTuned")).toBe(false);
    const english = createLabels(
      createTranslator({ locale: "en", messages: en, namespace: "Labels" }),
    );
    const czech = createLabels(
      createTranslator({ locale: "cs", messages: cs, namespace: "Labels" }),
    );
    expect(english.ladder("dynamic")).toBe("Content-adaptive");
    expect(english.ladder("animation")).toBe("Animation-optimised");
    expect(czech.ladder("animation")).toBe("Animačně optimalizovaný");
    expect(english.ladder("mystery")).toBe("mystery");
    expect(czech.ladder("mystery")).toBe("mystery");
  });
});
