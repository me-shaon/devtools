import figlet from "figlet/browser";

/**
 * FIGlet banner text. Only the fonts below ship with the app. Each font file loads on first use,
 * so the tool opens fast and the fonts stay out of the main chunk.
 * Banner3 and ANSI Shadow were left out: their headers name no author or no terms of use.
 */
const FONT_LOADERS = {
  Standard: () => import("figlet/importable-fonts/Standard.js"),
  Slant: () => import("figlet/importable-fonts/Slant.js"),
  Small: () => import("figlet/importable-fonts/Small.js"),
  Big: () => import("figlet/importable-fonts/Big.js"),
  Doom: () => import("figlet/importable-fonts/Doom.js"),
  Block: () => import("figlet/importable-fonts/Block.js"),
} satisfies Record<string, () => Promise<{ default: string }>>;

export type AsciiFont = keyof typeof FONT_LOADERS;
export const ASCII_FONTS = Object.keys(FONT_LOADERS) as AsciiFont[];

export type Layout = "default" | "full" | "fitted";
export type CommentStyle = "none" | "slash" | "hash" | "block";

export const MAX_TEXT_LENGTH = 200;

// Never fetch a missing font from the network. All fonts come from the loaders above.
figlet.defaults({ fetchFontIfMissing: false });

const loaded = new Map<string, Promise<void>>();

function loadFont(font: string): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(FONT_LOADERS, font)) return Promise.reject(new Error(`Unknown font: ${font}`));
  let pending = loaded.get(font);
  if (!pending) {
    pending = FONT_LOADERS[font as AsciiFont]().then((module) => {
      figlet.parseFont(font, module.default);
    });
    // A failed load can try again next time.
    pending.catch(() => loaded.delete(font));
    loaded.set(font, pending);
  }
  return pending;
}

/** Keeps printable ASCII and line breaks. Other characters become `?`, and text after the limit is cut. */
export function prepareText(input: string): { text: string; warning: string } {
  const chars = Array.from(input.replace(/\r\n?/g, "\n").replace(/\t/g, " "));
  const cut = chars.length > MAX_TEXT_LENGTH;
  let replaced = 0;
  const text = chars
    .slice(0, MAX_TEXT_LENGTH)
    .map((char) => {
      if (char === "\n" || (char >= " " && char <= "~")) return char;
      replaced++;
      return "?";
    })
    .join("");
  const warnings: string[] = [];
  if (replaced === 1) warnings.push("1 character is not ASCII. It shows as ?.");
  else if (replaced > 1) warnings.push(`${replaced} characters are not ASCII. They show as ?.`);
  if (cut) warnings.push(`Only the first ${MAX_TEXT_LENGTH} characters are used.`);
  return { text, warning: warnings.join(" ") };
}

function tidy(art: string): string {
  const lines = art.split("\n").map((line) => line.trimEnd());
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  while (lines.length && !lines[0]) lines.shift();
  return lines.join("\n");
}

/** Renders text as FIGlet art. Width breaks the text at spaces to fit. Trailing spaces are removed. */
export async function renderAsciiArt(text: string, font: string, layout: Layout, width?: number): Promise<string> {
  await loadFont(font);
  if (!text.trim()) return "";
  const art = figlet.textSync(text, {
    font,
    horizontalLayout: layout,
    ...(width ? { width, whitespaceBreak: true } : {}),
  });
  return tidy(art);
}

/** Wraps art in a code comment. Blank lines get no trailing space. */
export function wrapAsComment(art: string, style: CommentStyle): string {
  if (!art || style === "none") return art;
  const prefix = (marker: string) =>
    art
      .split("\n")
      .map((line) => `${marker} ${line}`.trimEnd())
      .join("\n");
  if (style === "hash") return prefix("#");
  if (style === "slash") return prefix("//");
  // "*/" inside the art would end the comment early.
  return `/*\n${prefix(" *").replace(/\*\//g, "* /")}\n */`;
}
