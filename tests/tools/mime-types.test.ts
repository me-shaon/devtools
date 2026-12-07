import { describe, expect, it } from "vitest";
import { allMimeTypes, commonMimeTypes, contentMatchesName, lookupByExtension, lookupByType, searchMime, sniffMagic } from "@/utils/mime-types";

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const bytes = (...values: number[]) => Uint8Array.from(values);

describe("lookupByExtension", () => {
  it("accepts a bare extension, a dotted extension, and a file name", () => {
    expect(lookupByExtension(".PNG")[0].type).toBe("image/png");
    expect(lookupByExtension("png")[0].type).toBe("image/png");
    expect(lookupByExtension("photo.PNG")[0].type).toBe("image/png");
  });

  it("uses the last extension of a file name", () => {
    expect(lookupByExtension("file.tar.gz")[0].type).toBe("application/gzip");
  });

  it("puts the IANA type first", () => {
    expect(lookupByExtension("mjs")[0].type).toBe("text/javascript");
    const js = lookupByExtension("js");
    expect(js[0].type).toBe("text/javascript");
    expect(js.map((e) => e.type)).toContain("application/javascript");
  });

  it("returns nothing for an unknown or empty extension", () => {
    expect(lookupByExtension("nope-not-real")).toEqual([]);
    expect(lookupByExtension("")).toEqual([]);
    expect(lookupByExtension("Makefile")).toEqual([]);
  });
});

describe("lookupByType", () => {
  it("ignores parameters and case", () => {
    expect(lookupByType("text/html; charset=utf-8")?.extensions).toContain("html");
    expect(lookupByType("Image/PNG")?.type).toBe("image/png");
  });

  it("returns undefined for an unknown type", () => {
    expect(lookupByType("foo/bar")).toBeUndefined();
  });
});

describe("searchMime", () => {
  it("puts the exact extension match first", () => {
    expect(searchMime("json")[0].type).toBe("application/json");
    expect(searchMime(".svg")[0].type).toBe("image/svg+xml");
  });

  it("puts the exact type first", () => {
    expect(searchMime("text/css")[0].type).toBe("text/css");
    expect(searchMime("image/").every((e) => e.type.startsWith("image/"))).toBe(true);
  });

  it("puts partial matches with extensions before those without", () => {
    const types = searchMime("json").map((e) => e.type);
    expect(types.indexOf("application/ld+json")).toBeLessThan(types.indexOf("application/ace+json"));
  });

  it("matches a file name by its extension", () => {
    expect(searchMime("report.pdf")[0].type).toBe("application/pdf");
  });

  it("lists only entries with extensions or an IANA source", () => {
    const all = searchMime("");
    expect(all.length).toBeGreaterThan(1000);
    expect(all.length).toBeLessThan(allMimeTypes().length);
    expect(all.every((e) => e.extensions.length > 0 || e.source === "iana")).toBe(true);
    expect(all.map((e) => e.type)).not.toContain("application/x-gzip");
  });
});

describe("commonMimeTypes", () => {
  it("starts with text/html and lists known, unique types", () => {
    const common = commonMimeTypes().map((e) => e.type);
    expect(common[0]).toBe("text/html");
    expect(common).toContain("application/json");
    expect(common.length).toBeGreaterThanOrEqual(28);
    expect(new Set(common).size).toBe(common.length);
    expect(common.every((type) => lookupByType(type))).toBe(true);
  });
});

describe("sniffMagic", () => {
  it("detects common signatures", () => {
    expect(sniffMagic(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))).toBe("image/png");
    expect(sniffMagic(ascii("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniffMagic(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffMagic(ascii("GIF89a"))).toBe("image/gif");
    expect(sniffMagic(ascii("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffMagic(bytes(0x50, 0x4b, 0x03, 0x04, 0x14))).toBe("application/zip");
    expect(sniffMagic(bytes(0x1f, 0x8b, 0x08))).toBe("application/gzip");
    expect(sniffMagic(bytes(0x00, 0x61, 0x73, 0x6d, 0x01, 0, 0, 0))).toBe("application/wasm");
    expect(sniffMagic(ascii("\0\0\0\x18ftypmp42"))).toBe("video/mp4");
    expect(sniffMagic(bytes(0x1a, 0x45, 0xdf, 0xa3, 0x01))).toBe("video/webm");
  });

  it("reads the ISO media brand", () => {
    expect(sniffMagic(ascii("\0\0\0\x1cftypavif"))).toBe("image/avif");
    expect(sniffMagic(ascii("\0\0\0\x18ftypheic"))).toBe("image/heic");
    expect(sniffMagic(ascii("\0\0\0\x14ftypqt  "))).toBe("video/quicktime");
    expect(sniffMagic(ascii("\0\0\0\x20ftypM4A "))).toBe("audio/mp4");
  });

  it("returns null for unknown or short content", () => {
    expect(sniffMagic(ascii("hello world"))).toBeNull();
    expect(sniffMagic(new Uint8Array())).toBeNull();
    expect(sniffMagic(ascii("RIFF\0\0\0\0WAVEfmt "))).toBeNull();
  });
});

describe("contentMatchesName", () => {
  it("is true when the content type is a type of the extension", () => {
    expect(contentMatchesName("a.png", "image/png")).toBe(true);
    expect(contentMatchesName("a.PNG", "image/png")).toBe(true);
  });

  it("is false when the content shows another format", () => {
    expect(contentMatchesName("a.png", "application/pdf")).toBe(false);
  });

  it("accepts container formats", () => {
    expect(contentMatchesName("report.docx", "application/zip")).toBe(true);
    expect(contentMatchesName("app.jar", "application/zip")).toBe(true);
    expect(contentMatchesName("clip.m4v", "video/mp4")).toBe(true);
    expect(contentMatchesName("movie.mkv", "video/webm")).toBe(true);
    expect(contentMatchesName("backup.tgz", "application/gzip")).toBe(true);
    expect(contentMatchesName("icon.svgz", "application/gzip")).toBe(true);
  });

  it("is true when nothing can be compared", () => {
    expect(contentMatchesName("a.png", null)).toBe(true);
    expect(contentMatchesName("Makefile", "application/zip")).toBe(true);
  });
});
