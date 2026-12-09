import { describe, expect, it } from "vite-plus/test";

import cs from "@/messages/cs.json";
import en from "@/messages/en.json";

type Tree = { [key: string]: string | Tree };

/** Every message as its dotted key and text. */
function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      out.set(path, value);
    } else {
      for (const [inner, text] of flatten(value, path)) {
        out.set(inner, text);
      }
    }
  }
  return out;
}

/**
 * The ICU arguments and rich-text tags a message expects, so both languages get the same values.
 * An argument is `{name}` or `{name, plural, …}`; the branches of a plural, which Czech has more of,
 * are not arguments.
 */
function placeholders(message: string): string[] {
  const args = [...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((match) => `{${match[1]}}`);
  const tags = [...message.matchAll(/<(\w+)>/g)].map((match) => `<${match[1]}>`);
  return [...new Set([...args, ...tags])].toSorted();
}

describe("messages", () => {
  const english = flatten(en);
  const czech = flatten(cs);

  it("gives Czech exactly the keys of English", () => {
    expect([...czech.keys()].toSorted()).toEqual([...english.keys()].toSorted());
  });

  it("uses the same placeholders in both languages", () => {
    for (const [key, text] of english) {
      expect(placeholders(czech.get(key) ?? ""), key).toEqual(placeholders(text));
    }
  });

  it("leaves no Czech message empty", () => {
    for (const [key, text] of czech) {
      expect(text.trim(), key).not.toBe("");
    }
  });
});
