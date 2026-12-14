import { describe, expect, it } from "vitest";
import { text, toText, type Operation } from "@/utils/recipe/ops";
import { MAGIC_MAX_MS, MAGIC_MAX_TRIES, readability, runMagic } from "@/utils/recipe/magic";

// gzip of {"a":1} with mtime 0, from Python: base64.b64encode(gzip.compress(b'{"a":1}', mtime=0))
const GZIP_JSON = "H4sIAAAAAAAC/6tWSlSyMqwFAK+sG1YHAAAA";
const instant = async () => {};

describe("readability", () => {
  it("ranks English and JSON above encoded text and bytes", () => {
    expect(readability(text("The quick brown fox jumps over the lazy dog."))).toBeGreaterThanOrEqual(60);
    expect(readability(text('{"a":1}'))).toBeGreaterThanOrEqual(60);
    expect(readability(text("68656c6c6f20776f726c64"))).toBeLessThan(60);
    expect(readability(text(GZIP_JSON))).toBeLessThan(60);
    expect(readability({ kind: "bytes", bytes: new Uint8Array([0x1f, 0x8b, 0, 0xff]) })).toBeLessThan(30);
  });
});

describe("runMagic", () => {
  it("suggests From Base64 then Gunzip for base64 gzip", async () => {
    const result = await runMagic(text(GZIP_JSON), { yieldToUi: instant });
    expect(result.suggestions[0].steps.map((s) => s.opId)).toEqual(["from-base64", "gunzip"]);
    expect(toText(result.suggestions[0].output)).toBe('{"a":1}');
  });

  it("suggests From Hex for hex text", async () => {
    const result = await runMagic(text("68656c6c6f20776f726c64"), { yieldToUi: instant });
    expect(result.suggestions[0].steps.map((s) => s.opId)).toEqual(["from-hex"]);
    expect(toText(result.suggestions[0].output)).toBe("hello world");
  });

  it("returns no chain for plain English", async () => {
    const result = await runMagic(text("The quick brown fox jumps over the lazy dog."), { yieldToUi: instant });
    expect(result.suggestions).toEqual([]);
    expect(result.inputScore).toBeGreaterThanOrEqual(60);
  });

  it("finds a three-step chain", async () => {
    const hex = Array.from(new TextEncoder().encode(GZIP_JSON), (b) => b.toString(16).padStart(2, "0")).join("");
    const result = await runMagic(text(hex), { yieldToUi: instant });
    expect(result.suggestions[0].steps.map((s) => s.opId)).toEqual(["from-hex", "from-base64", "gunzip"]);
  });

  // An operation that always matches and always gives new output, so only the limits stop the search.
  const endless: Operation = {
    id: "grow",
    name: "Grow",
    category: "Text",
    args: [],
    example: "",
    run: (d) => text(`${toText(d)}x`),
    magic: { detect: () => true },
  };
  const many = Array.from({ length: 20 }, (_, i) => ({ ...endless, id: `grow-${i}`, run: (d: Parameters<Operation["run"]>[0]) => text(`${toText(d)}${i}`) }));

  it("stops after the try limit", async () => {
    const result = await runMagic(text("a"), { operations: many, yieldToUi: instant, now: () => 0 });
    expect(result.tries).toBe(MAGIC_MAX_TRIES);
    expect(result.stop).toBe("tries");
  });

  it("stops at the time limit with a fake clock", async () => {
    let clock = 0;
    // Each try takes 30 ms of fake time.
    const slow = many.map((o) => ({ ...o, run: (d: Parameters<Operation["run"]>[0]) => ((clock += 30), o.run(d)) }));
    const result = await runMagic(text("a"), { operations: slow, yieldToUi: instant, now: () => clock });
    expect(result.stop).toBe("time");
    expect(result.tries).toBe(Math.ceil(MAGIC_MAX_MS / 30));
    expect(result.ms).toBeGreaterThanOrEqual(MAGIC_MAX_MS);
  });

  it("yields to the UI between tries", async () => {
    let yields = 0;
    const result = await runMagic(text("a"), { operations: many, maxTries: 10, now: () => 0, yieldToUi: async () => void yields++ });
    expect(yields).toBe(result.tries);
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await runMagic(text("a"), { operations: many, signal: controller.signal, yieldToUi: instant });
    expect(result).toMatchObject({ stop: "aborted", tries: 0 });
  });
});
