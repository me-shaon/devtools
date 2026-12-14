import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ScanText, TriangleAlert } from "lucide-react";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import {
  findNormalizationVariants,
  getNormalizedForms,
  getStringStats,
  inspectCharacters,
  stripFlaggedCharacters,
  type CharFlag,
  type CharInfo,
  type LineEnding,
} from "@/utils/string-inspector";
import { charFrequency, describeEntropy, englishChiSquare, shannonEntropy, type FrequencyRow } from "@/utils/entropy";

const CHAR_LIMIT = 500;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Why do Characters and UTF-16 code units differ?",
    a: "Characters counts what a reader sees (grapheme clusters). A family emoji built with zero-width joiners is one character but many code units. JavaScript `length` reports UTF-16 code units, and databases often limit UTF-8 bytes.",
  },
  {
    q: "Which characters are flagged?",
    a: "Zero-width characters, the byte order mark, no-break and other unusual spaces, bidirectional controls such as RLO, and control characters. These can break comparisons, identifiers, and parsers without being visible.",
  },
  {
    q: "Why are there no Unicode character names?",
    a: "The full Unicode name list is large and the tool runs offline, so only hard-to-see characters get a name. Every character shows its code point, category, and UTF-8 bytes.",
  },
  {
    q: "What does the Normalization section show?",
    a: "Unicode can write one character in more than one way. For example, `é` can be U+00E9 or `e` followed by U+0301. The section shows if the text is already in NFC, NFD, NFKC, and NFKD, and the length of each form. Copy a form to make comparisons and lookups match.",
  },
  {
    q: "Why do two strings that look the same not compare equal?",
    a: "One string can use a composed character and the other a base letter plus a combining mark. The tool warns when your text writes the same character in two ways. Copy the NFC form to use one spelling.",
  },
  {
    q: "What do entropy and chi-square tell me?",
    a: "Shannon entropy measures how evenly the UTF-8 bytes are spread, from 0 to 8 bits per byte. English text is usually near 4 to 5. Base64 is near 6, and compressed or encrypted data is near 8. Short text cannot reach high values. The chi-square score compares the A to Z letters with English letter frequencies. A low score suggests English or a transposition of English. A high score suggests a substitution cipher or other data.",
  },
];

const FLAG_TEXT: Record<CharFlag, string> = {
  invisible: "Invisible",
  control: "Control",
  bidi: "Bidi control",
};

const LINE_ENDING_TEXT: Record<LineEnding, string> = {
  none: "None",
  LF: "LF (Unix)",
  CRLF: "CRLF (Windows)",
  CR: "CR (classic Mac)",
  mixed: "Mixed",
};

const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

function CharRow({ info }: { info: CharInfo }) {
  return (
    <div
      role="row"
      className={`grid grid-cols-[4.5rem_5.5rem_1fr_auto] items-center gap-3 border-b border-border/50 px-4 py-1.5 text-xs ${info.flag ? "bg-warning/10" : ""}`}
    >
      <span role="cell" className={`truncate font-mono ${info.display !== info.char ? "text-2xs text-muted-foreground" : "text-sm"}`}>
        {info.display}
      </span>
      <span role="cell" className="font-mono">{info.hex}</span>
      <span role="cell" className="min-w-0">
        <span className="block truncate">
          {info.flag && <span className="mr-1 font-medium text-warning">{FLAG_TEXT[info.flag]}</span>}
          {info.label ?? info.category}
        </span>
        <span className="block font-mono text-2xs text-muted-foreground">
          {info.utf8}
          {info.flag && ` · first at line ${info.firstLine}, column ${info.firstColumn}`}
        </span>
      </span>
      <span role="cell" className="text-right font-mono text-muted-foreground">×{info.count.toLocaleString()}</span>
    </div>
  );
}

const FREQUENCY_ROW_LIMIT = 500;
const CHART_BARS = 30;
/** Narrowest column that still fits its character label. */
const MIN_BAR_SLOT = 16;

const SYMBOL_NAMES: Record<string, [short: string, long: string]> = {
  " ": ["␣", "Space"],
  "\t": ["⇥", "Tab"],
  "\n": ["↵", "LF"],
  "\r": ["↵", "CR"],
  "\r\n": ["↵", "CRLF"],
};

/** A visible stand-in for whitespace and other invisible symbols. */
function symbolText(symbol: string, short: boolean): string {
  const named = SYMBOL_NAMES[symbol];
  if (named) return short ? named[0] : named[1];
  if (/^[\p{C}\p{Z}]+$/u.test(symbol)) {
    const hex = `U+${symbol.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
    return short ? "·" : hex;
  }
  return symbol;
}

const csvCell = (value: string) => (/[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value);

function frequencyCsv(rows: FrequencyRow[]): string {
  return ["character,count,percent", ...rows.map((r) => `${csvCell(r.symbol)},${r.count},${r.percent.toFixed(4)}`)].join("\n");
}

type SortKey = "symbol" | "count";

function FrequencyChart({ rows: allRows }: { rows: FrequencyRow[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [plotWidth, setPlotWidth] = useState(0);
  const plot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = plot.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setPlotWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Show fewer bars in a narrow pane, so each label stays readable.
  const fit = plotWidth > 0 ? Math.max(5, Math.floor(plotWidth / MIN_BAR_SLOT)) : CHART_BARS;
  const rows = allRows.slice(0, Math.min(CHART_BARS, fit));
  const max = rows[0]?.count ?? 0;
  const summary = rows.slice(0, 5).map((r) => `${symbolText(r.symbol, false)} ${r.count}`).join(", ");
  return (
    <div className="border-b border-border/50 px-4 py-3">
      <div aria-hidden="true" className="mb-2 text-2xs text-muted-foreground">Count</div>
      <div role="img" aria-label={`Bar chart of the ${rows.length} most frequent characters. Top: ${summary}.`} className="flex gap-2">
        <div aria-hidden="true" className="flex h-28 w-8 shrink-0 flex-col justify-between text-right font-mono text-2xs text-muted-foreground">
          <span className="-mt-1.5">{max.toLocaleString()}</span>
          <span className="-mb-1.5">0</span>
        </div>
        <div ref={plot} className="min-w-0 flex-1" onMouseLeave={() => setHovered(null)}>
          <div className="flex h-28 items-end border-y border-border/60">
            {rows.map((row, i) => (
              <div
                key={row.symbol}
                aria-hidden="true"
                className="relative flex h-full min-w-0 flex-1 items-end justify-center px-px"
                onMouseEnter={() => setHovered(i)}
              >
                <div
                  className={`w-full max-w-6 rounded-t bg-primary ${hovered !== null && hovered !== i ? "opacity-60" : ""}`}
                  style={{ height: `${Math.max((row.count / max) * 100, 1)}%` }}
                />
                {hovered === i && (
                  <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded border bg-popover px-2 py-1 text-2xs text-popover-foreground shadow-sm">
                    <span className="font-mono">{symbolText(row.symbol, false)}</span>: {row.count.toLocaleString()} ({row.percent.toFixed(1)}%)
                  </div>
                )}
              </div>
            ))}
          </div>
          <div aria-hidden="true" className="flex pt-1">
            {rows.map((row) => (
              <span key={row.symbol} className="min-w-0 flex-1 overflow-hidden text-center font-mono text-2xs text-muted-foreground">
                {symbolText(row.symbol, true)}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function EntropySection({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(true);
  const [lettersOnly, setLettersOnly] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("count");
  const [ascending, setAscending] = useState(false);

  const entropy = useMemo(() => (open ? shannonEntropy(new TextEncoder().encode(text)) : 0), [open, text]);
  const chiSquare = useMemo(() => (open ? englishChiSquare(text) : Infinity), [open, text]);
  const rows = useMemo(() => (open ? charFrequency(text, { caseSensitive, lettersOnly }) : []), [open, text, caseSensitive, lettersOnly]);

  const sorted = useMemo(() => {
    if (sortKey === "count" && !ascending) return rows;
    const copy = [...rows];
    if (sortKey === "count") copy.reverse();
    else copy.sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0) * (ascending ? 1 : -1));
    return copy;
  }, [rows, sortKey, ascending]);

  const onSort = (key: SortKey) => {
    if (key === sortKey) setAscending((v) => !v);
    else {
      setSortKey(key);
      setAscending(key === "symbol");
    }
  };

  const header = (key: SortKey, label: string, className: string) => {
    const active = sortKey === key;
    return (
      <th scope="col" className={`px-4 py-1.5 font-medium ${className}`} aria-sort={active ? (ascending ? "ascending" : "descending") : "none"}>
        <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => onSort(key)}>
          {label}
          {active && (ascending ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />)}
        </button>
      </th>
    );
  };

  return (
    <>
      <div className="pane-options">
        <button
          type="button"
          className="-ml-1.5 inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 font-medium hover:bg-muted"
          aria-expanded={open}
          aria-controls="string-inspector-entropy"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          Entropy and frequency
        </button>
      </div>
      {open && (
        <div id="string-inspector-entropy">
          <div className="result-row">
            <span className="result-row-label">Shannon entropy</span>
            <span className="result-row-value">
              {entropy.toFixed(2)} bits per byte · {describeEntropy(entropy)}
            </span>
            <span />
          </div>
          <div className="result-row">
            <span className="result-row-label">Chi-square</span>
            <span className="result-row-value">
              {Number.isFinite(chiSquare) ? `${chiSquare.toFixed(1)} against English letters · lower is closer` : "No A to Z letters"}
            </span>
            <span />
          </div>
          <div className="pane-options">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} />
              Case sensitive
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={lettersOnly} onChange={(e) => setLettersOnly(e.target.checked)} />
              Letters only
            </label>
            {rows.length > 0 && <CopyButton value={frequencyCsv(sorted)} label="Copy CSV" ariaLabel="Copy frequency table as CSV" className="ml-auto" />}
          </div>
          {rows.length === 0 ? (
            <div className="pane-options text-muted-foreground">No letters to count.</div>
          ) : (
            <>
              <FrequencyChart rows={rows} />
              {rows.length > FREQUENCY_ROW_LIMIT && (
                <div className="pane-options text-muted-foreground">
                  Showing {FREQUENCY_ROW_LIMIT} of {rows.length.toLocaleString()} rows. The CSV has all rows.
                </div>
              )}
              <table className="w-full text-xs" aria-label="Character frequency">
                <thead className="text-left text-muted-foreground">
                  <tr className="border-b border-border/50">
                    {header("symbol", "Character", "")}
                    {header("count", "Count", "text-right")}
                    <th scope="col" className="px-4 py-1.5 text-right font-medium">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.slice(0, FREQUENCY_ROW_LIMIT).map((row) => (
                    <tr key={row.symbol} className="border-b border-border/50">
                      <td className="px-4 py-1 font-mono">{symbolText(row.symbol, false)}</td>
                      <td className="px-4 py-1 text-right font-mono">{row.count.toLocaleString()}</td>
                      <td className="px-4 py-1 text-right font-mono text-muted-foreground">{row.percent.toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}
    </>
  );
}

export function StringInspector() {
  const [input, setInput] = useState("");
  const text = useDebouncedValue(input);

  const result = useMemo(() => {
    if (!text) return null;
    return { stats: getStringStats(text), chars: inspectCharacters(text, CHAR_LIMIT) };
  }, [text]);

  const normalization = useMemo(
    () => (text ? { forms: getNormalizedForms(text), check: findNormalizationVariants(text) } : null),
    [text],
  );
  const variants = normalization?.check.variants ?? [];

  const cleaned = useMemo(() => (result?.chars.flaggedCount ? stripFlaggedCharacters(text) : ""), [result, text]);

  const statRows: [string, string][] = result
    ? [
        ["Characters", result.stats.graphemes.toLocaleString()],
        ["UTF-16 units", result.stats.codeUnits.toLocaleString()],
        ["Code points", result.stats.codePoints.toLocaleString()],
        ["UTF-8 bytes", result.stats.bytes.toLocaleString()],
        ["Words", result.stats.words.toLocaleString()],
        ["Lines", result.stats.lines.toLocaleString()],
        ["Sentences", result.stats.sentences.toLocaleString()],
        ["Whitespace", result.stats.whitespace.toLocaleString()],
        ["Longest line", `${plural(result.stats.longestLine, "character")} (line ${result.stats.longestLineNumber.toLocaleString()})`],
        ["Line endings", LINE_ENDING_TEXT[result.stats.lineEnding]],
      ]
    : [];

  const statsJson = result ? JSON.stringify(result.stats, null, 2) : "";
  const flagged = result?.chars.flagged ?? [];

  return (
    <ToolWorkspace
      id="string-inspector"
      toolbar={
        <>
          <CopyButton value={statsJson} label="Copy stats" />
          {cleaned && <CopyButton value={cleaned} label="Copy without flagged characters" />}
        </>
      }
      first={
        <EditorPane
          title="Text"
          htmlFor="string-inspector-input"
          scroll={false}
          actions={input ? <button type="button" className="toolbar-text-button" onClick={() => setInput("")}>Clear</button> : undefined}
        >
          <CodeTextarea
            id="string-inspector-input"
            placeholder="Paste text to count characters and find hidden ones"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </EditorPane>
      }
      second={
        <EditorPane title="Inspection">
          {result ? (
            <div className="result-list">
              {flagged.length > 0 && (
                <div className="pane-options text-warning" role="status">
                  <TriangleAlert size={14} aria-hidden="true" />
                  <span>
                    {plural(result.chars.flaggedCount, "hidden or control character")} found:{" "}
                    {flagged.slice(0, 6).map((c) => `${c.abbr ?? c.hex} ×${c.count}`).join(", ")}
                    {flagged.length > 6 && ` and ${flagged.length - 6} more`}
                  </span>
                </div>
              )}
              {variants.length > 0 && (
                <div className="pane-options text-warning" role="status">
                  <TriangleAlert size={14} aria-hidden="true" />
                  <span>
                    {plural(variants.length, "character")} written in more than one way:{" "}
                    {variants.slice(0, 3).map((v) => `${v.nfc} (${v.spellings.map((cps) => cps.join(" ")).join(" or ")})`).join(", ")}
                    {variants.length > 3 && ` and ${variants.length - 3} more`}. They look the same but do not compare equal. Copy the NFC form to use one spelling.
                  </span>
                </div>
              )}
              {statRows.map(([label, value]) => (
                <div key={label} className="result-row">
                  <span className="result-row-label">{label}</span>
                  <span className="result-row-value">{value}</span>
                  <span />
                </div>
              ))}
              <EntropySection text={text} />
              <div className="pane-options">
                <span className="font-medium">Normalization</span>
              </div>
              {normalization?.check.truncated && (
                <div className="pane-options text-muted-foreground">
                  The check for characters written in more than one way covered only the first{" "}
                  {normalization.check.checked.toLocaleString()} characters.
                </div>
              )}
              {normalization?.forms.map((f) => (
                <div key={f.form} className="result-row">
                  <span className="result-row-label">{f.form}</span>
                  <span className="result-row-value">
                    {f.same ? "Same as input" : "Differs from input"} · {plural(f.codePoints, "code point")}, {plural(f.codeUnits, "UTF-16 unit")},{" "}
                    {plural(f.bytes, "byte")}
                  </span>
                  <CopyButton value={f.value} iconOnly label={`Copy ${f.form}`} />
                </div>
              ))}
              <div className="pane-options">
                <span className="font-medium" id="string-inspector-chars">
                  Characters ({result.chars.distinct.toLocaleString()} distinct)
                </span>
              </div>
              {result.chars.truncated && (
                <div className="pane-options text-muted-foreground">
                  Showing the first {CHAR_LIMIT} distinct characters. Flagged characters past this point are still counted above.
                </div>
              )}
              <div role="table" aria-labelledby="string-inspector-chars">
                {result.chars.chars.map((info) => (
                  <CharRow key={info.codePoint} info={info} />
                ))}
              </div>
            </div>
          ) : (
            <PaneEmpty
              icon={<ScanText size={20} aria-hidden="true" />}
              title="Statistics appear here"
              hint="Hidden characters such as zero-width spaces are flagged."
            />
          )}
        </EditorPane>
      }
      status={
        result ? (
          <>
            <span>{plural(result.stats.graphemes, "character")}</span>
            <span>{plural(result.stats.bytes, "byte")}</span>
            {result.chars.flaggedCount > 0 ? (
              <span className="text-warning">{result.chars.flaggedCount.toLocaleString()} flagged</span>
            ) : (
              <span className="text-success">No hidden characters</span>
            )}
          </>
        ) : (
          <span>Ready</span>
        )
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
