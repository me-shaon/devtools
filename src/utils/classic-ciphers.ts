// Classic ciphers: ROT13, ROT47, Caesar, Vigenère, Atbash, Affine, rail fence
// and repeating-key XOR, with brute force ranked by how much the result looks
// like English. Pure functions. The only import is the tiny entropy module.

import { englishChiSquare } from "@/utils/entropy";

export type CipherDirection = "encrypt" | "decrypt";

export interface BruteResult {
  key: string;
  output: string;
  /** How much the output looks like English, from 0 to 100. Higher is better. */
  score: number;
}

const mod = (n: number, m: number) => ((n % m) + m) % m;

/** Map each A to Z letter through `shift(index)`, where index is 0 to 25. Case is kept. */
function mapLetters(text: string, shift: (letter: number) => number): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const base = code >= 65 && code <= 90 ? 65 : code >= 97 && code <= 122 ? 97 : 0;
    out += base ? String.fromCharCode(base + mod(shift(code - base), 26)) : text[i];
  }
  return out;
}

/** Shift each A to Z letter by `shift` places. Other characters stay. Any whole number works. */
export function caesar(text: string, shift: number): string {
  const s = mod(Math.trunc(shift), 26);
  return s === 0 ? text : mapLetters(text, (x) => x + s);
}

export const rot13 = (text: string): string => caesar(text, 13);

/** Rotate the 94 printable ASCII characters from ! to ~ by 47 places. */
export function rot47(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out += code >= 33 && code <= 126 ? String.fromCharCode(33 + ((code - 33 + 47) % 94)) : text[i];
  }
  return out;
}

/** Map A to Z and a to z to Z to A. */
export const atbash = (text: string): string => mapLetters(text, (x) => 25 - x);

/**
 * Vigenère with an A to Z key. Characters in the key that are not letters are
 * ignored. Characters in the text that are not letters stay and do not use up a key letter.
 */
export function vigenere(text: string, key: string, direction: CipherDirection): string {
  const shifts = Array.from(key.toUpperCase().replace(/[^A-Z]/g, ""), (c) => c.charCodeAt(0) - 65);
  if (shifts.length === 0) throw new Error("The key needs at least one letter from A to Z.");
  const sign = direction === "encrypt" ? 1 : -1;
  let k = 0;
  return mapLetters(text, (x) => x + sign * shifts[k++ % shifts.length]);
}

/** The values of a that have an inverse mod 26. */
export const AFFINE_A_VALUES = [1, 3, 5, 7, 9, 11, 15, 17, 19, 21, 23, 25] as const;

function modInverse26(a: number): number {
  for (let x = 1; x < 26; x++) if (mod(a * x, 26) === 1) return x;
  throw new Error(`The value of a must be coprime with 26. Use ${AFFINE_A_VALUES.join(", ")}.`);
}

/** Affine: encrypt maps letter x to (a·x + b) mod 26. Throws when a has no inverse mod 26. */
export function affine(text: string, a: number, b: number, direction: CipherDirection): string {
  if (!Number.isInteger(a) || !Number.isInteger(b)) throw new Error("a and b must be whole numbers.");
  const inverse = modInverse26(mod(a, 26));
  return direction === "encrypt" ? mapLetters(text, (x) => a * x + b) : mapLetters(text, (x) => inverse * (x - b));
}

/** The rail for each position of a zigzag over `rails` rails, starting `offset` steps into the zigzag. */
function railIndexes(length: number, rails: number, offset: number): number[] {
  const cycle = 2 * (rails - 1);
  const rows = new Array<number>(length);
  for (let i = 0; i < length; i++) {
    const p = mod(i + offset, cycle);
    rows[i] = p < rails ? p : cycle - p;
  }
  return rows;
}

/** Rail fence (zigzag) transposition. Works on Unicode code points. */
export function railFence(text: string, rails: number, direction: CipherDirection, offset = 0): string {
  if (!Number.isInteger(rails) || rails < 2) throw new Error("Use 2 or more rails.");
  if (!Number.isInteger(offset) || offset < 0) throw new Error("The offset must be 0 or more.");
  const chars = Array.from(text);
  const rows = railIndexes(chars.length, rails, offset);
  // Positions sorted by rail, then by position: the order the ciphertext is read in.
  const order = rows.map((_, i) => i).sort((x, y) => rows[x] - rows[y] || x - y);
  if (direction === "encrypt") return order.map((i) => chars[i]).join("");
  const out = new Array<string>(chars.length);
  order.forEach((position, i) => (out[position] = chars[i]));
  return out.join("");
}

/** XOR each byte with the key, repeating the key as needed. */
export function xorBytes(data: Uint8Array, key: Uint8Array): Uint8Array {
  if (key.length === 0) throw new Error("The key is empty.");
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ key[i % key.length];
  return out;
}

/**
 * How much `text` looks like English, from 0 to 100. Combines the share of
 * letters and spaces with the chi-square distance from English letter frequencies.
 */
export function englishScore(text: string): number {
  if (!text) return 0;
  let letters = 0;
  let plain = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const lower = code | 0x20;
    if (lower >= 97 && lower <= 122) letters++;
    if ((lower >= 97 && lower <= 122) || code === 32) plain += 1;
    else if ((code >= 33 && code <= 126) || code === 9 || code === 10 || code === 13) plain += 0.5;
  }
  if (letters === 0) return 0;
  const chiPerLetter = englishChiSquare(text) / letters;
  return (100 * (plain / text.length)) / (1 + 2 * chiPerLetter);
}

const byScore = (a: BruteResult, b: BruteResult) => b.score - a.score;

/** Try shifts 1 to 25. The key is the shift that encrypted the text, so the output is the text shifted back. */
export function bruteCaesar(text: string): BruteResult[] {
  const results: BruteResult[] = [];
  for (let shift = 1; shift < 26; shift++) {
    const output = caesar(text, -shift);
    results.push({ key: String(shift), output, score: englishScore(output) });
  }
  return results.sort(byScore);
}

/** Try every valid a with b from 0 to 25, except a=1 b=0. Keys read "a=5 b=8". */
export function bruteAffine(text: string): BruteResult[] {
  const results: BruteResult[] = [];
  for (const a of AFFINE_A_VALUES) {
    for (let b = 0; b < 26; b++) {
      if (a === 1 && b === 0) continue;
      const output = affine(text, a, b, "decrypt");
      results.push({ key: `a=${a} b=${b}`, output, score: englishScore(output) });
    }
  }
  return results.sort(byScore);
}

const latin1 = (bytes: Uint8Array) => {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
};

/**
 * Try the single-byte keys 01 to ff. Keys are two hex digits. The output reads
 * each byte as one character (Latin-1). A crib keeps only outputs that contain
 * it, ignoring case.
 */
export function bruteXorSingleByte(data: Uint8Array, options: { crib?: string } = {}): BruteResult[] {
  const crib = options.crib?.toLowerCase();
  const results: BruteResult[] = [];
  for (let key = 1; key < 256; key++) {
    const output = latin1(xorBytes(data, Uint8Array.of(key)));
    if (crib && !output.toLowerCase().includes(crib)) continue;
    results.push({ key: key.toString(16).padStart(2, "0"), output, score: englishScore(output) });
  }
  return results.sort(byScore);
}
