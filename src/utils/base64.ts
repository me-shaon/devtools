/**
 * Base64 utility functions for text, bytes, and data URIs
 */
import { detectFileType, significantBytes } from './file-signatures';

export interface EncodeOptions {
  /** Use the URL-safe alphabet (- and _) and drop the padding. */
  urlSafe?: boolean;
}

export interface ParsedDataUri {
  mimeType: string;
  base64: string;
}

/**
 * Validates if a string is valid standard Base64 format
 */
export function isValidBase64(str: string): boolean {
  if (!str || str.trim() === '') {
    return false;
  }

  const base64Regex = /^[A-Za-z0-9+/]*={0,2}$/;

  if (str.length % 4 !== 0) {
    return false;
  }

  return base64Regex.test(str);
}

/**
 * Convert standard Base64 to URL-safe Base64 (no padding)
 */
export function toUrlSafe(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Convert standard or URL-safe Base64 (padded or not) to standard padded Base64.
 * @throws Error if the input has characters outside both alphabets
 */
export function normalizeBase64(input: string): string {
  const cleaned = input.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(cleaned)) {
    throw new Error('Invalid Base64 format');
  }
  const unpadded = cleaned.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (unpadded.length % 4 === 1) {
    throw new Error('Invalid Base64 format');
  }
  return unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
}

/**
 * Encode bytes to Base64
 */
export function bytesToBase64(bytes: Uint8Array, options: EncodeOptions = {}): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const encoded = btoa(binary);
  return options.urlSafe ? toUrlSafe(encoded) : encoded;
}

/**
 * Decode standard or URL-safe Base64 to bytes
 * @throws Error if the input is empty or invalid
 */
export function base64ToBytes(base64: string): Uint8Array {
  if (!base64 || base64.trim() === '') {
    throw new Error('Please enter Base64 to decode.');
  }
  const normalized = normalizeBase64(base64.trim());
  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new Error('Invalid Base64 format');
  }
}

/**
 * Encodes text to Base64 (UTF-8)
 * @throws Error if input is empty or whitespace only
 */
export function encodeText(text: string, options: EncodeOptions = {}): string {
  if (!text || text.trim() === '') {
    throw new Error('Please enter text to encode.');
  }
  return bytesToBase64(new TextEncoder().encode(text), options);
}

/**
 * Decodes standard or URL-safe Base64 to text (UTF-8)
 * @throws Error if input is empty, invalid Base64, or not valid UTF-8
 */
export function decodeText(base64: string): string {
  const bytes = base64ToBytes(base64);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Decoded data is not valid UTF-8 text. Use the file option to save it.');
  }
}

/**
 * Build a data URI from bytes
 */
export function bytesToDataUri(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType || 'application/octet-stream'};base64,${bytesToBase64(bytes)}`;
}

/**
 * Parse a Base64 data URI. Returns null when the input is not a Base64 data URI.
 */
export function parseDataUri(input: string): ParsedDataUri | null {
  const match = /^\s*data:([^;,]*)((?:;[^;,]+)*);base64,([\s\S]*)$/i.exec(input);
  if (!match) {
    return null;
  }
  return { mimeType: match[1] || 'application/octet-stream', base64: match[3].trim() };
}

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'application/pdf': 'pdf',
  'application/json': 'json',
  'application/zip': 'zip',
  'text/plain': 'txt',
  'text/html': 'html',
  'text/css': 'css',
  'text/csv': 'csv',
};

/**
 * Pick a file extension for a MIME type
 */
export function extensionForMime(mimeType: string): string {
  return EXTENSIONS[mimeType.toLowerCase()] ?? 'bin';
}

/** True when the first bytes hold a control character or are not valid UTF-8, so the data is not plain text. */
function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 512);
  if (head.some((b) => b < 0x09 || (b > 0x0d && b < 0x20))) return true;
  try {
    // Stream mode accepts a character that is cut off at the end of the sample.
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: head.length < bytes.length });
    return false;
  } catch {
    return true;
  }
}

/**
 * Detect the file type from magic bytes. Returns the MIME type and the usual extension, or null when unknown.
 * A signature of one or two bytes, such as "BM" or "MZ", counts only when the data is not plain text.
 */
export function sniffFileType(bytes: Uint8Array): { mime: string; ext: string } | null {
  const binary = looksBinary(bytes);
  const found = detectFileType(bytes).find((signature) => significantBytes(signature) >= 3 || binary);
  return found ? { mime: found.mime, ext: found.ext } : null;
}

/**
 * Detect common file types from magic bytes. Returns null when unknown.
 */
export function sniffMimeType(bytes: Uint8Array): string | null {
  return sniffFileType(bytes)?.mime ?? null;
}

export interface BasicAuth {
  /** Base64 of "user:password" in UTF-8. */
  token: string;
  /** The full HTTP header line. */
  header: string;
  /** The curl option, quoted for a POSIX shell. */
  curl: string;
}

export interface BasicAuthCredentials {
  user: string;
  password: string;
}

// The shape lives in a tiny module so the paste detector in the main chunk does not pull in this file.
export { BASIC_AUTH_HEADER, isBasicAuthHeader } from './basic-auth-header';

/** Quote a value for a POSIX shell: single quotes, with each ' written as '\''. */
const shellQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

/**
 * Build an HTTP Basic auth header (RFC 7617, UTF-8).
 * @throws Error if the user name contains a colon
 */
export function buildBasicAuth(user: string, password: string): BasicAuth {
  if (user.includes(':')) {
    throw new Error('The user name cannot contain a colon (RFC 7617).');
  }
  const token = bytesToBase64(new TextEncoder().encode(`${user}:${password}`));
  return { token, header: `Authorization: Basic ${token}`, curl: `-u ${shellQuote(`${user}:${password}`)}` };
}

/**
 * Read the user name and password from "Authorization: Basic x", "Basic x", or a bare token.
 * The value splits at the first colon, so the password may contain colons.
 * @throws Error if the input is empty, uses another scheme, or does not decode to "user:password"
 */
export function parseBasicAuth(text: string): BasicAuthCredentials {
  const value = text.trim().replace(/^authorization\s*:\s*/i, '');
  if (!value) {
    throw new Error('Paste a Basic auth header or token.');
  }
  const scheme = /^([A-Za-z][\w-]*)\s+(\S+)$/.exec(value);
  if (scheme && scheme[1].toLowerCase() !== 'basic') {
    throw new Error(`The header uses the ${scheme[1]} scheme, not Basic.`);
  }
  const bytes = base64ToBytes(scheme ? scheme[2] : value);
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('The decoded value is not UTF-8 text.');
  }
  const colon = decoded.indexOf(':');
  if (colon < 0) {
    throw new Error('The decoded value has no colon.');
  }
  return { user: decoded.slice(0, colon), password: decoded.slice(colon + 1) };
}
