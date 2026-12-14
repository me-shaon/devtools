import { describe, expect, it } from "vitest";
import { byteHistogram, charFrequency, describeEntropy, englishChiSquare, entropyBlocks, shannonEntropy } from "@/utils/entropy";

const bytes = (text: string) => new TextEncoder().encode(text);

// Expected values checked with Python: -sum(p * log2(p)) over collections.Counter.
describe("shannonEntropy", () => {
  it("is 0 for empty and constant input", () => {
    expect(shannonEntropy(new Uint8Array())).toBe(0);
    expect(shannonEntropy(bytes("aaaa"))).toBe(0);
  });

  it("is 8 when every byte value appears once", () => {
    expect(shannonEntropy(Uint8Array.from({ length: 256 }, (_, i) => i))).toBe(8);
  });

  it("is 1 for two symbols in equal numbers", () => {
    expect(shannonEntropy(bytes("ab".repeat(50)))).toBeCloseTo(1, 10);
  });

  it("matches Python for mixed text", () => {
    expect(shannonEntropy(bytes("Hello, world!"))).toBeCloseTo(3.180832987205441, 10);
  });
});

describe("entropyBlocks", () => {
  it("returns one value per block, with a short last block", () => {
    const blocks = entropyBlocks(new Uint8Array(1000));
    expect(blocks).toHaveLength(4);
    expect(blocks.every((b) => b === 0)).toBe(true);
  });

  it("uses the given block size", () => {
    const data = Uint8Array.from({ length: 512 }, (_, i) => (i < 256 ? 0 : i - 256));
    expect(entropyBlocks(data, 256)).toEqual([0, 8]);
    expect(entropyBlocks(new Uint8Array())).toEqual([]);
  });
});

describe("byteHistogram", () => {
  it("counts each byte value", () => {
    const counts = byteHistogram(bytes("abca"));
    expect(counts).toHaveLength(256);
    expect(counts[97]).toBe(2);
    expect(counts[98]).toBe(1);
    expect(counts[0]).toBe(0);
  });
});

describe("charFrequency", () => {
  it("sorts by count and gives percentages", () => {
    const rows = charFrequency("Hello");
    expect(rows[0]).toEqual({ symbol: "l", count: 2, percent: 40 });
    expect(rows.map((r) => r.symbol)).toEqual(["l", "H", "e", "o"]);
  });

  it("folds case when not case sensitive", () => {
    expect(charFrequency("aAb", { caseSensitive: false })[0]).toEqual({ symbol: "a", count: 2, percent: (2 / 3) * 100 });
    expect(charFrequency("aAb")).toHaveLength(3);
  });

  it("skips non-letters when letters only", () => {
    const rows = charFrequency("a1 b2 é!", { lettersOnly: true });
    expect(rows.map((r) => r.symbol)).toEqual(["a", "b", "é"]);
    expect(rows[0].percent).toBeCloseTo(100 / 3, 10);
  });

  it("counts a grapheme cluster as one symbol", () => {
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
    expect(charFrequency(`${family}${family}é`)).toEqual([
      { symbol: family, count: 2, percent: (2 / 3) * 100 },
      { symbol: "é", count: 1, percent: (1 / 3) * 100 },
    ]);
  });

  it("returns no rows for empty text", () => {
    expect(charFrequency("")).toEqual([]);
  });
});

describe("englishChiSquare", () => {
  const english = "The quick brown fox jumps over the lazy dog while the farmer watches from the window of his house near the river.";
  const rot13 = english.replace(/[a-z]/gi, (c) => {
    const base = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });

  it("scores English lower than the same text after ROT13", () => {
    // Values from Python with the same frequency table.
    expect(englishChiSquare(english)).toBeCloseTo(52.07511639446712, 8);
    expect(englishChiSquare(rot13)).toBeCloseTo(459.6926537210664, 8);
  });

  it("returns Infinity when there are no letters", () => {
    expect(englishChiSquare("123 !?")).toBe(Infinity);
  });
});

describe("describeEntropy", () => {
  it("names each range", () => {
    expect(describeEntropy(0)).toBe("Constant");
    expect(describeEntropy(1)).toBe("Repetitive");
    expect(describeEntropy(4.2)).toBe("Plain text");
    expect(describeEntropy(6)).toBe("Encoded or binary");
    expect(describeEntropy(7.9)).toBe("Compressed or encrypted");
  });
});
