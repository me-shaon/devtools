/**
 * GZIP, zlib, and raw deflate with the built-in CompressionStream and DecompressionStream.
 * Brotli, Zstandard, LZ4, bzip2, LZ-String, ZIP and TAR load their code with import() only when used.
 */
import { base64ToBytes } from "@/utils/base64";
import { formatBytes } from "@/utils/hash";
import { hasSignature } from "@/utils/file-signatures";
import { bytesToHex } from "@/utils/hexdump";

export type CompressionFormat = "gzip" | "deflate" | "deflate-raw" | "brotli" | "zstd" | "lz4" | "bzip2";

export const FORMAT_LABELS: Record<CompressionFormat, string> = {
  gzip: "GZIP",
  deflate: "zlib",
  "deflate-raw": "raw deflate",
  brotli: "Brotli",
  zstd: "Zstandard",
  lz4: "LZ4",
  bzip2: "bzip2",
};

export const FORMAT_EXTENSIONS: Record<CompressionFormat, string> = {
  gzip: "gz",
  deflate: "zz",
  "deflate-raw": "deflate",
  brotli: "br",
  zstd: "zst",
  lz4: "lz4",
  bzip2: "bz2",
};

/** The directions each format supports. bzip2 has no encoder here. */
export const FORMAT_CAPS: Record<CompressionFormat, { compress: boolean; decompress: boolean }> = {
  gzip: { compress: true, decompress: true },
  deflate: { compress: true, decompress: true },
  "deflate-raw": { compress: true, decompress: true },
  brotli: { compress: true, decompress: true },
  zstd: { compress: true, decompress: true },
  lz4: { compress: true, decompress: true },
  bzip2: { compress: false, decompress: true },
};

/** Decompression stops past this size, so a small bomb cannot fill the memory. */
export const MAX_OUTPUT_BYTES = 50 * 1024 * 1024;

export class OutputTooLargeError extends Error {
  constructor(limit: number) {
    super(`The decompressed data is larger than ${formatBytes(limit)}. The tool stopped there to protect memory.`);
    this.name = "OutputTooLargeError";
  }
}


const isGzip = (bytes: Uint8Array) => hasSignature(bytes, "gzip");

// A zlib header uses compression method 8 and its two bytes are a multiple of 31.
const isZlib = (bytes: Uint8Array) =>
  bytes.length >= 2 && (bytes[0] & 0x0f) === 8 && bytes[0] >> 4 <= 7 && ((bytes[0] << 8) | bytes[1]) % 31 === 0;


/**
 * Finds the format from the magic bytes. Brotli has no magic bytes, so it is never found here.
 * Data without a header is taken as raw deflate.
 */
export function detectFormat(bytes: Uint8Array): CompressionFormat {
  for (const format of ["zstd", "lz4", "bzip2", "gzip"] as const) if (hasSignature(bytes, format)) return format;
  if (isZlib(bytes)) return "deflate";
  return "deflate-raw";
}

export interface EncodedInput {
  bytes: Uint8Array;
  encoding: "base64" | "hex";
  /** True when the Base64 held more Base64, as in Kubernetes Secret data for a Helm release. */
  nested: boolean;
}

const hexToBytes = (hex: string) => {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
};

/**
 * Reads compressed data written as hex or as Base64 (standard or URL-safe, with or without padding).
 * @throws Error if the text is neither
 */
export function parseEncodedInput(text: string): EncodedInput {
  const hex = text.replace(/0x|\\x|[\s:]/gi, "");
  if (hex && hex.length % 2 === 0 && /^[0-9a-f]+$/i.test(hex)) {
    return { bytes: hexToBytes(hex), encoding: "hex", nested: false };
  }
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(text);
  } catch {
    throw new Error("Enter compressed data as Base64 or hex.");
  }
  // Base64 of gzip starts with "H4sI". A second layer of Base64 hides it one level down.
  if (!isGzip(bytes) && bytes.length > 4 && String.fromCharCode(...bytes.subarray(0, 4)) === "H4sI") {
    try {
      return { bytes: base64ToBytes(new TextDecoder().decode(bytes)), encoding: "base64", nested: true };
    } catch {
      /* Not Base64 after all. Use the first layer. */
    }
  }
  return { bytes, encoding: "base64", nested: false };
}

const concat = (chunks: Uint8Array[], total: number) => {
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
};

async function pipe(stream: CompressionStream | DecompressionStream, input: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // Errors also reach the reader below, so these promises only need a handler.
  writer.write(input as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new OutputTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  return concat(chunks, total);
}

/** Lets the browser paint between chunks of slow work. */
const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const WORK_CHUNK = 1 << 20;

const loadBrotli = () => import("brotli-wasm").then((m) => m.default);

let zstdReady: Promise<typeof import("@bokuweb/zstd-wasm")> | null = null;
const loadZstdEncoder = () => {
  zstdReady ??= import("@bokuweb/zstd-wasm").then(async (zstd) => {
    await zstd.init();
    return zstd;
  });
  return zstdReady.catch((err) => {
    zstdReady = null;
    throw err;
  });
};

async function brotliDecompress(input: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const brotli = await loadBrotli();
  const stream = new brotli.DecompressStream();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let offset = 0;
  try {
    for (;;) {
      const result = stream.decompress(input.subarray(offset), WORK_CHUNK);
      offset += result.input_offset;
      total += result.buf.length;
      if (total > maxBytes) throw new OutputTooLargeError(maxBytes);
      chunks.push(result.buf);
      if (result.code === brotli.BrotliStreamResultCode.ResultSuccess) break;
      // All input was given, so a request for more means the data is cut short.
      if (result.code === brotli.BrotliStreamResultCode.NeedsMoreInput) throw new Error("cut short");
      await yieldToUi();
    }
  } finally {
    stream.free();
  }
  return concat(chunks, total);
}

async function zstdDecompress(input: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const { Decompress } = await import("fzstd");
  const chunks: Uint8Array[] = [];
  let total = 0;
  const stream = new Decompress((chunk) => {
    total += chunk.length;
    if (total > maxBytes) throw new OutputTooLargeError(maxBytes);
    // fzstd can reuse its buffer for the next chunk, so keep a copy.
    chunks.push(chunk.slice());
  });
  for (let offset = 0; offset < input.length || offset === 0; offset += WORK_CHUNK) {
    const end = Math.min(offset + WORK_CHUNK, input.length);
    stream.push(input.subarray(offset, end), end >= input.length);
    if (end >= input.length) break;
    await yieldToUi();
  }
  return concat(chunks, total);
}

const LZ4_BLOCK_SIZES: Record<number, number> = { 4: 1 << 16, 5: 1 << 18, 6: 1 << 20, 7: 1 << 22 };

interface Lz4Block {
  /** Where the block data starts. */
  at: number;
  size: number;
  /** False for a block that the frame stores as it is. */
  compressed: boolean;
}

/**
 * Walks the blocks of one LZ4 frame. Returns the blocks and the largest size they can decode to.
 * lz4js does no bounds checks, so this makes sure that it only sees whole blocks.
 */
function lz4FrameBlocks(bytes: Uint8Array): { blocks: Lz4Block[]; bound: number } {
  const u32 = (at: number) => {
    if (at + 4 > bytes.length) throw new Error("cut short");
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  };
  if (u32(0) !== 0x184d2204 || bytes.length < 7) throw new Error("not a frame");
  const flags = bytes[4];
  const maxBlock = LZ4_BLOCK_SIZES[(bytes[5] >> 4) & 7];
  if (flags >> 6 !== 1 || !maxBlock) throw new Error("unknown version");
  if (flags & 0x01) throw new Error("dictionary");
  let at = 6 + (flags & 0x08 ? 8 : 0) + 1;
  let bound = 0;
  const blocks: Lz4Block[] = [];
  for (;;) {
    const word = u32(at);
    at += 4;
    if (word === 0) break;
    const size = word & 0x7fffffff;
    const compressed = !(word & 0x80000000);
    if (size > maxBlock) throw new Error("block too large");
    bound += compressed ? maxBlock : size;
    blocks.push({ at, size, compressed });
    // The block checksum, when the frame has one, comes after the block data.
    at += size + (flags & 0x10 ? 4 : 0);
    if (at > bytes.length) throw new Error("cut short");
  }
  at += flags & 0x04 ? 4 : 0;
  if (at > bytes.length) throw new Error("cut short");
  if (at !== bytes.length) throw new Error("trailing data");
  return { blocks, bound };
}

async function lz4Decompress(input: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const { blocks, bound } = lz4FrameBlocks(input);
  const lz4 = await import("lz4js");
  // Bytes past the end of a typed array are dropped, so the buffer never grows past the limit.
  const output = new Uint8Array(Math.min(bound, maxBytes + 1));
  // The blocks are decoded here one by one. lz4js decompressFrame reads a block checksum
  // in the wrong place, so a frame from `lz4 -BX` came out as wrong bytes.
  let size = 0;
  for (const block of blocks) {
    if (block.compressed) {
      size = lz4.decompressBlock(input, output, block.at, block.size, size);
    } else {
      const room = Math.max(0, output.length - size);
      output.set(input.subarray(block.at, block.at + Math.min(block.size, room)), size);
      size += block.size;
    }
    if (size > maxBytes) throw new OutputTooLargeError(maxBytes);
  }
  return output.slice(0, size);
}

async function bzip2Decompress(input: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const { bunzip2 } = await import("@/utils/bzip2");
  return bunzip2(input, maxBytes, () => new OutputTooLargeError(maxBytes), yieldToUi);
}

/**
 * Compresses bytes in the given format.
 * @throws Error for a format that has no encoder (see FORMAT_CAPS)
 */
export async function compressBytes(bytes: Uint8Array, format: CompressionFormat): Promise<Uint8Array> {
  switch (format) {
    case "brotli":
      return (await loadBrotli()).compress(bytes, { quality: 11 });
    case "zstd":
      return (await loadZstdEncoder()).compress(bytes, 19);
    case "lz4": {
      const lz4 = await import("lz4js");
      return new Uint8Array(lz4.compress(bytes));
    }
    case "bzip2":
      throw new Error("This tool cannot write bzip2. It can only read it.");
    default:
      return pipe(new CompressionStream(format), bytes, Number.POSITIVE_INFINITY);
  }
}

export interface DecompressResult {
  bytes: Uint8Array;
  format: CompressionFormat;
}

function decompressAs(bytes: Uint8Array, format: CompressionFormat, maxBytes: number): Promise<Uint8Array> {
  switch (format) {
    case "brotli":
      return brotliDecompress(bytes, maxBytes);
    case "zstd":
      return zstdDecompress(bytes, maxBytes);
    case "lz4":
      return lz4Decompress(bytes, maxBytes);
    case "bzip2":
      return bzip2Decompress(bytes, maxBytes);
    default:
      return pipe(new DecompressionStream(format), bytes, maxBytes);
  }
}

/**
 * Decompresses data in the given format, or finds the format from the magic bytes with "auto".
 * @throws OutputTooLargeError past maxBytes, or Error when the data is corrupt
 */
export async function decompress(
  bytes: Uint8Array,
  format: CompressionFormat | "auto",
  maxBytes = MAX_OUTPUT_BYTES,
): Promise<DecompressResult> {
  const used = format === "auto" ? detectFormat(bytes) : format;
  try {
    return { bytes: await decompressAs(bytes, used, maxBytes), format: used };
  } catch (err) {
    if (err instanceof OutputTooLargeError) throw err;
    if (format === "auto" && used === "deflate-raw") {
      throw new Error("The data is not GZIP, zlib, or raw deflate. Check that you copied all of it. For Brotli, pick it under Other.");
    }
    throw new Error(`The data is not valid ${FORMAT_LABELS[used]}. It is corrupt, cut short, or in a different format.`);
  }
}

export type ArchiveKind = "zip" | "tar";

export interface ArchiveEntry {
  path: string;
  size: number;
  isDir: boolean;
  modified?: Date;
  /** The bytes of the entry. A ZIP entry is decompressed on each call. */
  data(): Uint8Array;
}

/** Finds a ZIP or TAR archive from its magic bytes. */
export function detectArchive(bytes: Uint8Array): ArchiveKind | null {
  if (hasSignature(bytes, "zip") || hasSignature(bytes, "zip-empty")) return "zip";
  if (hasSignature(bytes, "tar")) return "tar";
  return null;
}

/**
 * Lists the files and folders in a ZIP or TAR archive.
 * @throws OutputTooLargeError when the files add up to more than maxBytes, or Error when the archive is corrupt
 */
export async function listArchive(bytes: Uint8Array, maxBytes = MAX_OUTPUT_BYTES): Promise<{ kind: ArchiveKind; entries: ArchiveEntry[] }> {
  const kind = detectArchive(bytes);
  if (!kind) throw new Error("The data is not a ZIP or TAR archive.");
  const { readTar, readZip } = await import("@/utils/archive");
  const entries = kind === "zip" ? readZip(bytes, maxBytes) : readTar(bytes);
  const total = entries.reduce((sum, entry) => sum + entry.size, 0);
  if (total > maxBytes) throw new OutputTooLargeError(maxBytes);
  return { kind, entries };
}

export type LzStringVariant = "base64" | "uri" | "utf16";

const loadLzString = () => import("lz-string").then((m) => m.default ?? m);

/** Compresses text with LZ-String, as Base64, as text safe for a URL, or as UTF-16 characters. */
export async function lzStringCompress(text: string, variant: LzStringVariant): Promise<string> {
  const lz = await loadLzString();
  if (variant === "base64") return lz.compressToBase64(text);
  if (variant === "uri") return lz.compressToEncodedURIComponent(text);
  return lz.compressToUTF16(text);
}

/**
 * Decompresses LZ-String text.
 * @throws Error when LZ-String gives no result, which means the text is not LZ-String in this variant
 */
export async function lzStringDecompress(text: string, variant: LzStringVariant, maxBytes = MAX_OUTPUT_BYTES): Promise<string> {
  const lz = await loadLzString();
  const input = variant === "utf16" ? text : text.trim();
  let result: string | null = null;
  try {
    result =
      variant === "base64"
        ? lz.decompressFromBase64(input)
        : variant === "uri"
          ? lz.decompressFromEncodedURIComponent(input)
          : lz.decompressFromUTF16(input);
  } catch {
    result = null;
  }
  if (!result) throw new Error("The text is not LZ-String data in this variant. Check the variant and that you copied all of it.");
  // A UTF-16 code unit becomes at most 3 bytes of UTF-8.
  if (result.length * 3 > maxBytes && new TextEncoder().encode(result).length > maxBytes) throw new OutputTooLargeError(maxBytes);
  return result;
}

/** The original file name stored in a gzip header (the FNAME field), if any. */
export function gzipOriginalName(bytes: Uint8Array): string | undefined {
  if (!isGzip(bytes) || bytes.length < 10) return undefined;
  const flags = bytes[3];
  if (!(flags & 0x08)) return undefined;
  let offset = 10;
  if (flags & 0x04) offset += 2 + (bytes[10] | (bytes[11] << 8)); // FEXTRA
  const end = bytes.indexOf(0, offset);
  if (end <= offset) return undefined;
  const name = new TextDecoder("latin1").decode(bytes.subarray(offset, end));
  // Keep only the base name, so a stored path cannot point the save dialog anywhere.
  return name.split(/[\\/]/).pop() || undefined;
}

/** Decodes UTF-8 text, or returns null when the bytes are not valid UTF-8. */
export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export { bytesToHex };

/** Hex bytes, 16 per line, for at most `limit` bytes. */
export function hexPreview(bytes: Uint8Array, limit = 4096): string {
  const lines: string[] = [];
  const end = Math.min(bytes.length, limit);
  for (let i = 0; i < end; i += 16) {
    lines.push(Array.from(bytes.subarray(i, Math.min(i + 16, end)), (b) => b.toString(16).padStart(2, "0")).join(" "));
  }
  return lines.join("\n");
}

/** The compressed size as a share of the original size. */
export function ratioLabel(compressed: number, original: number): string {
  if (original <= 0) return "";
  const percent = (compressed / original) * 100;
  return `${percent < 10 ? percent.toFixed(1).replace(/\.0$/, "") : Math.round(percent)}% of original`;
}
