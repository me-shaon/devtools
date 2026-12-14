/**
 * Encrypt and decrypt with a raw key and IV, like `openssl enc -K <hex> -iv <hex>`.
 * - Web Crypto: AES-CBC (PKCS#7), AES-CTR (128-bit counter, like OpenSSL) and AES-GCM (12-byte IV, 16-byte tag).
 * - @noble/ciphers, loaded on first use: AES-ECB, AES-CBC without padding, ChaCha20,
 *   ChaCha20-Poly1305 and XChaCha20-Poly1305.
 * - legacy-ciphers.ts: DES, 3DES and RC4.
 * AEAD output is the ciphertext, then the 16-byte tag. A tag or padding failure throws WRONG_KEY
 * and never returns plaintext.
 */

import { base64ToBytes } from "@/utils/base64";
import {
  decryptBlocks,
  desCipher,
  encryptBlocks,
  pkcs7Pad,
  pkcs7Unpad,
  rc4,
  tripleDesCipher,
  type BlockCipher,
} from "@/utils/legacy-ciphers";

export type RawCipher =
  | "aes-cbc"
  | "aes-ctr"
  | "aes-gcm"
  | "aes-ecb"
  | "chacha20"
  | "chacha20-poly1305"
  | "xchacha20-poly1305"
  | "des-cbc"
  | "des-ecb"
  | "3des-cbc"
  | "3des-ecb"
  | "rc4";

export type Padding = "pkcs7" | "none";
export type KeyEncoding = "hex" | "utf8" | "base64";

export interface RawCipherInfo {
  id: RawCipher;
  label: string;
  /** Allowed key sizes in bytes. RC4 allows 1 to 256. */
  keyBytes: number[];
  /** IV or nonce size in bytes. Null when the cipher takes none. */
  ivBytes: number | null;
  /** What the IV field is called for this cipher. */
  ivName: "IV" | "nonce";
  /** Block size for ciphers that pad. */
  blockBytes?: number;
  insecure?: boolean;
  aead?: boolean;
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const AES_KEYS = [16, 24, 32];

export const RAW_CIPHERS: RawCipherInfo[] = [
  { id: "aes-cbc", label: "AES-CBC", keyBytes: AES_KEYS, ivBytes: 16, ivName: "IV", blockBytes: 16 },
  { id: "aes-ctr", label: "AES-CTR", keyBytes: AES_KEYS, ivBytes: 16, ivName: "IV" },
  { id: "aes-gcm", label: "AES-GCM", keyBytes: AES_KEYS, ivBytes: 12, ivName: "IV", aead: true },
  { id: "chacha20", label: "ChaCha20", keyBytes: [32], ivBytes: 16, ivName: "IV" },
  { id: "chacha20-poly1305", label: "ChaCha20-Poly1305", keyBytes: [32], ivBytes: 12, ivName: "nonce", aead: true },
  { id: "xchacha20-poly1305", label: "XChaCha20-Poly1305", keyBytes: [32], ivBytes: 24, ivName: "nonce", aead: true },
  { id: "aes-ecb", label: "AES-ECB", keyBytes: AES_KEYS, ivBytes: null, ivName: "IV", blockBytes: 16, insecure: true },
  { id: "des-cbc", label: "DES-CBC", keyBytes: [8], ivBytes: 8, ivName: "IV", blockBytes: 8, insecure: true },
  { id: "des-ecb", label: "DES-ECB", keyBytes: [8], ivBytes: null, ivName: "IV", blockBytes: 8, insecure: true },
  { id: "3des-cbc", label: "3DES-CBC", keyBytes: [16, 24], ivBytes: 8, ivName: "IV", blockBytes: 8, insecure: true },
  { id: "3des-ecb", label: "3DES-ECB", keyBytes: [16, 24], ivBytes: null, ivName: "IV", blockBytes: 8, insecure: true },
  { id: "rc4", label: "RC4", keyBytes: range(1, 256), ivBytes: null, ivName: "IV", insecure: true },
];

export const WRONG_KEY = "Wrong key or IV, or the data was changed.";
const TAG_BYTES = 16;

export const cipherInfo = (id: RawCipher): RawCipherInfo => RAW_CIPHERS.find((c) => c.id === id) ?? RAW_CIPHERS[0];

/** The name used in key errors: one name for every AES mode and every 3DES mode. */
const keyOwner = (info: RawCipherInfo) =>
  info.id.startsWith("aes-") ? "AES" : info.id.startsWith("3des-") ? "3DES" : info.id.startsWith("des-") ? "DES" : info.label;

const sizeList = (sizes: number[]) =>
  sizes.length === 1 ? String(sizes[0]) : `${sizes.slice(0, -1).join(", ")} or ${sizes[sizes.length - 1]}`;
const article = (sizes: number[]) => (sizes[0] === 8 ? "an" : "a");
const bytes = (count: number) => `${count} ${count === 1 ? "byte" : "bytes"}`;

/** Describe the key sizes, for example "16, 24 or 32 bytes". */
export function keySizeText(info: RawCipherInfo): string {
  const sizes = info.keyBytes;
  return sizes.length > 3 ? `1 to ${sizes[sizes.length - 1]} bytes` : `${sizeList(sizes)} bytes`;
}

export interface RawCipherInput {
  cipher: RawCipher;
  key: Uint8Array;
  iv?: Uint8Array;
  aad?: Uint8Array;
  padding?: Padding;
}

function check(input: RawCipherInput): RawCipherInfo {
  const info = cipherInfo(input.cipher);
  const { key, iv } = input;
  if (key.length === 0) throw new Error("Enter a key.");
  if (!info.keyBytes.includes(key.length)) {
    const sizes = info.keyBytes;
    const need =
      sizes.length > 3 ? `a key of ${keySizeText(info)}` : `${article(sizes)} ${sizeList(sizes)} byte key`;
    throw new Error(`${keyOwner(info)} needs ${need}. This key has ${bytes(key.length)}.`);
  }
  if (info.ivBytes !== null) {
    const name = info.ivName;
    const lead = `${info.label} needs a ${info.ivBytes} byte ${name}.`;
    if (!iv || iv.length === 0) throw new Error(`${lead} Enter ${name === "IV" ? "an IV" : "a nonce"}.`);
    if (iv.length !== info.ivBytes) throw new Error(`${lead} This ${name} has ${bytes(iv.length)}.`);
  }
  return info;
}

function checkWholeBlocks(data: Uint8Array, size: number, padded: boolean) {
  if (data.length % size === 0 && (data.length > 0 || !padded)) return;
  const lead = padded ? "The data" : "With no padding, the data";
  throw new Error(`${lead} must be a multiple of ${size} bytes. It has ${bytes(data.length)}.`);
}

const buffer = (data: Uint8Array) => data as BufferSource;

async function aesKey(raw: Uint8Array, name: string, usage: KeyUsage) {
  return crypto.subtle.importKey("raw", buffer(raw), { name }, false, [usage]);
}

function legacyBlock(input: RawCipherInput): BlockCipher {
  return input.cipher.startsWith("3des-") ? tripleDesCipher(input.key) : desCipher(input.key);
}

/** Split an OpenSSL ChaCha20 IV: a 4-byte little-endian counter, then the 12-byte nonce. */
function chachaParts(iv: Uint8Array): [Uint8Array, number] {
  const counter = (iv[0] | (iv[1] << 8) | (iv[2] << 16) | (iv[3] << 24)) >>> 0;
  return [iv.subarray(4), counter];
}

/** Encrypt bytes. AEAD ciphers return the ciphertext, then the tag. */
export async function rawEncrypt(input: RawCipherInput, plain: Uint8Array): Promise<Uint8Array> {
  const info = check(input);
  const { key, iv = new Uint8Array(0), aad } = input;
  const padded = info.blockBytes !== undefined && input.padding !== "none";
  if (info.blockBytes && !padded) checkWholeBlocks(plain, info.blockBytes, false);

  switch (input.cipher) {
    case "aes-cbc": {
      if (!padded) {
        const { cbc } = await import("@noble/ciphers/aes.js");
        return cbc(key, iv, { disablePadding: true }).encrypt(plain);
      }
      const cryptoKey = await aesKey(key, "AES-CBC", "encrypt");
      return new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: buffer(iv) }, cryptoKey, buffer(plain)));
    }
    case "aes-ctr": {
      const cryptoKey = await aesKey(key, "AES-CTR", "encrypt");
      return new Uint8Array(
        await crypto.subtle.encrypt({ name: "AES-CTR", counter: buffer(iv), length: 128 }, cryptoKey, buffer(plain)),
      );
    }
    case "aes-gcm": {
      const cryptoKey = await aesKey(key, "AES-GCM", "encrypt");
      const params: AesGcmParams = { name: "AES-GCM", iv: buffer(iv), ...(aad?.length ? { additionalData: buffer(aad) } : {}) };
      return new Uint8Array(await crypto.subtle.encrypt(params, cryptoKey, buffer(plain)));
    }
    case "aes-ecb": {
      const { ecb } = await import("@noble/ciphers/aes.js");
      return ecb(key, { disablePadding: !padded }).encrypt(plain);
    }
    case "chacha20": {
      const { chacha20 } = await import("@noble/ciphers/chacha.js");
      const [nonce, counter] = chachaParts(iv);
      return chacha20(key, nonce, plain, undefined, counter);
    }
    case "chacha20-poly1305": {
      const { chacha20poly1305 } = await import("@noble/ciphers/chacha.js");
      return chacha20poly1305(key, iv, aad?.length ? aad : undefined).encrypt(plain);
    }
    case "xchacha20-poly1305": {
      const { xchacha20poly1305 } = await import("@noble/ciphers/chacha.js");
      return xchacha20poly1305(key, iv, aad?.length ? aad : undefined).encrypt(plain);
    }
    case "rc4":
      return rc4(key, plain);
    default: {
      const block = legacyBlock(input);
      const data = padded ? pkcs7Pad(plain, block.blockSize) : plain;
      return encryptBlocks(block, data, info.ivBytes ? iv : undefined);
    }
  }
}

/** Decrypt bytes. Throws WRONG_KEY when the tag or the padding does not check out. */
export async function rawDecrypt(input: RawCipherInput, data: Uint8Array): Promise<Uint8Array> {
  const info = check(input);
  const { key, iv = new Uint8Array(0), aad } = input;
  const padded = info.blockBytes !== undefined && input.padding !== "none";
  if (info.blockBytes) checkWholeBlocks(data, info.blockBytes, padded);
  if (info.aead && data.length < TAG_BYTES) throw new Error(WRONG_KEY);

  try {
    switch (input.cipher) {
      case "aes-cbc": {
        if (!padded) {
          const { cbc } = await import("@noble/ciphers/aes.js");
          return cbc(key, iv, { disablePadding: true }).decrypt(data);
        }
        const cryptoKey = await aesKey(key, "AES-CBC", "decrypt");
        return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: buffer(iv) }, cryptoKey, buffer(data)));
      }
      case "aes-ctr": {
        const cryptoKey = await aesKey(key, "AES-CTR", "decrypt");
        return new Uint8Array(
          await crypto.subtle.decrypt({ name: "AES-CTR", counter: buffer(iv), length: 128 }, cryptoKey, buffer(data)),
        );
      }
      case "aes-gcm": {
        const cryptoKey = await aesKey(key, "AES-GCM", "decrypt");
        const params: AesGcmParams = { name: "AES-GCM", iv: buffer(iv), ...(aad?.length ? { additionalData: buffer(aad) } : {}) };
        return new Uint8Array(await crypto.subtle.decrypt(params, cryptoKey, buffer(data)));
      }
      case "aes-ecb": {
        const { ecb } = await import("@noble/ciphers/aes.js");
        return ecb(key, { disablePadding: !padded }).decrypt(data);
      }
      case "chacha20": {
        const { chacha20 } = await import("@noble/ciphers/chacha.js");
        const [nonce, counter] = chachaParts(iv);
        return chacha20(key, nonce, data, undefined, counter);
      }
      case "chacha20-poly1305": {
        const { chacha20poly1305 } = await import("@noble/ciphers/chacha.js");
        return chacha20poly1305(key, iv, aad?.length ? aad : undefined).decrypt(data);
      }
      case "xchacha20-poly1305": {
        const { xchacha20poly1305 } = await import("@noble/ciphers/chacha.js");
        return xchacha20poly1305(key, iv, aad?.length ? aad : undefined).decrypt(data);
      }
      case "rc4":
        return rc4(key, data);
      default: {
        const block = legacyBlock(input);
        const plain = decryptBlocks(block, data, info.ivBytes ? iv : undefined);
        return padded ? pkcs7Unpad(plain, block.blockSize) : plain;
      }
    }
  } catch {
    // Web Crypto, noble and pkcs7Unpad throw on a bad tag or bad padding. No plaintext leaves this function.
    throw new Error(WRONG_KEY);
  }
}

/** Read a key, IV or other byte field. `what` names the field in errors, for example "The key". */
export function parseKeyMaterial(text: string, encoding: KeyEncoding, what = "The value"): Uint8Array {
  if (encoding === "utf8") return new TextEncoder().encode(text);
  if (encoding === "base64") {
    const clean = text.replace(/\s+/g, "");
    if (!clean) return new Uint8Array(0);
    try {
      return base64ToBytes(clean);
    } catch {
      throw new Error(`${what} is not valid Base64.`);
    }
  }
  const clean = text.replace(/[\s:]+/g, "").replace(/^0x/i, "");
  if (!/^[0-9a-f]*$/i.test(clean)) throw new Error(`${what} is not valid hex. Use 0-9 and a-f.`);
  if (clean.length % 2) throw new Error(`${what} has an odd number of hex digits.`);
  return Uint8Array.from(clean.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

export const toHex = (data: Uint8Array) => Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
