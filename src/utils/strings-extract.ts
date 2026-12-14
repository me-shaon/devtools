/** Printable strings in binary data, as the Unix `strings` command finds them. Pure functions, no dependencies. */

export type StringEncoding = "ascii" | "utf16le";

export interface FoundString {
  offset: number;
  text: string;
  encoding: StringEncoding;
}

export interface ExtractOptions {
  /** Shortest run of characters to keep. Default 4, as in `strings`. */
  minLength?: number;
  encoding?: StringEncoding | "both";
  /** Stop after this many strings. */
  limit?: number;
}

/** Printable ASCII and tab, as `strings` reads them. */
const printable = (b: number) => (b >= 0x20 && b <= 0x7e) || b === 0x09;

function scan(bytes: Uint8Array, step: 1 | 2, minLength: number, limit: number, out: FoundString[], encoding: StringEncoding) {
  const phases = step === 1 ? [0] : [0, 1];
  for (const phase of phases) {
    let start = -1;
    let chars: number[] = [];
    const flush = () => {
      if (start >= 0 && chars.length >= minLength && out.length < limit) {
        out.push({ offset: start, text: String.fromCharCode(...chars), encoding });
      }
      start = -1;
      chars = [];
    };
    for (let i = phase; i + step - 1 < bytes.length; i += step) {
      const ok = printable(bytes[i]) && (step === 1 || bytes[i + 1] === 0);
      if (ok) {
        if (start < 0) start = i;
        // Very long runs are cut into pieces, so String.fromCharCode gets a safe number of arguments.
        if (chars.length >= 4096) {
          flush();
          start = i;
        }
        chars.push(bytes[i]);
      } else if (start >= 0) {
        flush();
        if (out.length >= limit) return;
      }
    }
    flush();
  }
}

/** Finds runs of printable characters, sorted by offset. */
export function extractStrings(bytes: Uint8Array, options: ExtractOptions = {}): FoundString[] {
  const { minLength = 4, encoding = "ascii", limit = Infinity } = options;
  const min = Math.max(1, Math.floor(minLength));
  const ascii: FoundString[] = [];
  const wide: FoundString[] = [];
  if (encoding !== "utf16le") scan(bytes, 1, min, limit, ascii, "ascii");
  if (encoding !== "ascii") scan(bytes, 2, min, limit, wide, "utf16le");
  if (!wide.length) return ascii;
  return [...ascii, ...wide].sort((a, b) => a.offset - b.offset).slice(0, limit);
}
