/**
 * Finds indicators in free text: IP addresses, emails, URLs, domains, MAC addresses, file
 * paths, hashes, UUIDs, dates, card numbers and phone numbers. Each kind has one pattern and
 * a check. Pure functions with no dependencies, so a Web Worker and the Recipe tool can use them.
 *
 * Every pattern lets a match start only where a run starts (a lookbehind), and has bounded
 * repeats, so the scan stays linear on long runs of dots, digits, letters or "@".
 */
import { luhnValid } from "./checksum";
import { refangWithMap } from "./defang";
import { identifyHash } from "./hash-identify";
import { classifyRange, parseIPv4, parseIPv6 } from "./ip-cidr";
import { DOMAIN_PATTERN, EMAIL_PATTERN, IPV4_PATTERN, URL_PATTERN, isDomain, isIPv4, trimUrl } from "./indicator-patterns";

export type ExtractKind = "ipv4" | "ipv6" | "email" | "url" | "domain" | "mac" | "path-unix" | "path-windows" | "hash" | "uuid" | "date" | "card" | "phone";

export interface ExtractHit {
  kind: ExtractKind;
  value: string;
  /** Start of the first match in the input text. */
  index: number;
  /** Length of the first match in the input text. It differs from value.length after a refang. */
  length: number;
  /** 1-based line of the first match. */
  line: number;
  /** Matches of this value. Always 1 when `unique` is off. */
  count: number;
  /** The likely algorithm, for hashes. */
  label?: string;
}

export interface ExtractOptions {
  /** Keep the first match of each value and count the rest. Default true. */
  unique?: boolean;
  /** Read hxxp, [.] and other defanged forms as live indicators first. Default false. */
  refangFirst?: boolean;
  /** Keep private, loopback, link-local and other non-public addresses. Default true. */
  includePrivateIps?: boolean;
}

/** All kinds, in display order. */
export const EXTRACT_KINDS: readonly ExtractKind[] = ["ipv4", "ipv6", "email", "url", "domain", "mac", "path-unix", "path-windows", "hash", "uuid", "date", "card", "phone"];

export const KIND_LABELS: Record<ExtractKind, string> = {
  ipv4: "IPv4",
  ipv6: "IPv6",
  email: "Emails",
  url: "URLs",
  domain: "Domains",
  mac: "MAC addresses",
  "path-unix": "Unix paths",
  "path-windows": "Windows paths",
  hash: "Hashes",
  uuid: "UUIDs",
  date: "Dates",
  card: "Card numbers",
  phone: "Phone numbers",
};

export const DEFAULT_KINDS: readonly ExtractKind[] = ["ipv4", "ipv6", "email", "url", "domain", "hash"];

interface Match {
  value: string;
  start: number;
  end: number;
  label?: string;
}

const IPV6_PATTERN = /(?<![0-9a-z:.])(?:[0-9a-f]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]{1,4})?(?![0-9a-z:])/gi;
const MAC_PATTERN = /(?<![0-9a-f:.-])(?:[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}|[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})(?![0-9a-f]|[:.-][0-9a-f])/gi;
const UNIX_PATH_PATTERN = /(?<![\w.~:/\\-])(?:(?:~|\.\.?)(?:\/[\w.@%+-]+)+|(?:\/[\w.@%+-]+){2,})\/?/g;
// A quoted path can hold spaces, as in "C:\\Program Files\\app.exe". An unquoted one ends at a space.
const WINDOWS_PATH_PATTERN = /(?<=")(?:[a-z]:\\|\\\\[\w.$-]+\\)[^"\r\n<>|*?]{0,259}(?=")|(?<![\w\\])(?:[a-z]:\\|\\\\[\w.$-]+\\)(?:[^\\/:*?"<>|\s]{1,255}\\)*[^\\/:*?"<>|\s]{0,255}/gi;
const HASH_PATTERN = /(?<![\w$])[0-9a-f]{32,128}(?!\w)|\$2[abxy]\$\d{2}\$[./A-Za-z0-9]{53}/gi;
const UUID_PATTERN = /(?<![0-9a-f-])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f-])/gi;
const CARD_PATTERN = /(?<![\d-])(?:\d{13,19}|\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}|\d{4}([ -])\d{6}\2\d{4,5})(?!\d)/g;
const PHONE_PATTERN = /(?<![\w+])\+\d{1,3}[ .-]?(?:\(\d{1,4}\)[ .-]?)?\d[\d .-]{5,16}\d(?!\w)|(?<![\w+.-])(?:\(\d{3}\) ?\d{3}[-. ]\d{4}|\d{3}([-. ])\d{3}\1\d{4})(?!\w|[-.]\d)/g;

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_PATTERNS = [
  // ISO 8601, with an optional time and zone.
  /(?<!\d)\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?(?!\d)/g,
  // 14/12/2026, 12/14/2026, 14.12.2026, 14-12-2026
  /(?<![\d./-])\d{1,2}([/.-])\d{1,2}\1\d{4}(?!\d|[./-]\d)/g,
  // Apache and nginx access logs: 14/Dec/2026:10:22:01 +0000
  new RegExp(`(?<!\\d)\\d{1,2}/${MONTH}/\\d{4}(?::\\d{2}:\\d{2}:\\d{2}(?: [+-]\\d{4})?)?(?!\\d)`, "gi"),
  // 14 Dec 2026, 14 December, 2026
  new RegExp(`(?<![\\w])\\d{1,2}(?:st|nd|rd|th)?[ -]${MONTH}\\.?,?[ -]\\d{4}(?!\\d)`, "gi"),
  // Dec 14, 2026 and syslog's Dec 14 10:22:01
  new RegExp(`(?<![\\w])${MONTH}\\.? {1,2}\\d{1,2}(?:(?:st|nd|rd|th)?,? \\d{4}(?!\\d)|(?<=\\d) \\d{2}:\\d{2}:\\d{2})(?!\\w)`, "gi"),
];

const TRAILING_PUNCTUATION = /[.,;:!?'")\]}]+$/;

function scan(text: string, pattern: RegExp, check?: (value: string) => boolean | string, trim?: (value: string) => string): Match[] {
  const found: Match[] = [];
  for (const match of text.matchAll(pattern)) {
    const value = trim ? trim(match[0]) : match[0];
    if (!value) continue;
    const verdict = check ? check(value) : true;
    if (verdict === false) continue;
    const start = match.index ?? 0;
    found.push({ value, start, end: start + value.length, label: typeof verdict === "string" ? verdict : undefined });
  }
  return found;
}

const trimPunctuation = (value: string) => value.replace(TRAILING_PUNCTUATION, "");

const HASH_LENGTHS = new Set([32, 40, 56, 64, 96, 128]);

function checkHash(value: string): boolean | string {
  if (!value.startsWith("$")) {
    if (!HASH_LENGTHS.has(value.length) || /^\d+$/.test(value)) return false;
  }
  return identifyHash(value)[0]?.name ?? true;
}

function checkCard(value: string): boolean {
  const digits = value.replace(/[ -]/g, "");
  if (digits.length < 13 || digits.length > 19 || !/^[2-6]/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  return luhnValid(digits);
}

function checkPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15 && !/[ .-]{2}/.test(value);
}

function checkDate(value: string): boolean {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
  if (iso) {
    const [, , month, day, hour = "0", minute = "0", second = "0"] = iso;
    return +month >= 1 && +month <= 12 && +day >= 1 && +day <= 31 && +hour < 24 && +minute < 60 && +second < 61;
  }
  const numeric = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}$/.exec(value);
  if (numeric) {
    const [a, b] = [+numeric[1], +numeric[2]];
    return a >= 1 && b >= 1 && a <= 31 && b <= 31 && (a <= 12 || b <= 12);
  }
  const day = /^\d{1,2}/.exec(value) ?? /\s(\d{1,2})\b/.exec(value);
  const dayNumber = day ? Number(day[day.length - 1]) : 1;
  return dayNumber >= 1 && dayNumber <= 31;
}

/** Keeps the first of any overlapping matches. Sorted by start, then longest first. */
function dropOverlaps(matches: Match[]): Match[] {
  const kept: Match[] = [];
  for (const match of matches) {
    const last = kept[kept.length - 1];
    if (!last || match.start >= last.end) kept.push(match);
  }
  return kept;
}

/** True when [start, end) sits inside one of the sorted, non-overlapping spans. */
function inside(spans: Match[], start: number, end: number): boolean {
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (spans[mid].end <= start) low = mid + 1;
    else if (spans[mid].start > start) high = mid - 1;
    else return end <= spans[mid].end;
  }
  return false;
}

const ipIsPublic = (value: string): boolean => {
  if (value.includes(":")) {
    const parsed = parseIPv6(value);
    return parsed.ok && classifyRange(parsed.value, parsed.value, 6).label === "Global unicast";
  }
  const parsed = parseIPv4(value);
  return parsed.ok && classifyRange(parsed.value, parsed.value, 4).label === "Public";
};

const CASE_SENSITIVE = new Set<ExtractKind>(["url", "path-unix", "path-windows"]);

function findKind(kind: ExtractKind, text: string, urls: () => Match[], emails: () => Match[]): Match[] {
  switch (kind) {
    case "ipv4":
      return scan(text, IPV4_PATTERN, isIPv4);
    case "ipv6":
      return scan(text, IPV6_PATTERN, (value) => value.length > 2 && parseIPv6(value).ok);
    case "email":
      return emails();
    case "url":
      return urls();
    case "domain": {
      const taken = [...urls(), ...emails()].sort((a, b) => a.start - b.start);
      return scan(text, DOMAIN_PATTERN, isDomain).filter((match) => !inside(taken, match.start, match.end));
    }
    case "mac":
      return scan(text, MAC_PATTERN);
    case "path-unix":
      return scan(text, UNIX_PATH_PATTERN, undefined, trimPunctuation);
    case "path-windows":
      return scan(text, WINDOWS_PATH_PATTERN, (value) => value.length > 3, trimPunctuation);
    case "hash":
      return scan(text, HASH_PATTERN, checkHash);
    case "uuid":
      return scan(text, UUID_PATTERN);
    case "date":
      return dropOverlaps(DATE_PATTERNS.flatMap((pattern) => scan(text, pattern, checkDate)).sort((a, b) => a.start - b.start || b.end - a.end));
    case "card":
      return scan(text, CARD_PATTERN, checkCard);
    case "phone":
      return scan(text, PHONE_PATTERN, checkPhone);
  }
}

/** The start index of each line, for a binary search from an index to its line number. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

function lineOf(starts: number[], index: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

/** Finds every match of the chosen kinds, sorted by where it first appears. */
export function extract(text: string, kinds: ExtractKind[], options: ExtractOptions = {}): ExtractHit[] {
  const { unique = true, refangFirst = false, includePrivateIps = true } = options;
  if (!text || kinds.length === 0) return [];
  const refanged = refangFirst ? refangWithMap(text) : null;
  const source = refanged ? refanged.text : text;
  const toOriginal = refanged ? refanged.toOriginal : (index: number) => index;

  let urlCache: Match[] | null = null;
  let emailCache: Match[] | null = null;
  const urls = () => (urlCache ??= scan(source, URL_PATTERN, (value) => value.length > value.indexOf("://") + 3, trimUrl));
  const emails = () => (emailCache ??= scan(source, EMAIL_PATTERN));

  const starts = lineStarts(text);
  const publicCache = new Map<string, boolean>();
  const hits: ExtractHit[] = [];
  const byValue = new Map<string, ExtractHit>();
  for (const kind of EXTRACT_KINDS) {
    if (!kinds.includes(kind)) continue;
    for (const match of findKind(kind, source, urls, emails)) {
      if (!includePrivateIps && (kind === "ipv4" || kind === "ipv6")) {
        let isPublic = publicCache.get(match.value);
        if (isPublic === undefined) publicCache.set(match.value, (isPublic = ipIsPublic(match.value)));
        if (!isPublic) continue;
      }
      if (unique) {
        const key = `${kind}\u0000${CASE_SENSITIVE.has(kind) ? match.value : match.value.toLowerCase()}`;
        const seen = byValue.get(key);
        if (seen) {
          seen.count++;
          continue;
        }
        const hit = makeHit(kind, match);
        byValue.set(key, hit);
        hits.push(hit);
      } else {
        hits.push(makeHit(kind, match));
      }
    }
  }

  function makeHit(kind: ExtractKind, match: Match): ExtractHit {
    const index = toOriginal(match.start);
    const hit: ExtractHit = { kind, value: match.value, index, length: toOriginal(match.end) - index, line: lineOf(starts, index), count: 1 };
    if (match.label) hit.label = match.label;
    return hit;
  }

  return hits.sort((a, b) => a.index - b.index);
}
