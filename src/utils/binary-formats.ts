/**
 * Decodes MessagePack, CBOR and BSON to JSON and encodes JSON back, and guesses the format of bytes.
 * The libraries load with dynamic import(), so they stay out of the main bundle.
 *
 * Values that JSON cannot hold get tagged forms:
 * {"$bigint": "..."} for integers past 2^53, {"$binary": "<hex>"} for bytes,
 * {"$date": "<ISO 8601>"}, {"$tag": n, "value": ...} for CBOR tags, {"$ext": n, "data": "<hex>"}
 * for MessagePack extensions, {"$map": [[key, value], ...]} for maps with keys that are not text,
 * and {"$float": "NaN"} for NaN and the infinities. BSON uses MongoDB Extended JSON instead.
 */
import { base64ToBytes } from "@/utils/base64";
import { detectFileType, significantBytes } from "@/utils/file-signatures";
import { bytesToHex, parseHexDump } from "@/utils/hexdump";
import { looksLikeProtobuf } from "@/utils/protobuf-raw";

export type BinaryFormat = "protobuf" | "msgpack" | "cbor" | "bson";
export type InputEncoding = "hex" | "base64" | "auto";

export const FORMAT_LABELS: Record<BinaryFormat, string> = { protobuf: "Protobuf", msgpack: "MessagePack", cbor: "CBOR", bson: "BSON" };
export const FORMAT_EXTENSIONS: Record<Exclude<BinaryFormat, "protobuf">, string> = { msgpack: "msgpack", cbor: "cbor", bson: "bson" };

/** Values nested deeper than this are an error, so a hostile input cannot overflow the stack. */
export const MAX_NESTING = 1000;

/**
 * Reads bytes written as hex (plain, 0x prefixed, or an xxd or hexdump -C dump) or as Base64 (standard or URL-safe).
 * Auto tries hex first. Empty text gives no bytes.
 */
export function parseInputBytes(text: string, encoding: InputEncoding): Uint8Array {
  if (!text.trim()) return new Uint8Array();
  if (encoding === "hex") return parseHexDump(text);
  if (encoding === "base64") return readBase64(text);
  try {
    return parseHexDump(text);
  } catch {
    try {
      return readBase64(text);
    } catch {
      throw new Error("Enter the bytes as hex or Base64.");
    }
  }
}

function readBase64(text: string): Uint8Array {
  try {
    return base64ToBytes(text.trim());
  } catch {
    throw new Error("The input is not valid Base64.");
  }
}

/** JSON.parse that keeps integers past 2^53 exact as BigInt, where the engine gives the source text. */
export function parseJsonInput(text: string): unknown {
  const reviver = (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value === "number" && !Number.isSafeInteger(value) && context?.source && /^-?\d+$/.test(context.source)) return BigInt(context.source);
    return value;
  };
  return JSON.parse(text, reviver as (key: string, value: unknown) => unknown);
}

function hexToBytes(hex: unknown, what: string): Uint8Array {
  if (typeof hex !== "string" || hex.length % 2 || /[^0-9a-f]/i.test(hex)) throw new Error(`${what} needs a string of hex digits.`);
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

const onlyKeys = (value: Record<string, unknown>, ...keys: string[]) => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((k) => own.includes(k));
};

function tooDeep(depth: number) {
  if (depth > MAX_NESTING) throw new Error(`The data is nested more than ${MAX_NESTING} levels deep.`);
}

interface Wrappers {
  isTagged(value: object): value is { tag: number; value: unknown };
  isExt(value: object): value is { type: number; data: unknown };
}

/** A decoded value as JSON, with the tagged forms. */
function toJson(value: unknown, wrappers: Wrappers, depth = 0): unknown {
  tooDeep(depth);
  switch (typeof value) {
    case "bigint":
      return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : { $bigint: value.toString() };
    case "number":
      return Number.isFinite(value) ? value : { $float: String(value) };
    case "undefined":
      return null;
    case "object":
      break;
    default:
      return value;
  }
  if (value === null) return null;
  if (value instanceof Uint8Array) return { $binary: bytesToHex(value) };
  if (value instanceof Date) return { $date: Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString() };
  if (Array.isArray(value)) return value.map((v) => toJson(v, wrappers, depth + 1));
  if (wrappers.isExt(value)) return { $ext: value.type, data: value.data instanceof Uint8Array ? bytesToHex(value.data) : "" };
  if (wrappers.isTagged(value)) {
    // Tags 2 and 3 are bignums (RFC 8949 section 3.4.3).
    if ((value.tag === 2 || value.tag === 3) && value.value instanceof Uint8Array) {
      const n = value.value.length ? BigInt(`0x${bytesToHex(value.value)}`) : 0n;
      return { $bigint: (value.tag === 2 ? n : -1n - n).toString() };
    }
    return { $tag: value.tag, value: toJson(value.value, wrappers, depth + 1) };
  }
  if (value instanceof Map) {
    const entries = [...value.entries()];
    if (entries.every(([k]) => typeof k === "string")) {
      return Object.fromEntries(entries.map(([k, v]) => [k, toJson(v, wrappers, depth + 1)]));
    }
    return { $map: entries.map(([k, v]) => [toJson(k, wrappers, depth + 1), toJson(v, wrappers, depth + 1)]) };
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJson(v, wrappers, depth + 1)]));
}

interface Builders {
  tagged(tag: number, value: unknown): unknown;
  ext(type: number, data: Uint8Array): unknown;
  date(date: Date): unknown;
  bigint(n: bigint): unknown;
}

/** JSON with tagged forms as the values the encoders take. */
function fromJson(value: unknown, builders: Builders, depth = 0): unknown {
  tooDeep(depth);
  if (typeof value === "bigint") return builders.bigint(value);
  if (Array.isArray(value)) return value.map((v) => fromJson(v, builders, depth + 1));
  if (!isPlainObject(value)) return value;
  if (onlyKeys(value, "$bigint")) {
    if (typeof value.$bigint !== "string" || !/^-?\d+$/.test(value.$bigint)) throw new Error('$bigint needs a string of digits, such as {"$bigint": "18446744073709551615"}.');
    return builders.bigint(BigInt(value.$bigint));
  }
  if (onlyKeys(value, "$binary")) return hexToBytes(value.$binary, "$binary");
  if (onlyKeys(value, "$float")) {
    const n = Number(value.$float);
    if (typeof value.$float !== "string" || (!Number.isNaN(n) && Number.isFinite(n))) throw new Error('$float needs "NaN", "Infinity" or "-Infinity".');
    return n;
  }
  if (onlyKeys(value, "$date")) {
    const date = new Date(value.$date as string);
    if (typeof value.$date !== "string" || Number.isNaN(date.getTime())) throw new Error("$date needs an ISO 8601 date, such as 2024-01-31T12:00:00Z.");
    return builders.date(date);
  }
  if (onlyKeys(value, "$tag", "value")) {
    if (!Number.isSafeInteger(value.$tag) || (value.$tag as number) < 0) throw new Error("$tag needs a whole number of 0 or more.");
    return builders.tagged(value.$tag as number, fromJson(value.value, builders, depth + 1));
  }
  if (onlyKeys(value, "$ext", "data")) {
    if (!Number.isInteger(value.$ext) || (value.$ext as number) < -128 || (value.$ext as number) > 127) throw new Error("$ext needs a type from -128 to 127.");
    return builders.ext(value.$ext as number, hexToBytes(value.data, "data"));
  }
  if (onlyKeys(value, "$map")) {
    if (!Array.isArray(value.$map) || !value.$map.every((e) => Array.isArray(e) && e.length === 2)) throw new Error("$map needs a list of [key, value] pairs.");
    return new Map(value.$map.map(([k, v]: unknown[]) => [fromJson(k, builders, depth + 1), fromJson(v, builders, depth + 1)]));
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromJson(v, builders, depth + 1)]));
}

const TWO_64 = 1n << 64n;

async function msgpack() {
  const { decode, encode, ExtData } = await import("@msgpack/msgpack");
  const wrappers: Wrappers = {
    isTagged: (_v): _v is never => false,
    isExt: (v): v is InstanceType<typeof ExtData> => v instanceof ExtData,
  };
  const builders: Builders = {
    tagged: () => {
      throw new Error("MessagePack has no tags. Use $ext for an extension type.");
    },
    ext: (type, data) => new ExtData(type, data),
    date: (date) => date,
    bigint: (n) => {
      if (n < -(1n << 63n) || n >= TWO_64) throw new Error("MessagePack integers must fit in 64 bits.");
      return Number.isSafeInteger(Number(n)) && BigInt(Number(n)) === n ? Number(n) : n;
    },
  };
  return {
    read: (bytes: Uint8Array): unknown => decode(bytes, { useBigInt64: true }),
    toJson: (value: unknown) => toJson(value, wrappers),
    encode: (value: unknown) => encode(fromJson(value, builders), { useBigInt64: true }),
  };
}

async function cbor() {
  const { decode, encode, Tagged } = await import("cborg");
  // Keep every tag, whatever its number.
  const tags = new Proxy({} as Record<number, (inner: () => unknown) => unknown>, {
    get: (_t, key) => (typeof key === "string" && /^\d+$/.test(key) ? (inner: () => unknown) => new Tagged(Number(key), inner()) : undefined),
  });
  const wrappers: Wrappers = {
    isTagged: (v): v is InstanceType<typeof Tagged> => v instanceof Tagged,
    isExt: (_v): _v is never => false,
  };
  const builders: Builders = {
    tagged: (tag, value) => new Tagged(tag, value),
    ext: () => {
      throw new Error("CBOR has no extension types. Use $tag for a tag.");
    },
    // Tag 0 is a date and time string (RFC 8949 section 3.4.1).
    date: (date) => new Tagged(0, date.toISOString().replace(".000Z", "Z")),
    // Past 64 bits, use bignum tags 2 and 3.
    bigint: (n) => {
      if (n >= -TWO_64 && n < TWO_64) return n;
      const magnitude = n < 0n ? -1n - n : n;
      return new Tagged(n < 0n ? 3 : 2, hexToBytes(magnitude.toString(16).padStart(Math.ceil(magnitude.toString(16).length / 2) * 2, "0"), "$bigint"));
    },
  };
  return {
    read: (bytes: Uint8Array): unknown => decode(joinIndefiniteStrings(bytes), { useMaps: true, tags }),
    toJson: (value: unknown) => toJson(value, wrappers),
    // Keep the key order of the JSON.
    encode: (value: unknown) => encode(fromJson(value, builders), { mapSorter: () => 0 }),
  };
}

/**
 * Relaxed Extended JSON rounds int64 values past 2^53. Such values become {"$numberLong": "..."}
 * here, as canonical Extended JSON writes them. Smaller ones become plain numbers.
 */
function exactLongs(value: unknown, depth = 0): unknown {
  tooDeep(depth);
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : { $numberLong: value.toString() };
  if (Array.isArray(value)) return value.map((v) => exactLongs(v, depth + 1));
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, exactLongs(v, depth + 1)]));
  return value;
}

async function bson() {
  const { deserialize, serialize, EJSON } = await import("bson");
  return {
    read: (bytes: Uint8Array): unknown => deserialize(bytes, { useBigInt64: true }),
    toJson: (value: unknown) => JSON.parse(EJSON.stringify(exactLongs(value), { relaxed: true })) as unknown,
    encode: (value: unknown) => {
      if (!isPlainObject(value)) throw new Error("BSON needs a JSON object at the top level.");
      // Canonical mode keeps {"$numberLong": "..."} exact. It reads other whole numbers as int32 when they fit, else as double.
      const text = JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? { $numberLong: v.toString() } : v));
      return serialize(EJSON.parse(text, { relaxed: false }) as Record<string, unknown>);
    },
  };
}

const CODECS = { msgpack, cbor, bson };

/** Decodes the bytes to JSON. @throws Error when the bytes are not valid in that format */
export async function decodeBinary(bytes: Uint8Array, format: Exclude<BinaryFormat, "protobuf">): Promise<unknown> {
  const codec = await CODECS[format]();
  let value: unknown;
  try {
    value = codec.read(bytes);
  } catch (e) {
    throw new Error(`This is not valid ${FORMAT_LABELS[format]}. ${cleanMessage(e)}`);
  }
  return codec.toJson(value);
}

/** Encodes a JSON value. Integers can be BigInt, as parseJsonInput gives them. */
export async function encodeBinary(value: unknown, format: Exclude<BinaryFormat, "protobuf">): Promise<Uint8Array> {
  const codec = await CODECS[format]();
  return codec.encode(value);
}

function cleanMessage(e: unknown): string {
  if (e instanceof RangeError && /call stack/i.test(e.message)) return "The data is nested too deep.";
  const text = e instanceof Error ? e.message : String(e);
  const trimmed = text.replace(/^CBOR decode error: /, "").replace(/^BSONError: /, "");
  const sentence = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

// Structure checks for guessFormat. They only walk the bytes and build nothing.

function looksLikeBson(b: Uint8Array): boolean {
  if (b.length < 5 || b[b.length - 1] !== 0) return false;
  const size = b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24);
  if (size !== b.length) return false;
  if (size === 5) return true;
  const type = b[4];
  return (type >= 0x01 && type <= 0x13) || type === 0x7f || type === 0xff;
}

/** Bytes of a MessagePack header: [size of the header and data before children, count of child values]. */
function msgpackItem(b: Uint8Array, p: number): [number, number] | null {
  const t = b[p];
  const len = (n: number) => {
    if (p + 1 + n > b.length) return -1;
    let v = 0;
    for (let i = 1; i <= n; i++) v = v * 256 + b[p + i];
    return v;
  };
  if (t <= 0x7f || t >= 0xe0 || t === 0xc0 || t === 0xc2 || t === 0xc3) return [1, 0];
  if (t >= 0x80 && t <= 0x8f) return [1, (t & 15) * 2];
  if (t >= 0x90 && t <= 0x9f) return [1, t & 15];
  if (t >= 0xa0 && t <= 0xbf) return [1 + (t & 31), 0];
  const fixed: Record<number, number> = { 0xca: 5, 0xcb: 9, 0xcc: 2, 0xcd: 3, 0xce: 5, 0xcf: 9, 0xd0: 2, 0xd1: 3, 0xd2: 5, 0xd3: 9, 0xd4: 3, 0xd5: 4, 0xd6: 6, 0xd7: 10, 0xd8: 18 };
  if (fixed[t]) return [fixed[t], 0];
  // bin, str: 1, 2 or 4 length bytes. ext: the same and a type byte.
  const sized: Record<number, [number, number]> = { 0xc4: [1, 0], 0xc5: [2, 0], 0xc6: [4, 0], 0xd9: [1, 0], 0xda: [2, 0], 0xdb: [4, 0], 0xc7: [1, 1], 0xc8: [2, 1], 0xc9: [4, 1] };
  if (sized[t]) {
    const [n, extra] = sized[t];
    const size = len(n);
    return size < 0 ? null : [1 + n + extra + size, 0];
  }
  const containers: Record<number, [number, number]> = { 0xdc: [2, 1], 0xdd: [4, 1], 0xde: [2, 2], 0xdf: [4, 2] };
  if (containers[t]) {
    const [n, per] = containers[t];
    const count = len(n);
    return count < 0 ? null : [1 + n, count * per];
  }
  return null;
}

/** True when the bytes hold exactly one MessagePack value. */
function looksLikeMsgpack(b: Uint8Array): boolean {
  let p = 0;
  let need = 1;
  while (need > 0) {
    if (p >= b.length || need > b.length - p) return false;
    const item = msgpackItem(b, p);
    if (!item) return false;
    p += item[0];
    need += item[1] - 1;
  }
  return p === b.length;
}

/** An indefinite-length byte or text string: where it starts and ends, and the [start, end] of each chunk. */
interface IndefiniteString {
  start: number;
  end: number;
  major: number;
  chunks: [number, number][];
}

/** Position after the CBOR value at `p`, or -1. Adds each indefinite-length string to `found`. */
function skipCbor(b: Uint8Array, p: number, depth: number, found?: IndefiniteString[]): number {
  if (p >= b.length || depth > 256) return -1;
  const start = p;
  const ib = b[p++];
  const major = ib >> 5;
  const info = ib & 31;
  if (info === 31) {
    if (major === 2 || major === 3) {
      const chunks: [number, number][] = [];
      while (p < b.length && b[p] !== 0xff) {
        if (b[p] >> 5 !== major || (b[p] & 31) === 31) return -1;
        const chunkStart = p;
        p = skipCbor(b, p, depth + 1);
        if (p < 0) return -1;
        chunks.push([chunkStart, p]);
      }
      if (p >= b.length) return -1;
      found?.push({ start, end: p + 1, major, chunks });
      return p + 1;
    }
    if (major === 4 || major === 5) {
      let items = 0;
      while (p < b.length && b[p] !== 0xff) {
        p = skipCbor(b, p, depth + 1, found);
        if (p < 0) return -1;
        items++;
      }
      return p < b.length && (major === 4 || items % 2 === 0) ? p + 1 : -1;
    }
    return -1;
  }
  if (info >= 28) return -1;
  let arg = info;
  if (info >= 24) {
    const n = 1 << (info - 24);
    if (p + n > b.length) return -1;
    arg = 0;
    for (let i = 0; i < n; i++) arg = arg * 256 + b[p + i];
    p += n;
  }
  switch (major) {
    case 2:
    case 3:
      return arg <= b.length - p ? p + arg : -1;
    case 4:
    case 5: {
      const count = major === 5 ? arg * 2 : arg;
      if (count > b.length - p) return -1;
      for (let i = 0; i < count; i++) {
        p = skipCbor(b, p, depth + 1, found);
        if (p < 0) return -1;
      }
      return p;
    }
    case 6:
      return skipCbor(b, p, depth + 1, found);
    default:
      return p;
  }
}

const looksLikeCbor = (b: Uint8Array) => skipCbor(b, 0, 0) === b.length;

/** The header of a definite-length CBOR item. */
function cborHeader(major: number, length: number): Uint8Array {
  if (length < 24) return Uint8Array.of((major << 5) | length);
  const size = length < 0x100 ? 1 : length < 0x10000 ? 2 : 4;
  const out = new Uint8Array(1 + size);
  out[0] = (major << 5) | (24 + Math.log2(size));
  for (let i = 0; i < size; i++) out[size - i] = Math.floor(length / 256 ** i) & 0xff;
  return out;
}

/**
 * cborg does not read indefinite-length byte and text strings, so this joins their chunks into
 * one definite-length string. Malformed data comes back as it is, for cborg to report.
 */
function joinIndefiniteStrings(b: Uint8Array): Uint8Array {
  if (!b.includes(0x5f) && !b.includes(0x7f)) return b;
  const found: IndefiniteString[] = [];
  for (let p = 0; p < b.length; ) {
    p = skipCbor(b, p, 0, found);
    if (p < 0) return b;
  }
  if (!found.length) return b;
  const parts: Uint8Array[] = [];
  let copied = 0;
  for (const s of found) {
    parts.push(b.subarray(copied, s.start));
    const data = s.chunks.map(([from, to]) => b.subarray(to - cborDataLength(b, from), to));
    parts.push(cborHeader(s.major, data.reduce((n, d) => n + d.length, 0)), ...data);
    copied = s.end;
  }
  parts.push(b.subarray(copied));
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The data length of the definite-length string whose header is at `p`. */
function cborDataLength(b: Uint8Array, p: number): number {
  const info = b[p] & 31;
  if (info < 24) return info;
  let n = 0;
  for (let i = 1; i <= 1 << (info - 24); i++) n = n * 256 + b[p + i];
  return n;
}

/**
 * Guesses the format from the structure of the bytes. Each check needs the whole input to be one
 * well-formed value. Files with known magic bytes, such as PNG or ZIP, give null.
 */
export function guessFormat(bytes: Uint8Array): BinaryFormat | null {
  if (!bytes.length) return null;
  if (looksLikeBson(bytes)) return "bson";
  // CBOR self-described (RFC 8949 section 3.4.6).
  if (bytes[0] === 0xd9 && bytes[1] === 0xd9 && bytes[2] === 0xf7 && looksLikeCbor(bytes)) return "cbor";
  if (detectFileType(bytes).some((s) => significantBytes(s) >= 4)) return null;
  const cbor = looksLikeCbor(bytes);
  const msgpack = looksLikeMsgpack(bytes);
  // A map, array or tag is a strong sign. A lone number or string is not, as Protobuf bytes often read as one too.
  if (cbor && bytes[0] >> 5 >= 4 && bytes[0] >> 5 <= 6) return "cbor";
  if (msgpack && ((bytes[0] >= 0x80 && bytes[0] <= 0x9f) || (bytes[0] >= 0xdc && bytes[0] <= 0xdf))) return "msgpack";
  if (looksLikeProtobuf(bytes)) return "protobuf";
  if (cbor) return "cbor";
  if (msgpack) return "msgpack";
  return null;
}
