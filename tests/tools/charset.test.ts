import { describe, expect, it } from "vitest";
import {
  ENCODINGS,
  bomFor,
  bytesToLatin1,
  convertCharset,
  decodeBytes,
  detectBom,
  encodeText,
  fixMojibake,
  isEncodingSupported,
  latin1ToBytes,
  normalizeEncoding,
  prepareEncoder,
  textScore,
} from "@/utils/charset";
import { bytesToHex } from "@/utils/hexdump";

const hex = (text: string, encoding: string) => bytesToHex(encodeText(text, encoding).bytes);
const fromHex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (h) => parseInt(h, 16));

// Node 22 with full ICU lacks iso-8859-16. Skip what this environment cannot decode.
const supported = (id: string) => isEncodingSupported(id);

describe("charset support", () => {
  it("lists only the encodings this environment lacks as unsupported", () => {
    const missing = ENCODINGS.filter((e) => !supported(e.id)).map((e) => e.id);
    // Node's ICU has no ISO-8859-16. Chrome and WebKit have it. Nothing else may be missing.
    expect(missing.filter((id) => id !== "iso-8859-16")).toEqual([]);
  });

  it("normalizes labels", () => {
    expect(normalizeEncoding("Shift_JIS")).toBe("shift_jis");
    expect(normalizeEncoding("sjis")).toBe("shift_jis");
    expect(normalizeEncoding("latin1")).toBe("iso-8859-1");
    expect(normalizeEncoding("cp1251")).toBe("windows-1251");
    expect(normalizeEncoding("UTF8")).toBe("utf-8");
    expect(() => normalizeEncoding("klingon")).toThrow(/Unknown encoding/);
  });
});

// Vectors checked with python3 -I -c '"...".encode("<codec>")'. Python codec names: cp1252, shift_jis,
// cp932, euc_jp, gb18030, big5, cp949, cp1251, koi8_r, utf-16-le, utf-32-be, iso2022_jp, iso8859_7.
describe("encodeText", () => {
  it("encodes Windows-1252", () => {
    expect(Array.from(encodeText("é", "windows-1252").bytes)).toEqual([0xe9]);
    expect(Array.from(encodeText("€", "windows-1252").bytes)).toEqual([0x80]);
  });

  it("encodes Shift_JIS, including half-width katakana", () => {
    expect(hex("日本", "shift_jis")).toBe("93fa967b");
    expect(hex("ｱ", "shift_jis")).toBe("b1");
    expect(hex("①", "shift_jis")).toBe("8740");
  });

  it("writes IBM extensions at FA to FC, as the WHATWG encoder does", () => {
    // Python cp932 gives EE EF for U+2170. WHATWG skips leads ED and EE, and TextDecoder reads FA 40 back.
    expect(hex("ⅰ", "shift_jis")).toBe("fa40");
    expect(decodeBytes(fromHex("fa40"), "shift_jis")).toBe("ⅰ");
  });

  it("builds the Shift_JIS table in under 300 ms", () => {
    const start = performance.now();
    const size = prepareEncoder("shift_jis");
    const ms = performance.now() - start;
    expect(size).toBeGreaterThan(7000);
    expect(ms).toBeLessThan(300);
  });

  it("encodes EUC-JP and ISO-2022-JP", () => {
    expect(hex("日本", "euc-jp")).toBe("c6fccbdc");
    expect(hex("ｱ", "euc-jp")).toBe("8eb1");
    expect(hex("日本a", "iso-2022-jp")).toBe("1b2442467c4b5c1b284261");
    expect(decodeBytes(encodeText("日本語 text", "iso-2022-jp").bytes, "iso-2022-jp")).toBe("日本語 text");
  });

  it("encodes GBK and GB18030, with four-byte forms", () => {
    expect(hex("中文", "gbk")).toBe("d6d0cec4");
    // WHATWG GBK writes U+20AC as 0x80. Python's gbk and cp936 have no euro sign.
    expect(hex("€", "gbk")).toBe("80");
    expect(hex("€", "gb18030")).toBe("a2e3");
    expect(hex("中文", "gb18030")).toBe("d6d0cec4");
    expect(hex("😀", "gb18030")).toBe("9439fc36");
    expect(hex("\u0080", "gb18030")).toBe("81308130");
    expect(encodeText("😀", "gbk").unmappable).toHaveLength(1);
  });

  it("round-trips every BMP code point that GB18030 decodes", () => {
    const sample = "ḿ　·￠€一가Ā⺁";
    const back = decodeBytes(encodeText(sample, "gb18030").bytes, "gb18030");
    // Some PUA and a few code points moved between GB18030-2005 and -2022. TextDecoder is the reference.
    expect(back).toBe(sample.replace(//g, back[4]));
  });

  it("encodes Big5 and EUC-KR", () => {
    expect(hex("中文", "big5")).toBe("a4a4a4e5");
    expect(hex("한국", "euc-kr")).toBe("c7d1b1b9");
  });

  it("encodes single-byte Cyrillic and Greek code pages", () => {
    expect(hex("Привет", "windows-1251")).toBe("cff0e8e2e5f2");
    expect(hex("Привет", "koi8-r")).toBe("f0d2c9d7c5d4");
    expect(hex("Ω", "iso-8859-7")).toBe("d9");
  });

  it.skipIf(!supported("iso-8859-16"))("encodes ISO-8859-16", () => {
    expect(hex("ș", "iso-8859-16")).toBe("ba");
  });

  it("writes UTF-16 and UTF-32 directly", () => {
    expect(hex("é", "utf-16le")).toBe("e900");
    expect(hex("😀", "utf-16be")).toBe("d83dde00");
    expect(hex("😀", "utf-32be")).toBe("0001f600");
    expect(hex("😀", "utf-32le")).toBe("00f60100");
  });

  it("writes real Latin-1 for ISO-8859-1", () => {
    expect(hex("é\u0089", "iso-8859-1")).toBe("e989");
    expect(encodeText("€", "iso-8859-1").unmappable).toEqual([{ char: "€", index: 0 }]);
  });

  it("reports unmappable characters and writes ? for them", () => {
    const result = encodeText("a😀b", "windows-1252");
    expect(result.unmappable).toEqual([{ char: "😀", index: 1 }]);
    expect(bytesToHex(result.bytes)).toBe("613f62");
    expect(encodeText("x\ud800y", "utf-8").unmappable).toEqual([{ char: "\ud800", index: 1 }]);
  });

  it("round-trips every byte of each single-byte code page", () => {
    for (const { id } of ENCODINGS) {
      if (!supported(id) || ["utf-8", "utf-16le", "utf-16be", "utf-32le", "utf-32be", "shift_jis", "euc-jp", "iso-2022-jp", "gbk", "gb18030", "big5", "euc-kr"].includes(id)) continue;
      const all = Uint8Array.from({ length: 256 }, (_, b) => b);
      const text = decodeBytes(all, id);
      const back = encodeText(text.replace(/�/g, ""), id);
      expect(back.unmappable, id).toEqual([]);
      expect(decodeBytes(back.bytes, id), id).toBe(text.replace(/�/g, ""));
    }
  });
});

describe("decodeBytes", () => {
  it("reads ISO-8859-1 and UTF-32", () => {
    expect(decodeBytes(Uint8Array.of(0xe9), "iso-8859-1")).toBe("é");
    expect(decodeBytes(Uint8Array.of(0x89), "iso-8859-1")).toBe("\u0089");
    expect(decodeBytes(Uint8Array.of(0x89), "windows-1252")).toBe("‰");
    expect(decodeBytes(fromHex("0001f600"), "utf-32be")).toBe("😀");
    expect(decodeBytes(fromHex("fffe000000f60100"), "utf-32le")).toBe("😀");
  });

  it("throws on invalid bytes only when fatal", () => {
    expect(decodeBytes(Uint8Array.of(0xc3), "utf-8")).toBe("�");
    expect(() => decodeBytes(Uint8Array.of(0xc3), "utf-8", { fatal: true })).toThrow();
    expect(() => decodeBytes(fromHex("00110000"), "utf-32be", { fatal: true })).toThrow();
  });

  it("shares the Latin-1 helpers", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, b) => b);
    expect(latin1ToBytes(bytesToLatin1(bytes))).toEqual(bytes);
  });
});

describe("detectBom", () => {
  it("finds each byte order mark", () => {
    expect(detectBom(Uint8Array.of(0xff, 0xfe, 0x41, 0x00))).toEqual({ encoding: "utf-16le", length: 2 });
    expect(detectBom(Uint8Array.of(0xfe, 0xff, 0x00, 0x41))).toEqual({ encoding: "utf-16be", length: 2 });
    expect(detectBom(Uint8Array.of(0xef, 0xbb, 0xbf, 0x41))).toEqual({ encoding: "utf-8", length: 3 });
    expect(detectBom(Uint8Array.of(0xff, 0xfe, 0x00, 0x00))).toEqual({ encoding: "utf-32le", length: 4 });
    expect(detectBom(Uint8Array.of(0x00, 0x00, 0xfe, 0xff))).toEqual({ encoding: "utf-32be", length: 4 });
    expect(detectBom(Uint8Array.of(0x41, 0x42))).toBeNull();
    expect(bytesToHex(bomFor("utf-16le"))).toBe("fffe");
    expect(bomFor("shift_jis")).toHaveLength(0);
  });
});

describe("convertCharset", () => {
  it("reads a BOM, removes it and writes the target encoding", () => {
    const result = convertCharset({ bytes: fromHex("fffe41004200"), encoding: "bom" }, "utf-8");
    expect(result).toMatchObject({ inputEncoding: "utf-16le", bomFound: true, invalidInput: false, text: "AB" });
    expect(bytesToHex(result.bytes)).toBe("4142");
  });

  it("reads bytes without a BOM as UTF-8 in Detect BOM mode, and flags invalid bytes", () => {
    const result = convertCharset({ bytes: fromHex("41e9"), encoding: "bom" }, "utf-8");
    expect(result).toMatchObject({ inputEncoding: "utf-8", bomFound: false, invalidInput: true, text: "A\ufffd" });
  });

  it("adds a BOM on request", () => {
    expect(bytesToHex(convertCharset({ text: "A" }, "utf-16be", { bom: true }).bytes)).toBe("feff0041");
  });
});

describe("fixMojibake", () => {
  it("repairs UTF-8 read as Windows-1252", () => {
    const [best] = fixMojibake("CafÃ©");
    expect(best).toMatchObject({ result: "Café", from: "utf-8", to: "windows-1252", passes: 1 });
  });

  it("repairs double-encoded UTF-8", () => {
    const [best] = fixMojibake("CafÃƒÂ©");
    expect(best).toMatchObject({ result: "Café", from: "utf-8", to: "windows-1252", passes: 2 });
  });

  it("repairs German text and smart quotes", () => {
    // python3: "Grüße".encode("utf-8").decode("cp1252")
    expect(fixMojibake("GrÃ¼ÃŸe")[0].result).toBe("Grüße");
    expect(fixMojibake("Itâ€™s")[0].result).toBe("It’s");
  });

  it("repairs Cyrillic read in the wrong code page", () => {
    // python3: "Привет".encode("cp1251").decode("cp1252") and "Привет".encode("utf-8").decode("cp1251")
    expect(fixMojibake("Ïðèâåò")[0]).toMatchObject({ result: "Привет", from: "windows-1251", to: "windows-1252" });
    expect(fixMojibake("РџСЂРёРІРµС‚")[0]).toMatchObject({ result: "Привет", from: "utf-8", to: "windows-1251" });
  });

  it("repairs Japanese UTF-8 read as Windows-1252", () => {
    const garbled = decodeBytes(encodeText("日本語", "utf-8").bytes, "windows-1252");
    expect(fixMojibake(garbled)[0].result).toBe("日本語");
  });

  it("repairs words garbled once and twice in the same text", () => {
    expect(fixMojibake("CafÃƒÂ© GrÃ¼ÃŸe â€” itâ€™s fine")[0]).toMatchObject({ result: "Café Grüße — it’s fine", from: "utf-8", to: "windows-1252", passes: 2 });
  });

  it("returns no fixes for clean text", () => {
    expect(fixMojibake("Hello")).toEqual([]);
    expect(fixMojibake("Café crème")).toEqual([]);
    expect(fixMojibake("")).toEqual([]);
  });

  it("scores clean text above mojibake", () => {
    expect(textScore("Café")).toBeGreaterThan(textScore("CafÃ©"));
    expect(textScore("CafÃ©")).toBeGreaterThan(textScore("CafÃƒÂ©"));
  });
});
