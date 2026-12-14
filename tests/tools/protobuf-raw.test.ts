import { describe, expect, it } from "vitest";
import { decodeProtobuf, protobufToJson, ProtoDecodeError, readingsFor, type ProtoField } from "@/utils/protobuf-raw";

const fromHex = (value: string) => Uint8Array.from(value.replace(/\s+/g, "").match(/../g) ?? [], (h) => parseInt(h, 16));

describe("decodeProtobuf", () => {
  // Examples from https://protobuf.dev/programming-guides/encoding/
  it("reads a varint field (protobuf.dev: 08 96 01 is field 1 = 150)", () => {
    const [field] = decodeProtobuf(fromHex("08 96 01"));
    expect(field).toMatchObject({ field: 1, wireType: 0, offset: 0, length: 3 });
    expect(field.value).toEqual({ kind: "varint", uint: "150", sint: "75" });
  });

  it("reads a string field (protobuf.dev: field 2 = testing)", () => {
    const [field] = decodeProtobuf(fromHex("12 07 74 65 73 74 69 6e 67"));
    expect(field).toMatchObject({ field: 2, wireType: 2, offset: 0, length: 9 });
    expect(field.data).toEqual(fromHex("74 65 73 74 69 6e 67"));
    expect(field.value).toEqual({ kind: "string", text: "testing" });
  });

  it("reads a nested message (protobuf.dev: field 3 holds field 1 = 150)", () => {
    const [field] = decodeProtobuf(fromHex("1a 03 08 96 01"));
    expect(field.value.kind).toBe("message");
    if (field.value.kind !== "message") return;
    expect(field.value.fields[0]).toMatchObject({ field: 1, offset: 2, value: { kind: "varint", uint: "150" } });
  });

  it("reads packed varints (protobuf.dev: field 4 = [3, 270, 86942])", () => {
    const [field] = decodeProtobuf(fromHex("22 06 03 8e 02 9e a7 05"));
    expect(field.value).toEqual({ kind: "packed", values: ["3", "270", "86942"] });
  });

  it("reads zigzag: varint 3 is sint -2, and 1 gives a bool reading", () => {
    expect(decodeProtobuf(fromHex("08 03"))[0].value).toEqual({ kind: "varint", uint: "3", sint: "-2" });
    expect(decodeProtobuf(fromHex("08 01"))[0].value).toEqual({ kind: "varint", uint: "1", sint: "-1", bool: true });
  });

  it("reads a negative int32 as a 10-byte varint (protobuf.dev: -2 is fe ff ff ff ff ff ff ff ff 01)", () => {
    const value = decodeProtobuf(fromHex("08 fe ff ff ff ff ff ff ff ff 01"))[0].value;
    expect(value).toEqual({ kind: "varint", uint: "18446744073709551614", sint: "9223372036854775807", int: "-2" });
  });

  it("reads fixed64 and fixed32 as unsigned, signed and float", () => {
    // 1.5 as a little-endian double is 00 00 00 00 00 00 f8 3f; as a float it is 00 00 c0 3f (checked with python3 struct).
    expect(decodeProtobuf(fromHex("09 00 00 00 00 00 00 f8 3f"))[0].value).toEqual({ kind: "fixed64", uint: "4609434218613702656", int: "4609434218613702656", double: 1.5 });
    expect(decodeProtobuf(fromHex("0d ff ff ff ff"))[0].value).toMatchObject({ kind: "fixed32", uint: 4294967295, int: -1 });
    expect(decodeProtobuf(fromHex("0d 00 00 c0 3f"))[0].value).toEqual({ kind: "fixed32", uint: 1069547520, int: 1069547520, float: 1.5 });
  });

  it("reads groups (wire types 3 and 4)", () => {
    // Field 1 start group, field 2 varint 5, field 1 end group.
    const [field] = decodeProtobuf(fromHex("0b 10 05 0c"));
    expect(field).toMatchObject({ field: 1, wireType: 3, length: 4 });
    expect(field.value).toMatchObject({ kind: "group", fields: [{ field: 2, value: { uint: "5" } }] });
  });

  it("shows bytes that are not a message, text or varints as hex", () => {
    expect(decodeProtobuf(fromHex("0a 02 ff ff"))[0].value).toEqual({ kind: "bytes", hex: "ffff" });
    expect(decodeProtobuf(fromHex("0a 00"))[0].value).toEqual({ kind: "string", text: "" });
  });

  it("keeps the text reading of bytes that also parse as a message", () => {
    // "hi" is 68 69: field 13, varint 105.
    const value = decodeProtobuf(fromHex("0a 02 68 69"))[0].value;
    expect(value).toMatchObject({ kind: "message", text: "hi" });
  });

  it("throws with the offset on truncated input", () => {
    expect(() => decodeProtobuf(fromHex("08"))).toThrow(ProtoDecodeError);
    try {
      decodeProtobuf(fromHex("08"));
    } catch (e) {
      expect((e as ProtoDecodeError).offset).toBe(1);
    }
    expect(() => decodeProtobuf(fromHex("12 07 74 65"))).toThrow(/byte 0 needs 7 bytes/);
  });

  it("rejects field 0, wire types 6 and 7, and an end group without a start", () => {
    expect(() => decodeProtobuf(fromHex("00 01"))).toThrow(/field number 0/i);
    expect(() => decodeProtobuf(fromHex("0e"))).toThrow(/wire type 6/);
    expect(() => decodeProtobuf(fromHex("0c"))).toThrow(/end group/i);
  });

  it("stops at the depth limit instead of overflowing the stack", () => {
    // 1 000 nested groups.
    const deep = new Uint8Array(2000);
    deep.fill(0x0b, 0, 1000);
    deep.fill(0x0c, 1000);
    expect(() => decodeProtobuf(deep)).toThrow(/deep/);
    // 200 nested length-delimited fields still decode. Levels past the limit show as bytes.
    let msg = fromHex("08 01");
    for (let i = 0; i < 200; i++) {
      const len = msg.length;
      const head = len < 128 ? [0x0a, len] : [0x0a, (len & 0x7f) | 0x80, len >> 7];
      msg = Uint8Array.from([...head, ...msg]);
    }
    expect(decodeProtobuf(msg)).toHaveLength(1);
  });

  it("never hangs or throws an unexpected error on 1 000 random buffers", () => {
    let seed = 12345;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const started = Date.now();
    for (let i = 0; i < 1000; i++) {
      const bytes = Uint8Array.from({ length: Math.floor(random() * 512) }, () => Math.floor(random() * 256));
      // Half of the buffers start with a length-delimited field that spans the rest, so nested tries run.
      if (i % 2 && bytes.length > 2 && bytes.length < 130) {
        bytes[0] = 0x0a;
        bytes[1] = bytes.length - 2;
      }
      try {
        const fields = decodeProtobuf(bytes);
        protobufToJson(fields);
      } catch (e) {
        expect(e).toBeInstanceOf(ProtoDecodeError);
      }
    }
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("decodes 1 MB of fields in reasonable time", () => {
    const bytes = new Uint8Array(1024 * 1024);
    for (let i = 0; i < bytes.length; i += 2) {
      bytes[i] = 0x08;
      bytes[i + 1] = i % 100;
    }
    const started = Date.now();
    expect(() => decodeProtobuf(bytes)).toThrow(/too many fields/);
    const small = bytes.subarray(0, 100_000);
    expect(decodeProtobuf(small)).toHaveLength(50_000);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe("protobufToJson", () => {
  const fields = decodeProtobuf(fromHex("08 96 01 12 07 74 65 73 74 69 6e 67 1a 03 08 96 01 1a 02 08 01 22 06 03 8e 02 9e a7 05 2a 02 ff fe"));

  it("uses field numbers as keys and arrays for repeated fields", () => {
    expect(protobufToJson(fields)).toEqual({
      "1": 150,
      "2": "testing",
      "3": [{ "1": 150 }, { "1": 1 }],
      "4": [3, 270, 86942],
      "5": { $binary: "fffe" },
    });
  });

  it("uses the reading picked for a field path", () => {
    expect(protobufToJson(fields, { "1": "sint", "3.1": "sint", "2": "bytes" })).toMatchObject({
      "1": 75,
      "2": { $binary: "74657374696e67" },
      "3": [{ "1": 75 }, { "1": -1 }],
    });
  });

  it("keeps 64-bit values exact as $bigint", () => {
    const big = decodeProtobuf(fromHex("08 ff ff ff ff ff ff ff ff ff 01"));
    expect(protobufToJson(big)).toEqual({ "1": { $bigint: "18446744073709551615" } });
    expect(protobufToJson(big, { "1": "int" })).toEqual({ "1": -1 });
  });
});

describe("readingsFor", () => {
  const value = (hex: string): ProtoField => decodeProtobuf(fromHex(hex))[0];

  it("lists every reading of a value", () => {
    expect(readingsFor(value("08 01")).map((r) => [r.id, r.text])).toEqual([
      ["uint", "1"],
      ["sint", "-1"],
      ["bool", "true"],
    ]);
    expect(readingsFor(value("0d 00 00 c0 3f")).map((r) => r.id)).toEqual(["uint", "int", "float"]);
    expect(readingsFor(value("0a 02 68 69")).map((r) => r.id)).toEqual(["message", "string", "bytes"]);
  });
});
