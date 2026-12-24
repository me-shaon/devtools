/**
 * The operations a recipe can chain. Each one wraps a util from src/utils.
 * Small utils are imported here. Utils that pull in a library load with import()
 * when the operation first runs, so the Recipe chunk stays small.
 */
import { base64ToBytes, bytesToBase64 } from "@/utils/base64";
import { base32ToBytes, bytesToBase32 } from "@/utils/base32";
import { decodeBase, encodeBase } from "@/utils/base-encodings";
import { atbash, caesar, rot13, rot47, vigenere, xorBytes } from "@/utils/classic-ciphers";
import { convertCase, CASE_TYPES, type CaseType } from "@/utils/case";
import { describeEntropy, shannonEntropy } from "@/utils/entropy";
import { toUnixMs, type EpochFormat } from "@/utils/epoch-formats";
import {
  convertIdn,
  decodeBackslash,
  decodeHtml,
  decodeMorse,
  decodeUnicode,
  encodeBackslash,
  encodeBinary,
  encodeHtml,
  encodeMorse,
  encodeUnicode,
  type EscapeResult,
} from "@/utils/escape";
import { bytesToHex, parseHexDump } from "@/utils/hexdump";
import { processLines } from "@/utils/line-tools";
import type { RawCipher } from "@/utils/raw-cipher";
import { decodeUrl, encodeUrl } from "@/utils/url";

export type Data = { kind: "text"; text: string } | { kind: "bytes"; bytes: Uint8Array };

export interface OpArg {
  id: string;
  label: string;
  type: "select" | "text" | "number" | "boolean";
  options?: string[];
  /** Visible names for select options. The option value is used when a name is missing. */
  optionLabels?: Record<string, string>;
  default: unknown;
  /** Keys and passwords. They are never saved or copied with a recipe. */
  secret?: boolean;
  placeholder?: string;
}

export interface Operation {
  id: string;
  name: string;
  category: string;
  args: OpArg[];
  run(input: Data, args: Record<string, unknown>): Promise<Data> | Data;
  /** Magic tries this operation when detect returns true. Detect must be fast. */
  magic?: { detect(input: Data): boolean };
  /** An input that this operation accepts, for the tests and the empty state. */
  example: string;
  /** "base64" when the example holds binary data as Base64. */
  exampleEncoding?: "base64";
  /** Argument values for the example, when the defaults are not enough. */
  exampleArgs?: Record<string, unknown>;
}

export const CATEGORIES = ["Encoding", "Compression", "Hashing", "Encryption", "Data formats", "Text", "Analysis"] as const;

export const text = (value: string): Data => ({ kind: "text", text: value });
export const bytes = (value: Uint8Array): Data => ({ kind: "bytes", bytes: value });

const encoder = new TextEncoder();
const fatalDecoder = new TextDecoder("utf-8", { fatal: true });
const looseDecoder = new TextDecoder("utf-8");

/** The data as text. Bytes are read as UTF-8, with U+FFFD for invalid bytes. */
export function toText(data: Data): string {
  return data.kind === "text" ? data.text : looseDecoder.decode(data.bytes);
}

/** The data as bytes. Text is written as UTF-8. */
export function toBytes(data: Data): Uint8Array {
  return data.kind === "bytes" ? data.bytes : encoder.encode(data.text);
}

/** The data as text, or null when it is bytes that are not valid UTF-8. */
export function readableText(data: Data): string | null {
  if (data.kind === "text") return data.text;
  try {
    return fatalDecoder.decode(data.bytes);
  } catch {
    return null;
  }
}

export function dataSize(data: Data): number {
  return data.kind === "bytes" ? data.bytes.length : encoder.encode(data.text).length;
}

const unwrap = (result: EscapeResult): string => {
  if (result.ok === false) throw new Error(result.error);
  return result.value;
};

const str = (args: Record<string, unknown>, id: string) => String(args[id] ?? "");
const num = (args: Record<string, unknown>, id: string) => Number(args[id] ?? 0);
const bool = (args: Record<string, unknown>, id: string) => args[id] === true;

/** Detect helpers. They look at the first 64 KB only, so Magic stays fast on large input. */
const SAMPLE = 64 * 1024;
const sampleText = (data: Data): string | null => {
  if (data.kind === "text") return data.text.length > SAMPLE ? data.text.slice(0, SAMPLE) : data.text;
  const head = data.bytes.length > SAMPLE ? data.bytes.subarray(0, SAMPLE) : data.bytes;
  try {
    return fatalDecoder.decode(head);
  } catch {
    return null;
  }
};
const textMatches = (pattern: RegExp, min = 1) => (data: Data) => {
  const value = sampleText(data)?.trim();
  return Boolean(value && value.length >= min && pattern.test(value));
};
const startsWith = (...magic: number[]) => (data: Data) => {
  if (data.kind !== "bytes") return false;
  return magic.every((b, i) => data.bytes[i] === b);
};
const isZlibHeader = (data: Data) =>
  data.kind === "bytes" && data.bytes.length > 2 && (data.bytes[0] & 0x0f) === 8 && ((data.bytes[0] << 8) | data.bytes[1]) % 31 === 0;

const KEY_ENCODINGS = ["utf8", "hex", "base64"];
const KEY_ENCODING_LABELS = { utf8: "UTF-8", hex: "Hex", base64: "Base64" };

function keyBytes(value: string, encoding: string, what: string): Uint8Array {
  if (encoding === "utf8") return encoder.encode(value);
  if (encoding === "base64") {
    try {
      return base64ToBytes(value);
    } catch {
      throw new Error(`${what} is not valid Base64.`);
    }
  }
  return parseHexDump(value);
}

const compression = () => import("@/utils/compression");
const DEFLATE_FORMATS = ["deflate", "deflate-raw"];
const DEFLATE_LABELS = { deflate: "zlib", "deflate-raw": "Raw" };
const LZ_VARIANTS = ["base64", "uri", "utf16"];
const LZ_LABELS = { base64: "Base64", uri: "URL-safe", utf16: "UTF-16" };

async function decompressAs(data: Data, format: "gzip" | "deflate" | "deflate-raw" | "brotli" | "zstd" | "lz4" | "bzip2"): Promise<Data> {
  const { decompress } = await compression();
  return bytes((await decompress(toBytes(data), format)).bytes);
}

const AES_MODES = ["aes-cbc", "aes-ctr", "aes-gcm", "aes-ecb"];
const AES_LABELS = { "aes-cbc": "CBC", "aes-ctr": "CTR", "aes-gcm": "GCM", "aes-ecb": "ECB" };
const AES_ARGS: OpArg[] = [
  { id: "mode", label: "Mode", type: "select", options: AES_MODES, optionLabels: AES_LABELS, default: "aes-cbc" },
  { id: "key", label: "Key", type: "text", default: "", secret: true, placeholder: "16, 24 or 32 bytes" },
  { id: "keyEncoding", label: "Key as", type: "select", options: ["hex", "utf8", "base64"], optionLabels: KEY_ENCODING_LABELS, default: "hex" },
  { id: "iv", label: "IV", type: "text", default: "", placeholder: "Hex. Not used by ECB" },
];
const AES_EXAMPLE_ARGS = { key: "000102030405060708090a0b0c0d0e0f", iv: "00000000000000000000000000000000" };

async function aes(data: Data, args: Record<string, unknown>, direction: "encrypt" | "decrypt"): Promise<Data> {
  const { rawDecrypt, rawEncrypt, parseKeyMaterial } = await import("@/utils/raw-cipher");
  const mode = str(args, "mode") as RawCipher;
  const input = {
    cipher: mode,
    key: parseKeyMaterial(str(args, "key"), str(args, "keyEncoding") as "hex", "The key"),
    iv: mode === "aes-ecb" ? undefined : parseKeyMaterial(str(args, "iv"), "hex", "The IV"),
  };
  return bytes(direction === "encrypt" ? await rawEncrypt(input, toBytes(data)) : await rawDecrypt(input, toBytes(data)));
}

const HASH_OPS = [
  { id: "md5", name: "MD5" },
  { id: "sha1", name: "SHA-1" },
  { id: "sha256", name: "SHA-256" },
  { id: "sha512", name: "SHA-512" },
] as const;

const CHARSETS = ["utf-8", "utf-16le", "utf-16be", "windows-1252", "iso-8859-1", "iso-8859-15", "windows-1251", "koi8-r", "shift_jis", "euc-jp", "gbk", "gb18030", "big5", "euc-kr"];
const CHARSET_LABELS: Record<string, string> = {
  "utf-8": "UTF-8",
  "utf-16le": "UTF-16LE",
  "utf-16be": "UTF-16BE",
  "windows-1252": "Windows-1252",
  "iso-8859-1": "ISO-8859-1",
  "iso-8859-15": "ISO-8859-15",
  "windows-1251": "Windows-1251",
  "koi8-r": "KOI8-R",
  shift_jis: "Shift_JIS",
  "euc-jp": "EUC-JP",
  gbk: "GBK",
  gb18030: "GB18030",
  big5: "Big5",
  "euc-kr": "EUC-KR",
};

const EXTRACT_KINDS = ["all", "ipv4", "ipv6", "email", "url", "domain", "mac", "hash", "uuid"];
const EXTRACT_LABELS = { all: "Common indicators", ipv4: "IPv4", ipv6: "IPv6", email: "Emails", url: "URLs", domain: "Domains", mac: "MAC addresses", hash: "Hashes", uuid: "UUIDs" };

const TIME_FORMATS = ["unix-s", "unix-ms", "filetime", "webkit", "cocoa", "objectid", "snowflake-twitter", "snowflake-discord"];
const TIME_LABELS = {
  "unix-s": "Unix seconds",
  "unix-ms": "Unix milliseconds",
  filetime: "FILETIME / LDAP",
  webkit: "WebKit / Chrome",
  cocoa: "Apple Cocoa",
  objectid: "MongoDB ObjectId",
  "snowflake-twitter": "Twitter/X Snowflake",
  "snowflake-discord": "Discord Snowflake",
};

function timeToMs(value: string, format: string): number {
  const trimmed = value.trim();
  if (format === "unix-s" || format === "unix-ms") {
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) throw new Error("Enter a number.");
    return format === "unix-s" ? Number(trimmed) * 1000 : Number(trimmed);
  }
  return toUnixMs(trimmed, format as EpochFormat);
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

const BASE_RADIX = [
  { id: "base58", name: "Base58", example: "StV1DL6CwTryKyV", detect: /^[1-9A-HJ-NP-Za-km-z]{6,}$/ },
  { id: "base62", name: "Base62", example: "AAwf93rvy4aWQVw" },
  { id: "base45", name: "Base45", example: "%69 VD92EX0" },
] as const;

const op = (o: Operation) => o;

export const OPERATIONS: Operation[] = [
  // Encoding
  op({
    id: "to-base64",
    name: "To Base64",
    category: "Encoding",
    args: [{ id: "alphabet", label: "Alphabet", type: "select", options: ["standard", "url"], optionLabels: { standard: "Standard", url: "URL-safe" }, default: "standard" }],
    run: (d, a) => text(bytesToBase64(toBytes(d), { urlSafe: a.alphabet === "url" })),
    example: "hello",
  }),
  op({
    id: "from-base64",
    name: "From Base64",
    category: "Encoding",
    args: [],
    run: (d) => bytes(base64ToBytes(toText(d).replace(/\s+/g, ""))),
    magic: {
      detect: (d) => {
        const value = sampleText(d)?.replace(/\s+/g, "") ?? "";
        return value.length >= 8 && value.length % 4 !== 1 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(value);
      },
    },
    example: "aGVsbG8=",
  }),
  op({
    id: "to-base32",
    name: "To Base32",
    category: "Encoding",
    args: [{ id: "variant", label: "Alphabet", type: "select", options: ["base32", "base32hex", "nano"], optionLabels: { base32: "RFC 4648", base32hex: "Base32hex", nano: "Nano (XNO)" }, default: "base32" }],
    run: (d, a) => text(bytesToBase32(toBytes(d), { variant: a.variant as "base32" })),
    example: "hello",
  }),
  op({
    id: "from-base32",
    name: "From Base32",
    category: "Encoding",
    args: [{ id: "variant", label: "Alphabet", type: "select", options: ["base32", "base32hex", "nano"], optionLabels: { base32: "RFC 4648", base32hex: "Base32hex", nano: "Nano (XNO)" }, default: "base32" }],
    run: (d, a) => bytes(base32ToBytes(toText(d), { variant: a.variant as "base32" })),
    magic: { detect: textMatches(/^[A-Z2-7]+=*$/, 8) },
    example: "NBSWY3DP",
  }),
  ...BASE_RADIX.flatMap(({ id, name, example, ...rest }) => [
    op({ id: `to-${id}`, name: `To ${name}`, category: "Encoding", args: [], run: (d) => text(encodeBase(toBytes(d), id)), example: "hello" }),
    op({
      id: `from-${id}`,
      name: `From ${name}`,
      category: "Encoding",
      args: [],
      run: (d) => bytes(decodeBase(toText(d).trim(), id)),
      magic: "detect" in rest ? { detect: textMatches(rest.detect) } : undefined,
      example,
    }),
  ]),
  op({
    id: "to-base85",
    name: "To Base85",
    category: "Encoding",
    args: [{ id: "variant", label: "Alphabet", type: "select", options: ["ascii85", "z85"], optionLabels: { ascii85: "Ascii85", z85: "Z85" }, default: "ascii85" }],
    run: (d, a) => text(encodeBase(toBytes(d), a.variant as "ascii85")),
    example: "hell",
  }),
  op({
    id: "from-base85",
    name: "From Base85",
    category: "Encoding",
    args: [{ id: "variant", label: "Alphabet", type: "select", options: ["ascii85", "z85"], optionLabels: { ascii85: "Ascii85", z85: "Z85" }, default: "ascii85" }],
    run: (d, a) => bytes(decodeBase(toText(d).trim(), a.variant as "ascii85")),
    magic: { detect: textMatches(/^<~[\s\S]+~>$/) },
    example: "BOu!rD]j7BEbo7",
  }),
  op({
    id: "to-hex",
    name: "To Hex",
    category: "Encoding",
    args: [{ id: "spaced", label: "Space between bytes", type: "boolean", default: false }],
    run: (d, a) => {
      const hex = bytesToHex(toBytes(d));
      return text(bool(a, "spaced") ? (hex.match(/../g) ?? []).join(" ") : hex);
    },
    example: "hello",
  }),
  op({
    id: "from-hex",
    name: "From Hex",
    category: "Encoding",
    args: [],
    run: (d) => bytes(parseHexDump(toText(d))),
    magic: { detect: (d) => textMatches(/^(?:0x)?[0-9a-f]{2}(?:[\s:,]*(?:0x)?[0-9a-f]{2})*$/i, 4)(d) },
    example: "68656c6c6f",
  }),
  op({
    id: "to-binary",
    name: "To Binary",
    category: "Encoding",
    args: [],
    run: (d) => text(encodeBinary(toText(d), { spaced: true })),
    example: "hi",
  }),
  op({
    id: "from-binary",
    name: "From Binary",
    category: "Encoding",
    args: [],
    run: (d) => {
      const bits = toText(d).replace(/\s/g, "");
      if (/[^01]/.test(bits)) throw new Error("Use only 0 and 1.");
      if (bits.length % 8) throw new Error(`The input has ${bits.length} bits. Each byte needs 8 bits.`);
      return bytes(Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => parseInt(byte, 2)));
    },
    magic: { detect: textMatches(/^[01]{8}(?:\s*[01]{8})*$/, 8) },
    example: "01101000 01101001",
  }),
  op({
    id: "url-encode",
    name: "URL encode",
    category: "Encoding",
    args: [{ id: "all", label: "Encode reserved characters", type: "boolean", default: true }],
    run: (d, a) => text(encodeUrl(toText(d), { component: bool(a, "all") })),
    example: "a b&c",
  }),
  op({
    id: "url-decode",
    name: "URL decode",
    category: "Encoding",
    args: [{ id: "form", label: "Plus is a space", type: "boolean", default: false }],
    run: (d, a) => text(decodeUrl(toText(d), { component: true, form: bool(a, "form") })),
    magic: { detect: textMatches(/%[0-9a-f]{2}/i) },
    example: "a%20b%26c",
  }),
  op({
    id: "html-encode",
    name: "HTML entity encode",
    category: "Encoding",
    args: [{ id: "nonAscii", label: "Encode non-ASCII", type: "boolean", default: false }],
    run: (d, a) => text(encodeHtml(toText(d), { nonAscii: bool(a, "nonAscii") })),
    example: "<b>&</b>",
  }),
  op({
    id: "html-decode",
    name: "HTML entity decode",
    category: "Encoding",
    args: [],
    run: (d) => text(decodeHtml(toText(d))),
    magic: { detect: textMatches(/&(?:#x?[0-9a-f]+|[a-z]{2,8});/i) },
    example: "&lt;b&gt;",
  }),
  op({ id: "escape-backslash", name: "Backslash escape", category: "Encoding", args: [], run: (d) => text(encodeBackslash(toText(d))), example: 'a"b\n' }),
  op({
    id: "unescape-backslash",
    name: "Backslash unescape",
    category: "Encoding",
    args: [],
    run: (d) => text(unwrap(decodeBackslash(toText(d)))),
    magic: { detect: textMatches(/\\[nrt"'\\]|\\x[0-9a-f]{2}/i) },
    example: "a\\tb",
  }),
  op({
    id: "escape-unicode",
    name: "Unicode escape",
    category: "Encoding",
    args: [{ id: "all", label: "Escape ASCII too", type: "boolean", default: false }],
    run: (d, a) => text(encodeUnicode(toText(d), { all: bool(a, "all") })),
    example: "café",
  }),
  op({
    id: "unescape-unicode",
    name: "Unicode unescape",
    category: "Encoding",
    args: [],
    run: (d) => text(unwrap(decodeUnicode(toText(d)))),
    magic: { detect: textMatches(/\\u(?:[0-9a-f]{4}|\{[0-9a-f]+\})/i) },
    example: "caf\\u00e9",
  }),
  op({ id: "to-punycode", name: "To Punycode", category: "Encoding", args: [], run: (d) => text(unwrap(convertIdn(toText(d), "toAscii"))), example: "bücher.example" }),
  op({
    id: "from-punycode",
    name: "From Punycode",
    category: "Encoding",
    args: [],
    run: (d) => text(unwrap(convertIdn(toText(d), "toUnicode"))),
    magic: { detect: textMatches(/(?:^|\.)xn--/i) },
    example: "xn--bcher-kva.example",
  }),
  op({ id: "to-morse", name: "To Morse code", category: "Encoding", args: [], run: (d) => text(unwrap(encodeMorse(toText(d)))), example: "sos" }),
  op({
    id: "from-morse",
    name: "From Morse code",
    category: "Encoding",
    args: [],
    run: (d) => text(unwrap(decodeMorse(toText(d)))),
    magic: { detect: (d) => textMatches(/^[.\-/\s]+$/, 3)(d) && /\./.test(sampleText(d) ?? "") && /-/.test(sampleText(d) ?? "") },
    example: "... --- ...",
  }),

  // Compression
  op({ id: "gzip", name: "Gzip", category: "Compression", args: [], run: async (d) => bytes(await (await compression()).compressBytes(toBytes(d), "gzip")), example: "hello" }),
  op({ id: "gunzip", name: "Gunzip", category: "Compression", args: [], run: (d) => decompressAs(d, "gzip"), magic: { detect: startsWith(0x1f, 0x8b) }, example: "H4sIAAAAAAAC/8tIzcnJBwCGphA2BQAAAA==", exampleEncoding: "base64" }),
  op({
    id: "deflate",
    name: "Deflate",
    category: "Compression",
    args: [{ id: "format", label: "Format", type: "select", options: DEFLATE_FORMATS, optionLabels: DEFLATE_LABELS, default: "deflate" }],
    run: async (d, a) => bytes(await (await compression()).compressBytes(toBytes(d), a.format as "deflate")),
    example: "hello",
  }),
  op({
    id: "inflate",
    name: "Inflate",
    category: "Compression",
    args: [{ id: "format", label: "Format", type: "select", options: DEFLATE_FORMATS, optionLabels: DEFLATE_LABELS, default: "deflate" }],
    run: (d, a) => decompressAs(d, a.format as "deflate"),
    magic: { detect: isZlibHeader },
    example: "eJzLSM3JyQcABiwCFQ==",
    exampleEncoding: "base64",
  }),
  op({ id: "brotli-compress", name: "Brotli compress", category: "Compression", args: [], run: async (d) => bytes(await (await compression()).compressBytes(toBytes(d), "brotli")), example: "hello" }),
  op({ id: "brotli-decompress", name: "Brotli decompress", category: "Compression", args: [], run: (d) => decompressAs(d, "brotli"), example: "DwKAaGVsbG8D", exampleEncoding: "base64" }),
  op({ id: "zstd-compress", name: "Zstandard compress", category: "Compression", args: [], run: async (d) => bytes(await (await compression()).compressBytes(toBytes(d), "zstd")), example: "hello" }),
  op({ id: "zstd-decompress", name: "Zstandard decompress", category: "Compression", args: [], run: (d) => decompressAs(d, "zstd"), magic: { detect: startsWith(0x28, 0xb5, 0x2f, 0xfd) }, example: "KLUv/QRYKQAAaGVsbG+jbZ+I", exampleEncoding: "base64" }),
  op({ id: "lz4-compress", name: "LZ4 compress", category: "Compression", args: [], run: async (d) => bytes(await (await compression()).compressBytes(toBytes(d), "lz4")), example: "hello" }),
  op({ id: "lz4-decompress", name: "LZ4 decompress", category: "Compression", args: [], run: (d) => decompressAs(d, "lz4"), magic: { detect: startsWith(0x04, 0x22, 0x4d, 0x18) }, example: "BCJNGGRApwUAAIBoZWxsbwAAAAD5dwD7", exampleEncoding: "base64" }),
  op({ id: "bunzip2", name: "Bzip2 decompress", category: "Compression", args: [], run: (d) => decompressAs(d, "bzip2"), magic: { detect: startsWith(0x42, 0x5a, 0x68) }, example: "QlpoOTFBWSZTWRkxZT0AAACBAAJEoAAhmmgzTQczi7kinChIDJiynoA=", exampleEncoding: "base64" }),
  op({
    id: "lz-string-compress",
    name: "LZ-String compress",
    category: "Compression",
    args: [{ id: "variant", label: "Output", type: "select", options: LZ_VARIANTS, optionLabels: LZ_LABELS, default: "base64" }],
    run: async (d, a) => text(await (await compression()).lzStringCompress(toText(d), a.variant as "base64")),
    example: "hello",
  }),
  op({
    id: "lz-string-decompress",
    name: "LZ-String decompress",
    category: "Compression",
    args: [{ id: "variant", label: "Input", type: "select", options: LZ_VARIANTS, optionLabels: LZ_LABELS, default: "base64" }],
    run: async (d, a) => text(await (await compression()).lzStringDecompress(toText(d), a.variant as "base64")),
    example: "BYUwNmD2Q===",
  }),

  // Hashing
  ...HASH_OPS.map(({ id, name }) =>
    op({ id, name, category: "Hashing", args: [], run: async (d) => text(await (await import("@/utils/hash")).generateHash(toBytes(d), id)), example: "hello" }),
  ),
  op({
    id: "hmac",
    name: "HMAC",
    category: "Hashing",
    args: [
      { id: "hash", label: "Hash", type: "select", options: ["sha256", "sha384", "sha512"], optionLabels: { sha256: "SHA-256", sha384: "SHA-384", sha512: "SHA-512" }, default: "sha256" },
      { id: "key", label: "Key", type: "text", default: "", secret: true },
    ],
    run: async (d, a) => text(await (await import("@/utils/hash")).generateHmac(toBytes(d), str(a, "key"), a.hash as "sha256")),
    example: "hello",
    exampleArgs: { key: "secret" },
  }),
  op({ id: "crc32", name: "CRC-32", category: "Hashing", args: [], run: async (d) => text((await import("@/utils/checksum")).crc(toBytes(d), "CRC-32/ISO-HDLC").toLowerCase()), example: "hello" }),

  // Encryption
  op({ id: "aes-encrypt", name: "AES encrypt", category: "Encryption", args: AES_ARGS, run: (d, a) => aes(d, a, "encrypt"), example: "hello", exampleArgs: AES_EXAMPLE_ARGS }),
  op({ id: "aes-decrypt", name: "AES decrypt", category: "Encryption", args: AES_ARGS, run: (d, a) => aes(d, a, "decrypt"), example: "hello", exampleArgs: { ...AES_EXAMPLE_ARGS, mode: "aes-ctr" } }),
  op({
    id: "xor",
    name: "XOR",
    category: "Encryption",
    args: [
      { id: "key", label: "Key", type: "text", default: "", secret: true },
      { id: "keyEncoding", label: "Key as", type: "select", options: KEY_ENCODINGS, optionLabels: KEY_ENCODING_LABELS, default: "hex" },
    ],
    run: (d, a) => {
      const key = keyBytes(str(a, "key"), str(a, "keyEncoding"), "The key");
      if (!key.length) throw new Error("Enter a key.");
      return bytes(xorBytes(toBytes(d), key));
    },
    example: "hello",
    exampleArgs: { key: "2a" },
  }),
  op({ id: "rot13", name: "ROT13", category: "Encryption", args: [], run: (d) => text(rot13(toText(d))), example: "uryyb" }),
  op({ id: "rot47", name: "ROT47", category: "Encryption", args: [], run: (d) => text(rot47(toText(d))), example: "96==@" }),
  op({ id: "caesar", name: "Caesar", category: "Encryption", args: [{ id: "shift", label: "Shift", type: "number", default: 3 }], run: (d, a) => text(caesar(toText(d), num(a, "shift"))), example: "hello" }),
  op({
    id: "vigenere",
    name: "Vigenère",
    category: "Encryption",
    args: [
      { id: "direction", label: "Direction", type: "select", options: ["encrypt", "decrypt"], optionLabels: { encrypt: "Encrypt", decrypt: "Decrypt" }, default: "decrypt" },
      { id: "key", label: "Key", type: "text", default: "", secret: true },
    ],
    run: (d, a) => {
      if (!str(a, "key").trim()) throw new Error("Enter a key.");
      return text(vigenere(toText(d), str(a, "key"), a.direction as "encrypt"));
    },
    example: "rijvs",
    exampleArgs: { key: "key" },
  }),
  op({ id: "atbash", name: "Atbash", category: "Encryption", args: [], run: (d) => text(atbash(toText(d))), example: "svool" }),

  // Data formats
  op({
    id: "json-format",
    name: "JSON format",
    category: "Data formats",
    args: [{ id: "indent", label: "Indent", type: "select", options: ["2", "4"], optionLabels: { "2": "2 spaces", "4": "4 spaces" }, default: "2" }],
    run: async (d, a) => {
      const { formatJson } = await import("@/utils/json");
      const out = formatJson(toText(d), Number(a.indent));
      if (out === null) throw new Error("The input is not valid JSON.");
      return text(out);
    },
    example: '{"a":1}',
  }),
  op({
    id: "json-minify",
    name: "JSON minify",
    category: "Data formats",
    args: [],
    run: async (d) => {
      const out = (await import("@/utils/json")).minifyJson(toText(d));
      if (out === null) throw new Error("The input is not valid JSON.");
      return text(out);
    },
    example: '{ "a": 1 }',
  }),
  op({
    id: "yaml-to-json",
    name: "YAML to JSON",
    category: "Data formats",
    args: [],
    run: async (d) => text((await import("@/utils/yaml-json")).yamlToJson(toText(d)).output),
    example: "a: 1",
  }),
  op({
    id: "json-to-yaml",
    name: "JSON to YAML",
    category: "Data formats",
    args: [],
    run: async (d) => text((await import("@/utils/yaml-json")).jsonToYaml(toText(d)).output),
    example: '{"a":1}',
  }),
  op({
    id: "xml-format",
    name: "XML format",
    category: "Data formats",
    args: [],
    run: async (d) => text(await (await import("@/utils/code-formatter")).formatCode(toText(d), { language: "xml", mode: "beautify", indent: "2" })),
    example: "<a><b>1</b></a>",
  }),
  op({
    id: "jwt-decode",
    name: "JWT decode",
    category: "Data formats",
    args: [],
    run: async (d) => {
      const decoded = (await import("@/utils/jwt")).decodeJwt(toText(d));
      if (decoded.error) throw new Error(decoded.error);
      return text(json({ header: decoded.header, payload: decoded.payload }));
    },
    magic: { detect: textMatches(/^eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/) },
    example: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln",
  }),
  op({
    id: "protobuf-decode",
    name: "Protobuf decode",
    category: "Data formats",
    args: [],
    run: async (d) => {
      const { decodeProtobuf, protobufToJson } = await import("@/utils/protobuf-raw");
      return text(json(protobufToJson(decodeProtobuf(toBytes(d)))));
    },
    example: "CAE=",
    exampleEncoding: "base64",
  }),
  ...(["msgpack", "cbor"] as const).map((format) =>
    op({
      id: `${format}-decode`,
      name: format === "msgpack" ? "MessagePack decode" : "CBOR decode",
      category: "Data formats",
      args: [],
      run: async (d) => text(json(await (await import("@/utils/binary-formats")).decodeBinary(toBytes(d), format))),
      example: "AQ==",
      exampleEncoding: "base64",
    }),
  ),

  // Text
  op({
    id: "case",
    name: "Change case",
    category: "Text",
    args: [{ id: "case", label: "Case", type: "select", options: [...CASE_TYPES], default: "camelCase" }],
    run: (d, a) => text(convertCase(toText(d), a.case as CaseType)),
    example: "hello world",
  }),
  op({
    id: "reverse",
    name: "Reverse",
    category: "Text",
    args: [{ id: "by", label: "By", type: "select", options: ["characters", "lines"], optionLabels: { characters: "Characters", lines: "Lines" }, default: "characters" }],
    run: (d, a) => text(a.by === "lines" ? processLines(toText(d), { reverse: true }).output : Array.from(toText(d)).reverse().join("")),
    example: "hello",
  }),
  op({
    id: "sort-lines",
    name: "Sort lines",
    category: "Text",
    args: [{ id: "order", label: "Order", type: "select", options: ["asc", "desc", "natural", "length"], optionLabels: { asc: "A to Z", desc: "Z to A", natural: "Natural", length: "Length" }, default: "asc" }],
    run: (d, a) => text(processLines(toText(d), { sort: a.order as "asc" }).output),
    example: "b\na",
  }),
  op({ id: "unique-lines", name: "Unique lines", category: "Text", args: [], run: (d) => text(processLines(toText(d), { dedupe: true }).output), example: "a\na\nb" }),
  op({ id: "trim", name: "Trim lines", category: "Text", args: [{ id: "removeEmpty", label: "Remove empty lines", type: "boolean", default: false }], run: (d, a) => text(processLines(toText(d), { trim: true, removeEmpty: bool(a, "removeEmpty") }).output), example: "  a  \n b" }),
  op({
    id: "replace",
    name: "Find and replace",
    category: "Text",
    args: [
      { id: "find", label: "Find", type: "text", default: "" },
      { id: "replace", label: "Replace with", type: "text", default: "" },
      { id: "regex", label: "Regex", type: "boolean", default: false },
      { id: "ignoreCase", label: "Ignore case", type: "boolean", default: false },
    ],
    run: async (d, a) => {
      const find = str(a, "find");
      if (!find) return d;
      const ignoreCase = bool(a, "ignoreCase");
      const input = toText(d);
      if (!bool(a, "regex") && !ignoreCase) return text(input.split(find).join(str(a, "replace")));
      const pattern = bool(a, "regex") ? find : find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const { runRegexInWorker } = await import("@/utils/regex-runner");
      const result = await runRegexInWorker({ pattern, flags: ignoreCase ? "gi" : "g", text: input, replacement: bool(a, "regex") ? str(a, "replace") : str(a, "replace").replace(/\$/g, "$$$$"), limit: 0 });
      if (!result) throw new Error("A newer run replaced this one.");
      if (result.ok === false) throw new Error(result.error);
      return text(result.replaced ?? input);
    },
    example: "hello",
    exampleArgs: { find: "l", replace: "L" },
  }),
  op({
    id: "extract",
    name: "Extract indicators",
    category: "Text",
    args: [
      { id: "kind", label: "Find", type: "select", options: EXTRACT_KINDS, optionLabels: EXTRACT_LABELS, default: "all" },
      { id: "refang", label: "Read defanged forms", type: "boolean", default: true },
    ],
    run: async (d, a) => {
      const { extract, DEFAULT_KINDS } = await import("@/utils/extract");
      const kinds = a.kind === "all" ? [...DEFAULT_KINDS] : [a.kind as "ipv4"];
      return text(extract(toText(d), kinds, { refangFirst: bool(a, "refang") }).map((hit) => hit.value).join("\n"));
    },
    example: "Visit example.com from 10.0.0.1",
  }),
  op({ id: "defang", name: "Defang", category: "Text", args: [], run: async (d) => text((await import("@/utils/defang")).defang(toText(d))), example: "https://example.com" }),
  op({
    id: "refang",
    name: "Refang",
    category: "Text",
    args: [],
    run: async (d) => text((await import("@/utils/defang")).refang(toText(d))),
    magic: { detect: textMatches(/hxxps?|\[\.\]|\[:\/\/\]|\[@\]/i) },
    example: "hxxps[://]example[.]com",
  }),
  op({
    id: "charset-encode",
    name: "Encode text to charset",
    category: "Text",
    args: [{ id: "charset", label: "Charset", type: "select", options: CHARSETS, optionLabels: CHARSET_LABELS, default: "windows-1252" }],
    run: async (d, a) => bytes((await import("@/utils/charset")).encodeText(toText(d), str(a, "charset")).bytes),
    example: "café",
  }),
  op({
    id: "charset-decode",
    name: "Decode charset to text",
    category: "Text",
    args: [{ id: "charset", label: "Charset", type: "select", options: CHARSETS, optionLabels: CHARSET_LABELS, default: "windows-1252" }],
    run: async (d, a) => text((await import("@/utils/charset")).decodeBytes(toBytes(d), str(a, "charset"))),
    example: "caf",
  }),
  op({
    id: "timestamp-to-date",
    name: "Timestamp to date",
    category: "Text",
    args: [{ id: "format", label: "Format", type: "select", options: TIME_FORMATS, optionLabels: TIME_LABELS, default: "unix-s" }],
    run: (d, a) => {
      const ms = timeToMs(toText(d), str(a, "format"));
      const date = new Date(ms);
      if (Number.isNaN(date.getTime())) throw new Error("The time is out of range.");
      return text(date.toISOString());
    },
    example: "1700000000",
  }),

  // Analysis
  op({
    id: "entropy",
    name: "Entropy",
    category: "Analysis",
    args: [],
    run: (d) => {
      const value = shannonEntropy(toBytes(d));
      return text(`${value.toFixed(3)} bits per byte. ${describeEntropy(value)}.`);
    },
    example: "hello",
  }),
];

const BY_ID = new Map(OPERATIONS.map((o) => [o.id, o]));

export function getOperation(id: string): Operation | undefined {
  return BY_ID.get(id);
}

/** The default argument values of an operation. */
export function defaultArgs(operation: Operation): Record<string, unknown> {
  return Object.fromEntries(operation.args.map((arg) => [arg.id, arg.default]));
}
