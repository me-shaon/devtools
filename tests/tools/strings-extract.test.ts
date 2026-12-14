import { describe, expect, it } from "vitest";
import { extractStrings } from "@/utils/strings-extract";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? Array.from(p, (c) => c.charCodeAt(0)) : p)));
const utf16 = (s: string) => Array.from(s).flatMap((c) => [c.charCodeAt(0), 0]);

describe("extractStrings", () => {
  // Expected offsets checked with Xcode `strings -a -t d -n 4` and `-n 3` on the same bytes.
  it("finds hello at its offset and skips abc with min length 4", () => {
    const data = bytes([0, 1], "abc", [0xff], "hello", [0]);
    expect(extractStrings(data, { minLength: 4 })).toEqual([{ offset: 6, text: "hello", encoding: "ascii" }]);
  });

  it("keeps a short run when the min length allows it", () => {
    const data = bytes([0, 1], "abc", [0xff], "hello", [0]);
    expect(extractStrings(data, { minLength: 3 }).map((s) => s.text)).toEqual(["abc", "hello"]);
  });

  it("finds UTF-16LE text", () => {
    const data = bytes([0xff, 0xfe], utf16("hi there"), [0, 0]);
    expect(extractStrings(data, { encoding: "utf16le" })).toEqual([{ offset: 2, text: "hi there", encoding: "utf16le" }]);
    expect(extractStrings(data, { encoding: "ascii" })).toEqual([]);
  });

  it("finds UTF-16LE text at an odd offset", () => {
    const data = bytes([0x01], utf16("wide text"));
    expect(extractStrings(data, { encoding: "utf16le" })).toEqual([{ offset: 1, text: "wide text", encoding: "utf16le" }]);
  });

  it("sorts both encodings by offset", () => {
    const data = bytes(utf16("first"), [0xff], "second", [0]);
    expect(extractStrings(data, { encoding: "both" }).map((s) => [s.offset, s.encoding])).toEqual([
      [0, "utf16le"],
      [11, "ascii"],
    ]);
  });

  it("keeps tabs and stops at the limit", () => {
    const data = bytes("a\tbcd", [0], "efgh", [0], "ijkl");
    expect(extractStrings(data)[0].text).toBe("a\tbcd");
    expect(extractStrings(data, { limit: 2 })).toHaveLength(2);
  });

  it("returns nothing for empty data", () => {
    expect(extractStrings(new Uint8Array(), { encoding: "both" })).toEqual([]);
  });
});
