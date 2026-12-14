import { describe, expect, it } from "vitest";
import { analyzeBytes, blockSizeFor, nameMismatch, stringsOf } from "@/utils/file-inspector";
import { signatureById } from "@/utils/file-signatures";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52];

describe("blockSizeFor", () => {
  it("uses 256-byte blocks for small files and keeps at most 128 blocks", () => {
    expect(blockSizeFor(0)).toBe(256);
    expect(blockSizeFor(128 * 256)).toBe(256);
    expect(blockSizeFor(128 * 256 + 1)).toBe(512);
    expect(Math.ceil((30 * 1024 * 1024) / blockSizeFor(30 * 1024 * 1024))).toBeLessThanOrEqual(128);
  });
});

describe("analyzeBytes", () => {
  it("reports type, embedded files, entropy blocks and SHA-256", async () => {
    const data = new Uint8Array(2048);
    data.set(PNG, 0);
    data.set(PNG, 1024);
    const result = await analyzeBytes(data);
    expect(result.types[0]).toBe("png");
    expect(result.embedded).toEqual([{ offset: 1024, id: "png" }]);
    expect(result.blockSize).toBe(256);
    expect(result.blocks).toHaveLength(8);
    expect(result.entropy).toBeGreaterThan(0);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("handles an empty file", async () => {
    const result = await analyzeBytes(new Uint8Array());
    expect(result.types).toEqual([]);
    expect(result.embedded).toEqual([]);
    expect(result.blocks).toEqual([]);
    // SHA-256 of no bytes, from FIPS 180-4 examples and `shasum -a 256 /dev/null`.
    expect(result.sha256).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
});

describe("stringsOf", () => {
  it("finds strings in both encodings", () => {
    const data = new Uint8Array([...Array.from("hello", (c) => c.charCodeAt(0)), 0xff, ...Array.from("wide", (c) => [c.charCodeAt(0), 0]).flat()]);
    expect(stringsOf(data, 4).map((s) => s.encoding)).toEqual(["ascii", "utf16le"]);
  });
});

describe("nameMismatch", () => {
  const png = [signatureById("png")];
  it("reports a PNG named .jpg", () => {
    expect(nameMismatch("photo.jpg", png)).toBe("The name says .jpg, the content is PNG.");
  });
  it("accepts matching names, other spellings, and names without an extension", () => {
    expect(nameMismatch("image.PNG", png)).toBeNull();
    expect(nameMismatch("photo.jpeg", [signatureById("jpeg")])).toBeNull();
    expect(nameMismatch("README", png)).toBeNull();
    expect(nameMismatch("notes.txt", [])).toBeNull();
  });
});
