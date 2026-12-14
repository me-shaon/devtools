import { describe, expect, it } from "vitest";
import { decodeBinary, encodeBinary, guessFormat, parseInputBytes, parseJsonInput } from "@/utils/binary-formats";
import { bytesToHex } from "@/utils/hexdump";

const fromHex = (value: string) => Uint8Array.from(value.replace(/\s+/g, "").match(/../g) ?? [], (h) => parseInt(h, 16));
const encodeHex = async (value: unknown, format: "msgpack" | "cbor" | "bson") => bytesToHex(await encodeBinary(value, format));

// bsonspec.org: {"hello": "world"}
const BSON_HELLO = "16 00 00 00 02 68 65 6c 6c 6f 00 06 00 00 00 77 6f 72 6c 64 00 00";
// bsonspec.org: {"BSON": ["awesome", 5.05, 1986]}
const BSON_AWESOME = "31 00 00 00 04 42 53 4f 4e 00 26 00 00 00 02 30 00 08 00 00 00 61 77 65 73 6f 6d 65 00 01 31 00 33 33 33 33 33 33 14 40 10 32 00 c2 07 00 00 00 00";

describe("parseInputBytes", () => {
  it("reads hex with spaces, 0x prefixes and xxd dumps", () => {
    expect(parseInputBytes("08 96 01", "hex")).toEqual(fromHex("089601"));
    expect(parseInputBytes("0x08, 0x96, 0x01", "auto")).toEqual(fromHex("089601"));
    expect(parseInputBytes("00000000: 0896 01                                ...", "auto")).toEqual(fromHex("089601"));
  });

  it("reads Base64 and URL-safe Base64", () => {
    expect(parseInputBytes("CJYB", "base64")).toEqual(fromHex("089601"));
    expect(parseInputBytes("CJYB", "auto")).toEqual(fromHex("089601"));
    expect(parseInputBytes("_w", "auto")).toEqual(fromHex("ff"));
  });

  it("rejects text that is neither", () => {
    expect(() => parseInputBytes("zz", "hex")).toThrow(/not a hex digit/);
    expect(() => parseInputBytes("not hex!", "auto")).toThrow(/hex or Base64/);
    expect(() => parseInputBytes("a$b", "base64")).toThrow(/Base64/);
  });
});

describe("MessagePack", () => {
  // msgpack spec: fixmap 0x80-0x8f, fixstr 0xa0-0xbf, positive fixint 0x00-0x7f.
  it('decodes and encodes {"a":1} as 81 a1 61 01', async () => {
    expect(await decodeBinary(fromHex("81 a1 61 01"), "msgpack")).toEqual({ a: 1 });
    expect(await encodeHex({ a: 1 }, "msgpack")).toBe("81a16101");
  });

  it("maps uint 64, bin, ext and timestamp to tagged JSON", async () => {
    // uint 64: cf + 8 bytes. bin 8: c4 + length. fixext 1: d4 type data. timestamp 32: d6 ff + seconds.
    expect(await decodeBinary(fromHex("cf ff ff ff ff ff ff ff ff"), "msgpack")).toEqual({ $bigint: "18446744073709551615" });
    expect(await decodeBinary(fromHex("c4 02 01 02"), "msgpack")).toEqual({ $binary: "0102" });
    expect(await decodeBinary(fromHex("d4 01 ff"), "msgpack")).toEqual({ $ext: 1, data: "ff" });
    expect(await decodeBinary(fromHex("d6 ff 00 00 00 00"), "msgpack")).toEqual({ $date: "1970-01-01T00:00:00.000Z" });
  });

  // Checked with Python msgpack.
  it("encodes the tagged forms back", async () => {
    expect(await encodeHex({ $bigint: "18446744073709551615" }, "msgpack")).toBe("cfffffffffffffffff");
    expect(await encodeHex({ $binary: "0102" }, "msgpack")).toBe("c4020102");
    expect(await encodeHex({ $ext: 1, data: "ff" }, "msgpack")).toBe("d401ff");
    expect(await encodeHex({ $date: "1970-01-01T00:00:00.000Z" }, "msgpack")).toBe("d6ff00000000");
  });

  it("rejects extra bytes", async () => {
    await expect(decodeBinary(fromHex("01 02"), "msgpack")).rejects.toThrow();
  });
});

describe("CBOR", () => {
  // RFC 8949 Appendix A.
  it('decodes and encodes {"a": 1, "b": [2, 3]} (RFC 8949 Appendix A)', async () => {
    expect(await decodeBinary(fromHex("a2 61 61 01 61 62 82 02 03"), "cbor")).toEqual({ a: 1, b: [2, 3] });
    expect(await encodeHex({ a: 1, b: [2, 3] }, "cbor")).toBe("a26161016162820203");
  });

  it("reads more RFC 8949 Appendix A examples", async () => {
    expect(await decodeBinary(fromHex("1b ff ff ff ff ff ff ff ff"), "cbor")).toEqual({ $bigint: "18446744073709551615" });
    expect(await decodeBinary(fromHex("3b ff ff ff ff ff ff ff ff"), "cbor")).toEqual({ $bigint: "-18446744073709551616" });
    expect(await decodeBinary(fromHex("c2 49 01 00 00 00 00 00 00 00 00"), "cbor")).toEqual({ $bigint: "18446744073709551616" });
    expect(await decodeBinary(fromHex("c3 49 01 00 00 00 00 00 00 00 00"), "cbor")).toEqual({ $bigint: "-18446744073709551617" });
    expect(await decodeBinary(fromHex("c1 1a 51 4b 67 b0"), "cbor")).toEqual({ $tag: 1, value: 1363896240 });
    expect(await decodeBinary(fromHex("d7 44 01 02 03 04"), "cbor")).toEqual({ $tag: 23, value: { $binary: "01020304" } });
    expect(await decodeBinary(fromHex("5f 42 01 02 43 03 04 05 ff"), "cbor")).toEqual({ $binary: "0102030405" });
    expect(await decodeBinary(fromHex("7f 65 73 74 72 65 61 64 6d 69 6e 67 ff"), "cbor")).toBe("streaming");
    expect(await decodeBinary(fromHex("bf 61 61 01 61 62 9f 02 03 ff ff"), "cbor")).toEqual({ a: 1, b: [2, 3] });
    expect(await decodeBinary(fromHex("bf 63 46 75 6e f5 63 41 6d 74 21 ff"), "cbor")).toEqual({ Fun: true, Amt: -2 });
    // Not from the RFC: an indefinite text string inside an array, checked with Python cbor2.
    expect(await decodeBinary(fromHex("81 7f 62 61 62 61 63 ff"), "cbor")).toEqual(["abc"]);
    expect(await decodeBinary(fromHex("a2 01 02 03 04"), "cbor")).toEqual({ $map: [[1, 2], [3, 4]] });
    expect(await decodeBinary(fromHex("f9 7e 00"), "cbor")).toEqual({ $float: "NaN" });
    expect(await decodeBinary(fromHex("f9 3c 00"), "cbor")).toBe(1);
    expect(await decodeBinary(fromHex("fb 3f f1 99 99 99 99 99 9a"), "cbor")).toBe(1.1);
  });

  it("encodes the tagged forms back", async () => {
    expect(await encodeHex({ $bigint: "18446744073709551615" }, "cbor")).toBe("1bffffffffffffffff");
    // RFC 8949 Appendix A: 18446744073709551616 is c2 49 01 00 00 00 00 00 00 00 00.
    expect(await encodeHex({ $bigint: "18446744073709551616" }, "cbor")).toBe("c249010000000000000000");
    expect(await encodeHex({ $binary: "01020304" }, "cbor")).toBe("4401020304");
    expect(await encodeHex({ $tag: 1, value: 1363896240 }, "cbor")).toBe("c11a514b67b0");
    expect(await encodeHex({ $map: [[1, 2], [3, 4]] }, "cbor")).toBe("a201020304");
    expect(await encodeHex({ $float: "Infinity" }, "cbor")).toBe("f97c00");
  });

  it("keeps the key order of the JSON (checked with Python cbor2)", async () => {
    expect(await encodeHex({ bb: 1, a: 2 }, "cbor")).toBe("a26262620161610" + "2");
  });
});

describe("BSON", () => {
  it('decodes and encodes {"hello": "world"} (bsonspec.org)', async () => {
    expect(await decodeBinary(fromHex(BSON_HELLO), "bson")).toEqual({ hello: "world" });
    expect(await encodeHex({ hello: "world" }, "bson")).toBe(BSON_HELLO.replace(/ /g, ""));
  });

  it('decodes and encodes {"BSON": ["awesome", 5.05, 1986]} (bsonspec.org)', async () => {
    expect(await decodeBinary(fromHex(BSON_AWESOME), "bson")).toEqual({ BSON: ["awesome", 5.05, 1986] });
    expect(await encodeHex({ BSON: ["awesome", 5.05, 1986] }, "bson")).toBe(BSON_AWESOME.replace(/ /g, ""));
  });

  it("uses MongoDB Extended JSON for BSON types", async () => {
    const bytes = await encodeBinary({ id: { $oid: "507f1f77bcf86cd799439011" }, n: { $numberLong: "9007199254740993" } }, "bson");
    expect(await decodeBinary(bytes, "bson")).toEqual({ id: { $oid: "507f1f77bcf86cd799439011" }, n: { $numberLong: "9007199254740993" } });
  });

  it("needs an object at the top level", async () => {
    await expect(encodeBinary([1, 2], "bson")).rejects.toThrow(/object/);
  });
});

describe("parseJsonInput", () => {
  it("keeps integers above 2^53 exact as BigInt", () => {
    const value = parseJsonInput('{"n": 18446744073709551615, "x": 1.5}') as { n: unknown; x: unknown };
    expect(value.n).toBe(18446744073709551615n);
    expect(value.x).toBe(1.5);
  });
});

describe("guessFormat", () => {
  it("finds each format from its bytes", async () => {
    expect(guessFormat(fromHex("08 96 01"))).toBe("protobuf");
    expect(guessFormat(fromHex("12 07 74 65 73 74 69 6e 67"))).toBe("protobuf");
    // Also one CBOR integer, but a lone number is a weak sign.
    expect(guessFormat(fromHex("1a 03 08 96 01"))).toBe("protobuf");
    expect(guessFormat(fromHex("19 01 00"))).toBe("cbor");
    expect(guessFormat(fromHex("81 a1 61 01"))).toBe("msgpack");
    expect(guessFormat(fromHex("a2 61 61 01 61 62 82 02 03"))).toBe("cbor");
    expect(guessFormat(fromHex("d9 d9 f7 a1 61 61 01"))).toBe("cbor");
    expect(guessFormat(fromHex(BSON_HELLO))).toBe("bson");
    expect(guessFormat(fromHex(BSON_AWESOME))).toBe("bson");
    expect(guessFormat(await encodeBinary({ list: [1, 2, 3], name: "x" }, "msgpack"))).toBe("msgpack");
  });

  it("returns null for other data", () => {
    expect(guessFormat(new Uint8Array())).toBeNull();
    // A PNG header.
    expect(guessFormat(fromHex("89 50 4e 47 0d 0a 1a 0a 00 00 00 0d"))).toBeNull();
    expect(guessFormat(fromHex("ff ff ff"))).toBeNull();
  });
});

describe("random input", () => {
  it("guesses and decodes 1 000 random buffers without hanging", async () => {
    let seed = 99;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const started = Date.now();
    for (let i = 0; i < 1000; i++) {
      const bytes = Uint8Array.from({ length: 1 + Math.floor(random() * 256) }, () => Math.floor(random() * 256));
      guessFormat(bytes);
      for (const format of ["msgpack", "cbor", "bson"] as const) {
        try {
          await decodeBinary(bytes, format);
        } catch (e) {
          expect(e).toBeInstanceOf(Error);
          expect((e as Error).message).toMatch(/^This is not valid/);
        }
      }
    }
    expect(Date.now() - started).toBeLessThan(10000);
  });
});

describe("deep nesting", () => {
  it("reports data nested too deep instead of overflowing the stack", async () => {
    const deep = new Uint8Array(100_001).fill(0x91);
    deep[100_000] = 0xc0;
    await expect(decodeBinary(deep, "msgpack")).rejects.toThrow(/nested|deep|depth/i);
    const cborDeep = new Uint8Array(100_001).fill(0x81);
    cborDeep[100_000] = 0xf6;
    await expect(decodeBinary(cborDeep, "cbor")).rejects.toThrow(/nested|deep|depth/i);
    expect(guessFormat(cborDeep)).toBe(null);
  });
});
