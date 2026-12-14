import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, FileArchive, FileUp } from "lucide-react";
import { toast } from "sonner";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { saveFile } from "@/lib/desktop";
import { bytesToBase64 } from "@/utils/base64";
import { formatBytes } from "@/utils/hash";
import {
  bytesToHex,
  compressBytes,
  decodeUtf8,
  decompress,
  detectArchive,
  FORMAT_CAPS,
  FORMAT_EXTENSIONS,
  FORMAT_LABELS,
  gzipOriginalName,
  hexPreview,
  listArchive,
  lzStringCompress,
  lzStringDecompress,
  parseEncodedInput,
  ratioLabel,
  type ArchiveEntry,
  type ArchiveKind,
  type CompressionFormat,
  type LzStringVariant,
} from "@/utils/compression";

type Mode = "decompress" | "compress";
type Encoding = "base64" | "hex";
type BuiltInFormat = "gzip" | "deflate" | "deflate-raw";
/** "other" uses the format picked in the Other list. */
type FormatTab = BuiltInFormat | "other";
type OtherFormat = "brotli" | "zstd" | "lz4" | "bzip2" | "lz-string";

interface OpenedFile {
  name: string;
  bytes: Uint8Array;
}

interface Decompressed {
  input: Uint8Array;
  output: Uint8Array;
  /** Null for a ZIP or TAR archive that was not compressed. */
  format: CompressionFormat | "lz-string" | null;
  text: string | null;
  notice: string;
  /** Set when the data is a ZIP or TAR archive, or decompresses to one. */
  archive?: { kind: ArchiveKind; entries: ArchiveEntry[] };
}

const HEX_PREVIEW_BYTES = 4096;
const FORMATS: BuiltInFormat[] = ["gzip", "deflate", "deflate-raw"];
const TAB_LABELS: Record<BuiltInFormat, string> = { gzip: "GZIP", deflate: "zlib", "deflate-raw": "Raw deflate" };
const OTHER_FORMATS: OtherFormat[] = ["brotli", "zstd", "lz4", "bzip2", "lz-string"];
const OTHER_LABELS: Record<OtherFormat, string> = { brotli: "Brotli", zstd: "Zstandard", lz4: "LZ4", bzip2: "bzip2", "lz-string": "LZ-String" };
const LZ_VARIANTS: { id: LzStringVariant; label: string }[] = [
  { id: "base64", label: "Base64" },
  { id: "uri", label: "URI component" },
  { id: "utf16", label: "UTF-16" },
];
const ARCHIVE_LABELS: Record<ArchiveKind, string> = { zip: "ZIP", tar: "TAR" };

const canCompress = (format: OtherFormat) => format === "lz-string" || FORMAT_CAPS[format].compress;
const otherOptionLabel = (format: OtherFormat) => `${OTHER_LABELS[format]}${canCompress(format) ? "" : " (decompress only)"}`;
const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || "file";

const readFileBytes = (file: File): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("Unable to read the file."));
    reader.readAsArrayBuffer(file);
  });

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Which input can I decompress?",
    a: "Paste Base64 (standard or URL-safe, with or without padding) or hex, or open a .gz file. The tool reads the magic bytes and shows the format it found: 1f 8b is GZIP and 78 xx is zlib. Data without a header is read as raw deflate.",
  },
  {
    q: "How do I read a Helm release?",
    a: "Helm stores each release as GZIP data in Base64. Paste the release field from the Secret. Kubernetes Secret data adds a second layer of Base64, and the tool removes both layers.",
  },
  {
    q: "What if the output is not text?",
    a: "The tool shows the first 4 KB as hex. Use Save file to get all the bytes.",
  },
  {
    q: "Why is the compressed output bigger than my text?",
    a: "GZIP adds an 18-byte header and trailer, and Base64 adds about 33%. Short text often grows. Compression pays off on longer text with repeated parts, such as JSON or logs.",
  },
  {
    q: "Which other formats can I use?",
    a: "Choose Other for Brotli, Zstandard, LZ4 (frame format), bzip2 and LZ-String. Auto finds Zstandard, LZ4 and bzip2 from their magic bytes. Brotli has no magic bytes, so pick it by hand. bzip2 is decompress only.",
  },
  {
    q: "Can I open ZIP and TAR files?",
    a: "Yes. Open or paste a ZIP or TAR archive with Auto selected. The tool lists the files, and each file has its own save button. A .tar.gz or .tgz file is decompressed first and then listed.",
  },
  {
    q: "What is LZ-String?",
    a: "LZ-String compresses text into text. Web apps use it to store state in a URL or in localStorage. Pick the variant that made the data: Base64, URI component, or UTF-16.",
  },
  {
    q: "Is there a size limit?",
    a: "Decompression stops at 50 MB of output. A small, crafted file can expand to gigabytes, and the limit keeps the app responsive.",
  },
  {
    q: "Is my data uploaded?",
    a: "No. The tool uses the compression built into the app, on your device.",
  },
];

/** The name to save decompressed data under: the gzip header name, the file name without its extension, or a default. */
const decompressedName = (result: Decompressed, file: OpenedFile | null) => {
  const stored = result.format === "gzip" ? gzipOriginalName(result.input) : undefined;
  if (stored) return stored;
  const base = file?.name.replace(/\.(gz|gzip|tgz|z|zz|zlib|deflate|br|zst|zstd|lz4|bz2|bzip2)$/i, "");
  if (base && base !== file?.name) return base;
  return result.text === null ? "decompressed.bin" : "decompressed.txt";
};

export function Compression() {
  const [mode, setMode] = useState<Mode>("decompress");
  const [encodedInput, setEncodedInput] = useState("");
  const [file, setFile] = useState<OpenedFile | null>(null);
  const [readTab, setReadTab] = useState<FormatTab | "auto">("auto");
  const [textToCompress, setTextToCompress] = useState("");
  const [writeTab, setWriteTab] = useState<FormatTab>("gzip");
  const [otherFormat, setOtherFormat] = useState<OtherFormat>("brotli");
  const [lzVariant, setLzVariant] = useState<LzStringVariant>("base64");
  const [encoding, setEncoding] = useState<Encoding>("base64");
  const [decompressed, setDecompressed] = useState<Decompressed | null>(null);
  const [decompressError, setDecompressError] = useState("");
  const [compressed, setCompressed] = useState<Uint8Array | null>(null);
  const [lzCompressed, setLzCompressed] = useState("");
  const [compressError, setCompressError] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const pendingInput = useDebouncedValue(encodedInput);
  const pendingText = useDebouncedValue(textToCompress);

  const readFormat: CompressionFormat | "auto" | "lz-string" = readTab === "other" ? otherFormat : readTab;
  const writeFormat: CompressionFormat | "lz-string" = writeTab === "other" ? otherFormat : writeTab;
  const readLz = readFormat === "lz-string";
  const writeLz = writeFormat === "lz-string";

  useEffect(() => {
    let current = true;
    const run = async () => {
      if (!file && !pendingInput.trim()) {
        setDecompressed(null);
        setDecompressError("");
        return;
      }
      try {
        if (readFormat === "lz-string") {
          const input = file ? file.bytes : new TextEncoder().encode(pendingInput);
          const text = await lzStringDecompress(file ? new TextDecoder().decode(file.bytes) : pendingInput, lzVariant);
          if (!current) return;
          const variant = LZ_VARIANTS.find((v) => v.id === lzVariant)!.label;
          const output = new TextEncoder().encode(text);
          setDecompressed({ input, output, format: "lz-string", text, notice: `Read as LZ-String in the ${variant} variant.` });
          setDecompressError("");
          return;
        }
        const parsed = file ? null : parseEncodedInput(pendingInput);
        const input = file ? file.bytes : parsed!.bytes;
        const source = file ? `in ${file.name}` : parsed!.nested ? "from Base64 twice, as in Kubernetes Secret data" : parsed!.encoding === "hex" ? "from hex input" : "from Base64 input";
        const inputArchive = readFormat === "auto" ? detectArchive(input) : null;
        if (inputArchive) {
          const archive = await listArchive(input);
          if (!current) return;
          setDecompressed({ input, output: input, format: null, text: null, archive, notice: `Detected a ${ARCHIVE_LABELS[archive.kind]} archive ${source}.` });
          setDecompressError("");
          return;
        }
        const result = await decompress(input, readFormat);
        // A damaged archive inside must not hide the bytes that did decompress.
        let archive: Awaited<ReturnType<typeof listArchive>> | undefined;
        let archiveProblem = "";
        if (detectArchive(result.bytes)) {
          try {
            archive = await listArchive(result.bytes);
          } catch (err) {
            archiveProblem = ` The file list could not be read. ${(err as Error).message}`;
          }
        }
        if (!current) return;
        const label = FORMAT_LABELS[result.format];
        const verb = readFormat !== "auto" ? "Read as" : result.format === "deflate-raw" ? "No header found. Read as" : "Detected";
        const stored = result.format === "gzip" ? gzipOriginalName(input) : undefined;
        const holds = archive ? ` It holds a ${ARCHIVE_LABELS[archive.kind]} archive.` : archiveProblem || (stored ? ` Original name: ${stored}.` : "");
        setDecompressed({
          input,
          output: result.bytes,
          format: result.format,
          text: archive ? null : decodeUtf8(result.bytes),
          archive,
          notice: `${verb} ${label} ${source}.${holds}`,
        });
        setDecompressError("");
      } catch (err) {
        if (!current) return;
        setDecompressed(null);
        setDecompressError((err as Error).message);
      }
    };
    void run();
    return () => {
      current = false;
    };
  }, [file, pendingInput, readFormat, lzVariant]);

  useEffect(() => {
    let current = true;
    setCompressError("");
    if (!pendingText) {
      setCompressed(null);
      setLzCompressed("");
      return;
    }
    const done = (bytes: Uint8Array | null, text: string, error = "") => {
      if (!current) return;
      setCompressed(bytes);
      setLzCompressed(text);
      setCompressError(error);
    };
    const work =
      writeFormat === "lz-string"
        ? lzStringCompress(pendingText, lzVariant).then((text) => done(null, text))
        : compressBytes(new TextEncoder().encode(pendingText), writeFormat).then((bytes) => done(bytes, ""));
    work.catch((err: Error) => done(null, "", err.message || "Compression failed."));
    return () => {
      current = false;
    };
  }, [pendingText, writeFormat, lzVariant]);

  const compressedOutput = useMemo(() => {
    if (writeLz) return lzCompressed;
    if (!compressed) return "";
    return encoding === "hex" ? bytesToHex(compressed) : bytesToBase64(compressed);
  }, [compressed, lzCompressed, writeLz, encoding]);
  // LZ-String output in the UTF-16 variant is stored as 2 bytes per character, as in localStorage.
  const compressedSize = writeLz ? (lzVariant === "utf16" ? lzCompressed.length * 2 : lzCompressed.length) : compressed?.length ?? 0;

  const openFile = async (picked: File | undefined) => {
    if (!picked) return;
    try {
      setFile({ name: picked.name, bytes: await readFileBytes(picked) });
    } catch {
      toast.error("Could not read the file. Choose it again.");
    }
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setDragging(false);
    void openFile(event.dataTransfer.files[0]);
  };

  const save = async (bytes: Uint8Array, fileName: string, type: string) => {
    try {
      if (await saveFile(new Blob([bytes as BlobPart], { type }), fileName)) toast.success(`Saved ${fileName}.`);
    } catch (err) {
      toast.error((err as Error).message || "Unable to save the file.");
    }
  };

  const saveEntry = (entry: ArchiveEntry) => {
    let bytes: Uint8Array;
    try {
      bytes = entry.data();
    } catch (err) {
      toast.error((err as Error).message);
      return;
    }
    void save(bytes, baseName(entry.path), "application/octet-stream");
  };

  // Move the result into the other direction's input
  const swap = () => {
    if (mode === "compress") {
      setFile(null);
      setEncodedInput(compressedOutput);
      // Brotli and LZ-String have no magic bytes, so keep the format picked.
      if (writeTab === "other") setReadTab("other");
      setMode("decompress");
    } else if (decompressed?.text != null) {
      setTextToCompress(decompressed.text);
      const format = decompressed.format;
      if (format === "gzip" || format === "deflate" || format === "deflate-raw") setWriteTab(format);
      else if (format !== null && canCompress(format)) {
        setOtherFormat(format);
        setWriteTab("other");
      }
      else setWriteTab("gzip");
      setMode("compress");
    }
  };

  // The two directions share the "Other" format. A decompress-only format must not reach Compress.
  const pickMode = (next: Mode) => {
    if (next === "compress" && writeTab === "other" && !canCompress(otherFormat)) setOtherFormat("brotli");
    setMode(next);
  };

  const pickWriteTab = (tab: FormatTab) => {
    if (tab === "other" && !canCompress(otherFormat)) setOtherFormat("brotli");
    setWriteTab(tab);
  };

  const decompressing = mode === "decompress";
  const archive = decompressing ? decompressed?.archive : undefined;
  const canSwap = decompressing ? decompressed?.text != null : Boolean(compressedOutput);
  const binaryTruncated = decompressed?.text === null && !decompressed.archive && decompressed.output.length > HEX_PREVIEW_BYTES;
  const decompressOnlyPicked = readTab === "other" && !canCompress(otherFormat);

  const status = () => {
    if (decompressing) {
      if (decompressError) return <span className="text-destructive">Invalid input</span>;
      if (!decompressed) return <span>Ready</span>;
      if (archive) {
        const files = archive.entries.filter((e) => !e.isDir);
        const total = files.reduce((sum, e) => sum + e.size, 0);
        return <span>{files.length} {files.length === 1 ? "file" : "files"} · {formatBytes(total)}</span>;
      }
      const { input, output } = decompressed;
      return (
        <span>
          {formatBytes(input.length)} compressed · {formatBytes(output.length)} original · {ratioLabel(input.length, output.length)}
        </span>
      );
    }
    if (compressError) return <span className="text-destructive">Failed</span>;
    if (!compressedOutput) return <span>Ready</span>;
    const original = new TextEncoder().encode(pendingText).length;
    return (
      <span>
        {formatBytes(original)} original · {formatBytes(compressedSize)} compressed · {ratioLabel(compressedSize, original)}
      </span>
    );
  };

  const notice = () => {
    if (!decompressing) {
      return compressError ? <div className="workspace-notice" data-tone="error" role="alert">{compressError}</div> : undefined;
    }
    if (decompressError) return <div className="workspace-notice" data-tone="error" role="alert">{decompressError}</div>;
    if (!decompressed) return undefined;
    const tail = binaryTruncated ? ` The output is not text. The first 4 KB show as hex. Save the file to get all ${formatBytes(decompressed.output.length)}.` : "";
    return <div className="workspace-notice" role="status">{decompressed.notice}{tail}</div>;
  };

  return (
    <ToolWorkspace
      id="compression"
      wrapToolbar
      toolbar={
        <>
          <Tabs value={mode} onValueChange={(v) => pickMode(v as Mode)}>
            <TabsList aria-label="Direction">
              <TabsTrigger value="decompress">Decompress</TabsTrigger>
              <TabsTrigger value="compress" disabled={decompressOnlyPicked} title={decompressOnlyPicked ? `${OTHER_LABELS[otherFormat]} is decompress only` : undefined}>
                Compress
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {decompressing ? (
            <Tabs value={readTab} onValueChange={(v) => setReadTab(v as FormatTab | "auto")} className="indent-control">
              <TabsList aria-label="Format">
                <TabsTrigger value="auto">Auto</TabsTrigger>
                {FORMATS.map((f) => <TabsTrigger key={f} value={f}>{TAB_LABELS[f]}</TabsTrigger>)}
                <TabsTrigger value="other">Other</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : (
            <Tabs value={writeTab} onValueChange={(v) => pickWriteTab(v as FormatTab)} className="indent-control">
              <TabsList aria-label="Format">
                {FORMATS.map((f) => <TabsTrigger key={f} value={f}>{TAB_LABELS[f]}</TabsTrigger>)}
                <TabsTrigger value="other">Other</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {(decompressing ? readTab : writeTab) === "other" && (
            <div className="indent-control">
              <select aria-label="Other format" value={otherFormat} onChange={(e) => setOtherFormat(e.target.value as OtherFormat)}>
                {/* The Compress tab is off for decompress-only formats, so its list leaves them out. */}
                {OTHER_FORMATS.filter((f) => decompressing || canCompress(f)).map((f) => (
                  <option key={f} value={f}>{otherOptionLabel(f)}</option>
                ))}
              </select>
              {(decompressing ? readLz : writeLz) && (
                <select aria-label="LZ-String variant" value={lzVariant} onChange={(e) => setLzVariant(e.target.value as LzStringVariant)}>
                  {LZ_VARIANTS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select>
              )}
            </div>
          )}
          {!decompressing && !writeLz && (
            <Tabs value={encoding} onValueChange={(v) => setEncoding(v as Encoding)}>
              <TabsList aria-label="Output encoding">
                <TabsTrigger value="base64">Base64</TabsTrigger>
                <TabsTrigger value="hex">Hex</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          <button type="button" className="toolbar-text-button" onClick={swap} disabled={!canSwap}>
            Swap
          </button>
        </>
      }
      notice={notice()}
      first={
        decompressing ? (
          <EditorPane
            title={file ? "File" : "Compressed"}
            htmlFor={file ? undefined : "compression-input"}
            scroll={Boolean(file)}
            actions={
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    void openFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <button type="button" className="toolbar-text-button" onClick={() => fileInputRef.current?.click()}>
                  <FileUp size={14} aria-hidden="true" />
                  Open file
                </button>
                {(file || encodedInput) && (
                  <button type="button" className="toolbar-text-button" onClick={() => (file ? setFile(null) : setEncodedInput(""))}>
                    Clear
                  </button>
                )}
              </>
            }
          >
            <div
              className={`flex h-full min-h-full flex-col ${dragging ? "bg-accent" : ""}`}
              data-dragging={dragging || undefined}
              onDragOver={onDragOver}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              {file ? (
                <div className="space-y-3 p-4">
                  <div className="flex items-center gap-2 rounded-md border bg-muted px-3 py-2 text-sm">
                    <FileArchive className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{file.name}</span>
                    <span className="shrink-0 text-muted-foreground">{formatBytes(file.bytes.length)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">The file is read on this device. It is not uploaded.</p>
                </div>
              ) : (
                <CodeTextarea
                  id="compression-input"
                  value={encodedInput}
                  onChange={(e) => setEncodedInput(e.target.value)}
                  placeholder={
                    readLz
                      ? "Paste LZ-String text"
                      : readTab === "other"
                        ? `Paste ${OTHER_LABELS[otherFormat]} data as Base64 or hex, or drop a file`
                        : "Paste Base64 or hex (e.g., H4sIAAAA...), or drop a .gz file"
                  }
                />
              )}
            </div>
          </EditorPane>
        ) : (
          <EditorPane
            title="Text"
            htmlFor="compression-text"
            scroll={false}
            actions={textToCompress ? <button type="button" className="toolbar-text-button" onClick={() => setTextToCompress("")}>Clear</button> : undefined}
          >
            <CodeTextarea id="compression-text" value={textToCompress} onChange={(e) => setTextToCompress(e.target.value)} placeholder="Enter text to compress..." />
          </EditorPane>
        )
      }
      second={
        archive ? (
          <EditorPane title="Contents" scroll>
            <ul className="divide-y divide-border text-sm" aria-label="Archive files">
              {archive.entries.map((entry, i) => (
                <li key={`${i}-${entry.path}`} className="flex min-h-10 items-center gap-3 px-4 py-1.5">
                  <span className={`min-w-0 flex-1 truncate font-mono text-xs ${entry.isDir ? "text-muted-foreground" : ""}`} title={entry.path}>
                    {entry.path}
                  </span>
                  {!entry.isDir && (
                    <>
                      <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(entry.size)}</span>
                      <button type="button" className="toolbar-text-button shrink-0" aria-label={`Save ${entry.path}`} onClick={() => saveEntry(entry)}>
                        <Download size={14} aria-hidden="true" />
                        Save
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </EditorPane>
        ) : decompressing ? (
          <EditorPane
            title={decompressed?.text === null ? "Hex" : "Text"}
            htmlFor={decompressed ? "compression-output" : undefined}
            scroll={false}
            actions={
              <>
                <CopyButton
                  value={decompressed ? decompressed.text ?? (binaryTruncated ? "" : hexPreview(decompressed.output)) : ""}
                  label="Copy"
                  ariaLabel="Copy decompressed data"
                />
                <button
                  type="button"
                  className="toolbar-text-button"
                  disabled={!decompressed}
                  onClick={() => decompressed && void save(decompressed.output, decompressedName(decompressed, file), "application/octet-stream")}
                >
                  <Download size={14} aria-hidden="true" />
                  Save file
                </button>
              </>
            }
          >
            {decompressed ? (
              <CodeTextarea
                id="compression-output"
                value={decompressed.text ?? hexPreview(decompressed.output, HEX_PREVIEW_BYTES)}
                readOnly
              />
            ) : (
              <PaneEmpty
                title="Decompressed text appears here"
                hint={
                  readLz
                    ? "Paste text that LZ-String made."
                    : readTab === "other"
                      ? `Paste ${OTHER_LABELS[otherFormat]} data, or open a file.`
                      : "Paste GZIP, zlib, or deflate data, or open a .gz file."
                }
              />
            )}
          </EditorPane>
        ) : (
          <EditorPane
            title={writeLz ? "Compressed" : encoding === "hex" ? "Hex" : "Base64"}
            htmlFor={compressedOutput ? "compression-output" : undefined}
            scroll={false}
            actions={
              <>
                <CopyButton value={compressedOutput} label="Copy" ariaLabel="Copy compressed data" />
                <button
                  type="button"
                  className="toolbar-text-button"
                  disabled={!compressedOutput}
                  onClick={() => {
                    if (writeLz) void save(new TextEncoder().encode(lzCompressed), "compressed.txt", "text/plain");
                    else if (compressed) {
                      void save(compressed, `compressed.${FORMAT_EXTENSIONS[writeFormat]}`, writeFormat === "gzip" ? "application/gzip" : "application/octet-stream");
                    }
                  }}
                >
                  <Download size={14} aria-hidden="true" />
                  Save file
                </button>
              </>
            }
          >
            {compressedOutput ? (
              <CodeTextarea id="compression-output" value={compressedOutput} readOnly />
            ) : (
              <PaneEmpty title="Compressed data appears here" hint="Type text to compress it." />
            )}
          </EditorPane>
        )
      }
      status={status()}
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
