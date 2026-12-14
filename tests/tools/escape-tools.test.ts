import { describe, expect, it } from "vitest";
import {
  convertDomain,
  convertIdn,
  decodePunycode,
  encodePunycode,
  decodeBackslash,
  decodeBinary,
  decodeNato,
  decodeBacon,
  decodeBraille,
  decodeMorse,
  encodeBacon,
  encodeBinary,
  encodeBraille,
  encodeMorse,
  encodeNato,
  decodeHex,
  decodeHtml,
  decodeUnicode,
  encodeBackslash,
  encodeHex,
  encodeHtml,
  encodeUnicode,
} from "@/utils/escape";

describe("HTML entities", () => {
  it("escapes markup characters", () => {
    expect(encodeHtml(`<a href="x">Tom & 'Jerry'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;");
  });

  it("escapes non-ASCII as numeric entities when asked", () => {
    expect(encodeHtml("café 😀", { nonAscii: true })).toBe("caf&#xE9; &#x1F600;");
  });

  it("decodes named, decimal, and hex references", () => {
    expect(decodeHtml("&lt;p&gt;caf&eacute; &#169; &#x1F600; &amp;amp;")).toBe("<p>café © 😀 &amp;");
  });

  it("leaves unknown names and bare ampersands alone", () => {
    expect(decodeHtml("&bogus; & &amp")).toBe("&bogus; & &amp");
    expect(decodeHtml("&constructor;")).toBe("&constructor;");
  });

  it("replaces invalid numeric references with U+FFFD", () => {
    expect(decodeHtml("&#0;&#xD800;&#x110000;")).toBe("���");
  });

  it("round trips text", () => {
    const text = `<script>alert("x")</script> & ünïcødé 👨\u200D👩\u200D👧`;
    expect(decodeHtml(encodeHtml(text))).toBe(text);
    expect(decodeHtml(encodeHtml(text, { nonAscii: true }))).toBe(text);
  });
});

describe("Backslash escapes", () => {
  it("escapes quotes, backslashes, and control characters", () => {
    expect(encodeBackslash('a"b\\c\n\t\u0001\u2028')).toBe('a\\"b\\\\c\\n\\t\\u0001\\u2028');
  });

  it("decodes JS escapes", () => {
    const result = decodeBackslash("line\\n\\t\\'q\\' \\x41 \\u00e9 \\u{1F600} \\q");
    expect(result).toEqual({ ok: true, value: "line\n\t'q' A é 😀 q" });
  });

  it("drops line continuations", () => {
    expect(decodeBackslash("a\\\r\nb")).toEqual({ ok: true, value: "ab" });
  });

  it("reports malformed escapes", () => {
    expect(decodeBackslash("abc\\")).toMatchObject({ ok: false });
    expect(decodeBackslash("\\u12G4")).toMatchObject({ ok: false, error: expect.stringMatching(/4 hex digits/) });
    expect(decodeBackslash("\\xZ1")).toMatchObject({ ok: false });
    expect(decodeBackslash("\\u{110000}")).toMatchObject({ ok: false });
  });

  it("round trips text", () => {
    const text = 'He said "hi"\r\n\\path\t👍';
    expect(decodeBackslash(encodeBackslash(text))).toEqual({ ok: true, value: text });
    expect(JSON.parse(`"${encodeBackslash(text)}"`)).toBe(text);
  });
});

describe("Unicode escapes", () => {
  it("escapes non-ASCII as surrogate pairs or braces", () => {
    expect(encodeUnicode("café 😀")).toBe("caf\\u00E9 \\uD83D\\uDE00");
    expect(encodeUnicode("😀", { braces: true })).toBe("\\u{1F600}");
    expect(encodeUnicode("ab", { all: true })).toBe("\\u0061\\u0062");
  });

  it("decodes escapes and keeps other text", () => {
    expect(decodeUnicode("caf\\u00e9 \\uD83D\\uDE00 \\u{1F44D} \\n")).toEqual({ ok: true, value: "café 😀 👍 \\n" });
  });

  it("reports malformed escapes", () => {
    expect(decodeUnicode("\\u00")).toMatchObject({ ok: false });
    expect(decodeUnicode("\\u{}")).toMatchObject({ ok: false });
  });

  it("round trips a ZWJ sequence", () => {
    const text = "👨\u200D👩\u200D👧 é";
    expect(decodeUnicode(encodeUnicode(text))).toEqual({ ok: true, value: text });
    expect(decodeUnicode(encodeUnicode(text, { braces: true }))).toEqual({ ok: true, value: text });
  });
});

describe("Hex", () => {
  it("encodes UTF-8 bytes", () => {
    expect(encodeHex("Hi é")).toBe("486920c3a9");
    expect(encodeHex("Hi", { spaced: true, uppercase: true })).toBe("48 69");
  });

  it("decodes several input styles", () => {
    expect(decodeHex("48 65 6c 6c 6f")).toEqual({ ok: true, value: "Hello" });
    expect(decodeHex("0x48,0x69")).toEqual({ ok: true, value: "Hi" });
    expect(decodeHex("\\x48\\x69")).toEqual({ ok: true, value: "Hi" });
    expect(decodeHex("48:69")).toEqual({ ok: true, value: "Hi" });
    expect(decodeHex("efbbbf41")).toEqual({ ok: true, value: "\uFEFFA" });
  });

  it("reports an odd digit count", () => {
    expect(decodeHex("486")).toMatchObject({ ok: false, error: expect.stringMatching(/3 digits/) });
  });

  it("reports invalid characters", () => {
    expect(decodeHex("48zz")).toMatchObject({ ok: false, error: expect.stringMatching(/"z"/) });
  });

  it("reports invalid UTF-8", () => {
    expect(decodeHex("c3")).toMatchObject({ ok: false, error: expect.stringMatching(/UTF-8/) });
  });

  it("round trips text", () => {
    const text = "👨\u200D👩\u200D👧 naïve\n";
    expect(decodeHex(encodeHex(text, { spaced: true }))).toEqual({ ok: true, value: text });
  });
});

// RFC 3492 section 7.1 sample strings (B, C, L, M, P, R, S).
const RFC_3492_VECTORS: [string, string][] = [
  ["\u4ED6\u4EEC\u4E3A\u4EC0\u4E48\u4E0D\u8BF4\u4E2D\u6587", "ihqwcrb4cv8a8dqg056pqjye"],
  ["\u4ED6\u5011\u7232\u4EC0\u9EBD\u4E0D\u8AAA\u4E2D\u6587", "ihqwctvzc91f659drss3x8bo0yb"],
  ["3\u5E74B\u7D44\u91D1\u516B\u5148\u751F", "3B-ww4c5e180e575a65lsy2b"],
  ["\u5B89\u5BA4\u5948\u7F8E\u6075-with-SUPER-MONKEYS", "-with-SUPER-MONKEYS-pc58ag80a8qai00g7n9n"],
  ["Maji\u3067Koi\u3059\u308B5\u79D2\u524D", "MajiKoi5-783gue6qz075azm5e"],
  ["почемужеонинеговорятпорусски", "b1abfaaepdrnnbgefbadotcwatmq2g4l"],
  ["PorquénopuedensimplementehablarenEspañol", "PorqunopuedensimplementehablarenEspaol-fmd56a"],
];

describe("Punycode", () => {
  it.each(RFC_3492_VECTORS)("encodes and decodes %s", (unicode, ascii) => {
    expect(encodePunycode(unicode)).toBe(ascii);
    expect(decodePunycode(ascii)).toBe(unicode);
  });

  it("decodes digits in any case", () => {
    expect(decodePunycode("B1ABFAAEPDRNNBGEFBADOTCWATMQ2G4L")).toBe("почемужеонинеговорятпорусски");
  });

  it("rejects invalid input", () => {
    expect(() => decodePunycode("zz")).toThrow(/middle of a number/);
    expect(() => decodePunycode("a!")).toThrow(/not a Punycode digit/);
  });
});

describe("IDN", () => {
  it.each([
    ["münchen.de", "xn--mnchen-3ya.de"],
    ["bücher.de", "xn--bcher-kva.de"],
    ["例え.テスト", "xn--r8jz45g.xn--zckzah"],
    ["☃.net", "xn--n3h.net"],
  ])("converts %s to %s and back", (unicode, ascii) => {
    expect(convertDomain(unicode, "toAscii")).toBe(ascii);
    expect(convertDomain(ascii, "toUnicode")).toBe(unicode);
  });

  it("lowercases and NFC normalizes before encoding", () => {
    expect(convertDomain("MÜNCHEN.de", "toAscii")).toBe("xn--mnchen-3ya.de");
    expect(convertDomain("mu\u0308nchen.de", "toAscii")).toBe("xn--mnchen-3ya.de");
  });

  it("keeps ASCII labels unchanged and splits on ideographic full stops", () => {
    expect(convertDomain("WWW.bücher.DE", "toAscii")).toBe("WWW.xn--bcher-kva.DE");
    expect(convertDomain("日本語\u3002jp", "toAscii")).toBe("xn--wgv71a119e.jp");
    expect(convertDomain("example.com", "toUnicode")).toBe("example.com");
  });

  it("converts only the host of a URL or an email address", () => {
    expect(convertIdn("https://user:pw@bücher.de:8080/pfad?q=ü#top", "toAscii")).toEqual({
      ok: true,
      value: "https://user:pw@xn--bcher-kva.de:8080/pfad?q=ü#top",
    });
    expect(convertIdn("jörg@münchen.de", "toAscii")).toEqual({ ok: true, value: "jörg@xn--mnchen-3ya.de" });
    expect(convertIdn("http://xn--n3h.net/a", "toUnicode")).toEqual({ ok: true, value: "http://☃.net/a" });
    expect(convertIdn("http://[::1]:80/", "toAscii")).toEqual({ ok: true, value: "http://[::1]:80/" });
  });

  it("converts one line at a time", () => {
    expect(convertIdn("bücher.de\n\n☃.net", "toAscii")).toEqual({ ok: true, value: "xn--bcher-kva.de\n\nxn--n3h.net" });
  });

  it("reports invalid xn-- labels", () => {
    expect(convertIdn("xn--zz.de", "toUnicode")).toMatchObject({ ok: false, error: expect.stringContaining('"xn--zz"') });
    expect(convertIdn("ok.de\nxn--.de", "toUnicode")).toMatchObject({ ok: false, error: expect.stringMatching(/^Line 2: /) });
    expect(convertIdn("xn--abc.de", "toUnicode").ok).toBe(false);
    expect(convertIdn("xn--zz.de", "toAscii").ok).toBe(false);
  });

  it("rejects labels longer than 63 characters", () => {
    expect(convertIdn(`${"ü".repeat(60)}.de`, "toAscii")).toMatchObject({ ok: false, error: expect.stringContaining("63") });
  });
});

describe("Binary", () => {
  it("encodes UTF-8 bytes as 8 bits each", () => {
    expect(encodeBinary("Hi", { spaced: true })).toBe("01001000 01101001");
    expect(encodeBinary("Hi", { spaced: false })).toBe("0100100001101001");
    expect(encodeBinary("é", { spaced: true })).toBe("11000011 10101001");
  });

  it("decodes bits and ignores whitespace", () => {
    expect(decodeBinary("0100100001101001")).toEqual({ ok: true, value: "Hi" });
    expect(decodeBinary(" 01001000\n01101001 ")).toEqual({ ok: true, value: "Hi" });
  });

  it("reports a bit count that is not a multiple of 8", () => {
    expect(decodeBinary("0100100")).toMatchObject({ ok: false, error: expect.stringMatching(/7 bits/) });
  });

  it("reports characters other than 0 and 1", () => {
    expect(decodeBinary("2")).toMatchObject({ ok: false, error: expect.stringMatching(/"2"/) });
  });

  it("reports invalid UTF-8", () => {
    expect(decodeBinary("11000011")).toMatchObject({ ok: false, error: expect.stringMatching(/UTF-8/) });
  });

  it("round trips text", () => {
    const text = "👨\u200D👩 naïve\n";
    expect(decodeBinary(encodeBinary(text, { spaced: true }))).toEqual({ ok: true, value: text });
  });
});

describe("NATO phonetic alphabet", () => {
  it("spells letters, digits, and spaces", () => {
    expect(encodeNato("Hi 7")).toBe("Hotel India (space) Seven");
    expect(encodeNato("jx9")).toBe("Juliett X-ray Nine");
    expect(encodeNato("a")).toBe("Alfa");
  });

  it("quotes characters that have no code word", () => {
    expect(encodeNato("a-b")).toBe('Alfa "-" Bravo');
    expect(encodeNato('é"')).toBe('"é" """');
  });

  it("writes a newline as (newline) and starts a new line", () => {
    expect(encodeNato("a\nb")).toBe("Alfa (newline)\nBravo");
    expect(encodeNato("a\r\nb")).toBe("Alfa (newline)\nBravo");
  });

  it("decodes any case and both spellings", () => {
    expect(decodeNato("hotel india (space) seven")).toEqual({ ok: true, value: "HI 7" });
    expect(decodeNato("ALPHA juliet xray X-RAY")).toEqual({ ok: true, value: "AJXX" });
    expect(decodeNato("Niner Tree Fower Fife Nine")).toEqual({ ok: true, value: "93459" });
  });

  it("accepts spaces, commas, and newlines between words", () => {
    expect(decodeNato("Alfa,Bravo, Charlie\nDelta")).toEqual({ ok: true, value: "ABCD" });
  });

  it("reads quoted characters and (newline)", () => {
    expect(decodeNato('Alfa "-" "," """ " " (newline)\nBravo')).toEqual({ ok: true, value: 'A-," \nB' });
  });

  it("names an unknown word", () => {
    expect(decodeNato("Alfa banana")).toMatchObject({ ok: false, error: expect.stringMatching(/"banana"/) });
  });

  it("reports an unclosed quote", () => {
    expect(decodeNato('Alfa "ab')).toMatchObject({ ok: false, error: expect.stringMatching(/quote/i) });
  });

  it("round trips text except letter case", () => {
    expect(decodeNato(encodeNato("Ab9"))).toEqual({ ok: true, value: "AB9" });
    expect(decodeNato(encodeNato('x-1, "ü"\nz 😀'))).toEqual({ ok: true, value: 'X-1, "ü"\nZ 😀' });
  });
});

// Morse codes follow ITU-R M.1677-1. The marks ! & ; _ $ are common non-ITU
// additions, with the codes from the Wikipedia "Morse code" table.
describe("Morse code", () => {
  it("encodes letters and words", () => {
    expect(encodeMorse("SOS")).toEqual({ ok: true, value: "... --- ..." });
    expect(encodeMorse("HI YOU")).toEqual({ ok: true, value: ".... .. / -.-- --- ..-" });
    expect(encodeMorse("sos")).toEqual({ ok: true, value: "... --- ..." });
  });

  it("encodes digits and punctuation", () => {
    expect(encodeMorse("73")).toEqual({ ok: true, value: "--... ...--" });
    expect(encodeMorse("a@b.c")).toEqual({ ok: true, value: ".- .--.-. -... .-.-.- -.-." });
    expect(encodeMorse("!&;_$")).toEqual({ ok: true, value: "-.-.-- .-... -.-.-. ..--.- ...-..-" });
  });

  it("keeps line breaks and joins runs of spaces", () => {
    expect(encodeMorse("a  b\nc")).toEqual({ ok: true, value: ".- / -...\n-.-." });
  });

  it("uses custom symbols", () => {
    expect(encodeMorse("SOS HI", { dot: "·", dash: "−", letterGap: "  ", wordGap: " | " })).toEqual({
      ok: true,
      value: "···  −−−  ··· | ····  ··",
    });
  });

  it("names a character it cannot encode", () => {
    expect(encodeMorse("a#")).toMatchObject({ ok: false, error: expect.stringMatching(/"#"/) });
  });

  it("decodes letters and word gaps", () => {
    expect(decodeMorse("... --- ...")).toEqual({ ok: true, value: "SOS" });
    expect(decodeMorse(".... .. / -.-- --- ..-")).toEqual({ ok: true, value: "HI YOU" });
    expect(decodeMorse(".... ..   -.-- --- ..-")).toEqual({ ok: true, value: "HI YOU" });
    expect(decodeMorse(".-\n-...")).toEqual({ ok: true, value: "A\nB" });
  });

  it("accepts other dot and dash glyphs", () => {
    expect(decodeMorse("··· −−− ···")).toEqual({ ok: true, value: "SOS" });
    expect(decodeMorse("••• ___ •••")).toEqual({ ok: true, value: "SOS" });
  });

  it("decodes custom symbols", () => {
    expect(decodeMorse("xxx yyy xxx | xxxx xx", { dot: "x", dash: "y", wordGap: " | " })).toEqual({ ok: true, value: "SOS HI" });
  });

  it("names an unknown code", () => {
    expect(decodeMorse("... .-.-.-.-")).toMatchObject({ ok: false, error: expect.stringContaining('".-.-.-.-"') });
  });

  it("rejects a dot that equals the dash", () => {
    expect(encodeMorse("a", { dot: "x", dash: "x" }).ok).toBe(false);
    expect(decodeMorse("x", { dot: "", dash: "x" }).ok).toBe(false);
  });

  it("round trips every character in the table", () => {
    const all = "ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789 .,?'!/()&:;=+-_\"$@";
    const encoded = encodeMorse(all);
    expect(encoded.ok).toBe(true);
    if (encoded.ok) expect(decodeMorse(encoded.value)).toEqual({ ok: true, value: all });
  });
});

// Bacon tables from the Wikipedia "Bacon's cipher" article.
describe("Bacon cipher", () => {
  it("gives each letter its own code in the 26-letter variant", () => {
    expect(encodeBacon("ab", "26")).toBe("AAAAA AAAAB");
    expect(encodeBacon("IJUVZ", "26")).toBe("ABAAA ABAAB BABAA BABAB BBAAB");
  });

  it("merges I/J and U/V in the 24-letter variant", () => {
    expect(encodeBacon("J", "24")).toBe(encodeBacon("I", "24"));
    expect(encodeBacon("IJKUVWZ", "24")).toBe("ABAAA ABAAA ABAAB BAABB BAABB BABAA BABBB");
  });

  it("keeps characters other than letters", () => {
    expect(encodeBacon("a b!", "26")).toBe("AAAAA  AAAAB!");
    expect(encodeBacon("a\nb", "26")).toBe("AAAAA\nAAAAB");
  });

  it("decodes A/B and 0/1 and ignores other characters", () => {
    expect(decodeBacon("aaaaaaaaab", "26")).toEqual({ ok: true, value: "AB" });
    expect(decodeBacon("00000 00001", "26")).toEqual({ ok: true, value: "AB" });
    expect(decodeBacon("AAAAA, AAAAB!", "26")).toEqual({ ok: true, value: "AB" });
    expect(decodeBacon("ABAAA BAABB BABBB", "24")).toEqual({ ok: true, value: "IUZ" });
  });

  it("reports a count that is not a multiple of 5", () => {
    expect(decodeBacon("AAAA", "26")).toMatchObject({ ok: false, error: expect.stringMatching(/4/) });
  });

  it("names a group past the last letter", () => {
    expect(decodeBacon("BBBBB", "26")).toMatchObject({ ok: false, error: expect.stringContaining("BBBBB") });
    expect(decodeBacon("BBAAA", "24")).toMatchObject({ ok: false, error: expect.stringContaining("BBAAA") });
    expect(decodeBacon("BBAAA", "26")).toEqual({ ok: true, value: "Y" });
  });

  it("round trips letters", () => {
    expect(decodeBacon(encodeBacon("The quick brown fox", "26"), "26")).toEqual({ ok: true, value: "THEQUICKBROWNFOX" });
  });
});

// Cells from the liblouis Unified English Braille grade 1 tables (en-ueb-g1.ctb,
// en-ueb-chardefs.uti). Unicode cells checked with Python unicodedata names.
describe("Braille", () => {
  it("encodes capitals and numbers", () => {
    expect(encodeBraille("Hi 5")).toBe("⠠⠓⠊ ⠼⠑");
    expect(encodeBraille("hello world 123")).toBe("⠓⠑⠇⠇⠕ ⠺⠕⠗⠇⠙ ⠼⠁⠃⠉");
    expect(encodeBraille("xyz 0")).toBe("⠭⠽⠵ ⠼⠚");
  });

  it("encodes punctuation", () => {
    expect(encodeBraille("Hi, you! ok? it's a-b; c: d.")).toBe("⠠⠓⠊⠂ ⠽⠕⠥⠖ ⠕⠅⠦ ⠊⠞⠄⠎ ⠁⠤⠃⠆ ⠉⠒ ⠙⠲");
  });

  it("keeps a decimal point or comma inside a number", () => {
    expect(encodeBraille("1.5")).toBe("⠼⠁⠲⠑");
    expect(encodeBraille("1,000")).toBe("⠼⠁⠂⠚⠚⠚");
    expect(encodeBraille("1.")).toBe("⠼⠁⠲");
  });

  it("ends a number before the letters a to j", () => {
    expect(encodeBraille("5a")).toBe("⠼⠑⠰⠁");
    expect(encodeBraille("5k")).toBe("⠼⠑⠅");
    expect(encodeBraille("5A")).toBe("⠼⠑⠠⠁");
  });

  it("keeps characters it has no cell for", () => {
    expect(encodeBraille("a@b\nc")).toBe("⠁@⠃\n⠉");
  });

  it("decodes letters, capitals, numbers, and punctuation", () => {
    expect(decodeBraille("⠠⠓⠊ ⠼⠑")).toEqual({ ok: true, value: "Hi 5" });
    expect(decodeBraille("⠼⠁⠲⠑ ⠼⠑⠰⠁")).toEqual({ ok: true, value: "1.5 5a" });
    expect(decodeBraille("⠠⠠⠓⠊ ⠁")).toEqual({ ok: true, value: "HI a" });
    expect(decodeBraille("⠁\u2800⠃")).toEqual({ ok: true, value: "a b" });
  });

  it("names an unknown cell", () => {
    expect(decodeBraille("⠁⠿")).toMatchObject({ ok: false, error: expect.stringContaining("⠿") });
  });

  it("reports a number sign without a digit", () => {
    expect(decodeBraille("⠼⠅")).toMatchObject({ ok: false, error: expect.stringMatching(/number sign/i) });
    expect(decodeBraille("⠠ ")).toMatchObject({ ok: false, error: expect.stringMatching(/capital sign/i) });
  });

  it("round trips text", () => {
    const text = "Hello World 123, 4.5 and 6a! It's 7B?\nline-two; end: 0.";
    expect(decodeBraille(encodeBraille(text))).toEqual({ ok: true, value: text });
  });
});
