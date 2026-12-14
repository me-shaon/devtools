import { describe, expect, it } from "vitest";
import { BASE_ENCODINGS, MAX_RADIX_BYTES, decodeBase, encodeBase, type BaseEncoding } from "@/utils/base-encodings";

const enc = (text: string) => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const hex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (h) => parseInt(h, 16));

describe("Base58", () => {
  // Bitcoin alphabet. Vectors checked with a Python big-integer conversion.
  it("encodes text and keeps leading zero bytes as 1", () => {
    expect(encodeBase(enc("Hello World!"), "base58")).toBe("2NEpo7TZRRrLZSi2U");
    expect(encodeBase(hex("000001"), "base58")).toBe("112");
    expect(decodeBase("112", "base58")).toEqual(hex("000001"));
    expect(dec(decodeBase("2NEpo7TZRRrLZSi2U", "base58"))).toBe("Hello World!");
  });

  it("names a bad character and its position", () => {
    expect(() => decodeBase("2NE0", "base58")).toThrow('Invalid Base58 character "0" at position 4.');
  });
});

describe("Base62 and Base36", () => {
  // Checked with a Python big-integer conversion.
  it("encodes one byte", () => {
    expect(encodeBase(hex("ff"), "base62")).toBe("47");
    expect(encodeBase(hex("ff"), "base36")).toBe("73");
  });

  it("encodes text and keeps leading zero bytes as 0", () => {
    expect(encodeBase(enc("Hello World!"), "base62")).toBe("T8dgcjRGkZ3aysdN");
    expect(encodeBase(enc("Hello World!"), "base36")).toBe("2678lx5gvmsv1dro9b5");
    expect(encodeBase(hex("0001"), "base62")).toBe("01");
  });

  it("decodes Base36 in any case", () => {
    expect(dec(decodeBase("2678LX5GVMSV1DRO9B5", "base36"))).toBe("Hello World!");
  });

  it("refuses data over the size limit", () => {
    expect(() => encodeBase(new Uint8Array(MAX_RADIX_BYTES + 1), "base58")).toThrow(/64 KB/);
  });
});

describe("Ascii85", () => {
  // Checked with Python base64.a85encode and a85decode.
  it("encodes groups and uses z for four zero bytes", () => {
    expect(encodeBase(enc("Man "), "ascii85")).toBe("9jqo^");
    expect(encodeBase(new Uint8Array(4), "ascii85")).toBe("z");
    expect(encodeBase(enc("Hello, World!"), "ascii85")).toBe("87cURD_*#4DfTZ)+T");
  });

  it("adds Adobe framing on request", () => {
    expect(encodeBase(enc("Hello, World!"), "ascii85", { adobeFraming: true })).toBe("<~87cURD_*#4DfTZ)+T~>");
  });

  it("decodes with or without framing and ignores whitespace", () => {
    expect(dec(decodeBase('<~87cURD]i,"Ebo80~>', "ascii85"))).toBe("Hello World!");
    expect(dec(decodeBase("87cURD_*#4\n DfTZ)+T", "ascii85"))).toBe("Hello, World!");
    expect(decodeBase("z", "ascii85")).toEqual(new Uint8Array(4));
  });

  it("names a bad character", () => {
    expect(() => decodeBase("9jq{", "ascii85")).toThrow('Invalid Ascii85 character "{" at position 4.');
  });
});

describe("Z85", () => {
  // ZeroMQ RFC 32 test vector.
  it("matches the RFC 32 vector", () => {
    expect(encodeBase(hex("864FD26FB559F75B"), "z85")).toBe("HelloWorld");
    expect(decodeBase("HelloWorld", "z85")).toEqual(hex("864FD26FB559F75B"));
  });

  it("needs whole groups", () => {
    expect(() => encodeBase(hex("010203"), "z85")).toThrow("Z85 needs a byte count that is a multiple of 4.");
    expect(() => decodeBase("Hello", "z85")).not.toThrow();
    expect(() => decodeBase("Hell", "z85")).toThrow(/multiple of 5/);
  });
});

describe("Base45", () => {
  // RFC 9285, section 4.
  it("matches the RFC 9285 vectors", () => {
    expect(encodeBase(enc("AB"), "base45")).toBe("BB8");
    expect(encodeBase(enc("Hello!!"), "base45")).toBe("%69 VD92EX0");
    expect(encodeBase(enc("base-45"), "base45")).toBe("UJCLQE7W581");
    expect(dec(decodeBase("QED8WEX0", "base45"))).toBe("ietf!");
  });

  it("rejects a bad length and a value over 65535", () => {
    expect(() => decodeBase("QED8", "base45")).toThrow(/length/);
    expect(() => decodeBase("GGW", "base45")).toThrow(/too large/);
    expect(() => decodeBase("ab", "base45")).toThrow('Invalid Base45 character "a" at position 1.');
  });
});

describe("basE91", () => {
  // Checked with the base91 Python package (a port of the reference by Joachim Henke).
  it("matches the reference implementation", () => {
    expect(encodeBase(enc("Hello, World!"), "base91")).toBe(">OwJh>}AQ;r@@Y?F");
    expect(encodeBase(enc("test"), "base91")).toBe("fPNKd");
    expect(encodeBase(hex("00000000ff"), "base91")).toBe("AAAA<s");
    expect(dec(decodeBase(">OwJh>}AQ;r@@Y?F", "base91"))).toBe("Hello, World!");
  });

  it("names a bad character", () => {
    expect(() => decodeBase("fP-Kd", "base91")).toThrow('Invalid basE91 character "-" at position 3.');
  });
});

describe("all encodings", () => {
  it("lists every encoding with a label and a hint", () => {
    expect(BASE_ENCODINGS.map((e) => e.id)).toEqual(["base58", "base62", "base36", "ascii85", "z85", "base45", "base91"]);
    for (const e of BASE_ENCODINGS) expect(e.hint).toBeTruthy();
  });

  it("decodes empty input to an empty array", () => {
    for (const { id } of BASE_ENCODINGS) expect(decodeBase("", id)).toEqual(new Uint8Array());
  });

  it("round-trips random bytes, with leading zeros", () => {
    let seed = 42;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    for (let i = 0; i < 1000; i++) {
      const length = random() % 65;
      const bytes = Uint8Array.from({ length }, () => random() & 0xff);
      // Every third array starts with zero bytes.
      if (i % 3 === 0) bytes.fill(0, 0, Math.min(length, random() % 4));
      for (const { id } of BASE_ENCODINGS) {
        const encoding = id as BaseEncoding;
        const input = encoding === "z85" ? bytes.subarray(0, length - (length % 4)) : bytes;
        expect(decodeBase(encodeBase(input, encoding), encoding)).toEqual(input);
      }
    }
  });
});
