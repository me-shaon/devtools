/**
 * Defang and refang indicators (URLs, emails, domains, IPv4 addresses), so they can be
 * shared in reports and chats without becoming live links. Pure functions, no dependencies
 * beyond the shared patterns.
 */
import { DOMAIN_PATTERN, EMAIL_PATTERN, IPV4_PATTERN, URL_PATTERN, isDomain, isIPv4, trimUrl, urlHostRange } from "./indicator-patterns";

const DEFANGED_SCHEMES: Record<string, string> = { http: "hxxp", https: "hxxps", ftp: "fxp", sftp: "sfxp" };

const dots = (text: string) => text.replace(/\./g, "[.]");

function defangUrl(url: string): string {
  const [hostStart, hostEnd] = urlHostRange(url);
  const scheme = url.slice(0, hostStart - 3);
  const lower = scheme.toLowerCase();
  const safeScheme = lower in DEFANGED_SCHEMES ? DEFANGED_SCHEMES[lower] : scheme;
  return `${safeScheme}[://]${dots(url.slice(hostStart, hostEnd)).replace(/@/g, "[@]")}${url.slice(hostEnd)}`;
}

function defangEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, at)}[@]${dots(email.slice(at + 1))}`;
}

interface Span {
  start: number;
  end: number;
  text: string;
}

/**
 * Makes URLs, emails, domains and IPv4 addresses safe to share: http becomes hxxp, "://"
 * becomes "[://]", "@" becomes "[@]", and dots in hosts become "[.]". Paths keep their dots.
 */
export function defang(text: string): string {
  // Spans from earlier passes, sorted by start. Matches of one pattern never overlap each other.
  let spans: Span[] = [];
  const taken = (start: number, end: number) => {
    let low = 0;
    let high = spans.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (spans[mid].end <= start) low = mid + 1;
      else if (spans[mid].start >= end) high = mid - 1;
      else return true;
    }
    return false;
  };
  const collect = (pattern: RegExp, change: (value: string) => string | null, trim?: (value: string) => string) => {
    const found: Span[] = [];
    for (const match of text.matchAll(pattern)) {
      const value = trim ? trim(match[0]) : match[0];
      const start = match.index ?? 0;
      const end = start + value.length;
      const next = change(value);
      if (next !== null && !taken(start, end)) found.push({ start, end, text: next });
    }
    spans = [...spans, ...found].sort((a, b) => a.start - b.start);
  };
  collect(URL_PATTERN, defangUrl, trimUrl);
  collect(EMAIL_PATTERN, defangEmail);
  collect(IPV4_PATTERN, (value) => (isIPv4(value) ? dots(value) : null));
  collect(DOMAIN_PATTERN, (value) => (isDomain(value) ? dots(value) : null));
  let out = "";
  let at = 0;
  for (const span of spans) {
    out += text.slice(at, span.start) + span.text;
    at = span.end;
  }
  return out + text.slice(at);
}

// hxxp(s), fxp, [://], [:], [/], [.] (.) {.} [dot], [@] (@) [at]. Brackets are matched loosely.
const DEFANGED = /\b(?:hxxps?|fxp|sfxp)\b|\[:\/\/\]|\[:\]|\[\/\]|[[({](?:\.|dot)[\])}]|[[({](?:@|at)[\])}]/gi;

function refangToken(token: string): string {
  if (/^s?fxp$/i.test(token) || /^hxxps?$/i.test(token)) return token.replace(/x/g, "t").replace(/X/g, "T");
  if (token === "[://]") return "://";
  if (token === "[:]") return ":";
  if (token === "[/]") return "/";
  return /[.d]/i.test(token[1]) ? "." : "@";
}

export interface RefangResult {
  text: string;
  /** Maps an index in the refanged text back to the same place in the input. */
  toOriginal: (index: number) => number;
}

/** Refangs `text` and keeps a map from the new indexes to the old ones. */
export function refangWithMap(text: string): RefangResult {
  // Each entry is one replaced token: where it starts and ends in the output and in the input.
  const outStarts: number[] = [];
  const outEnds: number[] = [];
  const inStarts: number[] = [];
  const inEnds: number[] = [];
  let out = "";
  let at = 0;
  for (const match of text.matchAll(DEFANGED)) {
    const start = match.index ?? 0;
    out += text.slice(at, start);
    const replacement = refangToken(match[0]);
    outStarts.push(out.length);
    inStarts.push(start);
    out += replacement;
    outEnds.push(out.length);
    at = start + match[0].length;
    inEnds.push(at);
  }
  out += text.slice(at);
  const toOriginal = (index: number) => {
    let low = 0;
    let high = outStarts.length - 1;
    let found = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (outStarts[mid] <= index) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    if (found === -1) return index;
    return index < outEnds[found] ? inStarts[found] : inEnds[found] + (index - outEnds[found]);
  };
  return { text: out, toOriginal };
}

/** Reverses defang() and common variants: hxxps, [.], (.), {.}, [dot], [:], [@] and [at]. */
export const refang = (text: string) => refangWithMap(text).text;
