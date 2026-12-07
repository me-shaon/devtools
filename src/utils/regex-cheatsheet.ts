import { REGEX_FLAGS, type RegexFlag } from "@/utils/regex";

export interface CheatsheetRow {
  /** The token as the cheatsheet shows it. */
  token: string;
  meaning: string;
  /** The text a click inserts. Defaults to the token. */
  insert?: string;
  /**
   * The selection to set after the insert, as offsets into the inserted text.
   * Empty bodies put the caret inside them. Defaults to the caret after the text.
   */
  select?: [number, number];
  /** A whole pattern that uses the inserted text, for tokens that cannot stand alone. Tests compile it. */
  example?: string;
  /** The token has its meaning only with the u flag. */
  needsUnicode?: boolean;
  /** For a flag row: the flag the tester can toggle. Undefined for flags it does not offer. */
  flag?: RegexFlag;
}

export interface CheatsheetGroup {
  title: string;
  /** pattern rows go in the pattern field, replacement rows in the replacement field, flag rows toggle a flag. */
  kind: "pattern" | "flag" | "replacement";
  rows: CheatsheetRow[];
}

const UNICODE = "Needs the u flag.";

const flagRow = (token: string, meaning: string): CheatsheetRow => ({
  token,
  meaning,
  flag: (REGEX_FLAGS as readonly string[]).includes(token) ? (token as RegexFlag) : undefined,
});

/** Every token is valid in the JavaScript RegExp engine. Flag-free rows work with and without u. */
export const REGEX_CHEATSHEET: CheatsheetGroup[] = [
  {
    title: "Anchors",
    kind: "pattern",
    rows: [
      { token: "^", meaning: "Start of text, or of a line with m" },
      { token: "$", meaning: "End of text, or of a line with m" },
      { token: "\\b", meaning: "Word boundary" },
      { token: "\\B", meaning: "Not a word boundary" },
    ],
  },
  {
    title: "Character classes",
    kind: "pattern",
    rows: [
      { token: ".", meaning: "Any character except a line break (any with s)" },
      { token: "\\d", meaning: "Digit 0 to 9" },
      { token: "\\D", meaning: "Not a digit" },
      { token: "\\w", meaning: "Word character: letter, digit, or _" },
      { token: "\\W", meaning: "Not a word character" },
      { token: "\\s", meaning: "Whitespace, line breaks included" },
      { token: "\\S", meaning: "Not whitespace" },
      { token: "[abc]", meaning: "One of a, b, or c", insert: "[]", select: [1, 1] },
      { token: "[^abc]", meaning: "Any character except a, b, or c", insert: "[^]", select: [2, 2] },
      { token: "[a-z]", meaning: "One character from a to z" },
      { token: "\\p{L}", meaning: `Any letter in any script. ${UNICODE}`, needsUnicode: true },
      { token: "\\P{L}", meaning: `Not a letter. ${UNICODE}`, needsUnicode: true },
      { token: "\\p{N}", meaning: `Any number character. ${UNICODE}`, needsUnicode: true },
    ],
  },
  {
    title: "Quantifiers",
    kind: "pattern",
    rows: [
      { token: "*", meaning: "0 or more", example: "a*" },
      { token: "+", meaning: "1 or more", example: "a+" },
      { token: "?", meaning: "0 or 1", example: "a?" },
      { token: "{3}", meaning: "Exactly 3 times", example: "a{3}" },
      { token: "{2,}", meaning: "2 or more times", example: "a{2,}" },
      { token: "{2,5}", meaning: "2 to 5 times", example: "a{2,5}" },
      { token: "*?", meaning: "0 or more, as few as possible (lazy)", example: "a*?" },
      { token: "+?", meaning: "1 or more, as few as possible (lazy)", example: "a+?" },
      { token: "??", meaning: "0 or 1, as few as possible (lazy)", example: "a??" },
      { token: "{2,5}?", meaning: "2 to 5 times, as few as possible (lazy)", example: "a{2,5}?" },
    ],
  },
  {
    title: "Groups and references",
    kind: "pattern",
    rows: [
      { token: "(…)", meaning: "Capture group", insert: "()", select: [1, 1] },
      { token: "(?<name>…)", meaning: "Named capture group", insert: "(?<name>)", select: [3, 7] },
      { token: "(?:…)", meaning: "Group without capture", insert: "(?:)", select: [3, 3] },
      { token: "a|b", meaning: "a or b", insert: "|", example: "a|b" },
      { token: "\\1", meaning: "Same text as group 1 again", example: "(a)\\1" },
      { token: "\\k<name>", meaning: "Same text as the named group again", example: "(?<name>a)\\k<name>" },
    ],
  },
  {
    title: "Lookaround",
    kind: "pattern",
    rows: [
      { token: "(?=…)", meaning: "Followed by", insert: "(?=)", select: [3, 3] },
      { token: "(?!…)", meaning: "Not followed by", insert: "(?!)", select: [3, 3] },
      { token: "(?<=…)", meaning: "Preceded by", insert: "(?<=)", select: [4, 4] },
      { token: "(?<!…)", meaning: "Not preceded by", insert: "(?<!)", select: [4, 4] },
    ],
  },
  {
    title: "Escapes",
    kind: "pattern",
    rows: [
      { token: "\\.", meaning: "A literal dot. Escape other special characters the same way" },
      { token: "\\\\", meaning: "A literal backslash" },
      { token: "\\n", meaning: "Line feed" },
      { token: "\\r", meaning: "Carriage return" },
      { token: "\\t", meaning: "Tab" },
      { token: "\\0", meaning: "Null character" },
      { token: "\\x41", meaning: "Character by 2-digit hex code (A)" },
      { token: "\\u0041", meaning: "Character by 4-digit hex code (A)" },
      { token: "\\u{1F600}", meaning: `Character by code point (😀). ${UNICODE}`, needsUnicode: true },
    ],
  },
  {
    title: "Flags",
    kind: "flag",
    rows: [
      flagRow("g", "Find every match, not only the first"),
      flagRow("i", "Ignore case"),
      flagRow("m", "^ and $ match at each line"),
      flagRow("s", ". also matches line breaks"),
      flagRow("u", "Read code points and allow \\p{…}"),
      flagRow("v", "Like u, plus set operations in classes"),
      flagRow("y", "Sticky: match only at lastIndex"),
      flagRow("d", "Record the start and end of each group"),
    ],
  },
  {
    title: "Replacement tokens",
    kind: "replacement",
    rows: [
      { token: "$1", meaning: "Text of group 1" },
      { token: "$<name>", meaning: "Text of a named group" },
      { token: "$&", meaning: "The whole match" },
      { token: "$`", meaning: "Text before the match" },
      { token: "$'", meaning: "Text after the match" },
      { token: "$$", meaning: "A literal $" },
    ],
  },
];

/**
 * Keeps the rows whose token or meaning contains the query, ignoring case.
 * A query that matches a group title keeps the whole group.
 */
export function filterCheatsheet(query: string, groups: CheatsheetGroup[] = REGEX_CHEATSHEET): CheatsheetGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return groups;
  const result: CheatsheetGroup[] = [];
  for (const group of groups) {
    if (group.title.toLowerCase().includes(needle)) {
      result.push(group);
      continue;
    }
    const rows = group.rows.filter(
      (row) => row.token.toLowerCase().includes(needle) || row.meaning.toLowerCase().includes(needle),
    );
    if (rows.length > 0) result.push({ ...group, rows });
  }
  return result;
}

/**
 * Replaces the selection (or inserts at the caret) and returns the new selection.
 * `select` gives the selection as offsets into the inserted text. Without it, the caret goes after the text.
 */
export function insertText(
  value: string,
  start: number | null,
  end: number | null,
  text: string,
  select: [number, number] = [text.length, text.length],
): { value: string; selectionStart: number; selectionEnd: number } {
  const from = start ?? value.length;
  const to = end ?? from;
  return { value: value.slice(0, from) + text + value.slice(to), selectionStart: from + select[0], selectionEnd: from + select[1] };
}
