/**
 * Magic: a breadth-first search over the operations that can detect their input.
 * It scores each output by how readable it is and returns the best chains.
 * The search is bounded by depth, tries and time, and it yields between tries,
 * so the UI keeps running.
 */
import { englishChiSquare, shannonEntropy } from "@/utils/entropy";
import { defaultArgs, OPERATIONS, readableText, toBytes, type Data, type Operation } from "./ops";

export const MAGIC_MAX_DEPTH = 3;
export const MAGIC_MAX_TRIES = 200;
export const MAGIC_MAX_MS = 500;
export const MAGIC_MAX_RESULTS = 5;
/** An output must score at least this, and beat the input by MIN_GAIN, to be suggested. */
const MIN_SCORE = 60;
const MIN_GAIN = 5;
const SCORE_SAMPLE = 4096;

export interface MagicStep {
  opId: string;
  args: Record<string, unknown>;
}

export interface MagicSuggestion {
  steps: MagicStep[];
  output: Data;
  score: number;
}

export interface MagicResult {
  suggestions: MagicSuggestion[];
  /** The score of the input itself. 60 and above reads as plain text. */
  inputScore: number;
  tries: number;
  ms: number;
  /** Why the search ended. */
  stop: "done" | "tries" | "time" | "aborted";
}

export interface MagicOptions {
  maxDepth?: number;
  maxTries?: number;
  maxMs?: number;
  now?: () => number;
  /** Lets the UI run between tries. Tests pass a function that returns at once. */
  yieldToUi?: () => Promise<void>;
  signal?: AbortSignal;
  operations?: Operation[];
}

const isPrintable = (code: number) => code === 9 || code === 10 || code === 13 || (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code < 0xa0) && code !== 0xfffd);

const WORD = /^[("'[]*(?:[A-Za-z][a-z'’-]*|[A-Z]+|\d+(?:[.,:]\d+)*)[)"'\].,!?;:]*$/;

/**
 * How readable the data is, from 0 to 100. Mostly printable text scores 40 and up.
 * Valid JSON or XML, words split by spaces, English letter frequencies and low entropy add to it.
 */
export function readability(data: Data): number {
  const full = readableText(data);
  if (full === null || !full.trim()) return 0;
  const sample = full.slice(0, SCORE_SAMPLE);
  let printable = 0;
  let letters = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if (isPrintable(code)) printable++;
    if ((code | 0x20) >= 97 && (code | 0x20) <= 122) letters++;
  }
  const ratio = printable / sample.length;
  if (ratio < 0.9) return Math.round(ratio * 30);
  let score = ratio * 40;
  const trimmed = full.trim();
  if (/^[[{]/.test(trimmed) && trimmed.length < 1_000_000) {
    try {
      JSON.parse(trimmed);
      score += 40;
    } catch {
      /* Not JSON. */
    }
  } else if (/^<[\s\S]*<\/[\w:.-]+>$/.test(trimmed)) {
    score += 25;
  }
  const tokens = sample.split(/\s+/).filter(Boolean);
  if (tokens.length) score += (25 * tokens.filter((t) => WORD.test(t)).length) / tokens.length;
  // Chi-square grows with the letter count, so compare it per letter. English is near 2 to 3.
  if (letters / sample.length > 0.5) score += Math.max(0, 15 - 3 * Math.max(0, englishChiSquare(sample) / letters - 2));
  if (shannonEntropy(toBytes({ kind: "text", text: sample })) < 5) score += 5;
  return Math.min(100, Math.round(score));
}

/** A short key for an output, so the search skips outputs it has seen. */
function signature(data: Data): string {
  if (data.kind === "text") return `t${data.text.length}:${data.text.slice(0, 512)}`;
  return `b${data.bytes.length}:${Array.from(data.bytes.subarray(0, 256)).join(",")}`;
}

const yieldMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Finds chains of decoders that turn the input into readable output. */
export async function runMagic(input: Data, options: MagicOptions = {}): Promise<MagicResult> {
  const {
    maxDepth = MAGIC_MAX_DEPTH,
    maxTries = MAGIC_MAX_TRIES,
    maxMs = MAGIC_MAX_MS,
    now = () => performance.now(),
    yieldToUi = yieldMacrotask,
    signal,
    operations = OPERATIONS,
  } = options;
  const start = now();
  const detectors = operations.filter((o) => o.magic);
  const inputScore = readability(input);
  const found: MagicSuggestion[] = [];
  const seen = new Set<string>([signature(input)]);
  let frontier: { data: Data; steps: MagicStep[] }[] = [{ data: input, steps: [] }];
  let tries = 0;
  let stop: MagicResult["stop"] = "done";

  search: for (let depth = 0; depth < maxDepth && frontier.length; depth++) {
    const next: typeof frontier = [];
    for (const node of frontier) {
      for (const operation of detectors) {
        if (signal?.aborted) {
          stop = "aborted";
          break search;
        }
        if (tries >= maxTries) {
          stop = "tries";
          break search;
        }
        if (now() - start >= maxMs) {
          stop = "time";
          break search;
        }
        let matches = false;
        try {
          matches = operation.magic!.detect(node.data);
        } catch {
          matches = false;
        }
        if (!matches) continue;
        tries++;
        const args = defaultArgs(operation);
        let output: Data;
        try {
          output = await operation.run(node.data, args);
        } catch {
          await yieldToUi();
          continue;
        }
        await yieldToUi();
        const key = signature(output);
        if (seen.has(key)) continue;
        seen.add(key);
        const steps = [...node.steps, { opId: operation.id, args }];
        const score = readability(output);
        if (score >= MIN_SCORE && score >= inputScore + MIN_GAIN) found.push({ steps, output, score });
        next.push({ data: output, steps });
      }
    }
    frontier = next;
  }

  found.sort((a, b) => b.score - a.score || a.steps.length - b.steps.length);
  return { suggestions: found.slice(0, MAGIC_MAX_RESULTS), inputScore, tries, ms: now() - start, stop };
}
