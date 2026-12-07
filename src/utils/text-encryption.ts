/**
 * Password-based text encryption with Web Crypto. Two formats:
 * - "aes-gcm": Base64 of "DTE1" | salt (16) | IV (12) | AES-256-GCM ciphertext and tag.
 *   The key comes from PBKDF2-SHA256 with 600,000 iterations.
 * - "openssl-cbc": the output of `openssl enc -aes-256-cbc -pbkdf2 -md sha256 -a`.
 *   Base64 of "Salted__" | salt (8) | AES-256-CBC ciphertext. Key and IV come from 48 bytes of PBKDF2-SHA256.
 */

import { base64ToBytes, bytesToBase64 } from "@/utils/base64";

export type CipherFormat = "aes-gcm" | "openssl-cbc";

export interface CipherOptions {
  format: CipherFormat;
  /** PBKDF2 iterations. Defaults: 600,000 for AES-GCM, 10,000 for OpenSSL (its own default). */
  iterations?: number;
}

export const GCM_ITERATIONS = 600_000;
export const OPENSSL_ITERATIONS = 10_000;
export const MAX_ITERATIONS = 10_000_000;

const GCM_MAGIC = new TextEncoder().encode("DTE1");
const OPENSSL_MAGIC = new TextEncoder().encode("Salted__");
const GCM_SALT = 16;
const GCM_IV = 12;
const GCM_TAG = 16;
const OPENSSL_SALT = 8;

export const WRONG_PASSWORD = "Wrong password, or the encrypted text was changed.";

const startsWith = (bytes: Uint8Array, prefix: Uint8Array) =>
  bytes.length >= prefix.length && prefix.every((byte, i) => bytes[i] === byte);

function checkInputs(password: string, options: CipherOptions): number {
  if (!password) throw new Error("Enter a password.");
  const iterations = options.iterations ?? (options.format === "aes-gcm" ? GCM_ITERATIONS : OPENSSL_ITERATIONS);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) {
    throw new Error("Iterations must be a whole number from 1 to 10,000,000.");
  }
  return iterations;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number, bits: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    base,
    bits,
  );
  return new Uint8Array(derived);
}

const importAes = (raw: Uint8Array, name: "AES-GCM" | "AES-CBC", usage: KeyUsage) =>
  crypto.subtle.importKey("raw", raw as BufferSource, { name }, false, [usage]);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function decodeBase64(encoded: string): Uint8Array {
  try {
    return base64ToBytes(encoded);
  } catch {
    throw new Error("The encrypted text is not valid Base64.");
  }
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // A wrong CBC password can pass the padding check by chance and give random bytes.
    throw new Error(WRONG_PASSWORD);
  }
}

/** Encrypt UTF-8 text with a password. Returns Base64. */
export async function encryptText(plain: string, password: string, options: CipherOptions): Promise<string> {
  const iterations = checkInputs(password, options);
  const data = new TextEncoder().encode(plain);
  if (options.format === "aes-gcm") {
    const salt = crypto.getRandomValues(new Uint8Array(GCM_SALT));
    const iv = crypto.getRandomValues(new Uint8Array(GCM_IV));
    const key = await importAes(await pbkdf2(password, salt, iterations, 256), "AES-GCM", "encrypt");
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data));
    return bytesToBase64(concat(GCM_MAGIC, salt, iv, cipher));
  }
  const salt = crypto.getRandomValues(new Uint8Array(OPENSSL_SALT));
  const derived = await pbkdf2(password, salt, iterations, 384);
  const key = await importAes(derived.subarray(0, 32), "AES-CBC", "encrypt");
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-CBC", iv: derived.slice(32, 48) }, key, data),
  );
  return bytesToBase64(concat(OPENSSL_MAGIC, salt, cipher));
}

/** Decrypt Base64 made by `encryptText` (or by `openssl enc` for the OpenSSL format). */
export async function decryptText(encoded: string, password: string, options: CipherOptions): Promise<string> {
  const iterations = checkInputs(password, options);
  if (!encoded.trim()) throw new Error("Enter the encrypted text.");
  const bytes = decodeBase64(encoded);
  if (options.format === "aes-gcm") {
    if (!startsWith(bytes, GCM_MAGIC)) throw new Error("This text was not made by this tool. Try the OpenSSL format.");
    const header = GCM_MAGIC.length + GCM_SALT + GCM_IV;
    if (bytes.length < header + GCM_TAG) throw new Error(WRONG_PASSWORD);
    const salt = bytes.subarray(GCM_MAGIC.length, GCM_MAGIC.length + GCM_SALT);
    const iv = bytes.slice(GCM_MAGIC.length + GCM_SALT, header);
    const key = await importAes(await pbkdf2(password, salt, iterations, 256), "AES-GCM", "decrypt");
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, bytes.subarray(header) as BufferSource);
    } catch {
      throw new Error(WRONG_PASSWORD);
    }
    return decodeUtf8(new Uint8Array(plain));
  }
  if (!startsWith(bytes, OPENSSL_MAGIC)) {
    throw new Error("This text has no OpenSSL Salted__ header. Try the AES-256-GCM format.");
  }
  const header = OPENSSL_MAGIC.length + OPENSSL_SALT;
  const cipher = bytes.subarray(header);
  if (cipher.length === 0 || cipher.length % 16 !== 0) throw new Error(WRONG_PASSWORD);
  const derived = await pbkdf2(password, bytes.subarray(OPENSSL_MAGIC.length, header), iterations, 384);
  const key = await importAes(derived.subarray(0, 32), "AES-CBC", "decrypt");
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: derived.slice(32, 48) }, key, cipher as BufferSource);
  } catch {
    throw new Error(WRONG_PASSWORD);
  }
  return decodeUtf8(new Uint8Array(plain));
}

/** Guess the format from the header. Returns null for text that has neither header. */
export function detectFormat(encoded: string): CipherFormat | null {
  const text = encoded.trim();
  if (!text) return null;
  if (text.startsWith("U2FsdGVkX1")) return "openssl-cbc";
  try {
    return startsWith(base64ToBytes(text.slice(0, 8)), GCM_MAGIC) ? "aes-gcm" : null;
  } catch {
    return null;
  }
}
