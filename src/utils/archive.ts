/**
 * Lists ZIP and TAR archives. ZIP uses fflate. TAR is read here: 512-byte headers in the ustar
 * layout, with GNU long names and pax paths.
 */
import { unzipSync } from "fflate";
import type { ArchiveEntry } from "@/utils/compression";

const BLOCK = 512;

const text = (bytes: Uint8Array) => {
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end));
};

/** A numeric header field: octal text, or a big-endian number when the first byte has its top bit set. */
const number = (field: Uint8Array) => {
  if (field[0] & 0x80) {
    let value = field[0] & 0x7f;
    for (let i = 1; i < field.length; i++) value = value * 256 + field[i];
    return value;
  }
  const digits = text(field).trim();
  return digits ? parseInt(digits, 8) : 0;
};

const checksumMatches = (header: Uint8Array) => {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i];
  return sum === number(header.subarray(148, 156));
};

/**
 * The path from pax records, which have the form "<length> <key>=<value>\n".
 * The length counts UTF-8 bytes, so the records are split on the bytes and each value is decoded alone.
 */
const paxPath = (data: Uint8Array) => {
  const decoder = new TextDecoder();
  let at = 0;
  let path: string | null = null;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    if (space === -1) break;
    const length = parseInt(decoder.decode(data.subarray(at, space)), 10);
    if (!(length > 0) || at + length > data.length) break;
    // The record ends with a new line, which is not part of the value.
    const record = data.subarray(space + 1, at + length - 1);
    const eq = record.indexOf(0x3d);
    if (eq !== -1 && decoder.decode(record.subarray(0, eq)) === "path") path = decoder.decode(record.subarray(eq + 1));
    at += length;
  }
  return path;
};

/**
 * Reads the files and folders in a TAR archive. Links and other special entries are left out.
 * @throws Error when a header is damaged or the archive is cut short
 */
export function readTar(bytes: Uint8Array): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  let longName: string | null = null;
  let offset = 0;
  while (offset < bytes.length) {
    if (offset + BLOCK > bytes.length) throw new Error("The TAR archive is cut short.");
    const header = bytes.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break;
    if (!checksumMatches(header)) throw new Error("The TAR archive has a damaged header.");
    const size = number(header.subarray(124, 136));
    const type = String.fromCharCode(header[156]);
    const start = offset + BLOCK;
    if (start + size > bytes.length) throw new Error("The TAR archive is cut short.");
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
    const data = bytes.subarray(start, start + size);

    if (type === "L") {
      longName = text(data);
      continue;
    }
    if (type === "x") {
      longName = paxPath(data) ?? longName;
      continue;
    }
    if (type === "g") continue;

    const isDir = type === "5";
    const isFile = type === "0" || type === "\0" || type === "7";
    const prefix = text(header.subarray(257, 262)) === "ustar" ? text(header.subarray(345, 500)) : "";
    const name = text(header.subarray(0, 100));
    const path = longName ?? (prefix ? `${prefix}/${name}` : name);
    longName = null;
    if (!isDir && !isFile) continue;
    const mtime = number(header.subarray(136, 148));
    entries.push({
      path,
      size: isDir ? 0 : size,
      isDir,
      modified: mtime ? new Date(mtime * 1000) : undefined,
      data: () => data.slice(),
    });
  }
  return entries;
}

/**
 * Reads the list of files in a ZIP archive. Each entry decompresses only when its data is asked for.
 * @throws Error when the archive is damaged
 */
export function readZip(bytes: Uint8Array, maxBytes: number): ArchiveEntry[] {
  const files: { name: string; originalSize: number }[] = [];
  try {
    unzipSync(bytes, {
      filter: (file) => {
        files.push({ name: file.name, originalSize: file.originalSize });
        return false;
      },
    });
  } catch {
    throw new Error("The ZIP archive is damaged or cut short.");
  }
  return files.map(({ name, originalSize }) => ({
    path: name,
    size: originalSize,
    isDir: name.endsWith("/"),
    data: () => {
      if (originalSize > maxBytes) throw new Error("This file is too large to extract here.");
      let found: Uint8Array | undefined;
      try {
        found = unzipSync(bytes, { filter: (file) => file.name === name })[name];
      } catch (err) {
        // fflate names the problem, for example an unknown compression method or encryption.
        throw new Error(`Could not extract ${name}: ${(err as Error).message}.`);
      }
      return found ?? new Uint8Array(0);
    },
  }));
}
