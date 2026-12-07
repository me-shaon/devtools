import { describe, expect, it } from "vitest";
import { ASCII_FONTS, MAX_TEXT_LENGTH, prepareText, renderAsciiArt, wrapAsComment } from "@/utils/ascii-art";

// npx figlet -f Standard Hi, with trailing spaces and the blank last row removed.
const HI_STANDARD = ["  _   _ _", " | | | (_)", " | |_| | |", " |  _  | |", " |_| |_|_|"].join("\n");

describe("renderAsciiArt", () => {
  it("matches the figlet CLI for Hi in Standard", async () => {
    expect(await renderAsciiArt("Hi", "Standard", "default")).toBe(HI_STANDARD);
  });

  it.each(ASCII_FONTS)("renders A in %s", async (font) => {
    const art = await renderAsciiArt("A", font, "default");
    expect(art.split("\n").length).toBeGreaterThan(1);
    expect(art.trim()).not.toBe("");
  });

  it("gives wider output for full width than for the default layout", async () => {
    const fitted = await renderAsciiArt("Hi", "Standard", "default");
    const full = await renderAsciiArt("Hi", "Standard", "full");
    expect(full.split("\n")[1].length).toBeGreaterThan(fitted.split("\n")[1].length);
  });

  it("breaks text at spaces to fit the width", async () => {
    const wide = await renderAsciiArt("Hello World", "Standard", "default");
    const narrow = await renderAsciiArt("Hello World", "Standard", "default", 40);
    expect(Math.max(...narrow.split("\n").map((line) => line.length))).toBeLessThanOrEqual(40);
    expect(narrow.split("\n").length).toBeGreaterThan(wide.split("\n").length);
  });

  it("renders each input line as its own banner", async () => {
    const one = await renderAsciiArt("A", "Standard", "default");
    const two = await renderAsciiArt("A\nB", "Standard", "default");
    expect(two.split("\n").length).toBeGreaterThan(one.split("\n").length);
  });

  it("returns an empty string for empty text", async () => {
    expect(await renderAsciiArt("", "Standard", "default")).toBe("");
  });

  it("rejects an unknown font", async () => {
    await expect(renderAsciiArt("A", "Nope", "default")).rejects.toThrow("Unknown font");
  });
});

describe("prepareText", () => {
  it("keeps printable ASCII", () => {
    expect(prepareText("Hello, World!")).toEqual({ text: "Hello, World!", warning: "" });
  });

  it("replaces non-ASCII characters with ? and warns", () => {
    const result = prepareText("Café 🚀");
    expect(result.text).toBe("Caf? ?");
    expect(result.warning).toBe("2 characters are not ASCII. They show as ?.");
  });

  it("uses the singular for one character", () => {
    expect(prepareText("é").warning).toBe("1 character is not ASCII. It shows as ?.");
  });

  it("turns tabs into spaces and keeps line breaks", () => {
    expect(prepareText("a\tb\r\nc").text).toBe("a b\nc");
  });

  it("cuts text after the limit and warns", () => {
    const result = prepareText("x".repeat(MAX_TEXT_LENGTH + 5));
    expect(result.text).toHaveLength(MAX_TEXT_LENGTH);
    expect(result.warning).toBe(`Only the first ${MAX_TEXT_LENGTH} characters are used.`);
  });
});

describe("wrapAsComment", () => {
  it("returns the art unchanged for none", () => {
    expect(wrapAsComment("x\ny", "none")).toBe("x\ny");
  });

  it("prefixes each line with # for hash", () => {
    expect(wrapAsComment("x\ny", "hash")).toBe("# x\n# y");
  });

  it("prefixes each line with // for slash", () => {
    expect(wrapAsComment("x\ny", "slash")).toBe("// x\n// y");
  });

  it("wraps the art in a block comment", () => {
    expect(wrapAsComment("x\ny", "block")).toBe("/*\n * x\n * y\n */");
  });

  it("leaves no trailing space on blank lines", () => {
    expect(wrapAsComment("x\n\ny", "hash")).toBe("# x\n#\n# y");
  });

  it("keeps */ in the art from closing a block comment", () => {
    expect(wrapAsComment("a*/b", "block")).toBe("/*\n * a* /b\n */");
  });

  it("returns an empty string for empty art", () => {
    expect(wrapAsComment("", "hash")).toBe("");
  });
});
