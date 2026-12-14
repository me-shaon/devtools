/**
 * The File Inspector's analysis: type, embedded files, entropy, SHA-256 and strings.
 * Pure functions, run in the page or in file-inspector.worker.ts.
 */
import { entropyBlocks, shannonEntropy } from "@/utils/entropy";
import { detectFileType, scanEmbedded, type FileSignature } from "@/utils/file-signatures";
import { sha256 } from "@/utils/hash";
import { extractStrings, type FoundString } from "@/utils/strings-extract";

/** Most strings kept in the list. */
export const STRINGS_LIMIT = 200_000;
/** Most bars in the entropy graph. */
const TARGET_BLOCKS = 128;
const MIN_BLOCK = 256;

export interface FileAnalysis {
  /** Signature ids, best match first. The worker cannot send functions, so ids travel instead of signatures. */
  types: string[];
  embedded: { offset: number; id: string }[];
  entropy: number;
  blockSize: number;
  blocks: number[];
  sha256: string;
}

/** A power of two of 256 bytes or more that splits the data into at most 128 blocks. */
export function blockSizeFor(length: number): number {
  let size = MIN_BLOCK;
  while (length / size > TARGET_BLOCKS) size *= 2;
  return size;
}

export async function analyzeBytes(bytes: Uint8Array): Promise<FileAnalysis> {
  const blockSize = blockSizeFor(bytes.length);
  return {
    types: detectFileType(bytes).map((s) => s.id),
    embedded: scanEmbedded(bytes, { skipOffsetZero: true }).map((h) => ({ offset: h.offset, id: h.signature.id })),
    entropy: shannonEntropy(bytes),
    blockSize,
    blocks: entropyBlocks(bytes, blockSize),
    sha256: await sha256(bytes),
  };
}

export const stringsOf = (bytes: Uint8Array, minLength: number): FoundString[] =>
  extractStrings(bytes, { minLength, encoding: "both", limit: STRINGS_LIMIT });

export type InspectorTask = { task: "analyze"; bytes: Uint8Array } | { task: "strings"; bytes: Uint8Array; minLength: number };
export type InspectorRequest = InspectorTask & { id: number };

export async function runTask(request: InspectorTask): Promise<FileAnalysis | FoundString[]> {
  return request.task === "analyze" ? analyzeBytes(request.bytes) : stringsOf(request.bytes, request.minLength);
}

// Extensions that name the same format.
const SAME_EXT: string[][] = [
  ["jpg", "jpeg", "jpe", "jfif"],
  ["tif", "tiff"],
  ["mpg", "mpeg"],
  ["mid", "midi"],
  ["aif", "aiff", "aifc"],
  ["ogg", "oga", "ogv", "opus"],
  ["mkv", "mka", "mk3d"],
  ["mp4", "m4v", "m4a", "mov", "3gp", "heic", "heif", "avif"],
  ["doc", "xls", "ppt", "msi", "msg", "dot", "xlt", "pot"],
  ["exe", "dll", "sys", "ocx", "scr", "efi", "cpl", "drv"],
  ["elf", "so", "o", "bin", "out"],
  ["pem", "crt", "cer", "key", "pub", "csr", "asc"],
  ["der", "cer", "crt", "p7b"],
  ["sqlite", "sqlite3", "db", "db3"],
  ["pcap", "cap"],
  ["a", "lib", "ar"],
  ["gz", "tgz"],
  ["zip", "zipx"],
  ["ico", "cur"],
  ["ttf", "ttc"],
  ["xml", "svg", "plist", "xhtml", "rss", "atom"],
];

/** The extension of a file name, lower case, or "" when it has none. */
const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** A line that says the name and the content do not agree, or null when they agree or either is unknown. */
export function nameMismatch(name: string, types: FileSignature[]): string | null {
  const ext = extensionOf(name);
  const best = types[0];
  if (!ext || !best || types.some((t) => !t.ext)) return null;
  const known = new Set(types.flatMap((t) => [t.ext.toLowerCase(), ...(SAME_EXT.find((group) => group.includes(t.ext.toLowerCase())) ?? [])]));
  if (known.has(ext)) return null;
  return `The name says .${ext}, the content is ${best.ext.toUpperCase()}.`;
}
