import { describe, expect, it } from "vite-plus/test";

import { bindText } from "@/lib/typography";

const NBSP = " ";

describe("bindText", () => {
  it("keeps a number with its unit in every language", () => {
    expect(bindText("4G od 5 s a 90 % odhadu", "en")).toBe(`4G od 5${NBSP}s a 90${NBSP}% odhadu`);
    expect(bindText("at 2 Mb/s, 16 kB blocks", "en")).toBe(`at 2${NBSP}Mb/s, 16${NBSP}kB blocks`);
  });

  it("leaves a word that only starts with a unit letter alone", () => {
    expect(bindText("36 samples", "en")).toBe("36 samples");
  });

  it("keeps Czech one-letter words with the next word, two in a row included", () => {
    expect(bindText("se jinak i kazí a v zásobníku", "cs")).toBe(
      `se jinak i${NBSP}kazí a${NBSP}v${NBSP}zásobníku`,
    );
    expect(bindText("V tomto kroku", "cs")).toBe(`V${NBSP}tomto kroku`);
  });

  it("binds no one-letter words in English", () => {
    expect(bindText("a video and a ladder", "en")).toBe("a video and a ladder");
  });
});
