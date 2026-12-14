/**
 * DES, 3DES (EDE) and RC4, written from the specs. These ciphers are broken or weak.
 * They are here only to read and make data for old systems.
 * - DES: FIPS 46-3. 3DES: NIST SP 800-67 (EDE with a 16 or 24 byte key).
 * - RC4: the key schedule and generator as tested by RFC 6229.
 * Constant-time behaviour is not a goal: this runs offline on the user's own data.
 */

export interface BlockCipher {
  blockSize: number;
  encrypt(block: Uint8Array): Uint8Array;
  decrypt(block: Uint8Array): Uint8Array;
}

// Tables from FIPS 46-3. Bit 1 is the most significant bit of the first byte.
const IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3, 61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
];
const FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31, 38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27, 34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
];
const E = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17, 16, 17, 18, 19, 20, 21, 20, 21, 22, 23,
  24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
];
const P = [16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25];
const PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36, 63, 55, 47, 39,
  31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4,
];
const PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2, 41, 52, 31, 37, 47, 55, 30, 40, 51,
  45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
];
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const SBOX = [
  [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
    4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
  [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5,
    0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
  [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
    13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
  [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
    10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
  [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
    4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
  [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
    9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
  [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
    1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
  [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
    7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11],
];

const toBits = (bytes: Uint8Array): Uint8Array => {
  const bits = new Uint8Array(bytes.length * 8);
  for (let i = 0; i < bits.length; i++) bits[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
  return bits;
};

const fromBits = (bits: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(bits.length / 8);
  for (let i = 0; i < bits.length; i++) bytes[i >> 3] |= bits[i] << (7 - (i & 7));
  return bytes;
};

const permute = (bits: Uint8Array, table: number[]): Uint8Array => Uint8Array.from(table, (position) => bits[position - 1]);

function subkeys(key: Uint8Array): Uint8Array[] {
  const cd = permute(toBits(key), PC1);
  let c = Array.from(cd.subarray(0, 28));
  let d = Array.from(cd.subarray(28));
  return SHIFTS.map((shift) => {
    c = [...c.slice(shift), ...c.slice(0, shift)];
    d = [...d.slice(shift), ...d.slice(0, shift)];
    return permute(Uint8Array.from([...c, ...d]), PC2);
  });
}

function feistel(right: Uint8Array, subkey: Uint8Array): Uint8Array {
  const expanded = permute(right, E);
  const out = new Uint8Array(32);
  for (let box = 0; box < 8; box++) {
    const b = (i: number) => expanded[box * 6 + i] ^ subkey[box * 6 + i];
    const row = (b(0) << 1) | b(5);
    const column = (b(1) << 3) | (b(2) << 2) | (b(3) << 1) | b(4);
    const value = SBOX[box][row * 16 + column];
    for (let i = 0; i < 4; i++) out[box * 4 + i] = (value >> (3 - i)) & 1;
  }
  return permute(out, P);
}

function desBlock(block: Uint8Array, keys: Uint8Array[]): Uint8Array {
  const bits = permute(toBits(block), IP);
  let left = bits.slice(0, 32);
  let right = bits.slice(32);
  for (const subkey of keys) {
    const f = feistel(right, subkey);
    const next = left.map((bit, i) => bit ^ f[i]);
    left = right;
    right = next;
  }
  // The last round does not swap, so the halves join as R16 L16.
  const joined = new Uint8Array(64);
  joined.set(right);
  joined.set(left, 32);
  return fromBits(permute(joined, FP));
}

/** DES with an 8-byte key. Parity bits are ignored, as in FIPS 46-3. */
export function desCipher(key: Uint8Array): BlockCipher {
  if (key.length !== 8) throw new Error("DES needs an 8 byte key.");
  const forward = subkeys(key);
  const backward = [...forward].reverse();
  return {
    blockSize: 8,
    encrypt: (block) => desBlock(block, forward),
    decrypt: (block) => desBlock(block, backward),
  };
}

/** 3DES EDE. A 16-byte key is K1 K2 (K3 = K1). A 24-byte key is K1 K2 K3. */
export function tripleDesCipher(key: Uint8Array): BlockCipher {
  if (key.length !== 16 && key.length !== 24) throw new Error("3DES needs a 16 or 24 byte key.");
  const k1 = desCipher(key.subarray(0, 8));
  const k2 = desCipher(key.subarray(8, 16));
  const k3 = key.length === 24 ? desCipher(key.subarray(16, 24)) : k1;
  return {
    blockSize: 8,
    encrypt: (block) => k3.encrypt(k2.decrypt(k1.encrypt(block))),
    decrypt: (block) => k1.decrypt(k2.encrypt(k3.decrypt(block))),
  };
}

/** RC4: XOR the data with the key stream. The same call encrypts and decrypts. */
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  if (key.length < 1 || key.length > 256) throw new Error("RC4 needs a key of 1 to 256 bytes.");
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

export const PADDING_ERROR = "Bad padding.";

/** ECB or CBC over whole blocks. Pass an IV for CBC. The caller pads and checks the length. */
export function encryptBlocks(cipher: BlockCipher, data: Uint8Array, iv?: Uint8Array): Uint8Array {
  const size = cipher.blockSize;
  const out = new Uint8Array(data.length);
  let previous = iv;
  for (let offset = 0; offset < data.length; offset += size) {
    const block = data.slice(offset, offset + size);
    if (previous) for (let i = 0; i < size; i++) block[i] ^= previous[i];
    const encrypted = cipher.encrypt(block);
    out.set(encrypted, offset);
    if (iv) previous = encrypted;
  }
  return out;
}

export function decryptBlocks(cipher: BlockCipher, data: Uint8Array, iv?: Uint8Array): Uint8Array {
  const size = cipher.blockSize;
  const out = new Uint8Array(data.length);
  let previous = iv;
  for (let offset = 0; offset < data.length; offset += size) {
    const block = data.subarray(offset, offset + size);
    const plain = cipher.decrypt(block);
    if (previous) for (let i = 0; i < size; i++) plain[i] ^= previous[i];
    out.set(plain, offset);
    if (iv) previous = block;
  }
  return out;
}

export function pkcs7Pad(data: Uint8Array, size: number): Uint8Array {
  const count = size - (data.length % size);
  const out = new Uint8Array(data.length + count);
  out.set(data);
  out.fill(count, data.length);
  return out;
}

/** Remove PKCS#7 padding. Throws PADDING_ERROR when the padding is not valid. */
export function pkcs7Unpad(data: Uint8Array, size: number): Uint8Array {
  const count = data[data.length - 1];
  if (!count || count > size || count > data.length) throw new Error(PADDING_ERROR);
  for (let i = data.length - count; i < data.length; i++) if (data[i] !== count) throw new Error(PADDING_ERROR);
  return data.slice(0, data.length - count);
}
