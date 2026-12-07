import { useEffect, useMemo, useRef, useState } from "react";
import { TypeOutline } from "lucide-react";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  ASCII_FONTS,
  prepareText,
  renderAsciiArt,
  wrapAsComment,
  type AsciiFont,
  type CommentStyle,
  type Layout,
} from "@/utils/ascii-art";
import { CopyButton } from "./CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "./ToolWorkspace";

const SELECT_CLASS = "h-8 rounded-md border border-input bg-background px-2 pr-7 text-sm text-foreground";
const PRE_CLASS = "w-max min-w-full select-text whitespace-pre p-4 font-mono text-xs leading-tight";

const LAYOUTS: { value: Layout; label: string }[] = [
  { value: "default", label: "Font default" },
  { value: "fitted", label: "Fitted" },
  { value: "full", label: "Full width" },
];

const WIDTHS = ["auto", "80", "100", "120"] as const;
type Width = (typeof WIDTHS)[number];

const COMMENTS: { value: CommentStyle; label: string }[] = [
  { value: "none", label: "No comment" },
  { value: "slash", label: "// comment" },
  { value: "hash", label: "# comment" },
  { value: "block", label: "/* */ comment" },
];

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "What do the layouts do?",
    a: "Font default uses the spacing the font designer chose. Most fonts overlap letters a little. Fitted moves letters together until they touch. Full width keeps each letter at its full width.",
  },
  {
    q: "What does the width do?",
    a: "The art breaks at spaces to stay inside the width. A single word wider than the width still goes past it. Auto keeps each line of text on one row.",
  },
  {
    q: "Why do some characters show as a question mark?",
    a: "The fonts only have ASCII letters, digits, and symbols. Other characters, such as accents and emoji, become ?.",
  },
  {
    q: "Where do the fonts come from?",
    a: "They are FIGlet fonts by Glenn Chappell and Frans de Vries. They ship with the app and load only when you open this tool. Nothing is downloaded.",
  },
];

interface Rendered {
  key: string;
  art: Record<string, string>;
  error: string;
}

export function AsciiArt() {
  const [input, setInput] = useState("");
  const [font, setFont] = useState<AsciiFont>("Standard");
  const [layout, setLayout] = useState<Layout>("default");
  const [width, setWidth] = useState<Width>("auto");
  const [comment, setComment] = useState<CommentStyle>("none");
  const [showAll, setShowAll] = useState(false);
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const request = useRef(0);

  const debounced = useDebouncedValue(input, 150);
  const prepared = useMemo(() => prepareText(debounced), [debounced]);
  const fonts = useMemo(() => (showAll ? ASCII_FONTS : [font]), [showAll, font]);
  const columns = width === "auto" ? undefined : Number(width);
  // A key for the inputs of a result, so a stale result never shows for new inputs.
  const key = JSON.stringify([prepared.text, fonts, layout, columns]);
  const hasText = prepared.text.trim().length > 0;

  useEffect(() => {
    if (!hasText) return;
    const id = ++request.current;
    Promise.all(fonts.map((name) => renderAsciiArt(prepared.text, name, layout, columns)))
      .then((list) => {
        if (id === request.current) setRendered({ key, art: Object.fromEntries(fonts.map((name, i) => [name, list[i]])), error: "" });
      })
      .catch((e: Error) => {
        if (id === request.current) setRendered({ key, art: {}, error: e.message || "Could not load the font." });
      });
  }, [hasText, fonts, prepared.text, layout, columns, key]);

  const fresh = input.trim() && hasText && rendered?.key === key ? rendered : null;
  // While new art renders, the last art stays on screen so the pane does not flicker as you type.
  const current =
    fresh ?? (input.trim() && rendered && !rendered.error && fonts.every((name) => name in rendered.art) ? rendered : null);
  const pending = input.trim().length > 0 && !current;
  const output = current && !current.error ? wrapAsComment(current.art[font] ?? "", comment) : "";

  const pickFont = (name: AsciiFont) => {
    setFont(name);
    setShowAll(false);
  };

  return (
    <ToolWorkspace
      wrapToolbar
      id="ascii-art"
      toolbar={
        <>
          <select className={SELECT_CLASS} aria-label="Font" value={font} onChange={(e) => setFont(e.target.value as AsciiFont)}>
            {ASCII_FONTS.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select className={SELECT_CLASS} aria-label="Layout" value={layout} onChange={(e) => setLayout(e.target.value as Layout)}>
            {LAYOUTS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <select className={SELECT_CLASS} aria-label="Width" value={width} onChange={(e) => setWidth(e.target.value as Width)}>
            {WIDTHS.map((value) => (
              <option key={value} value={value}>
                {value === "auto" ? "Auto width" : `${value} columns`}
              </option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            aria-label="Comment style"
            value={comment}
            onChange={(e) => setComment(e.target.value as CommentStyle)}
          >
            {COMMENTS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </>
      }
      notice={
        current?.error ? (
          <div className="workspace-notice" data-tone="error" role="alert">
            {current.error}
          </div>
        ) : input.trim() && prepared.warning ? (
          <div className="workspace-notice" data-tone="warning" role="status">
            {prepared.warning}
          </div>
        ) : undefined
      }
      first={
        <EditorPane
          title="Text"
          htmlFor="ascii-art-input"
          scroll={false}
          actions={
            input ? (
              <button type="button" className="toolbar-text-button" onClick={() => setInput("")}>
                Clear
              </button>
            ) : undefined
          }
        >
          <CodeTextarea
            id="ascii-art-input"
            wrap="soft"
            placeholder="Hello World"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            autoFocus
          />
        </EditorPane>
      }
      second={
        <EditorPane
          title={showAll ? "All fonts" : "Art"}
          actions={
            input.trim() ? (
              <>
                <button
                  type="button"
                  className="toolbar-text-button"
                  aria-pressed={showAll}
                  onClick={() => setShowAll((shown) => !shown)}
                >
                  {showAll ? "Show one font" : "Show all fonts"}
                </button>
                {!showAll && output ? <CopyButton value={output} ariaLabel="Copy art" /> : null}
              </>
            ) : undefined
          }
        >
          {!input.trim() ? (
            <PaneEmpty icon={<TypeOutline size={20} aria-hidden="true" />} title="No text yet" hint="Type a word or a short phrase." />
          ) : pending ? (
            <PaneEmpty title="Rendering" />
          ) : current?.error ? (
            <PaneEmpty title="Check the font" />
          ) : showAll ? (
            <ul aria-label="All fonts" className="divide-y divide-border">
              {ASCII_FONTS.map((name) => (
                <li key={name} className="py-2">
                  <div className="flex min-h-6 items-center gap-2 px-4 text-xs">
                    <span className="font-medium">{name}</span>
                    {name === font ? (
                      <span className="text-muted-foreground">Selected</span>
                    ) : (
                      <button type="button" className="toolbar-text-button" aria-label={`Use ${name}`} onClick={() => pickFont(name)}>
                        Use
                      </button>
                    )}
                  </div>
                  <pre aria-label={`${name} art`} className={PRE_CLASS}>
                    {wrapAsComment(current?.art[name] ?? "", comment)}
                  </pre>
                </li>
              ))}
            </ul>
          ) : (
            <pre aria-label="Art" tabIndex={0} className={PRE_CLASS}>
              {output}
            </pre>
          )}
        </EditorPane>
      }
      status={output && !showAll ? <span>{`${output.split("\n").length} lines · ${Math.max(...output.split("\n").map((line) => line.length))} columns`}</span> : undefined}
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
