/**
 * Character encodings: decode bytes, encode text, find a byte order mark and repair mojibake.
 * Pure functions with no dependencies.
 *
 * Decoding uses TextDecoder, which knows the WHATWG encoding list. TextEncoder only writes UTF-8,
 * so every other encoder uses a reverse table. A table is built once, on first use, by decoding
 * every byte (single-byte encodings) or every lead and trail byte pair (multi-byte encodings).
 * UTF-16, UTF-32 and ISO-8859-1 are written directly.
 *
 * ISO-8859-1 here is the real Latin-1: byte N is code point U+00NN. Browsers read the label
 * "iso-8859-1" as Windows-1252, so this module keeps the two apart.
 */

import { englishChiSquare } from "./entropy";

export interface EncodingInfo {
  id: string;
  label: string;
  group: string;
}

export const ENCODINGS: EncodingInfo[] = [
  { id: "utf-8", label: "UTF-8", group: "Unicode" },
  { id: "utf-16le", label: "UTF-16LE", group: "Unicode" },
  { id: "utf-16be", label: "UTF-16BE", group: "Unicode" },
  { id: "utf-32le", label: "UTF-32LE", group: "Unicode" },
  { id: "utf-32be", label: "UTF-32BE", group: "Unicode" },
  { id: "windows-1252", label: "Windows-1252 (Western)", group: "Western" },
  { id: "iso-8859-1", label: "ISO-8859-1 (Latin-1)", group: "Western" },
  { id: "iso-8859-15", label: "ISO-8859-15 (Latin-9)", group: "Western" },
  { id: "macintosh", label: "Mac Roman", group: "Western" },
  { id: "iso-8859-3", label: "ISO-8859-3 (South European)", group: "Western" },
  { id: "iso-8859-14", label: "ISO-8859-14 (Celtic)", group: "Western" },
  { id: "windows-1250", label: "Windows-1250 (Central European)", group: "Central and Eastern European" },
  { id: "iso-8859-2", label: "ISO-8859-2 (Central European)", group: "Central and Eastern European" },
  { id: "iso-8859-16", label: "ISO-8859-16 (South-Eastern European)", group: "Central and Eastern European" },
  { id: "windows-1251", label: "Windows-1251 (Cyrillic)", group: "Cyrillic" },
  { id: "koi8-r", label: "KOI8-R (Russian)", group: "Cyrillic" },
  { id: "koi8-u", label: "KOI8-U (Ukrainian)", group: "Cyrillic" },
  { id: "iso-8859-5", label: "ISO-8859-5 (Cyrillic)", group: "Cyrillic" },
  { id: "ibm866", label: "IBM866 (DOS Cyrillic)", group: "Cyrillic" },
  { id: "x-mac-cyrillic", label: "Mac Cyrillic", group: "Cyrillic" },
  { id: "windows-1257", label: "Windows-1257 (Baltic)", group: "Baltic and Nordic" },
  { id: "iso-8859-4", label: "ISO-8859-4 (Baltic)", group: "Baltic and Nordic" },
  { id: "iso-8859-13", label: "ISO-8859-13 (Baltic)", group: "Baltic and Nordic" },
  { id: "iso-8859-10", label: "ISO-8859-10 (Nordic)", group: "Baltic and Nordic" },
  { id: "windows-1253", label: "Windows-1253 (Greek)", group: "Greek and Turkish" },
  { id: "iso-8859-7", label: "ISO-8859-7 (Greek)", group: "Greek and Turkish" },
  { id: "windows-1254", label: "Windows-1254 (Turkish)", group: "Greek and Turkish" },
  { id: "windows-1255", label: "Windows-1255 (Hebrew)", group: "Middle Eastern" },
  { id: "iso-8859-8", label: "ISO-8859-8 (Hebrew, visual)", group: "Middle Eastern" },
  { id: "iso-8859-8-i", label: "ISO-8859-8-I (Hebrew, logical)", group: "Middle Eastern" },
  { id: "windows-1256", label: "Windows-1256 (Arabic)", group: "Middle Eastern" },
  { id: "iso-8859-6", label: "ISO-8859-6 (Arabic)", group: "Middle Eastern" },
  { id: "windows-874", label: "Windows-874 (Thai)", group: "Asian" },
  { id: "windows-1258", label: "Windows-1258 (Vietnamese)", group: "Asian" },
  { id: "shift_jis", label: "Shift_JIS (Japanese)", group: "Asian" },
  { id: "euc-jp", label: "EUC-JP (Japanese)", group: "Asian" },
  { id: "iso-2022-jp", label: "ISO-2022-JP (Japanese)", group: "Asian" },
  { id: "gbk", label: "GBK (Simplified Chinese)", group: "Asian" },
  { id: "gb18030", label: "GB18030 (Chinese)", group: "Asian" },
  { id: "big5", label: "Big5 (Traditional Chinese)", group: "Asian" },
  { id: "euc-kr", label: "EUC-KR (Korean)", group: "Asian" },
];

const BY_ID = new Map(ENCODINGS.map((e) => [e.id, e]));
const ALIASES: Record<string, string> = {
  utf8: "utf-8",
  "utf-16": "utf-16le",
  utf16le: "utf-16le",
  utf16be: "utf-16be",
  "utf-32": "utf-32le",
  utf32le: "utf-32le",
  utf32be: "utf-32be",
  latin1: "iso-8859-1",
  "latin-1": "iso-8859-1",
  l1: "iso-8859-1",
  iso88591: "iso-8859-1",
  "iso_8859-1": "iso-8859-1",
  cp1252: "windows-1252",
};

/** The id of an encoding label, such as "Shift_JIS", "latin1" or "cp1251". Throws for an unknown label. */
export function normalizeEncoding(label: string): string {
  const key = label.trim().toLowerCase();
  if (BY_ID.has(key)) return key;
  if (ALIASES[key]) return ALIASES[key];
  const cp = /^cp(\d{3,4})$/.exec(key);
  if (cp && BY_ID.has(`windows-${cp[1]}`)) return `windows-${cp[1]}`;
  try {
    const id = new TextDecoder(key).encoding;
    if (BY_ID.has(id)) return id;
  } catch {
    /* Reported below. */
  }
  throw new Error(`Unknown encoding "${label}".`);
}

/** The display name of an encoding, for example "Windows-1252". */
export function encodingName(id: string): string {
  const label = BY_ID.get(id)?.label ?? id;
  return label.replace(/ \(.*\)$/, "");
}

const DIRECT = new Set(["utf-8", "utf-16le", "utf-16be", "utf-32le", "utf-32be", "iso-8859-1"]);

/** Whether this environment can decode the encoding. UTF-32 and ISO-8859-1 always work. */
export function isEncodingSupported(id: string): boolean {
  if (DIRECT.has(id)) return true;
  try {
    new TextDecoder(id);
    return true;
  } catch {
    return false;
  }
}

/** One character per byte: byte N becomes U+00NN. */
export function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}

/** The low byte of each UTF-16 code unit. The inverse of bytesToLatin1 for text from it. */
export function latin1ToBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function decodeUtf32(bytes: Uint8Array, littleEndian: boolean, fatal: boolean): string {
  if (bytes.length % 4 && fatal) throw new TypeError("UTF-32 needs a multiple of 4 bytes.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: string[] = [];
  let chunk: number[] = [];
  const start = bytes.length >= 4 && view.getUint32(0, littleEndian) === 0xfeff ? 4 : 0;
  for (let i = start; i + 4 <= bytes.length; i += 4) {
    let cp = view.getUint32(i, littleEndian);
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      if (fatal) throw new TypeError(`Byte ${i} does not start a valid UTF-32 character.`);
      cp = 0xfffd;
    }
    chunk.push(cp);
    if (chunk.length >= 0x4000) {
      parts.push(String.fromCodePoint(...chunk));
      chunk = [];
    }
  }
  parts.push(String.fromCodePoint(...chunk));
  if (bytes.length % 4) parts.push("�");
  return parts.join("");
}

/**
 * Decodes bytes in the given encoding. A byte order mark that matches the encoding is removed.
 * With `fatal`, invalid bytes throw. Otherwise they become U+FFFD.
 */
export function decodeBytes(bytes: Uint8Array, encoding: string, options: { fatal?: boolean } = {}): string {
  const id = normalizeEncoding(encoding);
  const fatal = options.fatal ?? false;
  if (id === "iso-8859-1") return bytesToLatin1(bytes);
  if (id === "utf-32le" || id === "utf-32be") return decodeUtf32(bytes, id === "utf-32le", fatal);
  return new TextDecoder(id, { fatal }).decode(bytes);
}

/** The byte order mark at the start of the bytes, longest match first. */
export function detectBom(bytes: Uint8Array): { encoding: string; length: number } | null {
  const [a, b, c, d] = bytes;
  if (a === 0xef && b === 0xbb && c === 0xbf) return { encoding: "utf-8", length: 3 };
  if (a === 0xff && b === 0xfe && c === 0 && d === 0 && bytes.length >= 4) return { encoding: "utf-32le", length: 4 };
  if (a === 0 && b === 0 && c === 0xfe && d === 0xff) return { encoding: "utf-32be", length: 4 };
  if (a === 0xfe && b === 0xff) return { encoding: "utf-16be", length: 2 };
  if (a === 0xff && b === 0xfe) return { encoding: "utf-16le", length: 2 };
  return null;
}

/** The byte order mark for a Unicode encoding, or an empty array for other encodings. */
export function bomFor(encoding: string): Uint8Array {
  switch (normalizeEncoding(encoding)) {
    case "utf-8":
      return Uint8Array.of(0xef, 0xbb, 0xbf);
    case "utf-16le":
      return Uint8Array.of(0xff, 0xfe);
    case "utf-16be":
      return Uint8Array.of(0xfe, 0xff);
    case "utf-32le":
      return Uint8Array.of(0xff, 0xfe, 0, 0);
    case "utf-32be":
      return Uint8Array.of(0, 0, 0xfe, 0xff);
    default:
      return new Uint8Array();
  }
}

// ---------------------------------------------------------------------------
// Reverse tables
// ---------------------------------------------------------------------------

/**
 * Code point to bytes. A value below 0x100 is one byte. A larger value is two bytes, lead
 * byte first (the lead is always 0x80 or more, so the two forms do not overlap).
 */
type ReverseTable = Map<number, number>;

interface MultiByteSpec {
  /** Bytes that stand alone. */
  singles: [number, number][];
  leads: [number, number][];
  trails: [number, number][];
  /** Lead bytes the WHATWG encoder never writes, because the same characters exist elsewhere. */
  skipLeads?: [number, number][];
  /** Code points that the encoder writes as their last pair in byte order, not the first. */
  preferLast?: number[];
  /** Encoder rules that are not round trips of the decoder. */
  extra?: [number, number][];
}

const JIS_EXTRA: [number, number][] = [
  [0xa5, 0x5c],
  [0x203e, 0x7e],
];

// Ranges from the WHATWG Encoding Standard, section 10 to 14 (decoders and encoders).
const MULTI_BYTE: Record<string, MultiByteSpec> = {
  shift_jis: {
    singles: [[0x00, 0x80], [0xa1, 0xdf]],
    leads: [[0x81, 0x9f], [0xe0, 0xfc]],
    trails: [[0x40, 0x7e], [0x80, 0xfc]],
    // Pointers 8272 to 8835 (leads 0xED and 0xEE) repeat the IBM characters at 0xFA to 0xFC.
    skipLeads: [[0xed, 0xee]],
    extra: JIS_EXTRA,
  },
  "euc-jp": {
    singles: [[0x00, 0x7f]],
    leads: [[0x8e, 0x8e], [0xa1, 0xfe]],
    trails: [[0xa1, 0xfe]],
    extra: JIS_EXTRA,
  },
  gbk: {
    singles: [[0x00, 0x80]],
    leads: [[0x81, 0xfe]],
    trails: [[0x40, 0x7e], [0x80, 0xfe]],
  },
  gb18030: {
    // The GB18030 encoder writes U+20AC as A2 E3, so 0x80 is not a single byte here.
    singles: [[0x00, 0x7f]],
    leads: [[0x81, 0xfe]],
    trails: [[0x40, 0x7e], [0x80, 0xfe]],
  },
  big5: {
    singles: [[0x00, 0x7f]],
    leads: [[0x81, 0xfe]],
    trails: [[0x40, 0x7e], [0xa1, 0xfe]],
    // The encoder skips the HKSCS part of the index (pointers below 5024, leads 0x81 to 0xA0).
    skipLeads: [[0x81, 0xa0]],
    preferLast: [0x2550, 0x255e, 0x2561, 0x256a, 0x5341, 0x5345],
  },
  "euc-kr": {
    singles: [[0x00, 0x7f]],
    leads: [[0x81, 0xfe]],
    trails: [[0x41, 0xfe]],
  },
};

const tables = new Map<string, ReverseTable>();

const inRanges = (value: number, ranges: [number, number][] = []) => ranges.some(([lo, hi]) => value >= lo && value <= hi);

function rangeValues(ranges: [number, number][]): number[] {
  const out: number[] = [];
  for (const [lo, hi] of ranges) for (let v = lo; v <= hi; v++) out.push(v);
  return out;
}

function addFirst(table: ReverseTable, text: string, value: number, preferLast?: Set<number>) {
  const cp = text.codePointAt(0);
  if (cp === undefined || cp === 0xfffd || text.length !== (cp > 0xffff ? 2 : 1)) return;
  if (!table.has(cp) || preferLast?.has(cp)) table.set(cp, value);
}

function buildSingleByte(id: string): ReverseTable {
  const table: ReverseTable = new Map();
  const decoder = new TextDecoder(id);
  for (let b = 0; b < 0x100; b++) addFirst(table, decoder.decode(Uint8Array.of(b)), b);
  return table;
}

function buildMultiByte(id: string, spec: MultiByteSpec): ReverseTable {
  const table: ReverseTable = new Map();
  const decoder = new TextDecoder(id);
  const preferLast = new Set(spec.preferLast);
  for (const b of rangeValues(spec.singles)) addFirst(table, decoder.decode(Uint8Array.of(b)), b);
  const trails = rangeValues(spec.trails);
  const row = new Uint8Array(trails.length * 2);
  for (const lead of rangeValues(spec.leads)) {
    if (inRanges(lead, spec.skipLeads)) continue;
    trails.forEach((trail, i) => {
      row[i * 2] = lead;
      row[i * 2 + 1] = trail;
    });
    // One decode per lead byte. When every pair gives one BMP character the result lines up with
    // the pairs. Otherwise (an invalid pair, or a character outside the BMP) decode pair by pair.
    const text = decoder.decode(row);
    const aligned = text.length === trails.length && !/[\ud800-\udfff�]/.test(text);
    trails.forEach((trail, i) => {
      const char = aligned ? text[i] : decoder.decode(row.subarray(i * 2, i * 2 + 2));
      addFirst(table, char, (lead << 8) | trail, preferLast);
    });
  }
  for (const [cp, value] of spec.extra ?? []) if (!table.has(cp)) table.set(cp, value);
  return table;
}

/** The reverse table for a table-based encoding. Built on first use and cached. */
function reverseTable(id: string): ReverseTable {
  let table = tables.get(id);
  if (!table) {
    const spec = MULTI_BYTE[id];
    table = spec ? buildMultiByte(id, spec) : id === "iso-2022-jp" ? reverseTable("euc-jp") : buildSingleByte(id);
    tables.set(id, table);
  }
  return table;
}

/** GB18030 four-byte form for BMP code points that have no two-byte form. Built on first use. */
let gb18030Four: Map<number, number> | null = null;

/** Pointers below 39420 cover the BMP. Each pointer is one four-byte sequence. */
const GB18030_BMP_POINTERS = 39420;

function gb18030FourBytes(pointer: number): number[] {
  return [
    Math.floor(pointer / 12600) + 0x81,
    (Math.floor(pointer / 1260) % 10) + 0x30,
    (Math.floor(pointer / 10) % 126) + 0x81,
    (pointer % 10) + 0x30,
  ];
}

function gb18030FourTable(): Map<number, number> {
  if (gb18030Four) return gb18030Four;
  const bytes = new Uint8Array(GB18030_BMP_POINTERS * 4);
  for (let p = 0; p < GB18030_BMP_POINTERS; p++) bytes.set(gb18030FourBytes(p), p * 4);
  const text = new TextDecoder("gb18030").decode(bytes);
  const map = new Map<number, number>();
  if (text.length === GB18030_BMP_POINTERS) {
    for (let p = 0; p < GB18030_BMP_POINTERS; p++) {
      const cp = text.charCodeAt(p);
      if (cp !== 0xfffd && !map.has(cp)) map.set(cp, p);
    }
  }
  gb18030Four = map;
  return map;
}

/** Builds the reverse table now, for example to measure it. Returns its size. */
export function prepareEncoder(encoding: string): number {
  const id = normalizeEncoding(encoding);
  if (DIRECT.has(id)) return 0;
  const table = reverseTable(id);
  if (id === "gb18030") return table.size + gb18030FourTable().size;
  return table.size;
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

export interface EncodeResult {
  bytes: Uint8Array;
  /** Characters the encoding cannot hold. Each one became "?". `index` counts UTF-16 code units. */
  unmappable: { char: string; index: number }[];
}

const QUESTION = 0x3f;

class ByteWriter {
  private buf = new Uint8Array(64);
  length = 0;
  push(...values: number[]) {
    if (this.length + values.length > this.buf.length) {
      const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + values.length));
      next.set(this.buf.subarray(0, this.length));
      this.buf = next;
    }
    for (const v of values) this.buf[this.length++] = v;
  }
  bytes() {
    return this.buf.slice(0, this.length);
  }
}

const isLoneSurrogate = (cp: number) => cp >= 0xd800 && cp <= 0xdfff;

/**
 * Encodes text in the given encoding. Characters the encoding cannot hold become "?" and are
 * listed in `unmappable`. A lone UTF-16 surrogate is unmappable in every encoding but UTF-16.
 */
export function encodeText(text: string, encoding: string): EncodeResult {
  const id = normalizeEncoding(encoding);
  const unmappable: EncodeResult["unmappable"] = [];
  const out = new ByteWriter();

  if (id === "utf-16le" || id === "utf-16be") {
    const bytes = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      bytes[i * 2 + (id === "utf-16le" ? 0 : 1)] = unit & 0xff;
      bytes[i * 2 + (id === "utf-16le" ? 1 : 0)] = unit >> 8;
    }
    return { bytes, unmappable };
  }

  if (id === "utf-8") {
    // TextEncoder writes EF BF BD for a lone surrogate. List those, and write "?" instead.
    const clean = text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, (char, index: number) => {
      unmappable.push({ char, index });
      return "?";
    });
    return { bytes: new TextEncoder().encode(clean), unmappable };
  }

  const table = id === "iso-8859-1" || id.startsWith("utf-32") ? null : reverseTable(id);
  const four = id === "gb18030" ? gb18030FourTable() : null;
  let jisMode: "ascii" | "jis" = "ascii";
  const setJis = (mode: "ascii" | "jis") => {
    if (mode === jisMode) return;
    out.push(...(mode === "jis" ? [0x1b, 0x24, 0x42] : [0x1b, 0x28, 0x42]));
    jisMode = mode;
  };

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const char = String.fromCodePoint(cp);
    const index = i;
    i += char.length;
    const miss = () => {
      unmappable.push({ char, index });
      if (id === "iso-2022-jp") setJis("ascii");
      if (id === "utf-32le") out.push(QUESTION, 0, 0, 0);
      else if (id === "utf-32be") out.push(0, 0, 0, QUESTION);
      else out.push(QUESTION);
    };

    if (id === "utf-32le" || id === "utf-32be") {
      if (isLoneSurrogate(cp)) miss();
      else if (id === "utf-32le") out.push(cp & 0xff, (cp >> 8) & 0xff, cp >> 16, 0);
      else out.push(0, cp >> 16, (cp >> 8) & 0xff, cp & 0xff);
      continue;
    }
    if (id === "iso-8859-1") {
      if (cp <= 0xff) out.push(cp);
      else miss();
      continue;
    }
    if (id === "iso-2022-jp") {
      if (cp < 0x80 && cp !== 0x0e && cp !== 0x0f && cp !== 0x1b) {
        setJis("ascii");
        out.push(cp);
        continue;
      }
      // JIS X 0208 is the EUC-JP pair with the high bit off. Half-width katakana is not written.
      const value = table!.get(cp === 0x2212 ? 0xff0d : cp);
      if (value !== undefined && value >= 0xa100) {
        setJis("jis");
        out.push((value >> 8) & 0x7f, value & 0x7f);
      } else miss();
      continue;
    }

    let value = table!.get(cp);
    if (value === undefined && cp === 0x2212 && (id === "shift_jis" || id === "euc-jp")) value = table!.get(0xff0d);
    if (value !== undefined) {
      if (value < 0x100) out.push(value);
      else out.push(value >> 8, value & 0xff);
      continue;
    }
    if (four && !isLoneSurrogate(cp)) {
      const pointer = cp > 0xffff ? 189000 + cp - 0x10000 : four.get(cp);
      if (pointer !== undefined) {
        out.push(...gb18030FourBytes(pointer));
        continue;
      }
    }
    miss();
  }
  if (id === "iso-2022-jp") setJis("ascii");
  return { bytes: out.bytes(), unmappable };
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

/** Text to encode, or bytes to decode first. An encoding of "bom" reads the byte order mark, else UTF-8. */
export type ConvertSource = { text: string } | { bytes: Uint8Array; encoding: string };

export interface ConvertResult {
  bytes: Uint8Array;
  /** The output bytes read back in the output encoding. */
  text: string;
  unmappable: EncodeResult["unmappable"];
  /** The encoding the input bytes were read in. Null for text input. */
  inputEncoding: string | null;
  /** True when the input started with a byte order mark that was read and removed. */
  bomFound: boolean;
  /** True when some input bytes were not valid and became U+FFFD. */
  invalidInput: boolean;
}

/** Reads the source and writes it in the target encoding, with a byte order mark when `bom` is set. */
export function convertCharset(source: ConvertSource, to: string, options: { bom?: boolean } = {}): ConvertResult {
  let text: string;
  let inputEncoding: string | null = null;
  let bomFound = false;
  let invalidInput = false;
  if ("text" in source) {
    text = source.text;
  } else {
    let bytes = source.bytes;
    inputEncoding = source.encoding === "bom" ? "utf-8" : normalizeEncoding(source.encoding);
    const mark = detectBom(bytes);
    if (mark && (source.encoding === "bom" || mark.encoding === inputEncoding)) {
      inputEncoding = mark.encoding;
      bytes = bytes.subarray(mark.length);
      bomFound = true;
    }
    try {
      text = decodeBytes(bytes, inputEncoding, { fatal: true });
    } catch {
      text = decodeBytes(bytes, inputEncoding);
      invalidInput = true;
    }
  }
  const encoded = encodeText(text, to);
  const mark = options.bom ? bomFor(to) : new Uint8Array();
  const bytes = mark.length ? new Uint8Array(mark.length + encoded.bytes.length) : encoded.bytes;
  if (mark.length) {
    bytes.set(mark);
    bytes.set(encoded.bytes, mark.length);
  }
  return { bytes, text: decodeBytes(bytes, to), unmappable: encoded.unmappable, inputEncoding, bomFound, invalidInput };
}

// ---------------------------------------------------------------------------
// Mojibake
// ---------------------------------------------------------------------------

export interface MojibakeFix {
  /** The encoding the bytes were really in. */
  from: string;
  /** The encoding they were wrongly read as. */
  to: string;
  result: string;
  /** From 0 to 100. Higher looks more like clean text. */
  score: number;
  /** How many times the same mistake was undone, for example 2 for double-encoded UTF-8. */
  passes: number;
}

/** [real encoding, encoding it was read as]. The most common mistakes come first. */
const MOJIBAKE_PAIRS: [string, string][] = [
  ["utf-8", "windows-1252"],
  ["utf-8", "iso-8859-1"],
  ["utf-8", "windows-1250"],
  ["utf-8", "windows-1251"],
  ["utf-8", "windows-1253"],
  ["utf-8", "windows-1254"],
  ["utf-8", "iso-8859-2"],
  ["utf-8", "iso-8859-15"],
  ["utf-8", "macintosh"],
  ["utf-8", "koi8-r"],
  ["utf-8", "ibm866"],
  ["utf-8", "shift_jis"],
  ["utf-8", "gbk"],
  ["windows-1251", "windows-1252"],
  ["koi8-r", "windows-1252"],
  ["windows-1250", "windows-1252"],
  ["windows-1253", "windows-1252"],
  ["windows-1255", "windows-1252"],
  ["windows-1256", "windows-1252"],
  ["shift_jis", "windows-1252"],
  ["euc-jp", "windows-1252"],
  ["gbk", "windows-1252"],
  ["big5", "windows-1252"],
  ["euc-kr", "windows-1252"],
  ["windows-1251", "koi8-r"],
  ["koi8-r", "windows-1251"],
];

const MAX_PASSES = 3;
const MAX_FIXES = 5;

/** Characters that Windows-1252 shows for bytes 0x80 to 0xBF: the UTF-8 continuation bytes. */
const CONTINUATION = new Set(Array.from(new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 64 }, (_, i) => 0x80 + i))));

const scriptOf = (char: string): string => {
  if (/\p{Script=Latin}/u.test(char)) return "Latin";
  if (/\p{Script=Cyrillic}/u.test(char)) return "Cyrillic";
  if (/\p{Script=Greek}/u.test(char)) return "Greek";
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u.test(char)) return "CJK";
  if (/\p{Script=Hangul}/u.test(char)) return "Hangul";
  if (/\p{Script=Arabic}/u.test(char)) return "Arabic";
  if (/\p{Script=Hebrew}/u.test(char)) return "Hebrew";
  if (/\p{Script=Thai}/u.test(char)) return "Thai";
  return "Other";
};

/**
 * How odd the text looks, from 0 for plain text. Control and replacement characters, symbols
 * outside ASCII, runs of accented letters, script or case changes inside a word and the UTF-8
 * lead plus continuation pairs that Windows-1252 shows (such as "Ã©") all add to it.
 */
function oddness(text: string): number {
  let odd = 0;
  let prev = "";
  /** The script of the previous letter in the same word, or "" at the start of a word. */
  let wordScript = "";
  let prevLower = false;
  for (const char of text) {
    const cp = char.codePointAt(0)!;
    const letter = /\p{L}/u.test(char);
    if (letter) {
      const script = cp < 0x80 ? "Latin" : scriptOf(char);
      if (cp >= 0x80) {
        if (script === "Latin") odd += prev.codePointAt(0)! >= 0x80 && wordScript === "Latin" ? 0.8 : 0.3;
        else if (script === "Other") odd += 1;
        else odd += 0.1;
      }
      // A script change inside a word, such as "Cafй", is rare in real text.
      if (wordScript && script !== wordScript) odd += 3;
      // So is a capital after a small letter, such as "оПХБЕР".
      const lower = /\p{Ll}/u.test(char);
      if (wordScript && prevLower && /\p{Lu}/u.test(char)) odd += 1;
      wordScript = script;
      prevLower = lower;
    } else {
      // eslint-disable-next-line no-control-regex
      if (cp === 0xfffd || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Co}\p{Cn}]/u.test(char)) odd += 3;
      else if (/\p{M}/u.test(char)) odd += 0.5;
      else if (cp >= 0x80 && !/\s/u.test(char)) odd += 1;
      if (!/\p{M}/u.test(char)) wordScript = "";
      prevLower = false;
    }
    if (CONTINUATION.has(char) && prev) {
      const lead = prev.codePointAt(0)!;
      if (lead >= 0xc2 && lead <= 0xf4) odd += 2;
    }
    prev = char;
  }
  return odd;
}

/** A score from 0 to 100. Higher looks more like clean text. */
export function textScore(text: string): number {
  const length = Array.from(text).length;
  if (!length) return 0;
  const odd = oddness(text);
  return Math.round((100 * length) / (length + odd * 2));
}

/** Encodes strictly. Null when any character does not fit. Windows-1252 also takes U+0080 to U+00FF as bytes. */
function encodeStrict(text: string, encoding: string): Uint8Array | null {
  if (encoding === "windows-1252") {
    const table = reverseTable(encoding);
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      const byte = table.get(unit) ?? (unit <= 0xff ? unit : undefined);
      if (byte === undefined) return null;
      out[i] = byte;
    }
    return out;
  }
  const { bytes, unmappable } = encodeText(text, encoding);
  return unmappable.length ? null : bytes;
}

function undo(text: string, real: string, readAs: string): string | null {
  const bytes = encodeStrict(text, readAs);
  if (!bytes) return null;
  try {
    const result = decodeBytes(bytes, real, { fatal: true });
    return result === text ? null : result;
  } catch {
    return null;
  }
}

/**
 * Undoes one mistake word by word. Each word gets the number of passes that scores best, so text
 * with words garbled once and words garbled twice is fixed too. Returns null when nothing changed.
 */
function undoByWord(text: string, real: string, readAs: string): { result: string; passes: number } | null {
  let passes = 0;
  const words = text.split(/(\s+)/).map((word) => {
    // eslint-disable-next-line no-control-regex
    if (/^[\u0000-\u007f]*$/.test(word)) return word;
    let best = word;
    let bestScore = textScore(word);
    let current = word;
    for (let pass = 1; pass <= MAX_PASSES; pass++) {
      const next = undo(current, real, readAs);
      if (next === null) break;
      current = next;
      const score = textScore(current);
      if (score > bestScore) {
        best = current;
        bestScore = score;
        passes = Math.max(passes, pass);
      }
    }
    return best;
  });
  const result = words.join("");
  return result === text ? null : { result, passes };
}

/**
 * Tries to repair mojibake: text whose bytes were read in the wrong encoding. For each common
 * mistake it encodes the text in the wrong encoding and decodes the bytes in the real one,
 * up to three times for text that was garbled more than once. It tries the whole text, then
 * word by word. Returns at most five fixes that score higher than the input, best first.
 * Pure ASCII text returns no fixes.
 */
export function fixMojibake(text: string): MojibakeFix[] {
  // eslint-disable-next-line no-control-regex
  if (!text || /^[\u0000-\u007f]*$/.test(text)) return [];
  const baseline = textScore(text);
  /** The best fix for each mistake, by "real>read as". */
  const best = new Map<string, MojibakeFix & { chi: number }>();
  const add = (from: string, to: string, result: string, passes: number) => {
    const score = textScore(result);
    // Keep one fix per mistake, and one mistake per result: the first in MOJIBAKE_PAIRS order.
    const key = `${from}>${to}`;
    const known = best.get(key);
    if (score <= baseline || (known && known.score >= score)) return;
    if (Array.from(best.values()).some((fix) => fix.result === result && `${fix.from}>${fix.to}` !== key)) return;
    best.set(key, { from, to, result, score, passes, chi: englishChiSquare(result) });
  };
  for (const [from, to] of MOJIBAKE_PAIRS) {
    if (!isEncodingSupported(from) || !isEncodingSupported(to)) continue;
    let current = text;
    for (let passes = 1; passes <= MAX_PASSES; passes++) {
      const next = undo(current, from, to);
      if (next === null) break;
      current = next;
      add(from, to, current, passes);
    }
    const byWord = undoByWord(text, from, to);
    if (byWord) add(from, to, byWord.result, byWord.passes);
  }
  // The English letter test breaks ties, for example between two Western code pages.
  return Array.from(best.values())
    .sort((a, b) => b.score - a.score || (a.chi === b.chi ? 0 : a.chi < b.chi ? -1 : 1))
    .slice(0, MAX_FIXES)
    .map(({ chi: _chi, ...fix }) => fix);
}
