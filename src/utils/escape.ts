/**
 * Escape Tools utilities: HTML entities, backslash string escapes, Unicode
 * escapes, hex bytes, binary bytes, NATO code words, Morse code, the Bacon
 * cipher, and braille. Every function is pure and needs no DOM.
 */

export type EscapeResult = { ok: true; value: string } | { ok: false; error: string };

const ok = (value: string): EscapeResult => ({ ok: true, value });
const fail = (error: string): EscapeResult => ({ ok: false, error });

const hex = (n: number, width: number) => n.toString(16).toUpperCase().padStart(width, "0");

/* ------------------------------------------------------------------ HTML */

export interface HtmlEncodeOptions {
  /** Also write every non-ASCII character as a numeric entity, e.g. `&#xE9;`. */
  nonAscii?: boolean;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escape text for HTML content and attribute values. */
export function encodeHtml(text: string, options: HtmlEncodeOptions = {}): string {
  const escaped = text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
  if (!options.nonAscii) return escaped;
  return escaped.replace(/[^\p{ASCII}]/gu, (c) => `&#x${hex(c.codePointAt(0) ?? 0, 1)};`);
}

/**
 * Named entities the decoder knows. This covers markup, typography, currency,
 * Latin-1, arrows, math, and Greek letters, not the full HTML5 list.
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0",
  iexcl: "¡", cent: "¢", pound: "£", curren: "¤", yen: "¥", brvbar: "¦", sect: "§", uml: "¨",
  copy: "©", ordf: "ª", laquo: "«", not: "¬", shy: "\u00AD", reg: "®", macr: "¯", deg: "°",
  plusmn: "±", sup2: "²", sup3: "³", acute: "´", micro: "µ", para: "¶", middot: "·", cedil: "¸",
  sup1: "¹", ordm: "º", raquo: "»", frac14: "¼", frac12: "½", frac34: "¾", iquest: "¿",
  Agrave: "À", Aacute: "Á", Acirc: "Â", Atilde: "Ã", Auml: "Ä", Aring: "Å", AElig: "Æ", Ccedil: "Ç",
  Egrave: "È", Eacute: "É", Ecirc: "Ê", Euml: "Ë", Igrave: "Ì", Iacute: "Í", Icirc: "Î", Iuml: "Ï",
  ETH: "Ð", Ntilde: "Ñ", Ograve: "Ò", Oacute: "Ó", Ocirc: "Ô", Otilde: "Õ", Ouml: "Ö", times: "×",
  Oslash: "Ø", Ugrave: "Ù", Uacute: "Ú", Ucirc: "Û", Uuml: "Ü", Yacute: "Ý", THORN: "Þ", szlig: "ß",
  agrave: "à", aacute: "á", acirc: "â", atilde: "ã", auml: "ä", aring: "å", aelig: "æ", ccedil: "ç",
  egrave: "è", eacute: "é", ecirc: "ê", euml: "ë", igrave: "ì", iacute: "í", icirc: "î", iuml: "ï",
  eth: "ð", ntilde: "ñ", ograve: "ò", oacute: "ó", ocirc: "ô", otilde: "õ", ouml: "ö", divide: "÷",
  oslash: "ø", ugrave: "ù", uacute: "ú", ucirc: "û", uuml: "ü", yacute: "ý", thorn: "þ", yuml: "ÿ",
  OElig: "Œ", oelig: "œ", Scaron: "Š", scaron: "š", Yuml: "Ÿ", fnof: "ƒ", circ: "ˆ", tilde: "˜",
  ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", zwnj: "\u200C", zwj: "\u200D", lrm: "\u200E", rlm: "\u200F",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  dagger: "†", Dagger: "‡", bull: "•", hellip: "…", permil: "‰", prime: "′", Prime: "″",
  lsaquo: "‹", rsaquo: "›", oline: "‾", frasl: "⁄", euro: "€", trade: "™", larr: "←", uarr: "↑",
  rarr: "→", darr: "↓", harr: "↔", crarr: "↵", lArr: "⇐", uArr: "⇑", rArr: "⇒", dArr: "⇓", hArr: "⇔",
  forall: "∀", part: "∂", exist: "∃", empty: "∅", nabla: "∇", isin: "∈", notin: "∉", ni: "∋",
  prod: "∏", sum: "∑", minus: "−", lowast: "∗", radic: "√", prop: "∝", infin: "∞", ang: "∠",
  and: "∧", or: "∨", cap: "∩", cup: "∪", int: "∫", there4: "∴", sim: "∼", cong: "≅", asymp: "≈",
  ne: "≠", equiv: "≡", le: "≤", ge: "≥", sub: "⊂", sup: "⊃", nsub: "⊄", sube: "⊆", supe: "⊇",
  oplus: "⊕", otimes: "⊗", perp: "⊥", sdot: "⋅", lceil: "⌈", rceil: "⌉", lfloor: "⌊", rfloor: "⌋",
  lang: "⟨", rang: "⟩", loz: "◊", spades: "♠", clubs: "♣", hearts: "♥", diams: "♦",
  Alpha: "Α", Beta: "Β", Gamma: "Γ", Delta: "Δ", Epsilon: "Ε", Zeta: "Ζ", Eta: "Η", Theta: "Θ",
  Iota: "Ι", Kappa: "Κ", Lambda: "Λ", Mu: "Μ", Nu: "Ν", Xi: "Ξ", Omicron: "Ο", Pi: "Π", Rho: "Ρ",
  Sigma: "Σ", Tau: "Τ", Upsilon: "Υ", Phi: "Φ", Chi: "Χ", Psi: "Ψ", Omega: "Ω",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ", eta: "η", theta: "θ",
  iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", rho: "ρ",
  sigmaf: "ς", sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  thetasym: "ϑ", upsih: "ϒ", piv: "ϖ", Tab: "\t", NewLine: "\n", grave: "`", colon: ":", comma: ",",
  period: ".", excl: "!", quest: "?", num: "#", dollar: "$", percnt: "%", lpar: "(", rpar: ")",
  ast: "*", plus: "+", sol: "/", bsol: "\\", semi: ";", equals: "=", commat: "@", lsqb: "[",
  rsqb: "]", lowbar: "_", lcub: "{", rcub: "}", verbar: "|", vert: "|", Hat: "^", check: "✓", cross: "✗",
};

/**
 * Decode named and numeric HTML character references without a DOM, so no
 * markup is ever parsed or run. Unknown names stay as written. Numeric
 * references to 0, to surrogates, or past U+10FFFF become U+FFFD, as browsers do.
 */
export function decodeHtml(text: string): string {
  return text.replace(/&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z][A-Za-z0-9]*));/g, (match, hexDigits, decDigits, name) => {
    if (name !== undefined) {
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : match;
    }
    const codePoint = hexDigits !== undefined ? parseInt(hexDigits, 16) : parseInt(decDigits, 10);
    if (!Number.isFinite(codePoint) || codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      return "�";
    }
    return String.fromCodePoint(codePoint);
  });
}

/* ------------------------------------------------------------- Backslash */

/**
 * Escape text for a JavaScript or JSON string literal (without the quotes).
 * Double quotes, backslashes, and control characters are escaped. Line and
 * paragraph separators are escaped too, so the output is safe in old JS engines.
 */
export function encodeBackslash(text: string): string {
  return JSON.stringify(text).slice(1, -1).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

const SIMPLE_ESCAPES: Record<string, string> = {
  n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0", "'": "'", '"': '"', "\\": "\\", "/": "/", "`": "`",
};

interface UnicodeEscape {
  value: string;
  length: number;
}

/** Read `\uXXXX` or `\u{X…}` at `index` (pointing at the backslash). */
function readUnicodeEscape(text: string, index: number): UnicodeEscape | string {
  if (text[index + 2] === "{") {
    const close = text.indexOf("}", index + 3);
    const digits = close === -1 ? "" : text.slice(index + 3, close);
    if (!/^[0-9a-fA-F]{1,6}$/.test(digits)) return `Invalid \\u{…} escape at position ${index + 1}. Use 1 to 6 hex digits.`;
    const codePoint = parseInt(digits, 16);
    if (codePoint > 0x10ffff) return `Code point ${digits} at position ${index + 1} is past U+10FFFF.`;
    return { value: String.fromCodePoint(codePoint), length: close - index + 1 };
  }
  const digits = text.slice(index + 2, index + 6);
  if (!/^[0-9a-fA-F]{4}$/.test(digits)) return `Invalid \\u escape at position ${index + 1}. Use exactly 4 hex digits.`;
  return { value: String.fromCharCode(parseInt(digits, 16)), length: 6 };
}

/** Decode JavaScript and JSON string escapes. Unknown escapes such as `\q` yield the character itself. */
export function decodeBackslash(text: string): EscapeResult {
  const out: string[] = [];
  let start = 0;
  for (let i = text.indexOf("\\"); i !== -1; i = text.indexOf("\\", start)) {
    out.push(text.slice(start, i));
    const next = text[i + 1];
    if (next === undefined) return fail(`The text ends with a lone backslash at position ${i + 1}.`);
    if (next === "u") {
      const escape = readUnicodeEscape(text, i);
      if (typeof escape === "string") return fail(escape);
      out.push(escape.value);
      start = i + escape.length;
    } else if (next === "x") {
      const digits = text.slice(i + 2, i + 4);
      if (!/^[0-9a-fA-F]{2}$/.test(digits)) return fail(`Invalid \\x escape at position ${i + 1}. Use exactly 2 hex digits.`);
      out.push(String.fromCharCode(parseInt(digits, 16)));
      start = i + 4;
    } else if (next === "\r" || next === "\n") {
      // A line continuation: the backslash and the line break are dropped.
      start = i + (next === "\r" && text[i + 2] === "\n" ? 3 : 2);
    } else {
      out.push(SIMPLE_ESCAPES[next] ?? next);
      start = i + 2;
    }
  }
  out.push(text.slice(start));
  return ok(out.join(""));
}

/* --------------------------------------------------------------- Unicode */

export interface UnicodeEncodeOptions {
  /** Write astral characters as `\u{1F600}` instead of a surrogate pair. */
  braces?: boolean;
  /** Escape ASCII characters too, not only non-ASCII ones. */
  all?: boolean;
}

/** Write non-ASCII characters (or all characters) as `\uXXXX` escapes. */
export function encodeUnicode(text: string, options: UnicodeEncodeOptions = {}): string {
  const out: string[] = [];
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint < 0x80 && !options.all) {
      out.push(char);
    } else if (codePoint > 0xffff && options.braces) {
      out.push(`\\u{${hex(codePoint, 1)}}`);
    } else {
      for (let i = 0; i < char.length; i++) out.push(`\\u${hex(char.charCodeAt(i), 4)}`);
    }
  }
  return out.join("");
}

/** Decode `\uXXXX` and `\u{…}` escapes. Other text, including other backslashes, is kept. */
export function decodeUnicode(text: string): EscapeResult {
  const out: string[] = [];
  let start = 0;
  for (let i = text.indexOf("\\u"); i !== -1; i = text.indexOf("\\u", start)) {
    out.push(text.slice(start, i));
    const escape = readUnicodeEscape(text, i);
    if (typeof escape === "string") return fail(escape);
    out.push(escape.value);
    start = i + escape.length;
  }
  out.push(text.slice(start));
  return ok(out.join(""));
}

/* ------------------------------------------------------------------- Hex */

export interface HexEncodeOptions {
  /** Put a space between bytes. */
  spaced?: boolean;
  uppercase?: boolean;
}

/** Write the UTF-8 bytes of the text as hex. */
export function encodeHex(text: string, options: HexEncodeOptions = {}): string {
  const bytes = new TextEncoder().encode(text);
  const parts = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i++) parts[i] = bytes[i].toString(16).padStart(2, "0");
  const joined = parts.join(options.spaced ? " " : "");
  return options.uppercase ? joined.toUpperCase() : joined;
}

/**
 * Read hex bytes as UTF-8 text. Whitespace, `0x` and `\x` prefixes, and
 * `:`, `,`, or `-` separators are ignored.
 */
export function decodeHex(text: string): EscapeResult {
  const digits = text.replace(/0x|\\x/gi, "").replace(/[\s:,-]/g, "");
  const bad = digits.search(/[^0-9a-fA-F]/);
  if (bad !== -1) return fail(`Invalid hex character "${digits[bad]}". Use only 0-9 and A-F.`);
  if (digits.length % 2 !== 0) return fail(`Hex input has ${digits.length} digits. Each byte needs 2 digits, so the count must be even.`);
  const bytes = new Uint8Array(digits.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16);
  try {
    return ok(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return fail("The bytes are not valid UTF-8 text.");
  }
}

/* ---------------------------------------------------------------- Binary */

export interface BinaryEncodeOptions {
  /** Put a space between bytes. */
  spaced?: boolean;
}

/** Write the UTF-8 bytes of the text as 8 bits each. */
export function encodeBinary(text: string, options: BinaryEncodeOptions = {}): string {
  const bytes = new TextEncoder().encode(text);
  const parts = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i++) parts[i] = bytes[i].toString(2).padStart(8, "0");
  return parts.join(options.spaced ? " " : "");
}

/** Read bits as UTF-8 text. Whitespace is ignored. */
export function decodeBinary(text: string): EscapeResult {
  const bits = text.replace(/\s/g, "");
  const bad = bits.search(/[^01]/);
  if (bad !== -1) return fail(`Invalid binary character "${String.fromCodePoint(bits.codePointAt(bad)!)}". Use only 0 and 1.`);
  if (bits.length % 8 !== 0) return fail(`Binary input has ${bits.length} bits. Each byte needs 8 bits, so the count must be a multiple of 8.`);
  const bytes = new Uint8Array(bits.length / 8);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  try {
    return ok(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return fail("The bytes are not valid UTF-8 text.");
  }
}

/* ------------------------------------------------------------------ NATO */

// ICAO spelling. Index 0-25 are A-Z.
const NATO_LETTERS = [
  "Alfa", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliett", "Kilo", "Lima", "Mike",
  "November", "Oscar", "Papa", "Quebec", "Romeo", "Sierra", "Tango", "Uniform", "Victor", "Whiskey", "X-ray", "Yankee", "Zulu",
];
const NATO_DIGITS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const NATO_SPACE = "(space)";
const NATO_NEWLINE = "(newline)";

let natoWords: Map<string, string> | undefined;

/** Lowercase code word to character, with the common alternate spellings. */
function natoLookup(): Map<string, string> {
  if (natoWords) return natoWords;
  const map = new Map<string, string>();
  NATO_LETTERS.forEach((word, i) => map.set(word.toLowerCase(), String.fromCharCode(65 + i)));
  NATO_DIGITS.forEach((word, i) => map.set(word.toLowerCase(), String(i)));
  const extra: [string, string][] = [
    ["alpha", "A"], ["juliet", "J"], ["xray", "X"], ["whisky", "W"],
    ["niner", "9"], ["tree", "3"], ["fower", "4"], ["fife", "5"],
    [NATO_SPACE, " "], [NATO_NEWLINE, "\n"],
  ];
  for (const [word, char] of extra) map.set(word, char);
  natoWords = map;
  return map;
}

/**
 * Spell text with the NATO phonetic alphabet. Letters and digits use the ICAO
 * code words, a space is `(space)`, and a line break is `(newline)` followed by
 * a real line break. Other characters stay as they are, in double quotes.
 */
export function encodeNato(text: string): string {
  let out = "";
  let sep = "";
  for (const char of text.replace(/\r\n?/g, "\n")) {
    let word: string;
    const upper = char.toUpperCase();
    if (upper.length === 1 && upper >= "A" && upper <= "Z") word = NATO_LETTERS[upper.charCodeAt(0) - 65];
    else if (char >= "0" && char <= "9") word = NATO_DIGITS[Number(char)];
    else if (char === " ") word = NATO_SPACE;
    else if (char === "\n") word = NATO_NEWLINE;
    else word = `"${char}"`;
    out += sep + word;
    sep = char === "\n" ? "\n" : " ";
  }
  return out;
}

/**
 * Read NATO code words back as text. Case does not matter. Words can be split
 * by spaces, commas, or line breaks. A quoted character such as `"-"` stands
 * for itself. Letters come back in uppercase.
 */
export function decodeNato(text: string): EscapeResult {
  const words = natoLookup();
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "," || /\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"') {
      const cp = text.codePointAt(i + 1);
      const char = cp === undefined ? "" : String.fromCodePoint(cp);
      if (!char || text[i + 1 + char.length] !== '"') return fail('Each quote must hold one character and end with a closing quote, like "-".');
      out += char;
      i += char.length + 2;
      continue;
    }
    let end = i;
    while (end < text.length && text[end] !== "," && !/\s/.test(text[end])) end++;
    const word = text.slice(i, end);
    const char = words.get(word.toLowerCase());
    if (char === undefined) return fail(`Unknown code word "${word}".`);
    out += char;
    i = end;
  }
  return ok(out);
}

/* ----------------------------------------------------------------- Morse */

// ITU-R M.1677-1, with "." as dot and "-" as dash. The marks ! & ; _ $ are
// common non-ITU additions.
const MORSE: Record<string, string> = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", É: "..-..", F: "..-.", G: "--.", H: "....", I: "..", J: ".---",
  K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...", T: "-", U: "..-",
  V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..",
  "0": "-----", "1": ".----", "2": "..---", "3": "...--", "4": "....-", "5": ".....", "6": "-....", "7": "--...",
  "8": "---..", "9": "----.",
  ".": ".-.-.-", ",": "--..--", "?": "..--..", "'": ".----.", "!": "-.-.--", "/": "-..-.", "(": "-.--.", ")": "-.--.-",
  "&": ".-...", ":": "---...", ";": "-.-.-.", "=": "-...-", "+": ".-.-.", "-": "-....-", "_": "..--.-", '"': ".-..-.",
  $: "...-..-", "@": ".--.-.",
};

let morseCodes: Map<string, string> | undefined;

function morseLookup(): Map<string, string> {
  morseCodes ??= new Map(Object.entries(MORSE).map(([char, code]) => [code, char]));
  return morseCodes;
}

export interface MorseOptions {
  /** Default ".". */
  dot?: string;
  /** Default "-". */
  dash?: string;
  /** Text between letters. Default " ". */
  letterGap?: string;
  /** Text between words. Default " / ". */
  wordGap?: string;
}

function checkMorseSymbols(dot: string, dash: string): string | undefined {
  if (!dot || !dash || dot === dash) return "The dot and the dash must be different, and neither can be empty.";
  return undefined;
}

/** Write text as Morse code. Spaces split words and line breaks are kept. */
export function encodeMorse(text: string, options: MorseOptions = {}): EscapeResult {
  const { dot = ".", dash = "-", letterGap = " ", wordGap = " / " } = options;
  const bad = checkMorseSymbols(dot, dash);
  if (bad) return fail(bad);
  const lines: string[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const words: string[] = [];
    for (const word of line.split(/[^\S\n]+/)) {
      if (!word) continue;
      const letters: string[] = [];
      for (const char of word) {
        const code = MORSE[char.toUpperCase()];
        if (code === undefined) return fail(`"${char}" has no Morse code.`);
        letters.push(code.replace(/[.-]/g, (c) => (c === "." ? dot : dash)));
      }
      words.push(letters.join(letterGap));
    }
    lines.push(words.join(wordGap));
  }
  return ok(lines.join("\n"));
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Turn one letter written with custom or alternate symbols into "." and "-".
 * Returns "" when the letter has a character that is not a dot or a dash.
 */
function readMorseLetter(letter: string, symbols: [string, string][]): string {
  let code = "";
  let i = 0;
  while (i < letter.length) {
    const match = symbols.find(([symbol]) => letter.startsWith(symbol, i));
    if (match) {
      code += match[1];
      i += match[0].length;
      continue;
    }
    const c = letter[i];
    if (c === "·" || c === "•") code += ".";
    else if (c === "−" || c === "_") code += "-";
    else return "";
    i++;
  }
  return code;
}

/**
 * Read Morse code back as uppercase text. Letters are split by spaces. Words
 * are split by "/", by 3 or more spaces, or by a custom word gap. The glyphs
 * "·" and "•" also count as dots, and "−" and "_" as dashes.
 */
export function decodeMorse(text: string, options: MorseOptions = {}): EscapeResult {
  const { dot = ".", dash = "-", letterGap = " ", wordGap = " / " } = options;
  const bad = checkMorseSymbols(dot, dash);
  if (bad) return fail(bad);
  const codes = morseLookup();
  // Match the longer symbol first, so a dash such as "--" is not read as two "-" dots.
  const symbols: [string, string][] = dot.length >= dash.length ? [[dot, "."], [dash, "-"]] : [[dash, "-"], [dot, "."]];
  const wordSplit = [String.raw`\s*/\s*`, String.raw`[^\S\n]{3,}`];
  const customWord = wordGap.trim();
  if (customWord && customWord !== "/") wordSplit.push(String.raw`\s*${escapeRegExp(customWord)}\s*`);
  const wordPattern = new RegExp(wordSplit.join("|"));
  const customLetter = letterGap.trim();
  const letterPattern = customLetter ? new RegExp(String.raw`\s*${escapeRegExp(customLetter)}\s*|\s+`) : /\s+/;

  const lines: string[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const words: string[] = [];
    for (const word of line.split(wordPattern)) {
      let out = "";
      for (const letter of word.split(letterPattern)) {
        if (!letter) continue;
        const char = codes.get(readMorseLetter(letter, symbols));
        if (char === undefined) return fail(`Unknown Morse code "${letter}".`);
        out += char;
      }
      if (out) words.push(out);
    }
    lines.push(words.join(" "));
  }
  return ok(lines.join("\n"));
}

/* ----------------------------------------------------------------- Bacon */

export type BaconVariant = "24" | "26";

/** Letter index in the Bacon alphabet. The 24-letter alphabet merges I/J and U/V. */
function baconIndex(letter: string, variant: BaconVariant): number {
  const n = letter.charCodeAt(0) - 65;
  if (variant === "26") return n;
  return n - (n > 8 ? 1 : 0) - (n > 20 ? 1 : 0);
}

const BACON_24 = "ABCDEFGHIKLMNOPQRSTUWXYZ";

/**
 * Write each letter as a group of 5 A/B symbols. Groups are split by a space.
 * Other characters stay as they are.
 */
export function encodeBacon(text: string, variant: BaconVariant): string {
  let out = "";
  for (const char of text) {
    const upper = char.toUpperCase();
    if (upper.length !== 1 || upper < "A" || upper > "Z") {
      out += char;
      continue;
    }
    const group = baconIndex(upper, variant).toString(2).padStart(5, "0").replace(/0/g, "A").replace(/1/g, "B");
    out += (out && !out.endsWith("\n") ? " " : "") + group;
  }
  return out;
}

/** Read A/B (or 0/1) groups back as uppercase letters. Other characters are ignored. */
export function decodeBacon(text: string, variant: BaconVariant): EscapeResult {
  const bits = text.replace(/[^abAB01]/g, "").replace(/[aA0]/g, "0").replace(/[bB1]/g, "1");
  if (bits.length % 5 !== 0) {
    return fail(`The input has ${bits.length} A/B symbols. Each letter needs 5, so the count must be a multiple of 5.`);
  }
  const letters = variant === "26" ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ" : BACON_24;
  let out = "";
  for (let i = 0; i < bits.length; i += 5) {
    const group = bits.slice(i, i + 5);
    const letter = letters[parseInt(group, 2)];
    if (letter === undefined) {
      const ab = group.replace(/0/g, "A").replace(/1/g, "B");
      return fail(`The group ${ab} is not a letter in the ${variant}-letter alphabet.`);
    }
    out += letter;
  }
  return ok(out);
}

/* --------------------------------------------------------------- Braille */

// Unified English Braille grade 1, as in the liblouis en-ueb-g1 table.
// Dots 1 to 6 are bits 0 to 5 of a cell in the U+2800 block.
const BRAILLE_LETTER_DOTS = [
  "1", "12", "14", "145", "15", "124", "1245", "125", "24", "245", "13", "123", "134", "1345", "135", "1234", "12345",
  "1235", "234", "2345", "136", "1236", "2456", "1346", "13456", "1356",
];
const BRAILLE_PUNCTUATION_DOTS: Record<string, string> = {
  ",": "2", ";": "23", ":": "25", ".": "256", "!": "235", "?": "236", "'": "3", "-": "36",
};

const cell = (dots: string) => String.fromCharCode(0x2800 + [...dots].reduce((bits, d) => bits | (1 << (Number(d) - 1)), 0));

const BRAILLE_LETTERS = BRAILLE_LETTER_DOTS.map(cell);
const BRAILLE_PUNCTUATION = Object.fromEntries(Object.entries(BRAILLE_PUNCTUATION_DOTS).map(([char, dots]) => [char, cell(dots)]));
const CAPITAL_SIGN = cell("6");
const NUMBER_SIGN = cell("3456");
const GRADE1_SIGN = cell("56");
const BLANK_CELL = "\u2800";

const isLetter = (char: string) => /^[a-zA-Z]$/.test(char);
const isDigit = (char: string) => char >= "0" && char <= "9";
// Digits 1-9 and 0 use the cells of the letters a-j.
const digitCell = (digit: string) => BRAILLE_LETTERS[(Number(digit) + 9) % 10];

/**
 * Write text as grade 1 (uncontracted) Unicode braille. A capital letter gets
 * the capital sign ⠠, and a number starts with the number sign ⠼. Characters
 * that have no cell stay as they are.
 */
export function encodeBraille(text: string): string {
  const chars = [...text];
  let out = "";
  let inNumber = false;
  chars.forEach((char, i) => {
    if (isDigit(char)) {
      if (!inNumber) out += NUMBER_SIGN;
      inNumber = true;
      out += digitCell(char);
      return;
    }
    // A decimal point or comma between digits keeps the number going.
    if (inNumber && (char === "." || char === ",") && isDigit(chars[i + 1] ?? "")) {
      out += BRAILLE_PUNCTUATION[char];
      return;
    }
    if (isLetter(char)) {
      const lower = char.toLowerCase();
      if (char !== lower) out += CAPITAL_SIGN;
      // After a number, the letters a-j would read as digits, so the grade 1 sign ends the number.
      else if (inNumber && lower <= "j") out += GRADE1_SIGN;
      out += BRAILLE_LETTERS[lower.charCodeAt(0) - 97];
    } else {
      out += BRAILLE_PUNCTUATION[char] ?? char;
    }
    inNumber = false;
  });
  return out;
}

let brailleCells: Map<string, string> | undefined;

function brailleLookup(): Map<string, string> {
  if (brailleCells) return brailleCells;
  const map = new Map<string, string>();
  BRAILLE_LETTERS.forEach((c, i) => map.set(c, String.fromCharCode(97 + i)));
  for (const [char, c] of Object.entries(BRAILLE_PUNCTUATION)) map.set(c, char);
  brailleCells = map;
  return map;
}

const isBrailleCell = (char: string) => char >= "\u2800" && char <= "\u28FF";

/**
 * Read grade 1 Unicode braille back as text. The blank cell U+2800 becomes a
 * space. Characters outside the braille block stay as they are.
 */
export function decodeBraille(text: string): EscapeResult {
  const cells = brailleLookup();
  const chars = [...text];
  let out = "";
  let inNumber = false;
  let capsWord = false;
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i];
    if (!isBrailleCell(char) || char === BLANK_CELL) {
      out += char === BLANK_CELL ? " " : char;
      inNumber = false;
      capsWord = false;
      continue;
    }
    if (char === NUMBER_SIGN) {
      const next = cells.get(chars[i + 1] ?? "");
      if (next === undefined || next < "a" || next > "j") return fail(`The number sign ${NUMBER_SIGN} at position ${i + 1} must come before a digit.`);
      inNumber = true;
      continue;
    }
    if (char === GRADE1_SIGN) {
      inNumber = false;
      continue;
    }
    if (char === CAPITAL_SIGN) {
      if (chars[i + 1] === CAPITAL_SIGN) {
        capsWord = true;
        i++;
      }
      const next = cells.get(chars[i + 1] ?? "");
      if (next === undefined || !isLetter(next)) return fail(`The capital sign ${CAPITAL_SIGN} at position ${i + 1} must come before a letter.`);
      out += next.toUpperCase();
      inNumber = false;
      i++;
      continue;
    }
    const value = cells.get(char);
    if (value === undefined) return fail(`Unknown braille cell ${char} at position ${i + 1}.`);
    if (inNumber && value >= "a" && value <= "j") {
      out += String((value.charCodeAt(0) - 96) % 10);
      continue;
    }
    if (inNumber && (value === "." || value === ",") && /^[a-j]$/.test(cells.get(chars[i + 1] ?? "") ?? "")) {
      out += value;
      continue;
    }
    inNumber = false;
    if (isLetter(value)) out += capsWord ? value.toUpperCase() : value;
    else {
      out += value;
      capsWord = false;
    }
  }
  return ok(out);
}

/* -------------------------------------------------------------- Punycode */

// RFC 3492 parameters for IDNA.
const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 0x80;
const MAX_INT = 0x7fffffff;

function adaptBias(delta: number, points: number, first: boolean): number {
  delta = first ? Math.floor(delta / DAMP) : delta >> 1;
  delta += Math.floor(delta / points);
  let k = 0;
  while (delta > ((BASE - T_MIN) * T_MAX) >> 1) {
    delta = Math.floor(delta / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * delta) / (delta + SKEW));
}

const threshold = (k: number, bias: number) => (k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias);

// 0-25 are a-z, 26-35 are 0-9.
const toDigitChar = (d: number) => String.fromCharCode(d < 26 ? 97 + d : 22 + d);

function fromDigitChar(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 22;
  if (code >= 0x41 && code <= 0x5a) return code - 0x41;
  if (code >= 0x61 && code <= 0x7a) return code - 0x61;
  return BASE;
}

/** Encode a string with RFC 3492 Punycode, without the `xn--` prefix. */
export function encodePunycode(input: string): string {
  const codePoints = Array.from(input, (c) => c.codePointAt(0) ?? 0);
  const out: string[] = codePoints.filter((c) => c < 0x80).map((c) => String.fromCharCode(c));
  const basic = out.length;
  if (basic > 0) out.push("-");

  let n = INITIAL_N;
  let delta = 0;
  let bias = INITIAL_BIAS;
  for (let handled = basic; handled < codePoints.length; ) {
    let next = Infinity;
    for (const c of codePoints) if (c >= n && c < next) next = c;
    delta += (next - n) * (handled + 1);
    n = next;
    for (const c of codePoints) {
      if (c < n) delta++;
      if (c !== n) continue;
      let q = delta;
      for (let k = BASE; ; k += BASE) {
        const t = threshold(k, bias);
        if (q < t) break;
        out.push(toDigitChar(t + ((q - t) % (BASE - t))));
        q = Math.floor((q - t) / (BASE - t));
      }
      out.push(toDigitChar(q));
      bias = adaptBias(delta, handled + 1, handled === basic);
      delta = 0;
      handled++;
    }
    delta++;
    n++;
  }
  return out.join("");
}

/** Decode RFC 3492 Punycode (without the `xn--` prefix). Throws on invalid input. */
export function decodePunycode(input: string): string {
  const delimiter = input.lastIndexOf("-");
  const out: number[] = [];
  for (let j = 0; j < Math.max(delimiter, 0); j++) {
    const code = input.charCodeAt(j);
    if (code >= 0x80) throw new Error("The basic part has non-ASCII characters.");
    out.push(code);
  }

  let n = INITIAL_N;
  let i = 0;
  let bias = INITIAL_BIAS;
  for (let pos = delimiter > 0 ? delimiter + 1 : 0; pos < input.length; ) {
    const oldI = i;
    for (let w = 1, k = BASE; ; k += BASE) {
      if (pos >= input.length) throw new Error("The input ends in the middle of a number.");
      const digit = fromDigitChar(input.charCodeAt(pos++));
      if (digit >= BASE) throw new Error(`"${input[pos - 1]}" is not a Punycode digit.`);
      i += digit * w;
      if (i > MAX_INT) throw new Error("The input is too large.");
      const t = threshold(k, bias);
      if (digit < t) break;
      w *= BASE - t;
    }
    const length = out.length + 1;
    bias = adaptBias(i - oldI, length, oldI === 0);
    n += Math.floor(i / length);
    i %= length;
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new Error("The input decodes to an invalid code point.");
    out.splice(i, 0, n);
    i++;
  }
  return String.fromCodePoint(...out);
}

/* ------------------------------------------------------------------- IDN */

export type IdnDirection = "toAscii" | "toUnicode";

const ACE_PREFIX = "xn--";
// IDNA treats the ideographic and fullwidth full stops as label separators.
const LABEL_DOT = /[.。．｡]/;
const isAscii = (text: string) => /^\p{ASCII}*$/u.test(text);

function labelToUnicode(label: string): string {
  if (label.slice(0, 4).toLowerCase() !== ACE_PREFIX) return label;
  let decoded: string;
  try {
    decoded = decodePunycode(label.slice(4));
  } catch (e) {
    throw new Error(`Invalid Punycode label "${label}". ${(e as Error).message}`);
  }
  if (!decoded || isAscii(decoded)) throw new Error(`Invalid Punycode label "${label}". It does not decode to non-ASCII text.`);
  // A valid label encodes back to the same digits. This rejects odd forms that decode by accident.
  if (encodePunycode(decoded).toLowerCase() !== label.slice(4).toLowerCase()) {
    throw new Error(`Invalid Punycode label "${label}". It is not in the standard form.`);
  }
  if (/[\p{Cc}\p{White_Space}.\u3002\uFF0E\uFF61]/u.test(decoded)) {
    throw new Error(`Invalid Punycode label "${label}". It decodes to control, space, or dot characters.`);
  }
  return decoded;
}

function labelToAscii(label: string): string {
  if (isAscii(label)) {
    if (label.slice(0, 4).toLowerCase() === ACE_PREFIX) labelToUnicode(label); // Only checks that it is valid.
    return label;
  }
  const normalized = label.normalize("NFC").toLowerCase();
  if (isAscii(normalized)) return normalized;
  const encoded = ACE_PREFIX + encodePunycode(normalized);
  if (encoded.length > 63) throw new Error(`The label "${label}" is ${encoded.length} characters in ASCII. DNS allows 63.`);
  return encoded;
}

/** Convert a domain name label by label between Unicode and the ASCII (`xn--`) form. */
export function convertDomain(domain: string, direction: IdnDirection): string {
  const convert = direction === "toAscii" ? labelToAscii : labelToUnicode;
  const labels = direction === "toAscii" ? domain.split(LABEL_DOT) : domain.split(".");
  return labels.map(convert).join(".");
}

// Optional scheme, then the authority (up to the first /, ?, or #), then the rest.
const URL_PARTS = /^([a-z][a-z0-9+.-]*:\/\/)?([^/?#]*)([\s\S]*)$/i;

/**
 * Convert one domain, URL, or email address. Only the host is converted. The
 * scheme, user info or email local part, port, path, and query stay as written.
 */
function convertHostIn(text: string, direction: IdnDirection): string {
  const [, scheme = "", authority, rest] = URL_PARTS.exec(text) ?? ["", "", text, ""];
  const at = authority.lastIndexOf("@");
  const userInfo = authority.slice(0, at + 1);
  let host = authority.slice(at + 1);
  let port = "";
  // An IPv6 literal such as [::1] is never an IDN.
  if (host.startsWith("[")) return text;
  const portMatch = /:\d*$/.exec(host);
  if (portMatch) {
    port = portMatch[0];
    host = host.slice(0, portMatch.index);
  }
  return scheme + userInfo + convertDomain(host, direction) + port + rest;
}

/**
 * Convert internationalized domain names between Unicode and ASCII. Each line
 * can be a domain, a URL, or an email address. Blank lines stay blank.
 */
export function convertIdn(text: string, direction: IdnDirection): EscapeResult {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].trim();
    try {
      out.push(line ? convertHostIn(line, direction) : "");
    } catch (e) {
      const where = lines.length > 1 ? `Line ${n + 1}: ` : "";
      return fail(where + (e as Error).message);
    }
  }
  return ok(out.join("\n"));
}
