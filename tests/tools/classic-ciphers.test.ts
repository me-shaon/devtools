import { describe, expect, it } from "vitest";
import {
  AFFINE_A_VALUES,
  affine,
  atbash,
  bruteAffine,
  bruteCaesar,
  bruteXorSingleByte,
  caesar,
  englishScore,
  railFence,
  rot13,
  rot47,
  vigenere,
  xorBytes,
} from "@/utils/classic-ciphers";

// Vectors not from a spec were checked with an independent python3 implementation.
const SENTENCE = "Cryptography is the practice of keeping secrets safe from prying eyes.";

describe("rot13 and rot47", () => {
  it("rotates letters by 13 and gives the input back when applied twice", () => {
    expect(rot13("Hello")).toBe("Uryyb");
    expect(rot13(rot13("Hello, World 42!"))).toBe("Hello, World 42!");
  });

  it("rotates printable ASCII by 47", () => {
    expect(rot47("Hello")).toBe("w6==@");
    expect(rot47(rot47("a b~!"))).toBe("a b~!");
  });
});

describe("caesar", () => {
  it("shifts letters only and keeps case", () => {
    expect(caesar("abc", 3)).toBe("def");
    expect(caesar("abc", -1)).toBe("zab");
    expect(caesar("abc", 27)).toBe("bcd");
    expect(caesar("Hi, Zed!", 1)).toBe("Ij, Afe!");
  });
});

describe("vigenere", () => {
  it("matches the Wikipedia example", () => {
    // Source: Wikipedia, "Vigenère cipher".
    expect(vigenere("ATTACKATDAWN", "LEMON", "encrypt")).toBe("LXFOPVEFRNHR");
    expect(vigenere("LXFOPVEFRNHR", "lemon", "decrypt")).toBe("ATTACKATDAWN");
  });

  it("skips non-letters without using a key letter", () => {
    expect(vigenere("Attack at dawn!", "LEMON", "encrypt")).toBe("Lxfopv ef rnhr!");
    expect(vigenere("Lxfopv ef rnhr!", "le-mon", "decrypt")).toBe("Attack at dawn!");
  });

  it("rejects a key without letters", () => {
    expect(() => vigenere("abc", "123", "encrypt")).toThrow(/at least one letter/);
  });
});

describe("atbash", () => {
  it("mirrors the alphabet", () => {
    expect(atbash("Hello, World")).toBe("Svool, Dliow");
  });
});

describe("affine", () => {
  it("matches the Wikipedia example", () => {
    // Source: Wikipedia, "Affine cipher", a=5 b=8.
    expect(affine("AFFINE CIPHER", 5, 8, "encrypt")).toBe("IHHWVC SWFRCP");
    expect(affine("IHHWVC SWFRCP", 5, 8, "decrypt")).toBe("AFFINE CIPHER");
  });

  it("throws when a is not coprime with 26", () => {
    expect(() => affine("abc", 13, 1, "encrypt")).toThrow(/coprime/);
    expect(() => affine("abc", 2, 1, "decrypt")).toThrow(/coprime/);
    expect(AFFINE_A_VALUES).toHaveLength(12);
  });
});

describe("railFence", () => {
  it("matches the Wikipedia example", () => {
    // Source: Wikipedia, "Rail fence cipher", 3 rails.
    expect(railFence("WEAREDISCOVEREDFLEEATONCE", 3, "encrypt")).toBe("WECRLTEERDSOEEFEAOCAIVDEN");
    expect(railFence("WECRLTEERDSOEEFEAOCAIVDEN", 3, "decrypt")).toBe("WEAREDISCOVEREDFLEEATONCE");
  });

  it("supports an offset and round-trips", () => {
    expect(railFence("WEAREDISCOVEREDFLEEATONCE", 3, "encrypt", 1)).toBe("RSEFACWAEICVRDLETNEEDOEEO");
    expect(railFence("Hello, World!", 4, "encrypt", 2)).toBe("oll,rdHl o!eW");
    expect(railFence("oll,rdHl o!eW", 4, "decrypt", 2)).toBe("Hello, World!");
  });

  it("rejects fewer than 2 rails", () => {
    expect(() => railFence("abc", 1, "encrypt")).toThrow(/2 or more/);
  });
});

describe("xorBytes", () => {
  it("repeats the key", () => {
    const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    const enc = new TextEncoder();
    expect(hex(xorBytes(enc.encode("Hi"), Uint8Array.of(0x42)))).toBe("0a2b");
    expect(hex(xorBytes(enc.encode("Hello"), enc.encode("key")))).toBe("230015070a");
    expect(() => xorBytes(enc.encode("a"), new Uint8Array(0))).toThrow(/empty/);
  });
});

describe("brute force", () => {
  it("ranks the Caesar shift that encrypted English text first", () => {
    const results = bruteCaesar(caesar(SENTENCE, 7));
    expect(results).toHaveLength(25);
    expect(results[0]).toMatchObject({ key: "7", output: SENTENCE });
  });

  it("ranks the Affine key first", () => {
    const results = bruteAffine(affine(SENTENCE, 5, 8, "encrypt"));
    expect(results).toHaveLength(311);
    expect(results[0]).toMatchObject({ key: "a=5 b=8", output: SENTENCE });
  });

  it("ranks the single XOR byte first", () => {
    const data = xorBytes(new TextEncoder().encode(SENTENCE), Uint8Array.of(0x42));
    const results = bruteXorSingleByte(data);
    expect(results).toHaveLength(255);
    expect(results[0]).toMatchObject({ key: "42", output: SENTENCE });
  });

  it("keeps only outputs with the crib", () => {
    const data = xorBytes(new TextEncoder().encode(SENTENCE), Uint8Array.of(0x42));
    const results = bruteXorSingleByte(data, { crib: "SECRETS" });
    expect(results.map((r) => r.key)).toEqual(["42", "62"]);
  });

  it("scores English above shifted text and empty text at 0", () => {
    expect(englishScore(SENTENCE)).toBeGreaterThan(englishScore(caesar(SENTENCE, 3)));
    expect(englishScore("")).toBe(0);
    expect(englishScore("1234")).toBe(0);
  });
});
