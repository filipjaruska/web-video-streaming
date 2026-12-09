import { describe, expect, it } from "vite-plus/test";

import { createFormat } from "@/lib/localeFormat";

describe("number formatting by language", () => {
  const en = createFormat("en");
  const cs = createFormat("cs");

  it("writes a decimal comma in Czech and leaves English as it was", () => {
    expect(en.bitrate(4_500_000)).toBe("4.50 Mb/s");
    expect(cs.bitrate(4_500_000)).toBe("4,50 Mb/s");
    expect(cs.percent(0.123)).toBe("12,3 %");
    expect(cs.number(92.345, 1)).toBe("92,3");
  });

  it("keeps the sign and the minus of a change", () => {
    expect(cs.table.signed(-12.34)).toBe("−12,34");
    expect(cs.table.signed(0.004)).toBe("0,00");
    expect(cs.signed(1.5, 1)).toBe("+1,5");
  });

  it("keeps the rounding of toFixed", () => {
    expect(cs.toFixed(1.005, 2)).toBe((1.005).toFixed(2).replace(".", ","));
  });

  it("spells short durations the way each language does", () => {
    expect(en.durationShort(45)).toBe("~45s");
    expect(cs.durationShort(45)).toBe("~45 s");
    expect(cs.durationShort(12 * 60)).toBe("~12 min");
    expect(cs.durationShort(3600 + 5 * 60)).toBe("~1 h 05 min");
  });

  it("keeps whole ticks as they are and writes fractions with a comma", () => {
    expect(cs.mbpsTick(2)).toBe("2");
    expect(cs.mbpsTick(0.5)).toBe("0,5");
  });
});
