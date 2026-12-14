import { createRequire } from "node:module";
import { gunzipSync, gzipSync, deflateSync, deflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  compressBytes,
  decodeUtf8,
  decompress,
  detectArchive,
  detectFormat,
  FORMAT_CAPS,
  gzipOriginalName,
  hexPreview,
  listArchive,
  lzStringCompress,
  lzStringDecompress,
  OutputTooLargeError,
  parseEncodedInput,
  ratioLabel,
  type CompressionFormat,
} from "@/utils/compression";

// The web build of brotli-wasm fetches its .wasm file, which Node cannot do. Use the Node build here.
vi.mock("brotli-wasm", () => ({ default: Promise.resolve(createRequire(import.meta.url)("brotli-wasm")) }));

const text = "Hello, compression! ".repeat(20);
const bytes = new TextEncoder().encode(text);
const toBase64 = (data: Uint8Array) => Buffer.from(data).toString("base64");
const asBytes = (data: Buffer) => new Uint8Array(data);

describe("detectFormat", () => {
  it("finds gzip, zlib, and falls back to raw deflate", () => {
    expect(detectFormat(asBytes(gzipSync(bytes)))).toBe("gzip");
    expect(detectFormat(asBytes(deflateSync(bytes)))).toBe("deflate");
    expect(detectFormat(asBytes(deflateSync(bytes, { level: 9 })))).toBe("deflate");
    expect(detectFormat(asBytes(deflateRawSync(bytes)))).toBe("deflate-raw");
  });

  it("does not take a 0x78 byte with a bad header checksum as zlib", () => {
    expect(detectFormat(new Uint8Array([0x78, 0x00, 0x01]))).toBe("deflate-raw");
  });
});

describe("parseEncodedInput", () => {
  it("reads standard Base64 with whitespace", () => {
    const encoded = toBase64(asBytes(gzipSync(bytes)));
    const parsed = parseEncodedInput(`  ${encoded.slice(0, 10)}\n${encoded.slice(10)}  `);
    expect(parsed.encoding).toBe("base64");
    expect(parsed.bytes[0]).toBe(0x1f);
  });

  it("reads URL-safe Base64 without padding", () => {
    const encoded = Buffer.from(gzipSync(bytes)).toString("base64url");
    expect(parseEncodedInput(encoded).bytes).toEqual(asBytes(gzipSync(bytes)));
  });

  it("reads hex with spaces and a 0x prefix", () => {
    const gz = asBytes(gzipSync(bytes));
    const hex = Buffer.from(gz).toString("hex");
    expect(parseEncodedInput(hex).encoding).toBe("hex");
    expect(parseEncodedInput(`0x${hex.match(/../g)!.join(" ")}`).bytes).toEqual(gz);
  });

  it("decodes Base64 twice when the inner text is gzip Base64 (Kubernetes Secret data)", () => {
    const helm = toBase64(asBytes(gzipSync(bytes)));
    const parsed = parseEncodedInput(Buffer.from(helm).toString("base64"));
    expect(parsed.nested).toBe(true);
    expect(parsed.bytes[0]).toBe(0x1f);
  });

  it("rejects text that is neither Base64 nor hex", () => {
    expect(() => parseEncodedInput("not base64!")).toThrow(/Base64 or hex/);
  });
});

describe("compress and decompress", () => {
  it.each(["gzip", "deflate", "deflate-raw"] as const)("round-trips %s", async (format) => {
    const compressed = await compressBytes(bytes, format);
    expect(compressed.length).toBeLessThan(bytes.length);
    const result = await decompress(compressed, "auto");
    expect(result.format).toBe(format);
    expect(decodeUtf8(result.bytes)).toBe(text);
  });

  it("reads data that Node's zlib made", async () => {
    const result = await decompress(asBytes(gzipSync(bytes)), "auto");
    expect(decodeUtf8(result.bytes)).toBe(text);
  });

  it("uses the format the user picks", async () => {
    const raw = asBytes(deflateRawSync(bytes));
    expect(decodeUtf8((await decompress(raw, "deflate-raw")).bytes)).toBe(text);
    await expect(decompress(raw, "gzip")).rejects.toThrow(/not valid GZIP/);
  });

  it("explains corrupt input", async () => {
    const gz = asBytes(gzipSync(bytes));
    await expect(decompress(gz.subarray(0, gz.length - 12), "auto")).rejects.toThrow(/not valid GZIP/);
    await expect(decompress(new TextEncoder().encode("plain text"), "auto")).rejects.toThrow(/not GZIP, zlib, or raw deflate/);
  });

  it("stops when the output passes the limit", async () => {
    const bomb = asBytes(gzipSync(new Uint8Array(200_000)));
    await expect(decompress(bomb, "auto", 100_000)).rejects.toBeInstanceOf(OutputTooLargeError);
  });
});

describe("helpers", () => {
  it("reads the original file name from a gzip header", () => {
    // FNAME flag (0x08) followed by a zero-terminated name.
    const header = [0x1f, 0x8b, 0x08, 0x08, 0, 0, 0, 0, 0, 0x03, ...new TextEncoder().encode("notes.txt"), 0];
    expect(gzipOriginalName(new Uint8Array(header))).toBe("notes.txt");
    expect(gzipOriginalName(asBytes(gzipSync(bytes)))).toBeUndefined();
  });

  it("returns null for bytes that are not UTF-8", () => {
    expect(decodeUtf8(new Uint8Array([0xff, 0xfe, 0x00]))).toBeNull();
  });

  it("shows hex and limits the preview", () => {
    expect(hexPreview(new Uint8Array([0, 15, 255]))).toBe("00 0f ff");
    expect(hexPreview(new Uint8Array(40), 16).split("\n")).toHaveLength(1);
  });

  it("states the ratio as a share of the original size", () => {
    expect(ratioLabel(25, 100)).toBe("25% of original");
    expect(ratioLabel(10, 0)).toBe("");
  });
});

// Fixtures for "hello hello hello\n", made on macOS with brotli 1.2.0, zstd 1.5.7, lz4 1.10.0 and bzip2 1.0.8:
// printf 'hello hello hello\n' > h.txt; brotli -c h.txt | base64 (and the same with zstd -c, lz4 -c, bzip2 -c)
const HELLO = "hello hello hello\n";
const CLI_FIXTURES: Record<"brotli" | "zstd" | "lz4" | "bzip2", string> = {
  brotli: "IUQABGhlbGxvIGhlbGxvIGhlbGxvCgM=",
  zstd: "KLUv/SQSbQAAOGhlbGxvIAoBADFKEaOqdM4=",
  lz4: "BCJNGGRApw8AAABjaGVsbG8gBgBQZWxsbwoAAAAAxlnYWw==",
  bzip2: "QlpoOTFBWSZTWeW18wkAAARRAAAQQAACRKAAIbUYDAKQacKjC7kinChIctr5hIA=",
};
const fromBase64 = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));
const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

describe("Brotli, Zstandard, LZ4 and bzip2", () => {
  it.each(Object.entries(CLI_FIXTURES))("decompresses the %s CLI fixture", async (format, b64) => {
    const result = await decompress(fromBase64(b64), format as CompressionFormat);
    expect(decodeUtf8(result.bytes)).toBe(HELLO);
  });

  it("finds Zstandard, LZ4 and bzip2 from their magic bytes", async () => {
    expect(detectFormat(fromBase64(CLI_FIXTURES.zstd))).toBe("zstd");
    expect(detectFormat(fromBase64(CLI_FIXTURES.lz4))).toBe("lz4");
    expect(detectFormat(fromBase64(CLI_FIXTURES.bzip2))).toBe("bzip2");
    expect(decodeUtf8((await decompress(fromBase64(CLI_FIXTURES.bzip2), "auto")).bytes)).toBe(HELLO);
  });

  it("never finds Brotli, which has no magic bytes", () => {
    expect(detectFormat(fromBase64(CLI_FIXTURES.brotli))).toBe("deflate-raw");
  });

  it.each(["brotli", "zstd", "lz4"] as const)("round-trips 10 KB of random bytes with %s", async (format) => {
    expect(FORMAT_CAPS[format].compress).toBe(true);
    const input = randomBytes(10 * 1024);
    const compressed = await compressBytes(input, format);
    expect((await decompress(compressed, format)).bytes).toEqual(input);
  });

  it("round-trips text that compresses well with LZ4, which also needs a long match", async () => {
    const input = new TextEncoder().encode("abcdefgh".repeat(5000));
    const compressed = await compressBytes(input, "lz4");
    expect(compressed.length).toBeLessThan(input.length / 10);
    expect(Buffer.from((await decompress(compressed, "auto")).bytes).equals(Buffer.from(input))).toBe(true);
  });

  it("reads bzip2 but does not write it", async () => {
    expect(FORMAT_CAPS.bzip2).toEqual({ compress: false, decompress: true });
    await expect(compressBytes(new Uint8Array(1), "bzip2")).rejects.toThrow(/cannot write bzip2/);
  });

  // head -c 1000000 /dev/zero | bzip2 -c | base64
  const BZIP2_ZEROS = "QlpoOTFBWSZTWXnTnkgAB6jAQMAAAAIACCAAMMwJqmmVJDapSQ8XckU4UJB5055I";

  it("decodes a bzip2 stream that expands a lot, and two streams in a row", async () => {
    const zeros = (await decompress(fromBase64(BZIP2_ZEROS), "bzip2")).bytes;
    expect(zeros.length).toBe(1_000_000);
    expect(zeros.every((b) => b === 0)).toBe(true);
    const two = new Uint8Array([...fromBase64(CLI_FIXTURES.bzip2), ...fromBase64(CLI_FIXTURES.bzip2)]);
    expect(decodeUtf8((await decompress(two, "bzip2")).bytes)).toBe(HELLO + HELLO);
  });

  it.each(Object.entries(CLI_FIXTURES))("rejects %s data that is cut short or damaged", async (format, b64) => {
    const bytes = fromBase64(b64);
    await expect(decompress(bytes.subarray(0, bytes.length - 6), format as CompressionFormat)).rejects.toThrow(/not valid/);
  });

  it("rejects bzip2 data with a bad block checksum", async () => {
    const bytes = fromBase64(CLI_FIXTURES.bzip2);
    bytes[12] ^= 0x01;
    await expect(decompress(bytes, "bzip2")).rejects.toThrow(/not valid bzip2/);
  });

  it("decompresses LZ4 frames that have block checksums", async () => {
    // lz4 1.10.0: lz4 -BX a.txt; lz4 -BX -B4 -BD b.txt (linked 64 KB blocks); lz4 -BX -B4 --content-size b.txt
    const small = await decompress(fromBase64("BCJNGHRAvRAAAABvaGVsbG8gBgAGUGVsbG8KH3r4kgAAAABTzpk2"), "lz4");
    expect(decodeUtf8(small.bytes)).toBe("hello hello hello hello hello hello\n");
    const expected = "The quick brown fox jumps over the lazy dog.\n".repeat(4000);
    const linked = await decompress(fromBase64("BCJNGFRArjgBAAD/HlRoZSBxdWljayBicm93biBmb3gganVtcHMgb3ZlciB0aGUgbGF6eSBkb2cuCi0A/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////7tQcm93biB+UcTOCgEAAA/w///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////oUHZlciB09VUVCskAAAAPLQD//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////8dQZG9nLgrTCTriAAAAACC9I14="), "auto");
    expect(linked.format).toBe("lz4");
    expect(decodeUtf8(linked.bytes)).toBe(expected);
    const sized = await decompress(fromBase64("BCJNGHxAIL8CAAAAAAAGOAEAAP8eVGhlIHF1aWNrIGJyb3duIGZveCBqdW1wcyBvdmVyIHRoZSBsYXp5IGRvZy4KLQD/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////u1Byb3duIH5RxM44AQAA/x5mb3gganVtcHMgb3ZlciB0aGUgbGF6eSBkb2cuClRoZSBxdWljayBicm93biAtAP////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////+7UHZlciB0rfQuDfcAAAD/HmhlIGxhenkgZG9nLgpUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdC0A//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////+aUGRvZy4KsYp1TAAAAAAgvSNe"), "lz4");
    expect(decodeUtf8(sized.bytes)).toBe(expected);
    await expect(decompress(fromBase64("BCJNGFRArjgBAAD/HlRoZSBxdWljayBicm93biBmb3gganVtcHMgb3ZlciB0aGUgbGF6eSBkb2cuCi0A/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////7tQcm93biB+UcTOCgEAAA/w///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////oUHZlciB09VUVCskAAAAPLQD//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////8dQZG9nLgrTCTriAAAAACC9I14="), "lz4", 1000)).rejects.toBeInstanceOf(OutputTooLargeError);
  });

  it.each(["brotli", "zstd", "lz4"] as const)("stops %s output past the limit", async (format) => {
    const bomb = await compressBytes(new Uint8Array(200_000), format);
    await expect(decompress(bomb, format, 100_000)).rejects.toBeInstanceOf(OutputTooLargeError);
  });

  it("stops bzip2 output past the limit", async () => {
    await expect(decompress(fromBase64(BZIP2_ZEROS), "bzip2", 100_000)).rejects.toBeInstanceOf(OutputTooLargeError);
  });
});

// Made with: mkdir docs; printf 'first file\n' > a.txt; printf 'second file\n' > docs/b.txt
// zip -X -r t.zip docs a.txt | base64
// tar --format ustar --uid 0 --gid 0 --uname root --gname root -cf t.tar docs a.txt; gzip -9 -n -c t.tar | base64
const ZIP_FIXTURE =
  "UEsDBAoAAAAAAJVujl0AAAAAAAAAAAAAAAAFAAAAZG9jcy9QSwMECgAAAAAAlW6OXYL/cuQMAAAADAAAAAoAAABkb2NzL2IudHh0c2Vjb25kIGZpbGUKUEsDBAoAAAAAAJVujl3fMNv0CwAAAAsAAAAFAAAAYS50eHRmaXJzdCBmaWxlClBLAQIeAwoAAAAAAJVujl0AAAAAAAAAAAAAAAAFAAAAAAAAAAAAEADtQQAAAABkb2NzL1BLAQIeAwoAAAAAAJVujl2C/3LkDAAAAAwAAAAKAAAAAAAAAAEAAACkgSMAAABkb2NzL2IudHh0UEsBAh4DCgAAAAAAlW6OXd8w2/QLAAAACwAAAAUAAAAAAAAAAQAAAKSBVwAAAGEudHh0UEsFBgAAAAADAAMAngAAAIUAAAAAAA==";
const TAR_GZ_FIXTURE =
  "H4sIAAAAAAACA+3TTQrDIBAF4Fn3FHOCdib+nSeNCQRCBLXQ49eQnYu0GwMl8y0cRBfK4/kwpAe0RUTOGNxmUc99w0aRcx0xM5bFWQY0cIJXyn0sT4kh5KN7387rz/0Jv+X/vOd3bpq/1fogf9ZV/p1TFpAk/+bSOITV4zQv4w3E5fRtq/9j/1XdfyIt/T/DNMeUpf5CCHE5HzSgdYEADgAA";

describe("ZIP and TAR", () => {
  const zip = fromBase64(ZIP_FIXTURE);
  const tar = new Uint8Array(gunzipSync(Buffer.from(TAR_GZ_FIXTURE, "base64")));

  it("finds archives from their magic bytes", () => {
    expect(detectArchive(zip)).toBe("zip");
    expect(detectArchive(tar)).toBe("tar");
    expect(detectArchive(fromBase64(CLI_FIXTURES.zstd))).toBeNull();
  });

  it.each([
    ["zip", zip],
    ["tar", tar],
  ] as const)("lists a %s archive with a folder and two files", async (kind, bytes) => {
    const listing = await listArchive(bytes);
    expect(listing.kind).toBe(kind);
    expect(listing.entries.map(({ path, size, isDir }) => ({ path, size, isDir }))).toEqual([
      { path: "docs/", size: 0, isDir: true },
      { path: "docs/b.txt", size: 12, isDir: false },
      { path: "a.txt", size: 11, isDir: false },
    ]);
    expect(decodeUtf8(listing.entries[1].data())).toBe("second file\n");
    expect(decodeUtf8(listing.entries[2].data())).toBe("first file\n");
  });

  it("reads non-ASCII paths from pax records", async () => {
    // macOS: tar --format pax --uid 0 --gid 0 --uname root --gname root -cf p.tar café.txt données; gzip -9 -n -c p.tar | base64
    // A pax record length counts UTF-8 bytes, and "é" is two bytes.
    const pax = new Uint8Array(gunzipSync(Buffer.from("H4sIAAAAAAACA+2Xy2rCQBiF0y6z6DPMptvkn1smWQjaCxhwoS0ILgcdUWhMiNOSJ+i7+By+VTdtQtFCNF5Ag8X5NkP4OZDhcObMdGXWVnKkUncox8uFozNtnRoA8BhDxZpTXgEoYQhzCkJw8AggwBy4sFBm1cD7XMs0/5U0jnfufN+8vLl/AvZRIvWksXbfJgEa6mmkGlgEgjBBhef4nHCfMWZTQHLbEPuBjwtpVCnlAnXCh9bLYzvsPzuZ1Dp1hnHkyCR5U06Sxh9qJmdD1Wj1wtbTtN9y3STqhQObBeg1F3UGu0Q3t9bdffP7a9z8tC3DwZwv9YfnH0CU8k8xMAuByf/5/Y/HY6VMZK6V7rr/R/Fstlyo+VnyLzg/rv8Bm/6vs/9X7rtV/e8RUt3/lPrcY1X9/ys1/X+JrH0/b//vzH/xsdH/1ELc5L8+//+KQE9OfCPc+/6jXsl/kSvM+V8HxCud/yv3i6N+aw9wjkFUFYGHfcyCYhpVa00TXGD+T576Y95/m/c/ws37rw60kiYlBoPBcIX8AF2VBO8AGgAA", "base64")));
    const { entries } = await listArchive(pax);
    expect(entries.map((entry) => entry.path)).toEqual(["café.txt", "données/", "données/thé.txt"]);
    expect(decodeUtf8(entries[2].data())).toBe("tea\n");
  });

  it("lists an archive whose files add up to more than the limit", async () => {
    // Listing extracts nothing. Only a ZIP entry that is itself over the limit cannot be extracted.
    const listing = await listArchive(zip, 11);
    expect(listing.entries).toHaveLength(3);
    expect(decodeUtf8(listing.entries[2].data())).toBe("first file\n");
    expect(() => listing.entries[1].data()).toThrow(/too large to extract/);
    expect((await listArchive(tar, 20)).entries).toHaveLength(3);
  });

  it("reads the modified time from a TAR header", async () => {
    const { entries } = await listArchive(tar);
    expect(entries[2].modified).toBeInstanceOf(Date);
  });

  it("rejects archives that are damaged or too large", async () => {
    const damaged = tar.slice();
    damaged[0] ^= 0xff;
    await expect(listArchive(damaged)).rejects.toThrow(/damaged header/);
    await expect(listArchive(tar.subarray(0, 600))).rejects.toThrow(/cut short/);
    await expect(listArchive(zip.subarray(0, 120))).rejects.toThrow(/damaged or cut short/);
    await expect(listArchive(fromBase64(CLI_FIXTURES.zstd))).rejects.toThrow(/not a ZIP or TAR/);
  });
});

describe("LZ-String", () => {
  it("round-trips text in each variant", async () => {
    // lz-string's own README example: compressToEncodedURIComponent gives text that is safe in a URL.
    const uri = await lzStringCompress("hello", "uri");
    expect(uri).toMatch(/^[A-Za-z0-9+$-]+$/);
    expect(await lzStringDecompress(uri, "uri")).toBe("hello");
    for (const variant of ["base64", "utf16"] as const) {
      expect(await lzStringDecompress(await lzStringCompress(text, variant), variant)).toBe(text);
    }
  });

  it("throws for text that is not LZ-String", async () => {
    await expect(lzStringDecompress("not lz-string!", "base64")).rejects.toThrow(/not LZ-String/);
    await expect(lzStringDecompress("", "uri")).rejects.toThrow(/not LZ-String/);
  });
});
