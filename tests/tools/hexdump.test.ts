import { describe, expect, it } from "vitest";
import {
  bytesToHex,
  findBytes,
  findLastBytes,
  formatHexRow,
  hexDump,
  parseHexDump,
  parseOffset,
  parseSearch,
  toCArray,
} from "@/utils/hexdump";

// Copy into this realm's Uint8Array, so toEqual compares the bytes in jsdom.
const enc = (s: string) => Uint8Array.from(new TextEncoder().encode(s));
const range = (n: number) => Uint8Array.from({ length: n }, (_, i) => i);

// Expected strings below come from the CLIs on macOS: xxd, hexdump -C and od.
describe("hexDump", () => {
  it("matches xxd with the default options", () => {
    // printf 'Hello, world!\n' | xxd
    expect(hexDump(enc("Hello, world!\n"))).toBe("00000000: 4865 6c6c 6f2c 2077 6f72 6c64 210a       Hello, world!.\n");
  });

  it("matches xxd -g1", () => {
    // printf 'Hello, world!\n' | xxd -g1
    expect(hexDump(enc("Hello, world!\n"), { groupSize: 1 })).toBe(
      "00000000: 48 65 6c 6c 6f 2c 20 77 6f 72 6c 64 21 0a        Hello, world!.\n",
    );
  });

  it("matches xxd -u, which keeps the offset in lower case", () => {
    // printf 'AB' | xxd -u -o 0xabc
    expect(hexDump(enc("AB"), { uppercase: true, startOffset: 0xabc })).toBe("00000abc: 4142                                     AB\n");
  });

  it("matches xxd for several rows, row widths and groups", () => {
    // python3 -c "bytes(range(40))" | xxd
    expect(hexDump(range(40))).toBe(
      [
        "00000000: 0001 0203 0405 0607 0809 0a0b 0c0d 0e0f  ................",
        "00000010: 1011 1213 1415 1617 1819 1a1b 1c1d 1e1f  ................",
        "00000020: 2021 2223 2425 2627                       !\"#$%&'",
        "",
      ].join("\n"),
    );
    // xxd -c 8 -g 4
    expect(hexDump(enc("Hello, world!\n"), { bytesPerRow: 8, groupSize: 4 })).toBe(
      "00000000: 48656c6c 6f2c2077  Hello, w\n00000008: 6f726c64 210a      orld!.\n",
    );
    // xxd -g 8, first row
    expect(hexDump(range(16), { groupSize: 8 })).toBe("00000000: 0001020304050607 08090a0b0c0d0e0f  ................\n");
  });

  it("returns an empty string for no bytes", () => {
    expect(hexDump(new Uint8Array())).toBe("");
  });
});

describe("formatHexRow", () => {
  it("shows a dot for bytes that are not printable ASCII", () => {
    expect(formatHexRow(Uint8Array.of(0x00, 0x1f, 0x20, 0x7e, 0x7f, 0x80, 0xff), 0).ascii).toBe(".. ~...");
  });

  it("grows the offset past 0xFFFFFFFF", () => {
    // printf 'AB' | xxd -o 0x100000000
    expect(formatHexRow(enc("AB"), 0x100000000)).toMatchObject({ offset: "100000000", ascii: "AB" });
    expect(formatHexRow(enc("AB"), 0x10, { startOffset: 0x100000000 }).offset).toBe("100000010");
  });

  it("pads a short row to the full hex width", () => {
    expect(formatHexRow(enc("A"), 0, { bytesPerRow: 8, groupSize: 1 }).hex).toBe("41                     ");
  });
});

describe("parseHexDump", () => {
  it("reads xxd output", () => {
    const dump = hexDump(range(40));
    expect(parseHexDump(dump)).toEqual(range(40));
    expect(parseHexDump(hexDump(range(40), { groupSize: 4, bytesPerRow: 32 }))).toEqual(range(40));
  });

  it("reads hexdump -C output and ignores the ASCII column", () => {
    // python3 -c "bytes(range(40))" | hexdump -C
    const dump = [
      "00000000  00 01 02 03 04 05 06 07  08 09 0a 0b 0c 0d 0e 0f  |................|",
      "00000010  10 11 12 13 14 15 16 17  18 19 1a 1b 1c 1d 1e 1f  |................|",
      "00000020  20 21 22 23 24 25 26 27                           | !\"#$%&'|",
      "00000028",
    ].join("\n");
    expect(parseHexDump(dump)).toEqual(range(40));
  });

  it("reads od -An -tx1 output", () => {
    // python3 -c "bytes(range(40))" | od -An -tx1
    const dump = [
      "           00  01  02  03  04  05  06  07  08  09  0a  0b  0c  0d  0e  0f",
      "           10  11  12  13  14  15  16  17  18  19  1a  1b  1c  1d  1e  1f",
      "           20  21  22  23  24  25  26  27                                ",
      "",
    ].join("\n");
    expect(parseHexDump(dump)).toEqual(range(40));
  });

  it("fills lines that hexdump -C, xxd -a and od collapse into *", () => {
    const expected = new Uint8Array(67);
    expected.set(enc("hi"));
    expected.set(enc("end"), 64);
    // python3 -c "b'hi' + b'\0' * 62 + b'end'" | hexdump -C
    const hexdumpC = [
      "00000000  68 69 00 00 00 00 00 00  00 00 00 00 00 00 00 00  |hi..............|",
      "00000010  00 00 00 00 00 00 00 00  00 00 00 00 00 00 00 00  |................|",
      "*",
      "00000040  65 6e 64                                          |end|",
      "00000043",
    ].join("\n");
    expect(parseHexDump(hexdumpC)).toEqual(expected);
    // Same bytes with xxd -a
    const xxdA = [
      "00000000: 6869 0000 0000 0000 0000 0000 0000 0000  hi..............",
      "00000010: 0000 0000 0000 0000 0000 0000 0000 0000  ................",
      "*",
      "00000040: 656e 64                                  end",
    ].join("\n");
    expect(parseHexDump(xxdA)).toEqual(expected);
    // Same bytes with od -tx1, which has octal offsets
    const od = [
      "0000000    68  69  00  00  00  00  00  00  00  00  00  00  00  00  00  00",
      "0000020    00  00  00  00  00  00  00  00  00  00  00  00  00  00  00  00",
      "*",
      "0000100    65  6e  64                                                    ",
      "0000103",
    ].join("\n");
    expect(parseHexDump(od)).toEqual(expected);
  });

  it("rejects * when the dump has no offsets", () => {
    expect(() => parseHexDump("00 00\n*\n01")).toThrow(/-v/);
  });

  it("reads an ASCII column that holds a pipe or hex-like text", () => {
    // printf 'AAAAAAAAAAAAAAAAxyz|\0\377' | hexdump -C (shortened)
    expect(parseHexDump("00000000  78 79 7a 7c 00 ff                                 |xyz|..|")).toEqual(Uint8Array.of(0x78, 0x79, 0x7a, 0x7c, 0, 0xff));
    expect(parseHexDump("00000000: 6162 6364                                abcd")).toEqual(enc("abcd"));
  });

  it("reads plain hex with spaces, new lines, commas and 0x or \\x prefixes", () => {
    expect(parseHexDump("de ad\nBE EF")).toEqual(Uint8Array.of(0xde, 0xad, 0xbe, 0xef));
    expect(parseHexDump("deadbeef")).toEqual(Uint8Array.of(0xde, 0xad, 0xbe, 0xef));
    expect(parseHexDump("0xde, 0xad,\n0xbe")).toEqual(Uint8Array.of(0xde, 0xad, 0xbe));
    expect(parseHexDump("\\xde\\xad")).toEqual(Uint8Array.of(0xde, 0xad));
  });

  it("reads its own C array output", () => {
    expect(parseHexDump(toCArray(enc("Hello, world!\n")))).toEqual(enc("Hello, world!\n"));
  });

  it("reads plain hex in groups as bytes, not as an offset line", () => {
    expect(parseHexDump("48656c6c 6f")).toEqual(enc("Hello"));
    expect(parseHexDump("0011223344556677 88")).toEqual(Uint8Array.of(0, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88));
    expect(parseHexDump("48656c6c 6f\n776f726c 64")).toEqual(enc("Helloworld"));
    expect(parseHexDump("deadbeef 01 02\ncafebabe 03 04")).toEqual(
      Uint8Array.of(0xde, 0xad, 0xbe, 0xef, 1, 2, 0xca, 0xfe, 0xba, 0xbe, 3, 4),
    );
  });

  it("still reads offset dumps that have no ASCII column", () => {
    // printf 'Hello, world!\n' | od -tx1 gives an octal offset on each line.
    const od = "0000000    48  65  6c  6c  6f  2c  20  77  6f  72  6c  64  21  0a        \n0000016";
    expect(parseHexDump(od)).toEqual(enc("Hello, world!\n"));
    expect(parseHexDump("00000010  41 42")).toEqual(enc("AB"));
    expect(parseHexDump("00000000  00 00\n*\n00000006  01\n00000007")).toEqual(Uint8Array.of(0, 0, 0, 0, 0, 0, 1));
  });

  it("returns no bytes for empty text", () => {
    expect(parseHexDump("  \n")).toEqual(new Uint8Array());
  });

  it("names the problem in bad input", () => {
    expect(() => parseHexDump("abc")).toThrow("Hex needs an even number of digits.");
    expect(() => parseHexDump("de ag")).toThrow('Line 1 has "g", which is not a hex digit.');
    expect(() => parseHexDump("00000000: 41zz  A")).toThrow(/Line 1/);
  });
});

describe("findBytes", () => {
  const data = Uint8Array.of(0x00, 0xde, 0xad, 0x01, 0xde, 0xad, 0xbe);
  it("finds a sequence and returns -1 when it is absent", () => {
    expect(findBytes(data, Uint8Array.of(0xde, 0xad))).toBe(1);
    expect(findBytes(data, Uint8Array.of(0xde, 0xad), 2)).toBe(4);
    expect(findBytes(data, Uint8Array.of(0xbe, 0xef))).toBe(-1);
    expect(findBytes(data, Uint8Array.of(0xde, 0xad), 5)).toBe(-1);
    expect(findBytes(data, new Uint8Array())).toBe(-1);
  });

  it("finds the last match that starts before a position", () => {
    expect(findLastBytes(data, Uint8Array.of(0xde, 0xad))).toBe(4);
    expect(findLastBytes(data, Uint8Array.of(0xde, 0xad), 4)).toBe(1);
    expect(findLastBytes(data, Uint8Array.of(0xde, 0xad), 1)).toBe(-1);
    // "Before 0" has no match. It must not count from the end.
    expect(findLastBytes(data, Uint8Array.of(0xde, 0xad), 0)).toBe(-1);
    expect(findLastBytes(Uint8Array.of(1), Uint8Array.of(1, 2))).toBe(-1);
  });
});

describe("parseSearch", () => {
  it("reads hex and text queries", () => {
    expect(parseSearch("6c6c", "hex")).toEqual(Uint8Array.of(0x6c, 0x6c));
    expect(parseSearch("0x6c 6C", "hex")).toEqual(Uint8Array.of(0x6c, 0x6c));
    expect(Array.from(parseSearch("hé", "text"))).toEqual([0x68, 0xc3, 0xa9]);
    expect(() => parseSearch("6c6", "hex")).toThrow("Hex needs an even number of digits.");
  });
});

describe("parseOffset", () => {
  it("reads decimal, 0x hex and bare hex with letters", () => {
    expect(parseOffset("31")).toBe(31);
    expect(parseOffset("0x1F")).toBe(31);
    expect(parseOffset("1f")).toBe(31);
    expect(parseOffset(" 0 ")).toBe(0);
    expect(parseOffset("x")).toBeNull();
    expect(parseOffset("")).toBeNull();
  });
});

describe("bytesToHex and toCArray", () => {
  it("writes lower-case hex", () => {
    expect(bytesToHex(Uint8Array.of(0, 0xab, 0xff))).toBe("00abff");
  });

  it("matches xxd -i -n data", () => {
    // printf 'Hello, world!\n' | xxd -i -n data
    expect(toCArray(enc("Hello, world!\n"))).toBe(
      [
        "unsigned char data[] = {",
        "  0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x2c, 0x20, 0x77, 0x6f, 0x72, 0x6c, 0x64,",
        "  0x21, 0x0a",
        "};",
        "unsigned int data_len = 14;",
        "",
      ].join("\n"),
    );
  });
});
