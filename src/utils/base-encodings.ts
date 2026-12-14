/**
 * More binary-to-text encodings: Base58, Base62, Base36, Ascii85, Z85, Base45 (RFC 9285),
 * and basE91. Zero dependencies.
 */

export type BaseEncoding = "base58" | "base62" | "base36" | "ascii85" | "z85" | "base45" | "base91";

export const BASE_ENCODINGS: { id: BaseEncoding; label: string; hint: string }[] = [
  { id: "base58", label: "Base58", hint: "Bitcoin addresses, IPFS" },
  { id: "base62", label: "Base62", hint: "Short IDs" },
  { id: "base36", label: "Base36", hint: "0-9 and a-z" },
  { id: "ascii85", label: "Ascii85", hint: "PDF, PostScript" },
  { id: "z85", label: "Z85", hint: "ZeroMQ keys" },
  { id: "base45", label: "Base45", hint: "QR codes, EU DCC" },
  { id: "base91", label: "basE91", hint: "Dense text" },
];

export interface BaseEncodeOptions {
  /** Ascii85 only: wrap the output in <~ and ~>. */
  adobeFraming?: boolean;
}

/** Base58, Base62, and Base36 treat the data as one big number, which takes quadratic time. */
export const MAX_RADIX_BYTES = 64 * 1024;

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
const Z85 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#";
const BASE45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const BASE91 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&()*+,./:;<=>?@[]^_`{|}~"';

const RADIX: Partial<Record<BaseEncoding, string>> = { base58: BASE58, base62: BASE62, base36: BASE36 };

const labelOf = (encoding: BaseEncoding) => BASE_ENCODINGS.find((e) => e.id === encoding)?.label ?? encoding;

const badChar = (encoding: BaseEncoding, char: string, index: number) =>
  new Error(`Invalid ${labelOf(encoding)} character "${char}" at position ${index + 1}.`);

const tooLarge = (encoding: BaseEncoding) =>
  new Error(`${labelOf(encoding)} works on up to 64 KB. Use Base64 or basE91 for larger data.`);

/** Map each character to its value, for fast lookups. */
const lookup = (alphabet: string): Map<string, number> => new Map([...alphabet].map((c, i) => [c, i]));

const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v";

/**
 * Read the input as alphabet values and skip whitespace that is not in the alphabet.
 * @throws Error naming the first character outside the alphabet
 */
function readValues(text: string, alphabet: string, encoding: BaseEncoding): number[] {
  const table = lookup(alphabet);
  const values: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const value = table.get(c);
    if (value !== undefined) values.push(value);
    else if (!isSpace(c)) throw badChar(encoding, c, i);
  }
  return values;
}

// ---- Base58, Base62, Base36: big-number conversion ----

/** The largest power of the base that keeps one chunk small, and the digit count in it. */
function chunkOf(base: number): { digits: number; size: bigint } {
  let digits = 0;
  let size = 1;
  while (size * base < 2 ** 40) {
    size *= base;
    digits++;
  }
  return { digits, size: BigInt(size) };
}

/**
 * Split n into chunks below size, most significant first. Divide and conquer with
 * squared powers is much faster than one division per chunk on large numbers.
 * The first chunks may be zero.
 */
function toChunks(n: bigint, size: bigint): number[] {
  const powers = [size];
  while (powers[powers.length - 1] <= n) {
    const last = powers[powers.length - 1];
    powers.push(last * last);
  }
  const chunks: number[] = [];
  const split = (value: bigint, level: number) => {
    if (level < 0) {
      chunks.push(Number(value));
      return;
    }
    const high = value / powers[level];
    split(high, level - 1);
    split(value - high * powers[level], level - 1);
  };
  split(n, powers.length - 2);
  return chunks;
}

function encodeRadix(bytes: Uint8Array, alphabet: string, encoding: BaseEncoding): string {
  if (bytes.length > MAX_RADIX_BYTES) throw tooLarge(encoding);
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const prefix = alphabet[0].repeat(zeros);
  if (zeros === bytes.length) return prefix;

  let hex = "";
  for (let i = zeros; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
  const base = alphabet.length;
  const { digits, size } = chunkOf(base);
  const chunks = toChunks(BigInt(`0x${hex}`), size);
  let out = "";
  for (let c = 0; c < chunks.length; c++) {
    let value = chunks[c];
    let part = "";
    for (let d = 0; d < digits; d++) {
      part = alphabet[value % base] + part;
      value = Math.floor(value / base);
    }
    out += part;
  }
  // The top chunk has leading zero digits. Remove them, so a leading digit always means a zero byte.
  let start = 0;
  while (out[start] === alphabet[0]) start++;
  return prefix + out.slice(start);
}

function decodeRadix(text: string, alphabet: string, encoding: BaseEncoding): Uint8Array {
  // Base36 ignores case.
  const values = readValues(encoding === "base36" ? text.toLowerCase() : text, alphabet, encoding);
  if (values.length === 0) return new Uint8Array();
  if (values.length > MAX_RADIX_BYTES * 2) throw tooLarge(encoding);
  let zeros = 0;
  while (zeros < values.length && values[zeros] === 0) zeros++;
  const rest = values.slice(zeros);

  const base = alphabet.length;
  const { digits, size } = chunkOf(base);
  // Read several digits per BigInt step. The first chunk may be short, so the others are whole.
  let n = 0n;
  let take = rest.length % digits || digits;
  for (let i = 0; i < rest.length; take = digits) {
    let value = 0;
    for (let k = 0; k < take; k++) value = value * base + rest[i++];
    n = n * (take === digits ? size : BigInt(base ** take)) + BigInt(value);
  }
  let hex = rest.length ? n.toString(16) : "";
  if (hex.length % 2) hex = `0${hex}`;
  const out = new Uint8Array(zeros + hex.length / 2);
  for (let i = 0; i < hex.length / 2; i++) out[zeros + i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

// ---- Ascii85 (Adobe) and Z85 (ZeroMQ RFC 32): 4 bytes as 5 digits in base 85 ----

function encode85(bytes: Uint8Array, alphabet: string, useZ: boolean): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 4) {
    const count = Math.min(4, bytes.length - i);
    let value = 0;
    for (let j = 0; j < 4; j++) value = value * 256 + (j < count ? bytes[i + j] : 0);
    if (useZ && count === 4 && value === 0) {
      out += "z";
      continue;
    }
    let group = "";
    for (let j = 0; j < 5; j++) {
      group = alphabet[value % 85] + group;
      value = Math.floor(value / 85);
    }
    // A short last group writes one more digit than it has bytes.
    out += group.slice(0, count + 1);
  }
  return out;
}

function decode85(values: number[], encoding: BaseEncoding): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 5) {
    const count = Math.min(5, values.length - i);
    if (count === 1) throw new Error(`Invalid ${labelOf(encoding)} length. The last group has only one character.`);
    let value = 0;
    // Pad a short last group with the highest digit, as the Adobe spec says.
    for (let j = 0; j < 5; j++) value = value * 85 + (j < count ? values[i + j] : 84);
    if (value > 0xffffffff) throw new Error(`Invalid ${labelOf(encoding)} group at character ${i + 1}. Its value is too large.`);
    for (let j = 0; j < count - 1; j++) out.push(Math.floor(value / 256 ** (3 - j)) % 256);
  }
  return Uint8Array.from(out);
}

const ASCII85 = Array.from({ length: 85 }, (_, i) => String.fromCharCode(33 + i)).join("");

function decodeAscii85(text: string): Uint8Array {
  // Drop the optional <~ ~> framing. Keep the positions of the remaining characters.
  let start = 0;
  let end = text.length;
  while (start < end && isSpace(text[start])) start++;
  while (end > start && isSpace(text[end - 1])) end--;
  if (text.startsWith("<~", start)) start += 2;
  if (text.endsWith("~>", end) && end - 2 >= start) end -= 2;

  const values: number[] = [];
  let groupLength = 0;
  for (let i = start; i < end; i++) {
    const c = text[i];
    if (isSpace(c)) continue;
    if (c === "z") {
      if (groupLength !== 0) throw badChar("ascii85", c, i);
      values.push(0, 0, 0, 0, 0);
      continue;
    }
    const code = c.charCodeAt(0);
    if (code < 33 || code > 117) throw badChar("ascii85", c, i);
    values.push(code - 33);
    groupLength = (groupLength + 1) % 5;
  }
  return decode85(values, "ascii85");
}

// ---- Base45 (RFC 9285) ----

function encodeBase45(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      const n = bytes[i] * 256 + bytes[i + 1];
      out += BASE45[n % 45] + BASE45[Math.floor(n / 45) % 45] + BASE45[Math.floor(n / 2025)];
    } else {
      out += BASE45[bytes[i] % 45] + BASE45[Math.floor(bytes[i] / 45)];
    }
  }
  return out;
}

function decodeBase45(text: string): Uint8Array {
  // Space is part of the alphabet, so only line breaks and tabs are skipped.
  const values = readValues(text, BASE45, "base45");
  if (values.length % 3 === 1) throw new Error("Invalid Base45 length. Check for missing or extra characters.");
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 3) {
    if (i + 2 < values.length) {
      const n = values[i] + values[i + 1] * 45 + values[i + 2] * 2025;
      if (n > 0xffff) throw new Error(`Invalid Base45 group at character ${i + 1}. Its value is too large.`);
      out.push(n >> 8, n & 0xff);
    } else {
      const n = values[i] + values[i + 1] * 45;
      if (n > 0xff) throw new Error(`Invalid Base45 group at character ${i + 1}. Its value is too large.`);
      out.push(n);
    }
  }
  return Uint8Array.from(out);
}

// ---- basE91 (reference implementation by Joachim Henke) ----

function encodeBase91(bytes: Uint8Array): string {
  let out = "";
  let queue = 0;
  let bits = 0;
  for (const byte of bytes) {
    queue |= byte << bits;
    bits += 8;
    if (bits > 13) {
      let value = queue & 8191;
      if (value > 88) {
        queue >>= 13;
        bits -= 13;
      } else {
        value = queue & 16383;
        queue >>= 14;
        bits -= 14;
      }
      out += BASE91[value % 91] + BASE91[Math.floor(value / 91)];
    }
  }
  if (bits) {
    out += BASE91[queue % 91];
    if (bits > 7 || queue > 90) out += BASE91[Math.floor(queue / 91)];
  }
  return out;
}

function decodeBase91(text: string): Uint8Array {
  const values = readValues(text, BASE91, "base91");
  const out: number[] = [];
  let queue = 0;
  let bits = 0;
  let value = -1;
  for (const digit of values) {
    if (value < 0) {
      value = digit;
      continue;
    }
    value += digit * 91;
    queue |= value << bits;
    bits += (value & 8191) > 88 ? 13 : 14;
    do {
      out.push(queue & 0xff);
      queue >>= 8;
      bits -= 8;
    } while (bits > 7);
    value = -1;
  }
  if (value >= 0) out.push((queue | (value << bits)) & 0xff);
  return Uint8Array.from(out);
}

// ---- Public API ----

/**
 * Encode bytes in the chosen encoding.
 * @throws Error for Z85 input that is not a multiple of 4 bytes, or Base58/62/36 input over 64 KB
 */
export function encodeBase(bytes: Uint8Array, encoding: BaseEncoding, options: BaseEncodeOptions = {}): string {
  const radix = RADIX[encoding];
  if (radix) return encodeRadix(bytes, radix, encoding);
  switch (encoding) {
    case "ascii85": {
      const body = encode85(bytes, ASCII85, true);
      return options.adobeFraming ? `<~${body}~>` : body;
    }
    case "z85":
      if (bytes.length % 4) throw new Error("Z85 needs a byte count that is a multiple of 4.");
      return encode85(bytes, Z85, false);
    case "base45":
      return encodeBase45(bytes);
    default:
      return encodeBase91(bytes);
  }
}

/**
 * Decode text in the chosen encoding. Empty input gives an empty array.
 * @throws Error naming the bad character and its position, or the length problem
 */
export function decodeBase(text: string, encoding: BaseEncoding): Uint8Array {
  const radix = RADIX[encoding];
  if (radix) return decodeRadix(text, radix, encoding);
  switch (encoding) {
    case "ascii85":
      return decodeAscii85(text);
    case "z85": {
      const values = readValues(text, Z85, "z85");
      if (values.length % 5) throw new Error("Z85 text needs a character count that is a multiple of 5.");
      return decode85(values, "z85");
    }
    case "base45":
      return decodeBase45(text);
    default:
      return decodeBase91(text);
  }
}
