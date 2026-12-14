/**
 * Patterns for URLs, emails, domains and IPv4 addresses in free text. The Extractor and
 * defang() share them. Every pattern has a lookbehind that lets a match start only at the
 * start of a run, so the scan stays linear on long runs of letters, dots or digits.
 */
import { parseIPv4 } from "./ip-cidr";

/** A URL with a scheme. trimUrl() removes trailing punctuation from each match. */
export const URL_PATTERN = /\b(?:https?|s?ftp|wss?):\/\/[^\s<>"'`]+|\bfile:\/\/\/?[^\s<>"'`]+/gi;

export const EMAIL_PATTERN = /(?<![\w.%+-])[\w.%+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,63}(?![\w-])/gi;

/** Labels separated by dots. isDomain() checks the TLD. */
export const DOMAIN_PATTERN = /(?<![\w.@-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})(?![\w-]|\.[a-z0-9])/gi;

/** Four dotted numbers that are not part of a longer dotted number or a word such as v1.2.3.4. isIPv4() checks the octets. */
export const IPV4_PATTERN = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?!\d|\.\d)/g;

// Common generic TLDs. Any two-letter TLD is a country code, so it passes without a list.
const GENERIC_TLDS = new Set(
  (
    "com net org edu gov mil int info biz name pro mobi asia tel aero coop museum jobs travel cat app dev page " +
    "cloud online site website store shop tech top xyz club live life world today news blog email link click space fun icu " +
    "vip win bid loan date download review stream trade party racing science work rest bar buzz guru zone digital network " +
    "systems solutions services support center company group agency media studio design academy finance capital ventures " +
    "global help host hosting server software city one art wiki ink best run cyou sbs cfd lol monster quest beauty bond " +
    "men ltd llc inc onion local internal lan corp home test example invalid arpa amazon google microsoft apple azure " +
    "aws gle goog live office windows xbox bing yahoo"
  ).split(" "),
);

// Two-letter file extensions that look like country TLDs in logs and stack traces.
const FILE_EXTENSIONS = new Set(["js", "ts", "py", "md", "rb", "cs", "go", "gz", "xz", "db", "sh", "so", "pm", "hs", "kt"]);

/** True when the last label is a known TLD shape and the name is not a file name. */
export function isDomain(value: string): boolean {
  const tld = value.slice(value.lastIndexOf(".") + 1).toLowerCase();
  if (tld.startsWith("xn--")) return true;
  if (tld.length === 2) return !FILE_EXTENSIONS.has(tld);
  return GENERIC_TLDS.has(tld);
}

export const isIPv4 = (value: string) => parseIPv4(value).ok;

const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** Removes punctuation that ends a sentence or wraps the URL, but keeps balanced brackets. */
export function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url[url.length - 1];
    if (".,;:!?'\"*".includes(last)) {
      url = url.slice(0, -1);
    } else if (last in CLOSERS) {
      const open = CLOSERS[last];
      let balance = 0;
      for (const char of url) balance += char === open ? 1 : char === last ? -1 : 0;
      if (balance >= 0) return url;
      url = url.slice(0, -1);
    } else {
      return url;
    }
  }
}

/** The host part of a URL: from after "://" to the first "/", "?" or "#". */
export function urlHostRange(url: string): [number, number] {
  const start = url.indexOf("://") + 3;
  const rest = url.slice(start).search(/[/?#]/);
  return [start, rest === -1 ? url.length : start + rest];
}
