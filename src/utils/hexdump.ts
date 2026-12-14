/**
 * Hex dumps in the `xxd` layout, and a parser that reads common dump formats back to bytes.
 * Pure functions with no dependencies, shared by the Hex Viewer and the File Inspector.
 */

export interface HexDumpOptions {
  bytesPerRow?: 8 | 16 | 32;
  groupSize?: 1 | 2 | 4 | 8;
  uppercase?: boolean;
  /** Added to every shown offset, as in `xxd -o`. */
  startOffset?: number;
}

/** A parsed dump may not hold more bytes than this. */
export const MAX_DUMP_BYTES = 64 * 1024 * 1024;

const HEX_LOWER = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, "0"));
const HEX_UPPER = HEX_LOWER.map((h) => h.toUpperCase());
const ASCII = Array.from({ length: 256 }, (_, b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : "."));

/** Two hex digits for one byte. */
export function byteToHex(byte: number, uppercase = false): string {
  return (uppercase ? HEX_UPPER : HEX_LOWER)[byte];
}

/** The byte as a printable ASCII character, or "." when it is not printable. */
export function byteToAscii(byte: number): string {
  return ASCII[byte];
}

/** An offset as at least 8 lower-case hex digits, as `xxd` shows it. */
export function formatOffset(offset: number): string {
  return offset.toString(16).padStart(8, "0");
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += HEX_LOWER[byte];
  return hex;
}

/** Width of the hex column for a full row: two digits per byte and one space between groups. */
function hexWidth(bytesPerRow: number, groupSize: number): number {
  return bytesPerRow * 2 + Math.ceil(bytesPerRow / groupSize) - 1;
}

/** One row of the dump. `bytes` holds the bytes of this row only. The hex column is padded to the full row width. */
export function formatHexRow(bytes: Uint8Array, rowOffset: number, options: HexDumpOptions = {}): { offset: string; hex: string; ascii: string } {
  const { bytesPerRow = 16, groupSize = 2, uppercase = false, startOffset = 0 } = options;
  const table = uppercase ? HEX_UPPER : HEX_LOWER;
  let hex = "";
  let ascii = "";
  for (let i = 0; i < bytes.length; i++) {
    if (i > 0 && i % groupSize === 0) hex += " ";
    hex += table[bytes[i]];
    ascii += ASCII[bytes[i]];
  }
  return { offset: formatOffset(startOffset + rowOffset), hex: hex.padEnd(hexWidth(bytesPerRow, groupSize)), ascii };
}

/** The full dump. With the default options the text is the same as the output of `xxd`. */
export function hexDump(bytes: Uint8Array, options: HexDumpOptions = {}): string {
  const bytesPerRow = options.bytesPerRow ?? 16;
  const lines: string[] = [];
  for (let at = 0; at < bytes.length; at += bytesPerRow) {
    const row = formatHexRow(bytes.subarray(at, at + bytesPerRow), at, options);
    lines.push(`${row.offset}: ${row.hex}  ${row.ascii}\n`);
  }
  return lines.join("");
}

/** The bytes as a C array, in the layout of `xxd -i -n <name>`. */
export function toCArray(bytes: Uint8Array, name = "data"): string {
  const lines: string[] = [];
  for (let at = 0; at < bytes.length; at += 12) {
    lines.push("  " + Array.from(bytes.subarray(at, at + 12), (b) => "0x" + HEX_LOWER[b]).join(", "));
  }
  return `unsigned char ${name}[] = {\n${lines.join(",\n")}\n};\nunsigned int ${name}_len = ${bytes.length};\n`;
}

/** A Uint8Array that grows as bytes are added. */
class ByteBuilder {
  private buffer = new Uint8Array(1024);
  length = 0;

  private reserve(extra: number) {
    const needed = this.length + extra;
    if (needed > MAX_DUMP_BYTES) throw new Error(`The dump holds more than ${MAX_DUMP_BYTES / 1024 / 1024} MiB.`);
    if (needed <= this.buffer.length) return;
    const next = new Uint8Array(Math.min(Math.max(needed, this.buffer.length * 2), MAX_DUMP_BYTES));
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }

  push(byte: number) {
    this.reserve(1);
    this.buffer[this.length++] = byte;
  }

  append(bytes: Uint8Array) {
    this.reserve(bytes.length);
    this.buffer.set(bytes, this.length);
    this.length += bytes.length;
  }

  bytes(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

const isHexDigit = (c: string) => /^[0-9a-fA-F]$/.test(c);

/** Adds the hex digits in `text` to `out`. Spaces between digits are allowed only between whole bytes. */
function addHexDigits(text: string, line: number, out: ByteBuilder) {
  const digits = text.replace(/\s+/g, "");
  for (const c of digits) {
    if (!isHexDigit(c)) throw new Error(`Line ${line} has "${c}", which is not a hex digit.`);
  }
  if (digits.length % 2) throw new Error(`Line ${line}: hex needs an even number of digits.`);
  for (let i = 0; i < digits.length; i += 2) out.push(parseInt(digits.slice(i, i + 2), 16));
}

const XXD_LINE = /^\s*([0-9a-fA-F]+):(.*)$/;
// hexdump -C and od: an offset of 7 or more digits, then bytes as 2-digit tokens, then an optional ASCII column.
const OFFSET_LINE = /^\s*([0-9a-fA-F]{7,})((?:\s+[0-9a-fA-F]{2})*)\s*(\|.*)?$/;

/**
 * Tells an offset dump from plain hex in groups, such as "48656c6c 6f". Both start with a long
 * hex token. A dump has an ASCII column, or offsets that grow by the byte count of each line.
 */
function isOffsetDump(lines: string[]): boolean {
  const rows: { offset: string; count: number; afterStar: boolean }[] = [];
  let ascii = false;
  let star = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed === "*") {
      star = true;
      continue;
    }
    const match = OFFSET_LINE.exec(line);
    if (!match) return false;
    if (match[3]) ascii = true;
    rows.push({ offset: match[1], count: match[2].trim() ? match[2].trim().split(/\s+/).length : 0, afterStar: star });
    star = false;
  }
  if (!rows.length) return false;
  if (ascii) return true;
  if (rows.length === 1) return rows[0].offset.length <= 8 && rows[0].count >= 2;
  const radix = rows.every((row) => /^[0-7]{7}$/.test(row.offset)) ? 8 : 16;
  return rows.every((row, i) => {
    if (i === 0 || row.afterStar) return true;
    const previous = rows[i - 1];
    return parseInt(row.offset, radix) - parseInt(previous.offset, radix) === previous.count;
  });
}

interface DumpLine {
  line: number;
  /** Null for a "*" line, which stands for repeats of the line before it. */
  offset: number | null;
  bytes: Uint8Array;
}

/** Writes the lines in order. A "*" line repeats the line before it up to the offset of the next line. */
function joinLines(lines: DumpLine[]): Uint8Array {
  const out = new ByteBuilder();
  let base: number | null = null;
  let previous: Uint8Array | null = null;
  let repeat = false;
  for (const { offset, bytes } of lines) {
    if (offset === null) {
      repeat = previous !== null && previous.length > 0;
      continue;
    }
    base ??= offset;
    if (repeat && previous) {
      const target = offset - base;
      if (target > MAX_DUMP_BYTES) throw new Error(`The dump holds more than ${MAX_DUMP_BYTES / 1024 / 1024} MiB.`);
      while (out.length < target) out.append(previous.subarray(0, Math.min(previous.length, target - out.length)));
      repeat = false;
    }
    out.append(bytes);
    if (bytes.length) previous = bytes;
  }
  return out.bytes();
}

function parseXxd(lines: string[]): Uint8Array {
  const rows: DumpLine[] = [];
  lines.forEach((text, i) => {
    if (!text.trim()) return;
    if (text.trim() === "*") return void rows.push({ line: i + 1, offset: null, bytes: new Uint8Array() });
    const match = XXD_LINE.exec(text);
    if (!match) throw new Error(`Line ${i + 1} is not an xxd line.`);
    // The hex column ends at the two spaces before the ASCII column.
    const hex = match[2].replace(/^ /, "").split(/ {2}/)[0];
    const out = new ByteBuilder();
    addHexDigits(hex, i + 1, out);
    rows.push({ line: i + 1, offset: parseInt(match[1], 16), bytes: out.bytes() });
  });
  return joinLines(rows);
}

function parseOffsetDump(lines: string[]): Uint8Array {
  const content = lines.filter((l) => l.trim() && l.trim() !== "*");
  // od shows 7-digit octal offsets. hexdump -C shows 8-digit hex offsets.
  const octal = content.every((l) => /^\s*[0-7]{7}(\s|$)/.test(l));
  const rows: DumpLine[] = [];
  lines.forEach((text, i) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed === "*") return void rows.push({ line: i + 1, offset: null, bytes: new Uint8Array() });
    const tokens = trimmed.split(/\s+/);
    if (!/^[0-9a-fA-F]+$/.test(tokens[0])) throw new Error(`Line ${i + 1} does not start with an offset.`);
    const bytes: number[] = [];
    // Bytes are 2-digit tokens. The ASCII column, which starts with "|", ends the line.
    for (const token of tokens.slice(1)) {
      if (!/^[0-9a-fA-F]{2}$/.test(token)) break;
      bytes.push(parseInt(token, 16));
    }
    rows.push({ line: i + 1, offset: parseInt(tokens[0], octal ? 8 : 16), bytes: Uint8Array.from(bytes) });
  });
  return joinLines(rows);
}

function parsePlainHex(text: string): Uint8Array {
  // A C array: keep the part between the braces.
  const braces = /\{([^}]*)\}/.exec(text);
  const body = braces ? braces[1] : text;
  const lines = body.split(/\r?\n/);
  if (lines.some((l) => l.trim() === "*")) {
    throw new Error("The dump hides repeated lines with * and has no offsets. Make it again with -v, or keep the offsets.");
  }
  const parts: string[] = [];
  lines.forEach((line, i) => {
    const digits = line.replace(/0x|\\x/gi, "").replace(/[\s,;]+/g, "");
    const bad = /[^0-9a-fA-F]/.exec(digits);
    if (bad) throw new Error(`Line ${i + 1} has "${bad[0]}", which is not a hex digit.`);
    parts.push(digits);
  });
  const digits = parts.join("");
  if (digits.length % 2) throw new Error("Hex needs an even number of digits.");
  if (digits.length / 2 > MAX_DUMP_BYTES) throw new Error(`The dump holds more than ${MAX_DUMP_BYTES / 1024 / 1024} MiB.`);
  const out = new Uint8Array(digits.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Reads a hex dump back to bytes. Accepts `xxd`, `hexdump -C`, `od -tx1` (with or without -An),
 * and plain hex with spaces, new lines, commas, and 0x or \x prefixes. Offsets and the ASCII column are ignored.
 */
export function parseHexDump(text: string): Uint8Array {
  const lines = text.split(/\r?\n/);
  const first = lines.find((l) => l.trim() && l.trim() !== "*");
  if (first === undefined) return new Uint8Array();
  if (XXD_LINE.test(first)) return parseXxd(lines);
  if (isOffsetDump(lines)) return parseOffsetDump(lines);
  return parsePlainHex(text);
}

/** Index of the first match of `needle` at or after `from`, or -1. */
export function findBytes(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  if (!needle.length) return -1;
  const last = haystack.length - needle.length;
  let at = haystack.indexOf(needle[0], Math.max(0, from));
  while (at !== -1 && at <= last) {
    let i = 1;
    while (i < needle.length && haystack[at + i] === needle[i]) i++;
    if (i === needle.length) return at;
    at = haystack.indexOf(needle[0], at + 1);
  }
  return -1;
}

/** Index of the last match of `needle` that starts before `before`, or -1. */
export function findLastBytes(haystack: Uint8Array, needle: Uint8Array, before = haystack.length): number {
  if (!needle.length) return -1;
  const start = Math.min(before - 1, haystack.length - needle.length);
  // A negative index would make lastIndexOf count from the end.
  if (start < 0) return -1;
  let at = haystack.lastIndexOf(needle[0], start);
  while (at >= 0) {
    let i = 1;
    while (i < needle.length && haystack[at + i] === needle[i]) i++;
    if (i === needle.length) return at;
    if (at === 0) break;
    at = haystack.lastIndexOf(needle[0], at - 1);
  }
  return -1;
}

/** The bytes to search for: hex digits (spaces and 0x allowed) or UTF-8 text. */
export function parseSearch(query: string, mode: "hex" | "text"): Uint8Array {
  return mode === "text" ? new TextEncoder().encode(query) : parsePlainHex(query);
}

/** Reads "0x1F" or "1f" as hex and "31" as decimal. Returns null for anything else. */
export function parseOffset(text: string): number | null {
  const value = text.trim();
  if (/^0x[0-9a-f]+$/i.test(value)) return parseInt(value.slice(2), 16);
  if (/^\d+$/.test(value)) return parseInt(value, 10);
  if (/^[0-9a-f]+$/i.test(value)) return parseInt(value, 16);
  return null;
}
