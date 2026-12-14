import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { ChevronDown, ChevronUp, Download, FileUp } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CopyButton } from "@/components/tools/CopyButton";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CodeTextarea, EditorPane, PaneEmpty, PaneOpenFile, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { saveFile } from "@/lib/desktop";
import { blobSource } from "@/utils/byte-source";
import {
  MAX_DUMP_BYTES,
  byteToAscii,
  byteToHex,
  bytesToHex,
  findBytes,
  findLastBytes,
  formatOffset,
  hexDump,
  parseHexDump,
  parseOffset,
  parseSearch,
  toCArray,
} from "@/utils/hexdump";

type RowWidth = 8 | 16 | 32;
type GroupSize = 1 | 2 | 4 | 8;
type SearchMode = "hex" | "text";

interface Selection {
  anchor: number;
  focus: number;
}

const ROW_HEIGHT = 20;
const OVERSCAN = 8;
// Browsers cap element height (Firefox near 17.9 million px). Taller content scrolls in scaled steps.
const MAX_SCROLL_HEIGHT = 8_000_000;
// jsdom has no layout, so the grid assumes this height until it can measure.
const FALLBACK_VIEWPORT = 600;
const COPY_LIMIT = 4 * 1024 * 1024;
const MIB = 1024 * 1024;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Which dump formats can I paste?",
    a: "Turn on Text is a hex dump. Then paste the output of xxd, hexdump -C, or od -tx1. Plain hex with spaces, commas, or 0x prefixes also works, and so does a C array from xxd -i. Offsets and the ASCII column are ignored.",
  },
  {
    q: "How do I select bytes?",
    a: "Click a byte. Shift-click or drag to select a range. When the byte grid has focus, the arrow keys move the selection and Shift with an arrow key extends it. Page Up, Page Down, Home, and End also work.",
  },
  {
    q: "How are the values under the grid read?",
    a: "They are read from the first selected byte, as unsigned 8, 16, and 32-bit integers in little-endian (LE) and big-endian (BE) order. UTF-8 shows the selected bytes as text.",
  },
  {
    q: "How do I search?",
    a: "Enter hex bytes such as 6c 6c, or choose Text and enter text. Press Enter or the arrow buttons to go to the next or previous match. The search starts again at the other end of the data.",
  },
  {
    q: "How do I go to an offset?",
    a: "Enter the offset and press Enter. Use 0x1F or 1f for hex, and 31 for decimal.",
  },
  {
    q: "How large can a file be?",
    a: "Up to 64 MiB. The grid draws only the rows on screen, so large files scroll fast. Copy works for up to 4 MiB.",
  },
  {
    q: "Is my file uploaded?",
    a: "No. The file is read on this device.",
  },
];

/** Characters in the hex column of a full row. */
const hexColumnWidth = (bytesPerRow: number, groupSize: number) => bytesPerRow * 2 + bytesPerRow / groupSize - 1;

const selectionRange = (s: Selection) => ({ start: Math.min(s.anchor, s.focus), end: Math.max(s.anchor, s.focus) });

/** The values that the bytes at `start` stand for, for the bar under the grid. */
function readValues(bytes: Uint8Array, start: number, end: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const left = bytes.length - start;
  const text = new TextDecoder().decode(bytes.subarray(start, Math.min(end + 1, start + 256)));
  return {
    u8: String(bytes[start]),
    u16le: left >= 2 ? String(view.getUint16(start, true)) : "",
    u16be: left >= 2 ? String(view.getUint16(start, false)) : "",
    u32le: left >= 4 ? String(view.getUint32(start, true)) : "",
    u32be: left >= 4 ? String(view.getUint32(start, false)) : "",
    // Show control characters as dots, so the text stays on one line.
    utf8: JSON.stringify(Array.from(text, (c) => (c < " " || c === "\x7f" ? "." : c)).join("")),
  };
}

interface RowProps {
  data: Uint8Array;
  row: number;
  bytesPerRow: RowWidth;
  groupSize: GroupSize;
  uppercase: boolean;
  /** Selected range inside this row, or -1 when the row has no selected byte. */
  selStart: number;
  selEnd: number;
  /** Hovered offset inside this row, or -1. */
  hover: number;
  top: number;
}

const HexRow = memo(function HexRow({ data, row, bytesPerRow, groupSize, uppercase, selStart, selEnd, hover, top }: RowProps) {
  const first = row * bytesPerRow;
  const last = Math.min(first + bytesPerRow, data.length);
  const hex = [];
  const ascii = [];
  for (let at = first; at < last; at++) {
    const i = at - first;
    const selected = selStart !== -1 && at >= selStart && at <= selEnd;
    const flags = { "data-offset": at, "data-selected": selected || undefined, "data-hover": at === hover || undefined };
    // A space between groups, as in xxd. The hex column then reads like the xxd text.
    const groupStart = i > 0 && i % groupSize === 0;
    if (groupStart) hex.push(<span key={`gap${at}`} data-selected={selected && at > selStart ? "" : undefined} className="hex-gap"> </span>);
    hex.push(
      <span key={at} className="hex-byte" data-group-start={groupStart ? "" : undefined} {...flags}>
        {byteToHex(data[at], uppercase)}
      </span>,
    );
    ascii.push(
      <span key={at} className="hex-char" {...flags}>
        {byteToAscii(data[at])}
      </span>,
    );
  }
  return (
    <div className="hex-row" data-row={row} style={{ top }}>
      <span className="hex-offset">{formatOffset(first)}</span>
      <span className="hex-cells" data-part="hex" style={{ width: `${hexColumnWidth(bytesPerRow, groupSize)}ch` }}>
        {hex}
      </span>
      <span className="hex-ascii" data-part="ascii">
        {ascii}
      </span>
    </div>
  );
});

interface GridProps {
  data: Uint8Array;
  bytesPerRow: RowWidth;
  groupSize: GroupSize;
  uppercase: boolean;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
}

/** A virtual grid: it draws only the rows in view, so files of many megabytes scroll smoothly. */
function HexGrid({ data, bytesPerRow, groupSize, uppercase, selection, onSelect }: GridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(FALLBACK_VIEWPORT);
  const [hover, setHover] = useState(-1);
  const dragging = useRef(false);

  const rowCount = Math.ceil(data.length / bytesPerRow);
  const contentHeight = rowCount * ROW_HEIGHT;
  const scrollHeight = Math.min(contentHeight, MAX_SCROLL_HEIGHT);
  // Scrolling 1 px moves the content `scale` px. It is 1 unless the content is taller than the cap.
  const scale = scrollHeight > viewport ? Math.max(1, (contentHeight - viewport) / (scrollHeight - viewport)) : 1;
  const contentTop = scrollTop * scale;
  const firstRow = Math.max(0, Math.floor(contentTop / ROW_HEIGHT) - OVERSCAN);
  const lastRow = Math.min(rowCount - 1, Math.ceil((contentTop + viewport) / ROW_HEIGHT) + OVERSCAN);
  const rowsInView = Math.max(1, Math.floor(viewport / ROW_HEIGHT));

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (el.clientHeight > 0) setViewport(el.clientHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A new file starts at the top.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    setScrollTop(0);
  }, [data]);

  const focus = selection?.focus ?? -1;
  // Keep the focused byte in view after a key press, search, or jump.
  useEffect(() => {
    const el = scroller.current;
    if (!el || focus < 0) return;
    const row = Math.floor(focus / bytesPerRow);
    const top = el.scrollTop * scale;
    let next: number | null = null;
    if (row * ROW_HEIGHT < top) next = row * ROW_HEIGHT;
    else if ((row + 1) * ROW_HEIGHT > top + viewport) next = (row + 1) * ROW_HEIGHT - viewport;
    if (next === null) return;
    el.scrollTop = next / scale;
    setScrollTop(el.scrollTop);
  }, [focus, bytesPerRow, scale, viewport]);

  const offsetAt = (target: EventTarget | null) => {
    const el = (target as HTMLElement | null)?.closest?.("[data-offset]");
    return el ? Number(el.getAttribute("data-offset")) : -1;
  };

  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const at = offsetAt(event.target);
    if (at < 0 || event.button !== 0) return;
    event.preventDefault();
    scroller.current?.focus({ preventScroll: true });
    dragging.current = true;
    onSelect(event.shiftKey && selection ? { anchor: selection.anchor, focus: at } : { anchor: at, focus: at });
  };

  const onMouseOver = (event: MouseEvent<HTMLDivElement>) => {
    const at = offsetAt(event.target);
    if (at !== hover) setHover(at);
    if (dragging.current && at >= 0 && selection && (event.buttons & 1) === 1 && at !== selection.focus) onSelect({ anchor: selection.anchor, focus: at });
  };

  useEffect(() => {
    const stop = () => (dragging.current = false);
    window.addEventListener("mouseup", stop);
    return () => window.removeEventListener("mouseup", stop);
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = data.length - 1;
    const current = selection?.focus ?? -1;
    const page = rowsInView * bytesPerRow;
    const rowStart = current - (current % bytesPerRow);
    const toEdge = event.ctrlKey || event.metaKey;
    const moves: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current - bytesPerRow,
      ArrowDown: current + bytesPerRow,
      PageUp: current - page,
      PageDown: current + page,
      Home: toEdge ? 0 : rowStart,
      End: toEdge ? last : rowStart + bytesPerRow - 1,
    };
    if (!(event.key in moves) || last < 0) return;
    event.preventDefault();
    // With no selection yet, an arrow key selects the first byte.
    const next = current < 0 && event.key.startsWith("Arrow") ? 0 : Math.max(0, Math.min(last, moves[event.key]));
    onSelect(event.shiftKey && selection ? { anchor: selection.anchor, focus: next } : { anchor: next, focus: next });
  };

  const range = selection ? selectionRange(selection) : null;
  const rows = [];
  for (let row = firstRow; row <= lastRow; row++) {
    const first = row * bytesPerRow;
    const lastInRow = first + bytesPerRow - 1;
    const hit = range && range.start <= lastInRow && range.end >= first;
    rows.push(
      <HexRow
        key={row}
        data={data}
        row={row}
        bytesPerRow={bytesPerRow}
        groupSize={groupSize}
        uppercase={uppercase}
        selStart={hit ? Math.max(range.start, first) : -1}
        selEnd={hit ? Math.min(range.end, lastInRow) : -1}
        hover={hover >= first && hover <= lastInRow ? hover : -1}
        // Rows sit at their place in the content, moved back by the part of the scroll that the cap took away.
        top={row * ROW_HEIGHT - contentTop + scrollTop}
      />,
    );
  }

  return (
    <div
      ref={scroller}
      className="hex-grid"
      role="region"
      aria-label="Byte grid"
      aria-describedby="hex-viewer-keys"
      tabIndex={0}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      onMouseDown={onMouseDown}
      onMouseOver={onMouseOver}
      onMouseLeave={() => setHover(-1)}
      onKeyDown={onKeyDown}
    >
      <span id="hex-viewer-keys" className="sr-only">
        Arrow keys move the selection. Shift with an arrow key extends it.
      </span>
      {/* Offset, hex and ASCII columns with 2 characters between them, as in xxd. */}
      <div className="hex-spacer" style={{ height: scrollHeight, minWidth: `calc(${8 + 2 + hexColumnWidth(bytesPerRow, groupSize) + 2 + bytesPerRow}ch + 32px)` }}>
        {rows}
      </div>
    </div>
  );
}

export function HexViewer() {
  const [input, setInput] = useState("");
  const [isDump, setIsDump] = useState(false);
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [fileError, setFileError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [bytesPerRow, setBytesPerRow] = useState<RowWidth>(16);
  const [groupSize, setGroupSize] = useState<GroupSize>(2);
  const [uppercase, setUppercase] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [offsetQuery, setOffsetQuery] = useState("");
  const [query, setQuery] = useState("");
  const [searchMode, setSearchMode] = useState<SearchMode>("hex");
  const [navError, setNavError] = useState("");
  const [searchNote, setSearchNote] = useState("");
  const request = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const text = useDebouncedValue(input);

  const parsed = useMemo<{ bytes: Uint8Array | null; error: string }>(() => {
    if (file) return { bytes: file.bytes, error: "" };
    if (!text) return { bytes: null, error: "" };
    try {
      return { bytes: isDump ? parseHexDump(text) : new TextEncoder().encode(text), error: "" };
    } catch (e) {
      return { bytes: null, error: (e as Error).message };
    }
  }, [file, text, isDump]);
  const data = parsed.bytes && parsed.bytes.length ? parsed.bytes : null;

  // New data clears the selection and any search note.
  useEffect(() => {
    setSelection(null);
    setNavError("");
    setSearchNote("");
  }, [data]);

  const openFile = async (picked: File | undefined) => {
    if (!picked) return;
    const id = ++request.current;
    setFileError("");
    setBusy(true);
    try {
      if (picked.size > MAX_DUMP_BYTES) throw new Error(`Files are limited to ${MAX_DUMP_BYTES / MIB} MiB.`);
      const bytes = await blobSource(picked).read(0, picked.size);
      if (id === request.current) setFile({ name: picked.name, bytes });
    } catch (e) {
      if (id === request.current) setFileError((e as Error).message || "Could not read the file. Choose it again.");
    } finally {
      if (id === request.current) setBusy(false);
    }
  };

  const clearFile = () => {
    request.current++;
    setFile(null);
    setFileError("");
    setBusy(false);
  };

  const dropProps = {
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (!Array.from(event.dataTransfer.types).includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      setDragging(false);
      void openFile(event.dataTransfer.files[0]);
    },
  };

  const select = useCallback((next: Selection) => {
    setSelection(next);
    setSearchNote("");
  }, []);

  const goTo = () => {
    if (!data || !offsetQuery.trim()) return;
    const offset = parseOffset(offsetQuery);
    if (offset === null) return setNavError("Enter an offset such as 0x1F or 31.");
    if (offset >= data.length) return setNavError(`Offset ${offsetQuery.trim()} is past the end. The data has ${data.length.toLocaleString()} bytes.`);
    setNavError("");
    setSelection({ anchor: offset, focus: offset });
  };

  const find = (direction: 1 | -1) => {
    if (!data || !query) return;
    let needle: Uint8Array;
    try {
      needle = parseSearch(query, searchMode);
    } catch {
      return setNavError("Enter hex digits, such as 6c 6c.");
    }
    setNavError("");
    const start = selection ? selectionRange(selection).start : -1;
    let at = direction === 1 ? findBytes(data, needle, start + 1) : findLastBytes(data, needle, start < 0 ? data.length : start);
    let note = "";
    if (at === -1) {
      at = direction === 1 ? findBytes(data, needle) : findLastBytes(data, needle);
      if (at !== -1 && start >= 0) note = direction === 1 ? "Started again at the top" : "Started again at the end";
    }
    if (at === -1) return setSearchNote("No match");
    setSelection({ anchor: at, focus: at + needle.length - 1 });
    setSearchNote(note);
  };

  const download = async () => {
    if (!data) return;
    try {
      if (await saveFile(new Blob([data as BlobPart], { type: "application/octet-stream" }), "bytes.bin")) toast.success("Saved bytes.bin.");
    } catch (err) {
      toast.error((err as Error).message || "Unable to save the file.");
    }
  };

  const range = selection && data ? selectionRange(selection) : null;
  const values = range && data ? readValues(data, range.start, range.end) : null;
  const tooLarge = (data?.length ?? 0) > COPY_LIMIT;
  const selectionTooLarge = range ? range.end - range.start + 1 > COPY_LIMIT : false;
  const limitTitle = `Copy works for up to ${COPY_LIMIT / MIB} MiB.`;
  const error = parsed.error || fileError || navError;
  const textInput = (
    <CodeTextarea
      id="hex-viewer-input"
      value={input}
      onChange={(e) => setInput(e.target.value)}
      placeholder={isDump ? "Paste xxd, hexdump -C, or od output, or plain hex" : "Enter text, or drop a file"}
    />
  );

  return (
    <ToolWorkspace
      id="hex-viewer"
      wrapToolbar
      firstSize={35}
      toolbar={
        <>
          <label className="option-switch" htmlFor="hex-viewer-dump">
            Text is a hex dump
            <Switch id="hex-viewer-dump" checked={isDump} onCheckedChange={setIsDump} disabled={Boolean(file)} />
          </label>
          <label className="indent-control">
            Per row
            <select value={bytesPerRow} onChange={(e) => setBytesPerRow(Number(e.target.value) as RowWidth)}>
              {[8, 16, 32].map((n) => (
                <option key={n} value={n}>{n} bytes</option>
              ))}
            </select>
          </label>
          <label className="indent-control">
            Group
            <select value={groupSize} onChange={(e) => setGroupSize(Number(e.target.value) as GroupSize)}>
              {[1, 2, 4, 8].map((n) => (
                <option key={n} value={n}>{n === 1 ? "1 byte" : `${n} bytes`}</option>
              ))}
            </select>
          </label>
          <label className="option-switch indent-control" htmlFor="hex-viewer-upper">
            Uppercase
            <Switch id="hex-viewer-upper" checked={uppercase} onCheckedChange={setUppercase} />
          </label>
        </>
      }
      secondaryToolbar={
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex items-center gap-1.5">
            <Input
              aria-label="Go to offset"
              title="Hex such as 0x1F, or decimal such as 31"
              className="h-7 w-32 text-xs"
              placeholder="Go to offset"
              value={offsetQuery}
              disabled={!data}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setOffsetQuery(e.target.value);
                setNavError("");
              }}
              onKeyDown={(e) => e.key === "Enter" && goTo()}
            />
            <button type="button" className="toolbar-text-button" onClick={goTo} disabled={!data || !offsetQuery.trim()}>
              Go
            </button>
          </div>
          <div className="indent-control">
            <Input
              aria-label="Find"
              className="h-7 w-36 text-xs"
              placeholder={searchMode === "hex" ? "Find hex bytes" : "Find text"}
              value={query}
              disabled={!data}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setQuery(e.target.value);
                setNavError("");
                setSearchNote("");
              }}
              onKeyDown={(e) => e.key === "Enter" && find(e.shiftKey ? -1 : 1)}
            />
            <Tabs value={searchMode} onValueChange={(v) => setSearchMode(v as SearchMode)}>
              <TabsList aria-label="Find as">
                <TabsTrigger value="hex">Hex</TabsTrigger>
                <TabsTrigger value="text">Text</TabsTrigger>
              </TabsList>
            </Tabs>
            <button type="button" className="toolbar-text-button" aria-label="Previous match" title="Previous match (Shift+Enter)" onClick={() => find(-1)} disabled={!data || !query}>
              <ChevronUp size={14} aria-hidden="true" />
            </button>
            <button type="button" className="toolbar-text-button" aria-label="Next match" title="Next match (Enter)" onClick={() => find(1)} disabled={!data || !query}>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            <span role="status" className="text-xs text-muted-foreground">
              {searchNote}
            </span>
          </div>
        </div>
      }
      notice={
        error ? (
          <div className="workspace-notice" data-tone="error" role="alert">
            {error}
          </div>
        ) : null
      }
      first={
        <EditorPane
          title={file ? "File" : "Input"}
          htmlFor={file ? undefined : "hex-viewer-input"}
          actions={
            <>
              <input
                ref={fileInput}
                type="file"
                className="sr-only"
                tabIndex={-1}
                aria-label="Open a file"
                onChange={(e) => {
                  void openFile(e.target.files?.[0]);
                  // Clear the input so choosing the same file again fires a change.
                  e.target.value = "";
                }}
              />
              <button type="button" className="toolbar-text-button" onClick={() => fileInput.current?.click()}>
                <FileUp size={14} aria-hidden="true" />
                Open file
              </button>
              {(file || input) && (
                <button type="button" className="toolbar-text-button" onClick={() => (file ? clearFile() : setInput(""))}>
                  Clear
                </button>
              )}
            </>
          }
        >
          <div className={`flex h-full min-h-full flex-col ${dragging ? "bg-accent" : ""}`} data-dragging={dragging || undefined} {...dropProps}>
            {file ? (
              <div className="p-4">
                <p className="truncate rounded-md border bg-muted px-3 py-2 text-sm">{file.name}</p>
                <p className="pt-3 text-xs text-muted-foreground">The file is read on this device. It is not uploaded.</p>
              </div>
            ) : (
              textInput
            )}
          </div>
        </EditorPane>
      }
      second={
        <EditorPane
          title="Bytes"
          scroll={false}
          actions={
            data && (
              <>
                <CopyButton label="Copy dump" value={() => hexDump(data, { bytesPerRow, groupSize, uppercase })} disabled={tooLarge} title={tooLarge ? limitTitle : "Copy as xxd text"} />
                <CopyButton label="Copy selection" value={range ? () => bytesToHex(data.subarray(range.start, range.end + 1)) : ""} disabled={selectionTooLarge} title={selectionTooLarge ? limitTitle : "Copy the selected bytes as hex"} />
                <CopyButton label="C array" ariaLabel="Copy as C array" value={() => toCArray(data)} disabled={tooLarge} title={tooLarge ? limitTitle : "Copy as a C array, like xxd -i"} />
                {isDump && !file && (
                  <button type="button" className="toolbar-text-button" onClick={download}>
                    <Download size={14} aria-hidden="true" />
                    Download
                  </button>
                )}
              </>
            )
          }
        >
          <div className="flex h-full min-h-0 flex-col" {...dropProps} data-dragging={dragging || undefined}>
            {busy ? (
              <PaneEmpty title="Reading file" />
            ) : parsed.error || fileError ? (
              <PaneEmpty title="Check your input" />
            ) : data ? (
              <>
                <HexGrid data={data} bytesPerRow={bytesPerRow} groupSize={groupSize} uppercase={uppercase} selection={selection} onSelect={select} />
                <dl className="hex-values" data-testid="hex-selection">
                  {range && values ? (
                    <>
                      <div><dt>Offset</dt>{" "}<dd>0x{formatOffset(range.start)} ({range.start.toLocaleString()})</dd></div>
                      <div><dt>Length</dt>{" "}<dd>{(range.end - range.start + 1).toLocaleString()}</dd></div>
                      <div><dt>u8</dt>{" "}<dd>{values.u8}</dd></div>
                      {values.u16le && <div><dt>u16 LE</dt>{" "}<dd>{values.u16le}</dd></div>}
                      {values.u16be && <div><dt>u16 BE</dt>{" "}<dd>{values.u16be}</dd></div>}
                      {values.u32le && <div><dt>u32 LE</dt>{" "}<dd>{values.u32le}</dd></div>}
                      {values.u32be && <div><dt>u32 BE</dt>{" "}<dd>{values.u32be}</dd></div>}
                      <div className="min-w-0"><dt>UTF-8</dt>{" "}<dd className="truncate">{values.utf8}</dd></div>
                    </>
                  ) : (
                    <p className="text-muted-foreground">Click a byte to see its values.</p>
                  )}
                </dl>
              </>
            ) : (
              <PaneOpenFile icon={<FileUp size={20} aria-hidden="true" />} title="No input yet" hint="Drop a file or paste text or a hex dump." onClick={() => fileInput.current?.click()} />
            )}
          </div>
        </EditorPane>
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
      status={data ? <span>{data.length === 1 ? "1 byte" : `${data.length.toLocaleString()} bytes`}</span> : undefined}
    />
  );
}
