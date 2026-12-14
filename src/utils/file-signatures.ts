/**
 * File types found from their magic bytes, and a scan for files embedded in other files.
 * Pure functions with no React. Shared by the File Inspector, Base64 and Compression.
 *
 * Sources for the byte values: Gary Kessler's File Signatures Table
 * (garykessler.net/library/file_sigs.html), Wikipedia "List of file signatures",
 * and the format specifications. Most values were checked against files made on macOS
 * with sips, afconvert, ffmpeg, zip, gzip, bzip2, xz, zstd, lz4, tar, cpio, sqlite3,
 * openssl, javac, jar and hdiutil.
 */
import { findBytes } from "@/utils/hexdump";

export interface FileSignature {
  id: string;
  name: string;
  /** Usual extension, without the dot. */
  ext: string;
  mime: string;
  /** Where the magic bytes start, from the start of the file. */
  offset: number;
  magic: number[];
  /** A byte of the file matches when (byte & mask) === (magic & mask). A 0 mask byte matches anything. */
  mask?: number[];
  /** A further test on the file that starts at `start`. Bytes past the end of the data pass, so a short header can still match. */
  check?: (bytes: Uint8Array, start: number) => boolean;
  /** Set for types inside a container, such as DOCX inside ZIP. They match only when the container matches and `check` passes. */
  refines?: string;
  /** The format repeats this header inside itself, as Ogg pages or TAR members do. The scan reports only the first one. */
  repeats?: boolean;
  /** Overrides the rule that only signatures with 4 or more magic bytes are scanned for embedded files. */
  scan?: boolean;
}

const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const hex = (s: string) => s.match(/[0-9a-f]{2}/gi)!.map((h) => parseInt(h, 16));
/** Magic bytes with gaps: pairs of [offset, bytes]. Gap bytes get a 0 mask. */
function parts(...pieces: [number, number[]][]): { magic: number[]; mask: number[] } {
  const end = Math.max(...pieces.map(([at, b]) => at + b.length));
  const magic = new Array<number>(end).fill(0);
  const mask = new Array<number>(end).fill(0);
  for (const [at, b] of pieces) b.forEach((v, i) => ((magic[at + i] = v), (mask[at + i] = 0xff)));
  return { magic, mask };
}
const RIFF = (form: string) => parts([0, text("RIFF")], [8, text(form)]);
const FORM = (form: string) => parts([0, text("FORM")], [8, text(form)]);

const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32le = (b: Uint8Array, at: number) => (u16le(b, at) + u16le(b, at + 2) * 0x10000);
const u32be = (b: Uint8Array, at: number) => u16be(b, at) * 0x10000 + u16be(b, at + 2);
/** True when the data ends before `at + length`, so the test cannot be made. */
const short = (b: Uint8Array, at: number, length = 1) => at + length > b.length;
const has = (b: Uint8Array, at: number, magic: number[]) => magic.every((v, i) => b[at + i] === v);

/** The PE header that the DOS header at `start` points to. */
function isPe(b: Uint8Array, start: number): boolean {
  if (short(b, start + 0x3c, 4)) return false;
  const pe = start + u32le(b, start + 0x3c);
  return pe > start + 0x3c && has(b, pe, [0x50, 0x45, 0, 0]);
}

const LOCAL_HEADER = new Uint8Array([0x50, 0x4b, 3, 4]);

/** The table directory of a TrueType font: searchRange is 16 times the largest power of two not above numTables. */
function isFontDirectory(b: Uint8Array, start: number): boolean {
  if (short(b, start + 4, 6)) return true;
  const tables = u16be(b, start + 4);
  if (tables === 0 || tables > 100) return false;
  const log = Math.floor(Math.log2(tables));
  return u16be(b, start + 6) === 16 * 2 ** log && u16be(b, start + 8) === log;
}

/** Names of the entries of the ZIP archive at `start`, read from the local file headers. */
let lastNames: { bytes: Uint8Array; start: number; names: string[] } | null = null;
export function zipEntryNames(bytes: Uint8Array, start = 0, max = 500): string[] {
  if (lastNames && lastNames.bytes === bytes && lastNames.start === start) return lastNames.names;
  const names: string[] = [];
  let p = start;
  while (names.length < max && !short(bytes, p, 30) && has(bytes, p, [0x50, 0x4b, 3, 4])) {
    const flags = u16le(bytes, p + 6);
    const size = u32le(bytes, p + 18);
    const nameLength = u16le(bytes, p + 26);
    const dataStart = p + 30 + nameLength + u16le(bytes, p + 28);
    names.push(String.fromCharCode(...bytes.subarray(p + 30, Math.min(p + 30 + nameLength, bytes.length))));
    // With flag bit 3 the sizes come after the data, so look for the next header.
    p = flags & 8 || size === 0xffffffff ? findBytes(bytes, LOCAL_HEADER, dataStart) : dataStart + size;
    if (p < 0) break;
  }
  lastNames = { bytes, start, names };
  return names;
}
const zipHas = (test: (names: string[]) => boolean) => (b: Uint8Array, start: number) => test(zipEntryNames(b, start));
const ooxml = (folder: string) => zipHas((n) => n.includes("[Content_Types].xml") && n.some((name) => name.startsWith(folder)));

const ftyp = (brand: string) => parts([4, text(`ftyp${brand}`)]);

type Entry = FileSignature;
const sig = (id: string, name: string, ext: string, mime: string, magic: number[] | { magic: number[]; mask: number[] }, extra: Partial<FileSignature> = {}): Entry =>
  Array.isArray(magic) ? { id, name, ext, mime, offset: 0, magic, ...extra } : { id, name, ext, mime, offset: 0, ...magic, ...extra };
/** Moves leading gap bytes into `offset`, so `magic[0]` is always a real byte. */
const at = (entry: Entry): FileSignature => {
  const mask = entry.mask;
  if (!mask) return entry;
  const first = mask.findIndex((m) => m !== 0);
  return first <= 0 ? entry : { ...entry, offset: entry.offset + first, magic: entry.magic.slice(first), mask: mask.slice(first) };
};

const ZIP = hex("504b0304");

export const SIGNATURES: FileSignature[] = [
  // Images
  sig("png", "PNG image", "png", "image/png", hex("89504e47"), { check: (b, s) => short(b, s + 4, 4) || has(b, s + 4, hex("0d0a1a0a")) }),
  sig("jpeg", "JPEG image", "jpg", "image/jpeg", hex("ffd8ff"), { check: (b, s) => short(b, s + 3) || b[s + 3] >= 0xc0 }),
  sig("jpeg-jfif", "JPEG image", "jpg", "image/jpeg", parts([0, hex("ffd8ffe0")], [6, text("JFIF\0")])),
  sig("jpeg-exif", "JPEG image", "jpg", "image/jpeg", parts([0, hex("ffd8ffe1")], [6, text("Exif\0")])),
  sig("gif", "GIF image", "gif", "image/gif", text("GIF8"), { check: (b, s) => short(b, s + 4, 2) || ((b[s + 4] === 0x37 || b[s + 4] === 0x39) && b[s + 5] === 0x61) }),
  sig("webp", "WebP image", "webp", "image/webp", RIFF("WEBP")),
  sig("bmp", "BMP image", "bmp", "image/bmp", text("BM"), { check: (b, s) => short(b, s + 6, 4) || u32le(b, s + 6) === 0 }),
  sig("tiff-le", "TIFF image", "tif", "image/tiff", hex("49492a00")),
  sig("tiff-be", "TIFF image", "tif", "image/tiff", hex("4d4d002a")),
  sig("ico", "Windows icon", "ico", "image/vnd.microsoft.icon", hex("00000100"), { check: (b, s) => short(b, s + 4, 2) || u16le(b, s + 4) > 0, scan: false }),
  sig("cur", "Windows cursor", "cur", "image/x-icon", hex("00000200"), { check: (b, s) => short(b, s + 4, 2) || u16le(b, s + 4) > 0, scan: false }),
  sig("psd", "Photoshop image", "psd", "image/vnd.adobe.photoshop", hex("3842505300"), { check: (b, s) => short(b, s + 5) || b[s + 5] === 1 || b[s + 5] === 2 }),
  sig("icns", "Apple icon", "icns", "image/icns", text("icns")),
  sig("heic", "HEIC image", "heic", "image/heic", ftyp("heic")),
  sig("heix", "HEIC image", "heic", "image/heic", ftyp("heix")),
  sig("heif", "HEIF image", "heif", "image/heif", ftyp("mif1")),
  sig("avif", "AVIF image", "avif", "image/avif", ftyp("avif")),
  sig("jp2", "JPEG 2000 image", "jp2", "image/jp2", hex("0000000c6a5020200d0a870a")),
  sig("jxl", "JPEG XL image", "jxl", "image/jxl", hex("0000000c4a584c200d0a870a")),
  sig("jxl-codestream", "JPEG XL image", "jxl", "image/jxl", hex("ff0a")),
  sig("qoi", "QOI image", "qoi", "image/qoi", text("qoif")),
  sig("exr", "OpenEXR image", "exr", "image/x-exr", hex("762f3101")),
  sig("hdr", "Radiance HDR image", "hdr", "image/vnd.radiance", text("#?RADIANCE")),
  sig("dds", "DirectDraw Surface texture", "dds", "image/vnd-ms.dds", text("DDS |")),
  sig("djvu", "DjVu document", "djvu", "image/vnd.djvu", text("AT&TFORM")),
  sig("xcf", "GIMP image", "xcf", "image/x-xcf", text("gimp xcf")),
  sig("icc", "ICC color profile", "icc", "application/vnd.iccprofile", parts([36, text("acsp")])),

  // Audio
  sig("mp3-id3", "MP3 audio", "mp3", "audio/mpeg", text("ID3"), { check: (b, s) => short(b, s + 3) || b[s + 3] < 0xff }),
  sig("mp3", "MP3 audio", "mp3", "audio/mpeg", { magic: hex("fffa"), mask: hex("fffe") }),
  sig("mp3-v2", "MP3 audio", "mp3", "audio/mpeg", { magic: hex("fff2"), mask: hex("fffe") }),
  sig("aac", "AAC audio (ADTS)", "aac", "audio/aac", { magic: hex("fff1"), mask: hex("fff7") }),
  sig("flac", "FLAC audio", "flac", "audio/flac", text("fLaC")),
  sig("ogg", "Ogg media", "ogg", "audio/ogg", text("OggS\0"), { repeats: true }),
  sig("wav", "WAV audio", "wav", "audio/wav", RIFF("WAVE")),
  sig("aiff", "AIFF audio", "aiff", "audio/aiff", FORM("AIFF")),
  sig("aifc", "AIFF-C audio", "aifc", "audio/aiff", FORM("AIFC")),
  sig("midi", "MIDI audio", "mid", "audio/midi", hex("4d54686400000006")),
  sig("m4a", "MPEG-4 audio", "m4a", "audio/mp4", ftyp("M4A ")),
  sig("au", "Sun audio", "au", "audio/basic", text(".snd")),
  sig("amr", "AMR audio", "amr", "audio/amr", text("#!AMR")),
  sig("caf", "Core Audio file", "caf", "audio/x-caf", hex("6361666600010000")),
  sig("wavpack", "WavPack audio", "wv", "audio/wavpack", text("wvpk"), { repeats: true }),
  sig("ape", "Monkey's Audio", "ape", "audio/ape", text("MAC ")),
  sig("ac3", "AC-3 audio", "ac3", "audio/ac3", hex("0b77")),

  // Video
  sig("mp4-isom", "MPEG-4 video", "mp4", "video/mp4", ftyp("isom")),
  sig("mp4-iso2", "MPEG-4 video", "mp4", "video/mp4", ftyp("iso2")),
  sig("mp4-mp41", "MPEG-4 video", "mp4", "video/mp4", ftyp("mp41")),
  sig("mp4-mp42", "MPEG-4 video", "mp4", "video/mp4", ftyp("mp42")),
  sig("mp4-avc1", "MPEG-4 video", "mp4", "video/mp4", ftyp("avc1")),
  sig("m4v", "MPEG-4 video", "m4v", "video/x-m4v", ftyp("M4V ")),
  sig("mov", "QuickTime video", "mov", "video/quicktime", ftyp("qt  ")),
  sig("3gp", "3GPP video", "3gp", "video/3gpp", { magic: [0, 0, 0, 0, ...text("ftyp3gp0")], mask: [0, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 0xf0] }),
  sig("3g2", "3GPP2 video", "3g2", "video/3gpp2", ftyp("3g2")),
  sig("cr3", "Canon raw image", "cr3", "image/x-canon-cr3", ftyp("crx ")),
  sig("iso-media", "ISO media (MP4 family)", "mp4", "video/mp4", ftyp("")),
  sig("webm", "WebM video", "webm", "video/webm", hex("1a45dfa3"), { check: (b, s) => findBytes(b.subarray(s, s + 64), new Uint8Array(text("webm"))) >= 0 }),
  sig("mkv", "Matroska video", "mkv", "video/x-matroska", hex("1a45dfa3"), { check: (b, s) => findBytes(b.subarray(s, s + 64), new Uint8Array(text("matroska"))) >= 0 }),
  sig("avi", "AVI video", "avi", "video/x-msvideo", RIFF("AVI ")),
  sig("flv", "Flash video", "flv", "video/x-flv", hex("464c5601")),
  sig("mpeg-ps", "MPEG program stream", "mpg", "video/mpeg", hex("000001ba"), { repeats: true }),
  sig("mpeg-video", "MPEG video", "mpg", "video/mpeg", hex("000001b3"), { repeats: true }),
  sig("asf", "Windows Media file (ASF)", "wmv", "video/x-ms-asf", hex("3026b2758e66cf11a6d900aa0062ce6c")),
  sig("rm", "RealMedia file", "rm", "application/vnd.rn-realmedia", text(".RMF")),
  sig("swf", "Flash movie", "swf", "application/x-shockwave-flash", text("FWS"), { check: (b, s) => short(b, s + 3) || b[s + 3] < 64 }),
  sig("swf-zlib", "Flash movie (compressed)", "swf", "application/x-shockwave-flash", text("CWS"), { check: (b, s) => short(b, s + 3) || b[s + 3] < 64 }),
  sig("swf-lzma", "Flash movie (LZMA)", "swf", "application/x-shockwave-flash", text("ZWS"), { check: (b, s) => short(b, s + 3) || b[s + 3] < 64 }),

  // Archives and compressed data
  sig("zip", "ZIP archive", "zip", "application/zip", ZIP),
  sig("zip-empty", "ZIP archive (empty)", "zip", "application/zip", hex("504b0506"), { scan: false }),
  sig("zip-spanned", "ZIP archive (spanned)", "zip", "application/zip", hex("504b0708"), { scan: false }),
  sig("rar", "RAR archive", "rar", "application/vnd.rar", hex("526172211a0700")),
  sig("rar5", "RAR archive (v5)", "rar", "application/vnd.rar", hex("526172211a070100")),
  sig("7z", "7-Zip archive", "7z", "application/x-7z-compressed", hex("377abcaf271c")),
  sig("gzip", "gzip data", "gz", "application/gzip", hex("1f8b08"), { check: (b, s) => short(b, s + 3) || (b[s + 3] & 0xe0) === 0, scan: true }),
  sig("bzip2", "bzip2 data", "bz2", "application/x-bzip2", { magic: hex("425a6830"), mask: hex("fffffff0") }, { check: (b, s) => short(b, s + 3) || (b[s + 3] >= 0x31 && b[s + 3] <= 0x39) }),
  sig("xz", "xz data", "xz", "application/x-xz", hex("fd377a585a00")),
  sig("zstd", "Zstandard data", "zst", "application/zstd", hex("28b52ffd")),
  sig("lz4", "LZ4 data", "lz4", "application/x-lz4", hex("04224d18")),
  sig("lzip", "lzip data", "lz", "application/x-lzip", text("LZIP")),
  sig("compress", "Unix compress data", "Z", "application/x-compress", hex("1f9d")),
  sig("tar", "TAR archive", "tar", "application/x-tar", parts([257, text("ustar")]), { repeats: true }),
  sig("cab", "Windows cabinet", "cab", "application/vnd.ms-cab-compressed", hex("4d53434600000000")),
  sig("ar", "ar archive", "a", "application/x-archive", text("!<arch>\n")),
  sig("deb", "Debian package", "deb", "application/vnd.debian.binary-package", text("!<arch>\ndebian-binary")),
  sig("rpm", "RPM package", "rpm", "application/x-rpm", hex("edabeedb")),
  sig("cpio", "cpio archive", "cpio", "application/x-cpio", text("07070"), { check: (b, s) => short(b, s + 5) || b[s + 5] === 0x31 || b[s + 5] === 0x32 || b[s + 5] === 0x37, scan: false }),
  sig("xar", "XAR archive (macOS package)", "pkg", "application/x-xar", hex("78617221001c")),
  sig("iso", "ISO 9660 disc image", "iso", "application/x-iso9660-image", parts([32769, text("CD001")]), { repeats: true }),
  sig("squashfs", "SquashFS image", "sqsh", "application/x-squashfs", text("hsqs")),

  // Documents
  sig("pdf", "PDF document", "pdf", "application/pdf", text("%PDF-")),
  sig("ole", "Microsoft Office 97-2003 or MSI file", "doc", "application/x-ole-storage", hex("d0cf11e0a1b11ae1")),
  sig("rtf", "Rich Text document", "rtf", "application/rtf", text("{\\rtf1"), { scan: false }),
  sig("postscript", "PostScript document", "ps", "application/postscript", text("%!PS")),
  sig("xml", "XML document", "xml", "application/xml", text("<?xml "), { scan: false }),
  sig("odt", "OpenDocument text", "odt", "application/vnd.oasis.opendocument.text", parts([0, ZIP], [30, text("mimetypeapplication/vnd.oasis.opendocument.text")])),
  sig("ods", "OpenDocument spreadsheet", "ods", "application/vnd.oasis.opendocument.spreadsheet", parts([0, ZIP], [30, text("mimetypeapplication/vnd.oasis.opendocument.spreadsheet")])),
  sig("odp", "OpenDocument presentation", "odp", "application/vnd.oasis.opendocument.presentation", parts([0, ZIP], [30, text("mimetypeapplication/vnd.oasis.opendocument.presentation")])),
  sig("epub", "EPUB book", "epub", "application/epub+zip", parts([0, ZIP], [30, text("mimetypeapplication/epub+zip")])),
  sig("docx", "Word document (DOCX)", "docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ZIP, { refines: "zip", check: ooxml("word/") }),
  sig("xlsx", "Excel workbook (XLSX)", "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ZIP, { refines: "zip", check: ooxml("xl/") }),
  sig("pptx", "PowerPoint presentation (PPTX)", "pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", ZIP, { refines: "zip", check: ooxml("ppt/") }),
  sig("vsdx", "Visio drawing (VSDX)", "vsdx", "application/vnd.ms-visio.drawing", ZIP, { refines: "zip", check: ooxml("visio/") }),
  sig("apk", "Android app (APK)", "apk", "application/vnd.android.package-archive", ZIP, { refines: "zip", check: zipHas((n) => n.includes("AndroidManifest.xml")) }),
  sig("ipa", "iOS app (IPA)", "ipa", "application/octet-stream", ZIP, { refines: "zip", check: zipHas((n) => n.some((name) => /^Payload\/[^/]+\.app\//.test(name))) }),
  sig("jar", "Java archive (JAR)", "jar", "application/java-archive", ZIP, { refines: "zip", check: zipHas((n) => n.includes("META-INF/MANIFEST.MF") && !n.includes("AndroidManifest.xml")) }),
  sig("chm", "Windows help file", "chm", "application/vnd.ms-htmlhelp", text("ITSF")),
  sig("mobi", "Mobipocket book", "mobi", "application/x-mobipocket-ebook", parts([60, text("BOOKMOBI")])),
  sig("lnk", "Windows shortcut", "lnk", "application/x-ms-shortcut", hex("4c0000000114020000000000c000000000000046")),
  sig("pst", "Outlook data file", "pst", "application/vnd.ms-outlook", text("!BDN")),

  // Executables and code
  sig("elf", "ELF executable", "elf", "application/x-elf", hex("7f454c46")),
  sig("pe", "Windows executable (PE)", "exe", "application/vnd.microsoft.portable-executable", text("MZ"), { check: isPe, scan: true }),
  sig("mz", "DOS executable", "exe", "application/x-msdownload", text("MZ"), { check: (b, s) => !isPe(b, s) }),
  sig("macho-32", "Mach-O binary (32-bit)", "", "application/x-mach-binary", hex("feedface")),
  sig("macho-64", "Mach-O binary (64-bit)", "", "application/x-mach-binary", hex("feedfacf")),
  sig("macho-32-le", "Mach-O binary (32-bit)", "", "application/x-mach-binary", hex("cefaedfe")),
  sig("macho-64-le", "Mach-O binary (64-bit)", "", "application/x-mach-binary", hex("cffaedfe")),
  // CA FE BA BE starts both a universal Mach-O and a Java class. The next word tells them apart.
  sig("macho-fat", "Mach-O universal binary", "", "application/x-mach-binary", hex("cafebabe"), { check: (b, s) => short(b, s + 4, 4) || (u32be(b, s + 4) > 0 && u32be(b, s + 4) < 45) }),
  sig("java-class", "Java class file", "class", "application/java-vm", hex("cafebabe"), { check: (b, s) => !short(b, s + 4, 4) && u16be(b, s + 6) >= 45 }),
  sig("wasm", "WebAssembly module", "wasm", "application/wasm", hex("0061736d01000000")),
  sig("dex", "Android Dalvik code", "dex", "application/vnd.android.dex", { magic: hex("6465780a30330000"), mask: hex("ffffffffffff00ff") }),
  sig("lua", "Lua bytecode", "luac", "application/x-lua-bytecode", hex("1b4c7561")),
  sig("crx", "Chrome extension", "crx", "application/x-chrome-extension", text("Cr24")),

  // Keys and certificates
  sig("pem", "PEM text", "pem", "application/x-pem-file", text("-----BEGIN ")),
  sig("pem-cert", "PEM certificate", "pem", "application/x-pem-file", text("-----BEGIN CERTIFICATE-----")),
  sig("pem-key", "PEM private key", "pem", "application/x-pem-file", text("-----BEGIN PRIVATE KEY-----")),
  sig("openssh-key", "OpenSSH private key", "", "application/x-pem-file", text("-----BEGIN OPENSSH PRIVATE KEY-----")),
  sig("pgp-armor", "PGP armored data", "asc", "application/pgp-keys", text("-----BEGIN PGP ")),
  sig("der", "DER certificate or key", "der", "application/pkix-cert", { magic: hex("308200003082"), mask: hex("ffff0000ffff") }),
  sig("kdbx", "KeePass database", "kdbx", "application/x-keepass2", hex("03d9a29a67fb4bb5")),
  sig("luks", "LUKS encrypted volume", "luks", "application/octet-stream", hex("4c554b53babe")),

  // Fonts
  sig("ttf", "TrueType font", "ttf", "font/ttf", hex("0001000000"), { check: isFontDirectory }),
  sig("otf", "OpenType font", "otf", "font/otf", text("OTTO")),
  sig("ttc", "TrueType font collection", "ttc", "font/collection", text("ttcf")),
  sig("woff", "WOFF font", "woff", "font/woff", text("wOFF")),
  sig("woff2", "WOFF2 font", "woff2", "font/woff2", text("wOF2")),

  // Databases and data
  sig("sqlite", "SQLite database", "sqlite", "application/vnd.sqlite3", text("SQLite format 3\0")),
  sig("mdb", "Access database", "mdb", "application/x-msaccess", parts([0, hex("00010000")], [4, text("Standard Jet DB")])),
  sig("accdb", "Access database", "accdb", "application/x-msaccess", parts([0, hex("00010000")], [4, text("Standard ACE DB")])),
  sig("pcap", "Packet capture (pcap)", "pcap", "application/vnd.tcpdump.pcap", hex("d4c3b2a1")),
  sig("pcap-be", "Packet capture (pcap)", "pcap", "application/vnd.tcpdump.pcap", hex("a1b2c3d4")),
  sig("pcap-ns", "Packet capture (pcap)", "pcap", "application/vnd.tcpdump.pcap", hex("4d3cb2a1")),
  sig("pcapng", "Packet capture (pcapng)", "pcapng", "application/x-pcapng", hex("0a0d0d0a"), { check: (b, s) => short(b, s + 8, 4) || has(b, s + 8, hex("4d3c2b1a")) || has(b, s + 8, hex("1a2b3c4d")) }),
  sig("parquet", "Parquet file", "parquet", "application/vnd.apache.parquet", text("PAR1")),
  sig("avro", "Avro file", "avro", "application/avro", hex("4f626a01")),
  sig("hdf5", "HDF5 file", "h5", "application/x-hdf5", hex("894844460d0a1a0a")),
  sig("arrow", "Arrow file", "arrow", "application/vnd.apache.arrow.file", text("ARROW1")),
  sig("git-pack", "Git pack file", "pack", "application/x-git", { magic: [...text("PACK"), 0, 0, 0, 2], mask: hex("fffffffffffffffe") }),
  sig("git-index", "Git index", "", "application/x-git", [...text("DIRC"), 0, 0, 0], { check: (b, s) => short(b, s + 7) || (b[s + 7] >= 2 && b[s + 7] <= 4) }),
  sig("torrent", "BitTorrent file", "torrent", "application/x-bittorrent", text("d8:announce")),
  sig("bplist", "Binary property list", "plist", "application/x-bplist", text("bplist00")),
  sig("ds-store", "macOS folder settings (.DS_Store)", "DS_Store", "application/octet-stream", hex("0000000142756431")),
  sig("regf", "Windows registry hive", "dat", "application/octet-stream", text("regf")),
  sig("evtx", "Windows event log", "evtx", "application/octet-stream", text("ElfFile\0")),
  sig("minidump", "Windows minidump", "dmp", "application/octet-stream", hex("4d444d5093a7")),

  // Disk images, 3D and other
  sig("vhd", "Virtual hard disk (VHD)", "vhd", "application/x-vhd", text("conectix")),
  sig("vmdk", "VMware disk (VMDK)", "vmdk", "application/x-vmdk", text("KDMV")),
  sig("qcow", "QEMU disk (QCOW)", "qcow2", "application/x-qemu-disk", hex("514649fb")),
  sig("blend", "Blender file", "blend", "application/x-blender", text("BLENDER")),
  sig("glb", "glTF binary model", "glb", "model/gltf-binary", [...text("glTF"), 2, 0, 0, 0]),
  sig("fbx", "FBX model", "fbx", "application/octet-stream", text("Kaydara FBX Binary  \0")),
  sig("nes", "NES ROM", "nes", "application/x-nes-rom", hex("4e45531a")),
].map(at);

const BY_ID = new Map(SIGNATURES.map((s) => [s.id, s]));

/** The signature with this id. Throws for an unknown id, so a typo fails at once. */
export function signatureById(id: string): FileSignature {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown file signature "${id}".`);
  return found;
}

/** Count of magic bytes that must match. A byte with a partial mask counts as one. */
export function significantBytes(signature: FileSignature): number {
  return signature.mask ? signature.mask.filter((m) => m !== 0).length : signature.magic.length;
}

/** True when the file that starts at `start` has this signature. */
export function matchSignature(bytes: Uint8Array, signature: FileSignature, start = 0): boolean {
  const { magic, mask, offset } = signature;
  const base = start + offset;
  if (start < 0 || base + magic.length > bytes.length) return false;
  for (let i = 0; i < magic.length; i++) {
    const m = mask ? mask[i] : 0xff;
    if ((bytes[base + i] & m) !== (magic[i] & m)) return false;
  }
  return !signature.check || signature.check(bytes, start);
}

/** True when the data starts with the signature that has this id. */
export const hasSignature = (bytes: Uint8Array, id: string) => matchSignature(bytes, signatureById(id));

const CHILDREN = new Map<string, FileSignature[]>();
for (const s of SIGNATURES) if (s.refines) CHILDREN.set(s.refines, [...(CHILDREN.get(s.refines) ?? []), s]);
const TOP_LEVEL = SIGNATURES.filter((s) => !s.refines);

/** The types of the file at `start`, the most specific first. */
function typesAt(bytes: Uint8Array, start: number, candidates: FileSignature[]): FileSignature[] {
  const found = candidates.filter((s) => matchSignature(bytes, s, start));
  found.sort((a, b) => significantBytes(b) - significantBytes(a));
  const refined = found.flatMap((parent) => (CHILDREN.get(parent.id) ?? []).filter((child) => matchSignature(bytes, child, start)));
  return [...refined, ...found];
}

/**
 * All types whose magic bytes match the start of the data, best match first.
 * DOCX, XLSX, PPTX, JAR, APK and IPA refine a plain ZIP by the names of the entries.
 */
export function detectFileType(bytes: Uint8Array): FileSignature[] {
  return typesAt(bytes, 0, TOP_LEVEL);
}

export interface EmbeddedHit {
  offset: number;
  signature: FileSignature;
}

/** Signatures to scan for, indexed by the first magic byte. */
let scanIndex: FileSignature[][] | null = null;
function getScanIndex(): FileSignature[][] {
  if (scanIndex) return scanIndex;
  scanIndex = Array.from({ length: 256 }, () => []);
  for (const s of TOP_LEVEL) {
    if (s.scan === false || (s.scan !== true && significantBytes(s) < 4)) continue;
    scanIndex[s.magic[0]].push(s);
  }
  return scanIndex;
}

const EOCD = [0x50, 0x4b, 5, 6];

/**
 * Finds files inside the data by their magic bytes, as binwalk does. Only signatures with
 * 4 or more magic bytes are used, to cut noise. The entries of one ZIP archive count as one hit,
 * and a header that a format repeats, such as an Ogg page, counts once.
 */
export function scanEmbedded(bytes: Uint8Array, options: { skipOffsetZero?: boolean; limit?: number } = {}): EmbeddedHit[] {
  const { skipOffsetZero = false, limit = 500 } = options;
  const index = getScanIndex();
  const hits: EmbeddedHit[] = [];
  let insideZip = false;
  const seen = new Set<string>();
  for (let p = 0; p < bytes.length && hits.length < limit; p++) {
    const list = index[bytes[p]];
    if (!list.length) continue;
    if (bytes[p] === 0x50 && has(bytes, p, EOCD)) insideZip = false;
    let best: FileSignature | null = null;
    let bestStart = -1;
    for (const s of list) {
      const start = p - s.offset;
      if (start < 0) continue;
      if (!matchSignature(bytes, s, start)) continue;
      if (!best || significantBytes(s) > significantBytes(best)) {
        best = s;
        bestStart = start;
      }
    }
    if (!best) continue;
    if (has(bytes, bestStart, ZIP)) {
      // Later local headers belong to the same archive until its end record.
      const wasInside = insideZip;
      insideZip = true;
      if (wasInside) continue;
    }
    if (best.repeats) {
      if (seen.has(best.id)) continue;
      seen.add(best.id);
    }
    if (skipOffsetZero && bestStart === 0) continue;
    const [top] = typesAt(bytes, bestStart, [best]);
    hits.push({ offset: bestStart, signature: top ?? best });
  }
  return hits.sort((a, b) => a.offset - b.offset);
}
