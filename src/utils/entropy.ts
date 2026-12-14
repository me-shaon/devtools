// Entropy and frequency analysis. Pure functions with no imports, shared by
// String Inspector, File Inspector, and Recipe Magic.

/** Count of each byte value. The result always has 256 entries. */
export function byteHistogram(bytes: Uint8Array): Uint32Array {
  const counts = new Uint32Array(256);
  for (let i = 0; i < bytes.length; i++) counts[bytes[i]]++;
  return counts;
}

function entropyOfCounts(counts: ArrayLike<number>, total: number): number {
  if (total === 0) return 0;
  let bits = 0;
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i];
    if (count === 0) continue;
    const p = count / total;
    bits -= p * Math.log2(p);
  }
  // Clamp float noise so a constant input reads 0 and a uniform one reads 8.
  return Math.min(8, Math.max(0, bits));
}

/** Shannon entropy in bits per byte, from 0 (one repeated byte) to 8 (all byte values equally often). */
export function shannonEntropy(bytes: Uint8Array): number {
  return entropyOfCounts(byteHistogram(bytes), bytes.length);
}

/** Entropy of each block of `blockSize` bytes. The last block can be shorter. */
export function entropyBlocks(bytes: Uint8Array, blockSize = 256): number[] {
  const size = Math.max(1, Math.floor(blockSize));
  const blocks: number[] = [];
  for (let start = 0; start < bytes.length; start += size) {
    blocks.push(shannonEntropy(bytes.subarray(start, start + size)));
  }
  return blocks;
}

export interface FrequencyRow {
  symbol: string;
  count: number;
  /** Share of all counted symbols, 0 to 100. */
  percent: number;
}

interface Segmenter {
  segment(input: string): Iterable<{ segment: string }>;
}
type SegmenterConstructor = new (locale?: string, options?: { granularity: "grapheme" }) => Segmenter;

let graphemeSegmenter: Segmenter | null | undefined;

function splitGraphemes(text: string): string[] {
  if (graphemeSegmenter === undefined) {
    // Intl.Segmenter is ES2022. The app targets ES2020 typings, so read it loosely.
    const Ctor = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter;
    graphemeSegmenter = Ctor ? new Ctor(undefined, { granularity: "grapheme" }) : null;
  }
  if (!graphemeSegmenter) return Array.from(text);
  return Array.from(graphemeSegmenter.segment(text), (s) => s.segment);
}

const LETTER = /^\p{L}/u;

/**
 * Count each user-perceived character (grapheme cluster). Sorted by count,
 * most frequent first. Ties keep the order of first appearance.
 */
export function charFrequency(text: string, options: { caseSensitive?: boolean; lettersOnly?: boolean } = {}): FrequencyRow[] {
  const { caseSensitive = true, lettersOnly = false } = options;
  const counts = new Map<string, number>();
  let total = 0;
  for (const grapheme of splitGraphemes(text)) {
    if (lettersOnly && !LETTER.test(grapheme)) continue;
    const symbol = caseSensitive ? grapheme : grapheme.toLowerCase();
    counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
    total++;
  }
  const rows = Array.from(counts, ([symbol, count]) => ({ symbol, count, percent: (count / total) * 100 }));
  return rows.sort((a, b) => b.count - a.count);
}

// English letter frequencies in percent. Source: Robert Lewand,
// "Cryptological Mathematics" (2000), as listed on Wikipedia "Letter frequency".
const ENGLISH_LETTER_PERCENT = [
  8.167, 1.492, 2.782, 4.253, 12.702, 2.228, 2.015, 6.094, 6.966, 0.153, 0.772, 4.025, 2.406,
  6.749, 7.507, 1.929, 0.095, 5.987, 6.327, 9.056, 2.758, 0.978, 2.36, 0.15, 1.974, 0.074,
];

/**
 * Chi-square distance of the A to Z letters in `text` from English letter
 * frequencies. Case is ignored and other characters are skipped. Lower is
 * more like English. Returns Infinity when the text has no A to Z letters.
 */
export function englishChiSquare(text: string): number {
  const counts = new Array<number>(26).fill(0);
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) | 0x20;
    if (code >= 97 && code <= 122) {
      counts[code - 97]++;
      total++;
    }
  }
  if (total === 0) return Infinity;
  let chi = 0;
  for (let i = 0; i < 26; i++) {
    const expected = (total * ENGLISH_LETTER_PERCENT[i]) / 100;
    chi += (counts[i] - expected) ** 2 / expected;
  }
  return chi;
}

/** A short reading of an entropy value in bits per byte. */
export function describeEntropy(bitsPerByte: number): string {
  if (bitsPerByte <= 0) return "Constant";
  if (bitsPerByte < 3) return "Repetitive";
  if (bitsPerByte < 5.5) return "Plain text";
  if (bitsPerByte < 7.2) return "Encoded or binary";
  return "Compressed or encrypted";
}
