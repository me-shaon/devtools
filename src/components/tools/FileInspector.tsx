import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Download, FileSearch2, FileUp, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CopyButton } from "@/components/tools/CopyButton";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { EditorPane, PaneEmpty, PaneOpenFile, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { saveFile } from "@/lib/desktop";
import { blobSource } from "@/utils/byte-source";
import { describeEntropy } from "@/utils/entropy";
import { STRINGS_LIMIT, nameMismatch, type FileAnalysis } from "@/utils/file-inspector";
import { findStrings, inspectFile } from "@/utils/file-inspector-client";
import { signatureById, type FileSignature } from "@/utils/file-signatures";
import { formatBytes } from "@/utils/hash";
import { formatOffset, hexDump } from "@/utils/hexdump";
import type { FoundString } from "@/utils/strings-extract";

type Section = "entropy" | "embedded" | "strings";
type EncodingFilter = "both" | "ascii" | "utf16le";

const MAX_FILE_BYTES = 128 * 1024 * 1024;
const HEADER_BYTES = 256;
const ROW_HEIGHT = 22;
const OVERSCAN = 10;
// jsdom has no layout, so the list assumes this height until it can measure.
const FALLBACK_VIEWPORT = 440;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "How is the type found?",
    a: "From the magic bytes at the start of the file, not from its name. The table has more than 150 signatures for images, audio, video, archives, documents, programs, fonts, keys and databases. A ZIP file is read further to tell DOCX, XLSX, PPTX, JAR, APK and IPA apart.",
  },
  {
    q: "What does the entropy graph show?",
    a: "Each bar is one block of the file. Its height is the Shannon entropy of that block, from 0 to 8 bits per byte. Text is near 4 to 5. Compressed or encrypted data is near 8. A flat run near 8 in the middle of a file often marks packed or embedded data.",
  },
  {
    q: "How are embedded files found?",
    a: "The scan looks for known headers at every offset after the start, as binwalk does. Only signatures of 4 bytes or more are used, so random bytes give few false hits. A hit is a hint, not proof. Save from here writes the bytes from that offset to the end, and you can trim the rest.",
  },
  {
    q: "Which strings are listed?",
    a: "Runs of printable ASCII, and UTF-16LE text as Windows programs store it. Set the shortest length to keep. The list holds up to 200,000 strings.",
  },
  {
    q: "Is my file uploaded?",
    a: "No. The file is read on this device and stays in memory only. Files over 1 MB are read in a background worker, so the app stays responsive.",
  },
];

/** A power-of-two block size as "256 bytes", "64 KB" or "1 MB". */
const blockLabel = (size: number) => (size < 1024 ? `${size} bytes` : size < 1024 * 1024 ? `${size / 1024} KB` : `${size / 1024 / 1024} MB`);

const hexOffset = (offset: number) => `0x${offset.toString(16).padStart(offset > 0xffffffff ? 0 : 8, "0")}`;

function EntropyChart({ blocks, blockSize, size }: { blocks: number[]; blockSize: number; size: number }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => setSelected(null), [blocks]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = blocks.length - 1;
    const current = selected ?? -1;
    const moves: Record<string, number> = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: last };
    if (!(event.key in moves)) return;
    event.preventDefault();
    setSelected(Math.max(0, Math.min(last, current < 0 && event.key === "ArrowLeft" ? 0 : moves[event.key])));
  };

  const shown = hovered ?? selected;
  const high = blocks.filter((b) => b >= 7.2).length;
  const summary = `Entropy of ${blocks.length} blocks of ${blockLabel(blockSize)}, from 0 to 8 bits per byte. ${high} ${high === 1 ? "block is" : "blocks are"} 7.2 or higher.`;
  const blockRange = (i: number) => `${hexOffset(i * blockSize)} to ${hexOffset(Math.min(size, (i + 1) * blockSize) - 1)}`;

  return (
    <div className="px-4 py-3">
      <div aria-hidden="true" className="mb-2 text-2xs text-muted-foreground">Bits per byte</div>
      <div className="flex gap-2">
        <div aria-hidden="true" className="flex h-36 w-4 shrink-0 flex-col justify-between text-right font-mono text-2xs text-muted-foreground">
          <span className="-mt-1.5">8</span>
          <span>4</span>
          <span className="-mb-1.5">0</span>
        </div>
        <div className="min-w-0 flex-1">
          <div
            role="img"
            aria-label={summary}
            aria-describedby="file-inspector-block"
            tabIndex={0}
            className="relative flex h-36 items-end border-y border-border/60 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ gap: blocks.length > 64 ? 1 : 2 }}
            onKeyDown={onKeyDown}
            onMouseLeave={() => setHovered(null)}
          >
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-border/60" />
            {blocks.map((value, i) => (
              <div
                key={i}
                aria-hidden="true"
                data-block={i}
                className="relative flex h-full min-w-0 flex-1 cursor-pointer items-end"
                onMouseEnter={() => setHovered(i)}
                onClick={() => setSelected(i)}
              >
                <div
                  className={`w-full rounded-t-sm ${selected === i ? "bg-foreground" : "bg-primary"} ${shown !== null && shown !== i ? "opacity-60" : ""}`}
                  style={{ height: `${Math.max((value / 8) * 100, 1)}%` }}
                />
                {hovered === i && (
                  <div
                    className={`pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded border bg-popover px-2 py-1 text-2xs text-popover-foreground shadow-sm ${i > blocks.length / 2 ? "right-0" : "left-0"}`}
                  >
                    <span className="font-mono">{hexOffset(i * blockSize)}</span>: {value.toFixed(2)} bits
                  </div>
                )}
              </div>
            ))}
          </div>
          <div aria-hidden="true" className="flex justify-between pt-1 font-mono text-2xs text-muted-foreground">
            <span>0x0</span>
            <span>{hexOffset(Math.floor(size / 2))}</span>
            <span>{hexOffset(size)}</span>
          </div>
        </div>
      </div>
      <p id="file-inspector-block" role="status" className="pt-3 text-xs text-muted-foreground">
        {selected !== null ? (
          <>
            <span className="font-mono text-foreground">{blockRange(selected)}</span>: {blocks[selected].toFixed(2)} bits per byte, {describeEntropy(blocks[selected]).toLowerCase()}
          </>
        ) : (
          `Each bar is ${blockLabel(blockSize)}. Click a bar or use the arrow keys to see its offset.`
        )}
      </p>
    </div>
  );
}

function StringList({ rows, showEncoding }: { rows: FoundString[]; showEncoding: boolean }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(FALLBACK_VIEWPORT);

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

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    setScrollTop(0);
  }, [rows]);

  const firstRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const lastRow = Math.min(rows.length - 1, Math.ceil((scrollTop + viewport) / ROW_HEIGHT) + OVERSCAN);
  const items = [];
  for (let i = firstRow; i <= lastRow; i++) {
    const row = rows[i];
    items.push(
      <div key={i} role="listitem" className="strings-row" style={{ top: i * ROW_HEIGHT }} data-string-row>
        <span className="text-muted-foreground">{formatOffset(row.offset)}</span>
        {showEncoding && <span className="text-muted-foreground">{row.encoding === "ascii" ? "ASCII" : "UTF-16"}</span>}
        <span className="truncate" title={row.text.length > 80 ? row.text : undefined}>{row.text}</span>
      </div>,
    );
  }
  return (
    <div ref={scroller} className="strings-list" tabIndex={0} aria-label="Strings" onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
      <div role="list" className="relative" style={{ height: rows.length * ROW_HEIGHT }}>
        {items}
      </div>
    </div>
  );
}

export function FileInspector() {
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [analysis, setAnalysis] = useState<FileAnalysis | null>(null);
  const [strings, setStrings] = useState<FoundString[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [section, setSection] = useState<Section>("entropy");
  const [minLengthText, setMinLengthText] = useState("4");
  const [encoding, setEncoding] = useState<EncodingFilter>("both");
  const [query, setQuery] = useState("");
  const request = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const debouncedQuery = useDebouncedValue(query);
  const debouncedMin = useDebouncedValue(minLengthText);
  const minLength = Math.min(64, Math.max(2, Number.parseInt(debouncedMin, 10) || 4));

  const openFile = async (picked: File | undefined) => {
    if (!picked) return;
    const id = ++request.current;
    setError("");
    setAnalysis(null);
    setStrings(null);
    setBusy(true);
    try {
      if (picked.size > MAX_FILE_BYTES) throw new Error(`Files are limited to ${MAX_FILE_BYTES / 1024 / 1024} MiB.`);
      const bytes = await blobSource(picked).read(0, picked.size);
      if (id !== request.current) return;
      setFile({ name: picked.name, bytes });
      const result = await inspectFile(bytes);
      if (id === request.current) setAnalysis(result);
    } catch (e) {
      if (id === request.current) {
        setFile(null);
        setError((e as Error).message || "Could not read the file. Choose it again.");
      }
    } finally {
      if (id === request.current) setBusy(false);
    }
  };

  const clear = () => {
    request.current++;
    setFile(null);
    setAnalysis(null);
    setStrings(null);
    setError("");
    setBusy(false);
  };

  // Strings depend on the shortest length, so they are found again when it changes.
  useEffect(() => {
    if (!file || !analysis) return;
    let current = true;
    setStrings(null);
    findStrings(file.bytes, minLength)
      .then((found) => current && setStrings(found))
      .catch(() => current && setStrings([]));
    return () => {
      current = false;
    };
  }, [file, analysis, minLength]);

  const types = useMemo(() => (analysis ? analysis.types.map(signatureById) : []), [analysis]);
  const embedded = useMemo(() => (analysis ? analysis.embedded.map((h) => ({ offset: h.offset, signature: signatureById(h.id) })) : []), [analysis]);
  const visibleStrings = useMemo(() => {
    if (!strings) return [];
    const needle = debouncedQuery.toLowerCase();
    return strings.filter((s) => (encoding === "both" || s.encoding === encoding) && (!needle || s.text.toLowerCase().includes(needle)));
  }, [strings, encoding, debouncedQuery]);
  const mixedEncodings = useMemo(() => encoding === "both" && new Set(visibleStrings.map((s) => s.encoding)).size > 1, [encoding, visibleStrings]);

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

  const saveFrom = async (offset: number, signature: FileSignature) => {
    if (!file) return;
    const base = file.name.replace(/\.[^.]*$/, "") || "file";
    const name = `${base}-${offset.toString(16)}${signature.ext ? `.${signature.ext}` : ".bin"}`;
    try {
      if (await saveFile(new Blob([file.bytes.subarray(offset) as BlobPart], { type: "application/octet-stream" }), name)) toast.success(`Saved ${name}.`);
    } catch (err) {
      toast.error((err as Error).message || "Unable to save the file.");
    }
  };

  const mismatch = file && analysis ? nameMismatch(file.name, types) : null;
  const best = types[0];
  const alsoMatches = Array.from(new Set(types.slice(1).map((t) => t.name))).filter((name) => name !== best?.name);
  const header = file ? hexDump(file.bytes.subarray(0, HEADER_BYTES)) : "";
  const stringsCount = strings ? (visibleStrings.length === strings.length ? strings.length.toLocaleString() : `${visibleStrings.length.toLocaleString()} of ${strings.length.toLocaleString()}`) : "";

  const summary = file && analysis && (
    <>
      {mismatch && (
        <div className="flex items-start gap-2 border-b border-border/50 px-4 py-2 text-xs text-warning" data-testid="name-mismatch">
          <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          {mismatch}
        </div>
      )}
      <div className="result-row file-summary-row">
        <span className="result-row-label">Type</span>
        <span className="result-row-value" data-testid="file-type">
          {best ? (
            <>
              {best.name} <span className="text-muted-foreground">· {best.mime}</span>
              {alsoMatches.length > 0 && <span className="block text-muted-foreground">Also matches {alsoMatches.join(", ")}</span>}
            </>
          ) : (
            <span className="text-muted-foreground">Unknown. No signature matches the first bytes.</span>
          )}
        </span>
        <span />
      </div>
      <div className="result-row file-summary-row">
        <span className="result-row-label">Size</span>
        <span className="result-row-value">
          {file.bytes.length.toLocaleString()} bytes{file.bytes.length >= 1024 ? ` (${formatBytes(file.bytes.length)})` : ""}
        </span>
        <span />
      </div>
      <div className="result-row file-summary-row">
        <span className="result-row-label">SHA-256</span>
        <span className="result-row-value">{analysis.sha256}</span>
        <CopyButton value={analysis.sha256} iconOnly ariaLabel="Copy SHA-256" title="Copy SHA-256" />
      </div>
      <div className="result-row file-summary-row">
        <span className="result-row-label">Entropy</span>
        <span className="result-row-value">
          {analysis.entropy.toFixed(2)} bits per byte · {describeEntropy(analysis.entropy)}
        </span>
        <span />
      </div>
      {file.bytes.length > 0 && (
        <div className="px-4 py-3">
          <div className="pb-2 text-xs font-medium text-muted-foreground">Header bytes</div>
          <pre className="overflow-x-auto font-mono text-2xs leading-4 text-foreground">{header}</pre>
        </div>
      )}
    </>
  );

  const details = !analysis ? null : section === "entropy" ? (
    analysis.blocks.length ? (
      <EntropyChart blocks={analysis.blocks} blockSize={analysis.blockSize} size={file?.bytes.length ?? 0} />
    ) : (
      <PaneEmpty title="The file is empty" />
    )
  ) : section === "embedded" ? (
    embedded.length ? (
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b border-border/50">
            <th scope="col" className="px-4 py-1.5 font-medium">Offset</th>
            <th scope="col" className="px-4 py-1.5 font-medium">Type</th>
            <th scope="col" className="px-4 py-1.5"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {embedded.map((hit) => (
            <tr key={hit.offset} className="border-b border-border/50" data-embedded-row>
              <td className="px-4 py-1.5 font-mono">
                {hexOffset(hit.offset)} <span className="text-muted-foreground">({hit.offset.toLocaleString()})</span>
              </td>
              <td className="px-4 py-1.5">{hit.signature.name}</td>
              <td className="px-4 py-1 text-right">
                <button type="button" className="toolbar-text-button ml-auto" onClick={() => void saveFrom(hit.offset, hit.signature)} aria-label={`Save from ${hexOffset(hit.offset)}`}>
                  <Download size={14} aria-hidden="true" />
                  Save from here
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <PaneEmpty title="None found" hint="No known header appears after the start of the file." />
    )
  ) : (
    <div className="flex h-full min-h-0 flex-col">
      <div className="pane-options">
        <label className="flex items-center gap-1.5">
          Min length
          <Input
            type="number"
            min={2}
            max={64}
            className="h-7 w-16 text-xs"
            value={minLengthText}
            onChange={(e) => setMinLengthText(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-1.5">
          Encoding
          <select className="h-7 rounded-md border bg-background px-1.5 text-xs" value={encoding} onChange={(e) => setEncoding(e.target.value as EncodingFilter)}>
            <option value="both">All</option>
            <option value="ascii">ASCII</option>
            <option value="utf16le">UTF-16LE</option>
          </select>
        </label>
        <Input aria-label="Filter strings" placeholder="Filter" className="h-7 w-40 text-xs" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false} />
        {visibleStrings.length > 0 && <CopyButton label="Copy all" ariaLabel="Copy the listed strings" className="ml-auto" value={() => visibleStrings.map((s) => s.text).join("\n")} />}
      </div>
      {strings === null ? (
        <PaneEmpty title="Finding strings" />
      ) : visibleStrings.length ? (
        <>
          <StringList rows={visibleStrings} showEncoding={mixedEncodings} />
          {strings.length >= STRINGS_LIMIT && <p className="border-t border-border/50 px-4 py-1.5 text-2xs text-muted-foreground">The list stops at {STRINGS_LIMIT.toLocaleString()} strings.</p>}
        </>
      ) : (
        <PaneEmpty title="No strings match" hint={strings.length ? "Change the filter or the encoding." : "Lower the min length."} />
      )}
    </div>
  );

  return (
    <ToolWorkspace
      id="file-inspector"
      wrapToolbar
      firstSize={50}
      toolbar={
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
          <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
            <FileUp aria-hidden="true" />
            Open file
          </Button>
          {(file || error) && (
            <button type="button" className="toolbar-text-button" onClick={clear}>
              Clear
            </button>
          )}
        </>
      }
      notice={
        error ? (
          <div className="workspace-notice" data-tone="error" role="alert">
            {error}
          </div>
        ) : null
      }
      first={
        <EditorPane title={file ? <span className="block max-w-full truncate" title={file.name}>{file.name}</span> : "File"}>
          <div className={`flex min-h-full flex-col ${dragging ? "bg-accent" : ""}`} data-dragging={dragging || undefined} {...dropProps}>
            {summary ||
              (file ? (
                <PaneEmpty title="Reading file" />
              ) : (
                <PaneOpenFile
                  icon={<FileSearch2 size={20} aria-hidden="true" />}
                  title="Drop a file or click to open"
                  hint="See its real type from the magic bytes, files hidden inside it, its strings, and an entropy graph."
                  onClick={() => fileInput.current?.click()}
                />
              ))}
          </div>
        </EditorPane>
      }
      second={
        <EditorPane
          title={
            analysis ? (
              <Tabs value={section} onValueChange={(v) => setSection(v as Section)}>
                <TabsList aria-label="Section">
                  <TabsTrigger value="entropy">Entropy</TabsTrigger>
                  <TabsTrigger value="embedded">Embedded ({embedded.length >= 500 ? "500+" : embedded.length})</TabsTrigger>
                  <TabsTrigger value="strings">Strings{stringsCount ? ` (${stringsCount})` : ""}</TabsTrigger>
                </TabsList>
              </Tabs>
            ) : (
              "Details"
            )
          }
          scroll={section !== "strings"}
        >
          <div className="flex h-full min-h-0 flex-col" data-dragging={dragging || undefined} {...dropProps}>
            {details ?? (busy ? <PaneEmpty title="Reading file" /> : <PaneEmpty title="No file yet" />)}
          </div>
        </EditorPane>
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
