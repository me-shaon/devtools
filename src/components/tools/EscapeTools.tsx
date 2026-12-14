import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import {
  convertIdn,
  decodeBackslash,
  decodeBacon,
  decodeBinary,
  decodeBraille,
  decodeHex,
  decodeHtml,
  decodeMorse,
  decodeNato,
  decodeUnicode,
  encodeBackslash,
  encodeBacon,
  encodeBinary,
  encodeBraille,
  encodeHex,
  encodeHtml,
  encodeMorse,
  encodeNato,
  encodeUnicode,
  type BaconVariant,
  type EscapeResult,
} from "@/utils/escape";

type Mode = "html" | "backslash" | "unicode" | "hex" | "binary" | "nato" | "morse" | "bacon" | "braille" | "punycode";
type Direction = "encode" | "decode";

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Is decoding HTML safe for untrusted input?",
    a: "Yes. The decoder replaces character references such as `&lt;` and `&#x1F600;` with plain text. It never parses markup or runs scripts. Unknown entity names are left as written.",
  },
  {
    q: "What is the difference between Backslash and Unicode?",
    a: "Backslash escapes quotes, backslashes, and control characters so text fits in a JavaScript or JSON string. Unicode writes non-ASCII characters as `\\uXXXX` so the text is pure ASCII.",
  },
  {
    q: "Which hex formats can I decode?",
    a: "Plain digits such as `48656c6c6f`, bytes split by spaces, colons, commas, or dashes, and bytes with `0x` or `\\x` prefixes. The bytes must be valid UTF-8.",
  },
  {
    q: "How does binary work?",
    a: "Encode writes each UTF-8 byte of the text as 8 bits, so `Hi` becomes `01001000 01101001`. Decode ignores spaces and line breaks. The bit count must be a multiple of 8.",
  },
  {
    q: "How does NATO spell text?",
    a: "Each letter and digit becomes its ICAO code word, such as `Alfa`, `Juliett`, `X-ray`, and `Nine`. A space becomes `(space)`. Other characters stay as they are, in quotes, such as `\"-\"`.",
  },
  {
    q: "What can NATO decode read?",
    a: "Decode ignores case and accepts `Alpha`, `Juliet`, `Xray`, `Niner`, `Tree`, `Fower`, and `Fife`. Spaces, commas, and line breaks split the words. A quoted character such as `\",\"` stands for itself. Letters come back in uppercase, so letter case is lost.",
  },
  {
    q: "How does NATO handle line breaks?",
    a: "Encode writes `(newline)` and starts a new output line. Decode turns `(newline)` into a line break. A plain line break in the code words only splits words.",
  },
  {
    q: "Which Morse code does the tool use?",
    a: "The ITU table for letters, digits, and punctuation, plus the common codes for `!`, `&`, `;`, `_`, and `$`. Encode puts a space between letters and ` / ` between words. You can change the symbols in the toolbar.",
  },
  {
    q: "What can Morse decode read?",
    a: "Words can be split by `/` or by 3 or more spaces. Decode also reads `·` and `•` as dots, and `−` and `_` as dashes. Letters come back in uppercase.",
  },
  {
    q: "What is the difference between the two Bacon alphabets?",
    a: "The 24-letter alphabet is the classic one. I and J share one code, and U and V share one code. The 26-letter alphabet gives each letter its own code. Decode reads A and B or 0 and 1, and ignores all other characters.",
  },
  {
    q: "Which braille does the tool write?",
    a: "Grade 1 Unified English Braille, as Unicode braille cells. `⠠` marks a capital letter and `⠼` starts a number. Grade 2 contractions are not used. Characters that have no cell stay as they are.",
  },
  {
    q: "What does Punycode do?",
    a: "It converts internationalized domain names to the ASCII form that DNS uses. Each label converts on its own, so `münchen.de` becomes `xn--mnchen-3ya.de`. Encode lowercases and NFC normalizes each label first. Decode shows an error for an invalid `xn--` label.",
  },
  {
    q: "Can I convert a full URL or an email address?",
    a: "Yes. The tool converts only the domain part. The scheme, user name, port, path, and query stay as you wrote them. Put one domain, URL, or email address on each line.",
  },
];

const MODE_LABELS: Record<Mode, string> = {
  html: "HTML",
  backslash: "Backslash",
  unicode: "Unicode",
  hex: "Hex",
  binary: "Binary",
  nato: "NATO",
  morse: "Morse",
  bacon: "Bacon",
  braille: "Braille",
  punycode: "Punycode",
};

const CODE_TITLES: Partial<Record<Mode, string>> = {
  binary: "Binary",
  nato: "Code words",
  morse: "Morse code",
  bacon: "Ciphertext",
  braille: "Braille",
};

const PLACEHOLDERS: Record<Mode, Record<Direction, string>> = {
  html: { encode: 'Enter text to escape (e.g., <a href="x">Tom & Jerry</a>)', decode: "Enter HTML entities (e.g., &lt;p&gt;caf&eacute; &#x1F600;&lt;/p&gt;)" },
  backslash: { encode: 'Enter text to escape (e.g., He said "hi"\\n)', decode: "Enter an escaped string (e.g., line 1\\nline 2\\t\\u00e9)" },
  unicode: { encode: "Enter text to escape (e.g., café 😀)", decode: "Enter Unicode escapes (e.g., caf\\u00e9 \\u{1F600})" },
  hex: { encode: "Enter text to convert to hex (e.g., Hello)", decode: "Enter hex bytes (e.g., 48 65 6c 6c 6f)" },
  binary: { encode: "Enter text to convert to binary (e.g., Hi)", decode: "Enter binary bytes (e.g., 01001000 01101001)" },
  nato: { encode: "Enter text to spell (e.g., Hi 7)", decode: "Enter code words (e.g., Hotel India (space) Seven)" },
  morse: { encode: "Enter text to convert to Morse code (e.g., SOS)", decode: "Enter Morse code (e.g., ... --- ...)" },
  bacon: { encode: "Enter text to encode (e.g., Hello)", decode: "Enter A/B or 0/1 groups (e.g., AABBB AABAA)" },
  braille: { encode: "Enter text to convert to braille (e.g., Hi 5)", decode: "Enter Unicode braille (e.g., ⠠⠓⠊ ⠼⠑)" },
  punycode: {
    encode: "Enter a domain, URL, or email address, one per line (e.g., münchen.de)",
    decode: "Enter a Punycode domain, URL, or email address, one per line (e.g., xn--mnchen-3ya.de)",
  },
};

const BRAILLE_STYLE = { fontSize: 22, lineHeight: "34px" };

// Show spaces in the Morse gap fields, because a plain space is invisible
const OPEN_BOX = "\u2423";
const showSpaces = (text: string) => text.replace(/ /g, OPEN_BOX);
const readSpaces = (text: string) => text.replace(/\u2423/g, " ");

export function EscapeTools() {
  const [mode, setMode] = useState<Mode>("html");
  const [direction, setDirection] = useState<Direction>("encode");
  const [input, setInput] = useState("");
  const [htmlNonAscii, setHtmlNonAscii] = useState(false);
  const [unicodeBraces, setUnicodeBraces] = useState(false);
  const [unicodeAll, setUnicodeAll] = useState(false);
  const [hexSpaced, setHexSpaced] = useState(true);
  const [hexUpper, setHexUpper] = useState(false);
  const [binarySpaced, setBinarySpaced] = useState(true);
  const [morseDot, setMorseDot] = useState(".");
  const [morseDash, setMorseDash] = useState("-");
  const [morseLetterGap, setMorseLetterGap] = useState(" ");
  const [morseWordGap, setMorseWordGap] = useState(" / ");
  const [baconVariant, setBaconVariant] = useState<BaconVariant>("24");
  const text = useDebouncedValue(input);

  const result = useMemo<EscapeResult>(() => {
    if (!text) return { ok: true, value: "" };
    const encode = direction === "encode";
    switch (mode) {
      case "html":
        return encode ? { ok: true, value: encodeHtml(text, { nonAscii: htmlNonAscii }) } : { ok: true, value: decodeHtml(text) };
      case "backslash":
        return encode ? { ok: true, value: encodeBackslash(text) } : decodeBackslash(text);
      case "unicode":
        return encode ? { ok: true, value: encodeUnicode(text, { braces: unicodeBraces, all: unicodeAll }) } : decodeUnicode(text);
      case "hex":
        return encode ? { ok: true, value: encodeHex(text, { spaced: hexSpaced, uppercase: hexUpper }) } : decodeHex(text);
      case "binary":
        return encode ? { ok: true, value: encodeBinary(text, { spaced: binarySpaced }) } : decodeBinary(text);
      case "nato":
        return encode ? { ok: true, value: encodeNato(text) } : decodeNato(text);
      case "morse": {
        const symbols = { dot: morseDot, dash: morseDash, letterGap: morseLetterGap, wordGap: morseWordGap };
        return encode ? encodeMorse(text, symbols) : decodeMorse(text, symbols);
      }
      case "bacon":
        return encode ? { ok: true, value: encodeBacon(text, baconVariant) } : decodeBacon(text, baconVariant);
      case "braille":
        return encode ? { ok: true, value: encodeBraille(text) } : decodeBraille(text);
      case "punycode":
        return convertIdn(text, encode ? "toAscii" : "toUnicode");
    }
  }, [text, mode, direction, htmlNonAscii, unicodeBraces, unicodeAll, hexSpaced, hexUpper, binarySpaced, morseDot, morseDash, morseLetterGap, morseWordGap, baconVariant]);

  const output = "value" in result ? result.value : "";
  const error = "error" in result ? result.error : "";
  const encoding = direction === "encode";
  const punycode = mode === "punycode";
  // Code modes name the code form, because "escaped" does not fit them
  const codeTitle = CODE_TITLES[mode] ?? "";
  const outputTitle = codeTitle ? (encoding ? codeTitle : "Text") : punycode ? (encoding ? "ASCII" : "Unicode") : encoding ? "Escaped" : "Unescaped";
  const inputTitle = codeTitle ? (encoding ? "Text" : codeTitle) : punycode ? (encoding ? "Domain" : "Punycode domain") : encoding ? "Text" : mode === "hex" ? "Hex" : "Escaped text";
  // Braille cells are hard to read at the code font size
  const brailleIn = mode === "braille" && !encoding && input ? BRAILLE_STYLE : undefined;
  const brailleOut = mode === "braille" && encoding ? BRAILLE_STYLE : undefined;
  const outputNoun = codeTitle ? outputTitle : `${outputTitle} text`;

  // Move the result into the input and reverse the direction
  const swap = () => {
    setInput(output);
    setDirection(encoding ? "decode" : "encode");
  };

  const option = (id: string, label: string, checked: boolean, onChange: (next: boolean) => void) => (
    <label className="option-switch indent-control" htmlFor={id}>
      {label}
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </label>
  );

  const symbolField = (id: string, label: string, value: string, onChange: (next: string) => void, visibleSpaces = false) => (
    <label className="indent-control" htmlFor={id}>
      {label}
      <Input
        id={id}
        className="h-7 w-14 font-mono text-xs"
        value={visibleSpaces ? showSpaces(value) : value}
        onChange={(e) => onChange(visibleSpaces ? readSpaces(e.target.value) : e.target.value)}
        spellCheck={false}
        autoComplete="off"
      />
    </label>
  );

  return (
    <ToolWorkspace
      id="escape-tools"
      wrapToolbar
      toolbar={
        <>
          <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
            <TabsList aria-label="Format" className="h-auto flex-wrap justify-start">
              {(Object.keys(MODE_LABELS) as Mode[]).map((m) => (
                <TabsTrigger key={m} value={m}>{MODE_LABELS[m]}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Tabs value={direction} onValueChange={(v) => setDirection(v as Direction)} className="indent-control">
            <TabsList aria-label="Direction">
              <TabsTrigger value="encode">Encode</TabsTrigger>
              <TabsTrigger value="decode">Decode</TabsTrigger>
            </TabsList>
          </Tabs>
          {encoding && mode === "html" && option("escape-html-non-ascii", "Escape non-ASCII", htmlNonAscii, setHtmlNonAscii)}
          {encoding && mode === "unicode" && (
            <>
              {option("escape-unicode-braces", "Use \\u{…}", unicodeBraces, setUnicodeBraces)}
              {option("escape-unicode-all", "Escape ASCII too", unicodeAll, setUnicodeAll)}
            </>
          )}
          {encoding && mode === "hex" && (
            <>
              {option("escape-hex-spaced", "Space between bytes", hexSpaced, setHexSpaced)}
              {option("escape-hex-upper", "Uppercase", hexUpper, setHexUpper)}
            </>
          )}
          {encoding && mode === "binary" && option("escape-binary-spaced", "Space between bytes", binarySpaced, setBinarySpaced)}
          {mode === "morse" && (
            <>
              {symbolField("escape-morse-dot", "Dot", morseDot, setMorseDot)}
              {symbolField("escape-morse-dash", "Dash", morseDash, setMorseDash)}
              {symbolField("escape-morse-letter-gap", "Letter gap", morseLetterGap, setMorseLetterGap, true)}
              {symbolField("escape-morse-word-gap", "Word gap", morseWordGap, setMorseWordGap, true)}
            </>
          )}
          {mode === "bacon" && (
            <label className="indent-control">
              Alphabet
              <select aria-label="Alphabet" value={baconVariant} onChange={(e) => setBaconVariant(e.target.value as BaconVariant)}>
                <option value="24">24 letters (classic)</option>
                <option value="26">26 letters</option>
              </select>
            </label>
          )}
          <button type="button" className="toolbar-text-button" onClick={swap} disabled={!output}>
            Swap
          </button>
        </>
      }
      notice={error ? <div className="workspace-notice" data-tone="error" role="alert">{error}</div> : undefined}
      first={
        <EditorPane
          title={inputTitle}
          htmlFor="escape-input"
          scroll={false}
          actions={input ? <button type="button" className="toolbar-text-button" onClick={() => setInput("")}>Clear</button> : undefined}
        >
          <CodeTextarea id="escape-input" placeholder={PLACEHOLDERS[mode][direction]} value={input} onChange={(e) => setInput(e.target.value)} style={brailleIn} />
        </EditorPane>
      }
      second={
        <EditorPane
          title={outputTitle}
          htmlFor={output ? "escape-output" : undefined}
          scroll={false}
          actions={<CopyButton value={output} label="Copy" ariaLabel={`Copy ${outputNoun.toLowerCase()}`} />}
        >
          {output ? <CodeTextarea id="escape-output" value={output} readOnly style={brailleOut} /> : <PaneEmpty title={`${outputNoun} appears here`} />}
        </EditorPane>
      }
      status={
        error ? (
          <span className="text-destructive">Invalid input</span>
        ) : output ? (
          <span>{text.length.toLocaleString()} → {output.length.toLocaleString()} characters</span>
        ) : (
          <span>Ready</span>
        )
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
