import { describe, expect, it } from "vitest";
import { REGEX_CHEATSHEET, filterCheatsheet, insertText } from "@/utils/regex-cheatsheet";
import { REGEX_FLAGS } from "@/utils/regex";

const patternGroups = REGEX_CHEATSHEET.filter((group) => group.kind === "pattern");
const rows = REGEX_CHEATSHEET.flatMap((group) => group.rows);

describe("regex cheatsheet data", () => {
  it("has the planned groups in order", () => {
    expect(REGEX_CHEATSHEET.map((group) => group.title)).toEqual([
      "Anchors",
      "Character classes",
      "Quantifiers",
      "Groups and references",
      "Lookaround",
      "Escapes",
      "Flags",
      "Replacement tokens",
    ]);
    expect(rows.length).toBeGreaterThanOrEqual(45);
  });

  it.each(patternGroups.flatMap((group) => group.rows.map((row) => [group.title, row.token, row] as const)))(
    "%s %s compiles in the JavaScript engine",
    (_group, _token, row) => {
      const source = row.example ?? row.insert ?? row.token;
      expect(() => new RegExp(source, "u")).not.toThrow();
      // Rows that need the u flag say so in the meaning.
      if (row.needsUnicode) {
        expect(row.meaning).toMatch(/Needs the u flag/);
      } else {
        expect(() => new RegExp(source, "")).not.toThrow();
      }
      // The inserted text must also be valid inside the example.
      expect(source).toContain(row.insert ?? row.token);
    },
  );

  it("marks only the Unicode property and code point rows as needing u", () => {
    const unicode = rows.filter((row) => row.needsUnicode).map((row) => row.token);
    expect(unicode).toEqual(expect.arrayContaining(["\\p{L}", "\\P{L}", "\\u{1F600}"]));
    for (const token of unicode) expect(() => new RegExp(token, "")).not.toThrow();
  });

  it("includes the required tokens", () => {
    const tokens = rows.map((row) => row.token);
    for (const token of ["(?<name>…)", "(?<=…)", "(?<!…)", "\\p{L}", "\\1", "\\k<name>", "*?", "+?", "$1", "$<name>", "$&", "$`", "$'", "$$"]) {
      expect(tokens).toContain(token);
    }
  });

  it("lists every JavaScript flag and marks which ones the tester toggles", () => {
    const flags = REGEX_CHEATSHEET.find((group) => group.kind === "flag")!.rows;
    expect(flags.map((row) => row.token)).toEqual(["g", "i", "m", "s", "u", "v", "y", "d"]);
    for (const row of flags) {
      expect(() => new RegExp("a", row.token)).not.toThrow();
      expect(row.flag).toBe((REGEX_FLAGS as readonly string[]).includes(row.token) ? row.token : undefined);
    }
  });

  it("replacement tokens do what the meaning says", () => {
    const tokens = REGEX_CHEATSHEET.find((group) => group.kind === "replacement")!.rows.map((row) => row.token);
    expect(tokens).toEqual(["$1", "$<name>", "$&", "$`", "$'", "$$"]);
    const replace = (with_: string) => "ab-cd".replace(/(?<name>b)-c/, with_);
    expect(replace("$1")).toBe("abd");
    expect(replace("$<name>")).toBe("abd");
    expect(replace("$&")).toBe("ab-cd");
    expect(replace("$`")).toBe("aad");
    expect(replace("$'")).toBe("add");
    expect(replace("$$")).toBe("a$d");
  });

  it("has no duplicate tokens in one group", () => {
    for (const group of REGEX_CHEATSHEET) {
      const tokens = group.rows.map((row) => row.token);
      expect(new Set(tokens).size, group.title).toBe(tokens.length);
    }
  });
});

describe("filterCheatsheet", () => {
  it("returns only the Lookaround group for 'look'", () => {
    expect(filterCheatsheet("look").map((group) => group.title)).toEqual(["Lookaround"]);
  });

  it("returns every group for an empty query", () => {
    expect(filterCheatsheet("  ")).toBe(REGEX_CHEATSHEET);
  });

  it("matches tokens and meanings without case and keeps only matching rows", () => {
    const groups = filterCheatsheet("LAZY");
    expect(groups.map((group) => group.title)).toEqual(["Quantifiers"]);
    expect(groups[0].rows.every((row) => /lazy/i.test(row.meaning))).toBe(true);
    expect(filterCheatsheet("\\k<").flatMap((group) => group.rows.map((row) => row.token))).toEqual(["\\k<name>"]);
  });

  it("returns no groups when nothing matches", () => {
    expect(filterCheatsheet("zzzz")).toEqual([]);
  });
});

describe("insertText", () => {
  it("inserts at the caret and puts the caret after the text", () => {
    expect(insertText("ab", 1, 1, "\\d")).toEqual({ value: "a\\db", selectionStart: 3, selectionEnd: 3 });
  });

  it("replaces the selection", () => {
    expect(insertText("abcd", 1, 3, "|")).toEqual({ value: "a|d", selectionStart: 2, selectionEnd: 2 });
  });

  it("appends when the caret is unknown", () => {
    expect(insertText("ab", null, null, "$")).toEqual({ value: "ab$", selectionStart: 3, selectionEnd: 3 });
  });

  it("puts the caret inside an empty body", () => {
    expect(insertText("ab", 1, 1, "()", [1, 1])).toEqual({ value: "a()b", selectionStart: 2, selectionEnd: 2 });
  });

  it("selects a placeholder so typing replaces it", () => {
    const next = insertText("x", 1, 1, "(?<name>)", [3, 7]);
    expect(next.value.slice(next.selectionStart, next.selectionEnd)).toBe("name");
  });
});

describe("insert selection data", () => {
  const EMPTY_BODY = /^(\(|\(\?:|\(\?=|\(\?!|\(\?<=|\(\?<!|\[|\[\^)[)\]]$/;

  it.each(rows.filter((row) => row.insert && EMPTY_BODY.test(row.insert)).map((row) => [row.insert!, row] as const))(
    "%s puts the caret before the closing bracket",
    (insert, row) => {
      expect(row.select).toEqual([insert.length - 1, insert.length - 1]);
    },
  );

  it("selects the word name in a named group", () => {
    const row = rows.find((r) => r.insert === "(?<name>)")!;
    expect(row.insert!.slice(...row.select!)).toBe("name");
  });

  it("keeps the caret after plain tokens", () => {
    const withSelect = rows.filter((row) => row.select).map((row) => row.insert);
    expect(withSelect.sort()).toEqual(["()", "(?!)", "(?:)", "(?<!)", "(?<=)", "(?<name>)", "(?=)", "[]", "[^]"]);
    for (const row of rows) {
      if (!row.select) continue;
      const [start, end] = row.select;
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(row.insert!.length);
    }
  });
});
