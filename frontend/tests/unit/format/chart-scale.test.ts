import { describe, expect, it } from "vite-plus/test";

import { formatMbpsTick, logDomain, logTicks, niceTicks, timeTicks } from "@/lib/chartScale";

describe("linear axis", () => {
  it("puts ticks on round steps and widens the domain to them", () => {
    expect(niceTicks(0.5, 2.6)).toEqual({ domain: [0, 3], ticks: [0, 1, 2, 3] });
    expect(niceTicks(-0.25, 1.05)).toEqual({ domain: [-0.5, 1.5], ticks: [-0.5, 0, 0.5, 1, 1.5] });
    expect(niceTicks(-1.8, 3.5).ticks).toEqual([-2, 0, 2, 4]);
  });

  it("gives a flat series a range around its value", () => {
    expect(niceTicks(0, 0).ticks).toContain(0);
  });

  it("steps a time axis in seconds a viewer counts in", () => {
    expect(timeTicks(31.1)).toEqual([0, 10, 20, 30]);
    expect(timeTicks(30)).toEqual([0, 5, 10, 15, 20, 25, 30]);
  });
});

describe("log bitrate axis", () => {
  it("pads the domain around the data and ignores non-positive values", () => {
    const [low, high] = logDomain([0, 0.2, 4]);
    expect(low).toBeCloseTo(0.2 / 1.15);
    expect(high).toBeCloseTo(4 * 1.15);
  });

  it("puts ticks on 1, 2 and 5 of each decade inside the domain", () => {
    expect(logTicks([0.15, 4.6])).toEqual([0.2, 0.5, 1, 2]);
    expect(logTicks([0.05, 12])).toEqual([0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10]);
  });

  it("writes sub-megabit ticks with the digits they need", () => {
    expect(formatMbpsTick(0.05)).toBe("0.05");
    expect(formatMbpsTick(0.2)).toBe("0.2");
    expect(formatMbpsTick(2)).toBe("2");
  });
});
