import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { SIGNATURES, detectFileType, matchSignature, scanEmbedded, signatureById, significantBytes } from "@/utils/file-signatures";

const fromHex = (hex: string) => new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
// fflate reads a Uint8Array from another realm as a folder, so build the bytes in this realm.
const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const first = (bytes: Uint8Array) => detectFileType(bytes)[0]?.id;

// Headers copied from files made on macOS 26: sips (PNG, JPEG, GIF, PDF), zip, gzip, bzip2,
// clang (ELF object with --target=x86_64-linux-gnu, Mach-O object), /bin/ls (universal Mach-O),
// javac, sqlite3, ffmpeg (WebM, MP4). The PE header is from nagisa64.dll in the libloading crate tests.
// The WebAssembly header is from @one-ini/wasm and matches the spec ("\0asm", version 1).
const HEADERS: Record<string, string> = {
  png: "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de",
  "jpeg-jfif": "ffd8ffe000104a46494600010100004800480000ffe1004c4578696600004d4d002a",
  gif: "47494638376101000100910000000000ff0000ffffff",
  pdf: "255044462d312e330a25c4e5f2e5eba7f3a0d0c4c60a",
  zip: "504b0304140000000800ee748e5d790d3683110000001800000005001c00742e747874",
  gzip: "1f8b08083fab1f6b0003742e74787400cb48cdc9c95728cf2fca4951c840b0b900",
  bzip2: "425a683931415926535902c384c8000004d1800010400006449080",
  elf: "7f454c4602010100000000000000000001003e000100000000000000",
  "macho-64-le": "cffaedfe0c00000100000000010000000400000068010000",
  "macho-fat": "cafebabe000000020100000700000003000040000000bc",
  "java-class": "cafebabe00000046000d0a000200030700040c00050006",
  sqlite: "53514c69746520666f726d6174203300100001010c4020200000000100000002",
  wasm: "0061736d01000000",
  webm: "1a45dfa39f4286810142f7810142f2810442f381084282847765626d4287810242858102",
  "mp4-isom": "000000206674797069736f6d0000020069736f6d69736f32617663316d703431",
  pe:
    "4d5a90000300000004000000ffff0000b800000000000000400000000000000000000000000000000000000000000000000000000000000000000000b80000000e1fba0e00b409cd21b8014ccd21546869732070726f6772616d2063616e6e6f742062652072756e20696e20444f53206d6f64652e0d0d0a2400000000000000f10533ddb5645d8eb5645d8eb5645d8edb39598fb4645d8edb395d8fb4645d8edb395f8fb4645d8e52696368b5645d8e00000000000000005045000064860300",
};

describe("SIGNATURES", () => {
  it("has at least 80 entries with unique ids", () => {
    expect(SIGNATURES.length).toBeGreaterThanOrEqual(80);
    expect(new Set(SIGNATURES.map((s) => s.id)).size).toBe(SIGNATURES.length);
  });

  it("starts every magic with a real byte and gives masks the magic's length", () => {
    for (const s of SIGNATURES) {
      if (s.mask) {
        expect(s.mask, s.id).toHaveLength(s.magic.length);
        expect(s.mask[0], s.id).not.toBe(0);
      }
    }
  });
});

describe("detectFileType", () => {
  it.each(Object.entries(HEADERS))("finds %s from a real header", (id, hex) => {
    expect(first(fromHex(hex))).toBe(id);
  });

  it("tells a DOS program from a PE program", () => {
    const dos = fromHex(HEADERS.pe.slice(0, 120 * 2));
    expect(first(dos)).toBe("mz");
  });

  it("finds a DOCX-like ZIP as DOCX, not plain ZIP", () => {
    const docx = zipSync({ "[Content_Types].xml": enc("<Types/>"), "word/document.xml": enc("<w/>") });
    const ids = detectFileType(docx).map((s) => s.id);
    expect(ids[0]).toBe("docx");
    expect(ids).toContain("zip");
    expect(first(zipSync({ "a.txt": new Uint8Array([1]) }))).toBe("zip");
  });

  it("finds a JAR and an XLSX from their entries", () => {
    expect(first(zipSync({ "META-INF/MANIFEST.MF": new Uint8Array([1]), "A.class": new Uint8Array([2]) }))).toBe("jar");
    expect(first(zipSync({ "[Content_Types].xml": new Uint8Array([1]), "xl/workbook.xml": new Uint8Array([2]) }))).toBe("xlsx");
  });

  it("finds an EPUB from the stored mimetype entry", () => {
    const epub = zipSync({ mimetype: [enc("application/epub+zip"), { level: 0 }], "META-INF/container.xml": new Uint8Array([1]) });
    expect(first(epub)).toBe("epub");
  });

  it("finds a TAR from ustar at offset 257", () => {
    const tar = new Uint8Array(512);
    tar.set(enc("ustar\0"), 257);
    expect(first(tar)).toBe("tar");
  });

  it("returns nothing for an empty file or plain text", () => {
    expect(detectFileType(new Uint8Array())).toEqual([]);
    expect(detectFileType(enc("hello world"))).toEqual([]);
  });

  it("counts significant bytes without the masked gaps", () => {
    expect(significantBytes(signatureById("webp"))).toBe(8);
    expect(matchSignature(fromHex("52494646aabbccdd57454250"), signatureById("webp"))).toBe(true);
  });
});

describe("scanEmbedded", () => {
  const random = (length: number, seed = 7) => {
    const out = new Uint8Array(length);
    let x = seed;
    for (let i = 0; i < length; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      out[i] = x >> 16;
    }
    return out;
  };

  it("finds a PNG at offset 1000 inside random bytes", () => {
    const data = random(4000);
    data.set(fromHex(HEADERS.png), 1000);
    const hits = scanEmbedded(data);
    expect(hits.map((h) => [h.offset, h.signature.id])).toContainEqual([1000, "png"]);
  });

  it("skips offset 0 on request and stops at the limit", () => {
    const data = new Uint8Array(3000);
    for (const at of [0, 1000, 2000]) data.set(fromHex(HEADERS.png), at);
    expect(scanEmbedded(data).map((h) => h.offset)).toEqual([0, 1000, 2000]);
    expect(scanEmbedded(data, { skipOffsetZero: true }).map((h) => h.offset)).toEqual([1000, 2000]);
    expect(scanEmbedded(data, { limit: 2 })).toHaveLength(2);
  });

  it("reports one hit for the entries of one ZIP archive", () => {
    const zip = zipSync({ "a.txt": new Uint8Array(50), "b.txt": new Uint8Array(50), "c.txt": new Uint8Array(50) }, { level: 0 });
    const data = new Uint8Array(500 + zip.length);
    data.set(zip, 500);
    expect(scanEmbedded(data).map((h) => [h.offset, h.signature.id])).toEqual([[500, "zip"]]);
  });

  it("does not scan short magic such as MZ alone or BM", () => {
    const data = new Uint8Array(200);
    data.set([0x4d, 0x5a], 50);
    data.set([0x42, 0x4d, 0, 0, 0, 0, 0, 0, 0, 0], 100);
    expect(scanEmbedded(data)).toEqual([]);
  });
});
