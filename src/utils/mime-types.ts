import db from "mime-db/db.json";

/** One media type from mime-db. */
export interface MimeEntry {
  type: string;
  extensions: string[];
  compressible?: boolean;
  charset?: string;
  /** Where mime-db got the type: "iana", "apache", or "nginx". No source means a common unregistered type. */
  source?: string;
}

interface DbEntry {
  source?: string;
  charset?: string;
  compressible?: boolean;
  extensions?: string[];
}

const ENTRIES: readonly MimeEntry[] = Object.entries(db as Record<string, DbEntry>).map(([type, e]) => ({
  type,
  extensions: e.extensions ?? [],
  compressible: e.compressible,
  charset: e.charset,
  source: e.source,
}));

const BY_TYPE = new Map(ENTRIES.map((e) => [e.type, e]));
const BY_EXTENSION = new Map<string, MimeEntry[]>();
for (const entry of ENTRIES) {
  for (const ext of entry.extensions) {
    const list = BY_EXTENSION.get(ext);
    if (list) list.push(entry);
    else BY_EXTENSION.set(ext, [entry]);
  }
}
// Registered types first, then types with a known source.
const sourceRank = (e: MimeEntry) => (e.source === "iana" ? 0 : e.source ? 1 : 2);
for (const list of BY_EXTENSION.values()) list.sort((a, b) => sourceRank(a) - sourceRank(b));

// Types without extensions and without IANA registration add noise to a search.
const LISTED = ENTRIES.filter((e) => e.extensions.length > 0 || e.source === "iana");

/** Types that web and API work uses most, in the order the default list shows them. */
const COMMON_TYPES = [
  "text/html", "text/css", "text/javascript", "application/json", "application/xml", "text/plain", "text/csv",
  "text/markdown", "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/svg+xml", "image/x-icon",
  "application/pdf", "application/zip", "application/gzip", "application/octet-stream", "application/wasm", "font/woff2",
  "font/woff", "audio/mpeg", "audio/ogg", "video/mp4", "video/webm", "application/x-www-form-urlencoded",
  "multipart/form-data", "application/ld+json", "application/manifest+json", "text/event-stream", "application/x-ndjson",
];

/** Common types that mime-db knows, for the default list. */
export function commonMimeTypes(): MimeEntry[] {
  return COMMON_TYPES.map((type) => BY_TYPE.get(type)).filter((e): e is MimeEntry => e !== undefined);
}

export function allMimeTypes(): MimeEntry[] {
  return [...ENTRIES];
}

/** The extension of a file name or extension, without the dot, in lower case. "photo.PNG" gives "png". */
function extensionOf(input: string): string {
  const name = input.trim().toLowerCase().split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  // A name without a dot is a bare extension such as "png".
  return dot < 0 ? name : name.slice(dot + 1);
}

/** Types for an extension. Accepts "png", ".png", or "photo.PNG". The IANA type comes first. */
export function lookupByExtension(ext: string): MimeEntry[] {
  const key = extensionOf(ext);
  return key ? [...(BY_EXTENSION.get(key) ?? [])] : [];
}

/** The entry for a type. Parameters such as "; charset=utf-8" and case are ignored. */
export function lookupByType(type: string): MimeEntry | undefined {
  return BY_TYPE.get(type.split(";")[0].trim().toLowerCase());
}

/**
 * Finds types by extension, file name, or type text. Exact extension and exact type
 * matches come first, then types that start with the query, then other matches.
 */
export function searchMime(query: string): MimeEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...LISTED];
  const type = q.split(";")[0].trim();
  const ext = q.includes("/") ? "" : extensionOf(q);
  const ranked: { entry: MimeEntry; rank: number }[] = [];
  for (const entry of LISTED) {
    let rank = -1;
    if (entry.type === type) rank = 0;
    else if (ext && entry.extensions.includes(ext)) rank = 1 + sourceRank(entry);
    else if (entry.type.startsWith(type)) rank = 4;
    else if (entry.type.includes(type) || (ext && entry.extensions.some((x) => x.startsWith(ext)))) rank = 5;
    // Among partial matches, types with extensions are more useful than bare registrations.
    if (rank >= 4 && entry.extensions.length === 0) rank += 2;
    if (rank >= 0) ranked.push({ entry, rank });
  }
  // Array.prototype.sort is stable, so equal ranks keep the mime-db order.
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.entry);
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b);
const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

const SIGNATURES: readonly { type: string; signature: readonly number[]; offset?: number }[] = [
  { type: "image/png", signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: "image/jpeg", signature: [0xff, 0xd8, 0xff] },
  { type: "image/gif", signature: ascii("GIF8") },
  { type: "application/pdf", signature: ascii("%PDF-") },
  { type: "application/zip", signature: [0x50, 0x4b, 0x03, 0x04] },
  { type: "application/zip", signature: [0x50, 0x4b, 0x05, 0x06] },
  { type: "application/gzip", signature: [0x1f, 0x8b] },
  { type: "application/wasm", signature: [0x00, 0x61, 0x73, 0x6d] },
  { type: "video/mp4", signature: ascii("ftyp"), offset: 4 },
  { type: "video/webm", signature: [0x1a, 0x45, 0xdf, 0xa3] },
];

/**
 * The type that the first bytes of a file show, for a few common formats.
 * Returns null when no signature matches.
 */
export function sniffMagic(bytes: Uint8Array): string | null {
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  const type = SIGNATURES.find((s) => startsWith(bytes, s.signature, s.offset))?.type ?? null;
  // ISO media files share "ftyp". The brand after it names the format.
  if (type === "video/mp4" && bytes.length >= 12) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    return ISO_BRANDS[brand] ?? type;
  }
  return type;
}

const ISO_BRANDS: Record<string, string> = {
  avif: "image/avif",
  avis: "image/avif",
  heic: "image/heic",
  heix: "image/heic",
  mif1: "image/heif",
  "qt  ": "video/quicktime",
  "M4A ": "audio/mp4",
};

/** Extensions of formats that are stored in another container format. */
const CONTAINERS: Record<string, readonly string[]> = {
  "application/zip": [
    "docx", "xlsx", "pptx", "docm", "xlsm", "pptm", "odt", "ods", "odp", "odg", "epub", "jar", "war", "ear",
    "apk", "aab", "ipa", "xpi", "crx", "kmz", "vsix", "nupkg", "whl", "3mf", "usdz", "zipx",
  ],
  "application/gzip": ["tgz", "svgz", "gz"],
  "video/mp4": ["m4v", "m4a", "m4b", "m4p", "mov", "3gp", "3g2", "f4v", "mp4", "mpg4"],
  "video/webm": ["mkv", "mka", "mk3d", "webm", "weba"],
};

/**
 * Whether the type found in the content fits the file name. True when either side
 * is unknown, so only a real conflict counts as a mismatch.
 */
export function contentMatchesName(fileName: string, contentType: string | null): boolean {
  if (!contentType) return true;
  const ext = extensionOf(fileName);
  if (CONTAINERS[contentType]?.includes(ext)) return true;
  const types = lookupByExtension(ext);
  return types.length === 0 || types.some((e) => e.type === contentType);
}
