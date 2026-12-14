/**
 * A bzip2 decoder with no dependencies.
 *
 * A port of the decoder in seek-bzip (MIT, C. Scott Ananian, Eli Skeggs, Kevin Kwok), which is based on
 * micro-bunzip by Rob Landley. This port works on Uint8Array instead of Node's Buffer, checks every
 * block CRC and the stream CRC, reads concatenated streams, and stops at a size limit.
 *
 * Original seek-bzip license (MIT):
 *
 * Copyright (c) 2013-2015 C. Scott Ananian
 * Copyright (c) 2012-2015 Eli Skeggs
 * Copyright (c) 2011 Kevin Kwok
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
 * following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial
 * portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
 * LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
 * EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
 * USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

const MAX_HUFCODE_BITS = 20;
const MAX_SYMBOLS = 258;
const GROUP_SIZE = 50;

export class Bzip2Error extends Error {
  constructor(detail: string) {
    super(`The data is not valid bzip2. ${detail}`);
    this.name = "Bzip2Error";
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    table[i] = c >>> 0;
  }
  return table;
})();

class BitReader {
  private pos = 0;
  constructor(private readonly bytes: Uint8Array) {}

  /** Reads up to 32 bits, most significant bit first. */
  read(count: number): number {
    let result = 0;
    while (count > 0) {
      const index = this.pos >> 3;
      if (index >= this.bytes.length) throw new Bzip2Error("It is cut short.");
      const left = 8 - (this.pos & 7);
      const take = Math.min(count, left);
      result = result * (1 << take) + ((this.bytes[index] >> (left - take)) & ((1 << take) - 1));
      this.pos += take;
      count -= take;
    }
    return result;
  }

  alignToByte() {
    this.pos = (this.pos + 7) & ~7;
  }

  get bytePos() {
    return this.pos >> 3;
  }
}

interface HuffmanGroup {
  permute: Uint16Array;
  limit: Int32Array;
  base: Int32Array;
  minLen: number;
  maxLen: number;
}

const moveToFront = (array: Uint8Array, index: number) => {
  const value = array[index];
  for (let i = index; i > 0; i--) array[i] = array[i - 1];
  array[0] = value;
  return value;
};

class Output {
  bytes = new Uint8Array(1 << 16);
  length = 0;
  constructor(private readonly maxBytes: number, private readonly onLimit: () => Error) {}

  push(byte: number, copies: number) {
    if (this.length + copies > this.maxBytes) throw this.onLimit();
    if (this.length + copies > this.bytes.length) {
      const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.length + copies));
      grown.set(this.bytes.subarray(0, this.length));
      this.bytes = grown;
    }
    this.bytes.fill(byte, this.length, this.length + copies);
    this.length += copies;
  }
}

/** Decodes one block and writes it to the output. Returns the CRC of the block's data. */
function decodeBlock(reader: BitReader, blockSize: number, out: Output): number {
  if (reader.read(1)) throw new Bzip2Error("It uses randomised blocks, which bzip2 stopped writing in 2000.");
  const origPointer = reader.read(24);
  if (origPointer > blockSize) throw new Bzip2Error("A block start is out of range.");

  // The block lists which byte values it uses, in a sparse bit field.
  const symToByte = new Uint8Array(256);
  let symTotal = 0;
  const used = reader.read(16);
  for (let i = 0; i < 16; i++) {
    if (!(used & (1 << (15 - i)))) continue;
    const bits = reader.read(16);
    for (let j = 0; j < 16; j++) if (bits & (1 << (15 - j))) symToByte[symTotal++] = i * 16 + j;
  }

  const groupCount = reader.read(3);
  if (groupCount < 2 || groupCount > 6) throw new Bzip2Error("A block has a bad table count.");
  const nSelectors = reader.read(15);
  if (nSelectors === 0) throw new Bzip2Error("A block has no selectors.");

  const mtfSymbol = new Uint8Array(256);
  for (let i = 0; i < groupCount; i++) mtfSymbol[i] = i;
  const selectors = new Uint8Array(nSelectors);
  for (let i = 0; i < nSelectors; i++) {
    let j = 0;
    while (reader.read(1)) {
      j++;
      if (j >= groupCount) throw new Bzip2Error("A block has a bad selector.");
    }
    selectors[i] = moveToFront(mtfSymbol, j);
  }

  // Huffman tables for the literal symbols and the two run symbols (RUNA and RUNB)
  let symCount = symTotal + 2;
  const groups: HuffmanGroup[] = [];
  for (let g = 0; g < groupCount; g++) {
    const length = new Uint8Array(symCount);
    const temp = new Uint16Array(MAX_HUFCODE_BITS + 1);
    let t = reader.read(5);
    for (let i = 0; i < symCount; i++) {
      for (;;) {
        if (t < 1 || t > MAX_HUFCODE_BITS) throw new Bzip2Error("A block has a bad code length.");
        if (!reader.read(1)) break;
        t += reader.read(1) ? -1 : 1;
      }
      length[i] = t;
    }
    let minLen = length[0];
    let maxLen = length[0];
    for (let i = 1; i < symCount; i++) {
      if (length[i] > maxLen) maxLen = length[i];
      else if (length[i] < minLen) minLen = length[i];
    }
    const group: HuffmanGroup = {
      permute: new Uint16Array(MAX_SYMBOLS),
      limit: new Int32Array(MAX_HUFCODE_BITS + 2),
      base: new Int32Array(MAX_HUFCODE_BITS + 2),
      minLen,
      maxLen,
    };
    let pp = 0;
    for (let i = minLen; i <= maxLen; i++) {
      for (let s = 0; s < symCount; s++) if (length[s] === i) group.permute[pp++] = s;
    }
    for (let i = 0; i < symCount; i++) temp[length[i]]++;
    pp = 0;
    t = 0;
    for (let i = minLen; i < maxLen; i++) {
      pp += temp[i];
      group.limit[i] = pp - 1;
      pp <<= 1;
      t += temp[i];
      group.base[i + 1] = pp - t;
    }
    group.limit[maxLen] = pp + temp[maxLen] - 1;
    group.base[minLen] = 0;
    groups.push(group);
  }

  // Undo the Huffman coding, the move-to-front step and the zero-run coding.
  const byteCount = new Uint32Array(256);
  for (let i = 0; i < 256; i++) mtfSymbol[i] = i;
  const dbuf = new Uint32Array(blockSize);
  let dbufCount = 0;
  let runPos = 0;
  let run = 0;
  let selector = 0;
  let group = groups[0];
  symCount = 0;
  for (;;) {
    if (!symCount--) {
      symCount = GROUP_SIZE - 1;
      if (selector >= nSelectors) throw new Bzip2Error("A block runs past its selectors.");
      group = groups[selectors[selector++]];
      if (!group) throw new Bzip2Error("A block has a bad selector.");
    }
    let i = group.minLen;
    let j = reader.read(i);
    for (;; i++) {
      if (i > group.maxLen) throw new Bzip2Error("A block has a bad code.");
      if (j <= group.limit[i]) break;
      j = (j << 1) | reader.read(1);
    }
    j -= group.base[i];
    if (j < 0 || j >= MAX_SYMBOLS) throw new Bzip2Error("A block has a bad code.");
    const nextSym = group.permute[j];
    if (nextSym === 0 || nextSym === 1) {
      if (!runPos) {
        runPos = 1;
        run = 0;
      }
      run += nextSym === 0 ? runPos : 2 * runPos;
      runPos <<= 1;
      continue;
    }
    if (runPos) {
      runPos = 0;
      if (dbufCount + run > blockSize) throw new Bzip2Error("A block is larger than its header says.");
      const uc = symToByte[mtfSymbol[0]];
      byteCount[uc] += run;
      dbuf.fill(uc, dbufCount, dbufCount + run);
      dbufCount += run;
    }
    if (nextSym > symTotal) break;
    if (dbufCount >= blockSize) throw new Bzip2Error("A block is larger than its header says.");
    const uc = symToByte[moveToFront(mtfSymbol, nextSym - 1)];
    byteCount[uc]++;
    dbuf[dbufCount++] = uc;
  }

  // Undo the Burrows-Wheeler transform.
  if (origPointer >= dbufCount) throw new Bzip2Error("A block start is out of range.");
  let sum = 0;
  for (let i = 0; i < 256; i++) {
    const next = sum + byteCount[i];
    byteCount[i] = sum;
    sum = next;
  }
  for (let i = 0; i < dbufCount; i++) {
    const uc = dbuf[i] & 0xff;
    dbuf[byteCount[uc]] |= i << 8;
    byteCount[uc]++;
  }

  // Undo the first run-length step (4 equal bytes and a count) and compute the CRC.
  let crc = 0xffffffff;
  let pos = dbuf[origPointer];
  let current = pos & 0xff;
  pos >>= 8;
  let repeat = -1;
  let remaining = dbufCount;
  while (remaining--) {
    const previous = current;
    pos = dbuf[pos];
    current = pos & 0xff;
    pos >>= 8;
    let copies: number;
    let outByte: number;
    if (repeat++ === 3) {
      copies = current;
      outByte = previous;
      current = -1;
    } else {
      copies = 1;
      outByte = current;
    }
    for (let c = 0; c < copies; c++) crc = (crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ outByte) & 0xff];
    if (copies) out.push(outByte, copies);
    if (current !== previous) repeat = 0;
  }
  return ~crc >>> 0;
}

const isStreamStart = (bytes: Uint8Array, at: number) =>
  bytes.length >= at + 4 && bytes[at] === 0x42 && bytes[at + 1] === 0x5a && bytes[at + 2] === 0x68 && bytes[at + 3] >= 0x31 && bytes[at + 3] <= 0x39;

/**
 * Decompresses bzip2 data, including several streams written one after another.
 * Calls pause after each block (up to 900 KB), so a caller can let the UI paint.
 * @throws the error from onLimit past maxBytes, or Bzip2Error when the data is corrupt
 */
export async function bunzip2(
  input: Uint8Array,
  maxBytes: number,
  onLimit: () => Error,
  pause: () => Promise<void> = async () => {},
): Promise<Uint8Array> {
  if (!isStreamStart(input, 0)) throw new Bzip2Error("It does not start with BZh.");
  const reader = new BitReader(input);
  const out = new Output(maxBytes, onLimit);
  while (isStreamStart(input, reader.bytePos)) {
    reader.read(24);
    const blockSize = (reader.read(8) - 0x30) * 100_000;
    let streamCrc = 0;
    for (;;) {
      const high = reader.read(24);
      const low = reader.read(24);
      if (high === 0x314159 && low === 0x265359) {
        const expected = reader.read(32);
        const actual = decodeBlock(reader, blockSize, out);
        if (actual !== expected) throw new Bzip2Error("A block checksum does not match.");
        streamCrc = (((streamCrc << 1) | (streamCrc >>> 31)) ^ actual) >>> 0;
        await pause();
      } else if (high === 0x177245 && low === 0x385090) {
        if (reader.read(32) !== streamCrc) throw new Bzip2Error("The stream checksum does not match.");
        reader.alignToByte();
        break;
      } else {
        throw new Bzip2Error("A block header is missing.");
      }
    }
  }
  return out.bytes.slice(0, out.length);
}
