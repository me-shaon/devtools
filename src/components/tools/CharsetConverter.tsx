import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Download, FileUp } from "lucide-react";
import { toast } from "sonner";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { saveFile } from "@/lib/desktop";
import { ENCODINGS, encodingName, fixMojibake, isEncodingSupported, type ConvertResult, type MojibakeFix } from "@/utils/charset";
import { convertAsync, WORKER_THRESHOLD } from "@/utils/charset-client";
import { parseHexDump } from "@/utils/hexdump";

type Mode = "convert" | "fix";
type InputFormat = "text" | "hex";

const MIB = 1024 * 1024;
const MAX_FILE_BYTES = 64 * MIB;
/** The hex view shows at most this many bytes. Download and Copy get all of them. */
const SHOW_BYTES = 256 * 1024;
/** Fix garbled text checks at most this many characters. */
const FIX_LIMIT = 100_000;
const MAX_UNMAPPABLE_SHOWN = 12;
const UNICODE = new Set(["utf-8", "utf-16le", "utf-16be", "utf-32le", "utf-32be"]);

const FAQ_ITEMS: ToolFaqItem[] = [
  { q: "What does this tool do?", a: "It writes text in another character encoding and shows the bytes. It also reads bytes in a legacy encoding, such as Shift_JIS or Windows-1251, and writes them as UTF-8 or any other encoding." },
  { q: "Why do some characters become a question mark?", a: "The output encoding has no bytes for them. For example, Windows-1252 has no Cyrillic and Shift_JIS has no emoji. The notice lists each character that became ?." },
  { q: "What is garbled text?", a: "Text whose bytes were read in the wrong encoding, such as \"CafÃ©\" for \"Café\". Fix garbled text undoes the common mistakes and ranks the results. Text garbled twice, such as \"CafÃƒÂ©\", is fixed too." },
  { q: "How does Detect BOM work?", a: "A byte order mark at the start of the bytes names a Unicode encoding: EF BB BF for UTF-8, FF FE for UTF-16LE, FE FF for UTF-16BE. The mark is removed. Bytes without a mark are read as UTF-8." },
  { q: "Is ISO-8859-1 the same as Windows-1252?", a: "No. Browsers read the label ISO-8859-1 as Windows-1252, which puts characters such as € and ’ at bytes 0x80 to 0x9F. Here ISO-8859-1 is the real Latin-1, where those bytes are control characters." },
  { q: "Which encodings are there?", a: "The encodings of the WHATWG Encoding Standard that browsers support, plus UTF-32. Some systems lack ISO-8859-16. It does not show in the list there." },
];

const groupedEncodings = (() => {
  const groups = new Map<string, { id: string; label: string }[]>();
  for (const enc of ENCODINGS) {
    if (!isEncodingSupported(enc.id)) continue;
    const list = groups.get(enc.group) ?? [];
    list.push(enc);
    groups.set(enc.group, list);
  }
  return Array.from(groups);
})();

const encodingOptions = groupedEncodings.map(([group, list]) => (
  <optgroup key={group} label={group}>
    {list.map((enc) => (
      <option key={enc.id} value={enc.id}>{enc.label}</option>
    ))}
  </optgroup>
));

const spacedHex = (bytes: Uint8Array) => {
  const parts = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i++) parts[i] = bytes[i].toString(16).padStart(2, "0");
  return parts.join(" ");
};

const describeChar = (char: string) => (/^\s$/u.test(char) || /\p{C}/u.test(char) ? `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}` : char);

const pairLabel = (fix: MojibakeFix) => `${encodingName(fix.from)} read as ${encodingName(fix.to)}${fix.passes > 1 ? `, ${fix.passes} times` : ""}`;

export function CharsetConverter() {
  const [mode, setMode] = useState<Mode>("convert");
  const [input, setInput] = useState("");
  const [format, setFormat] = useState<InputFormat>("text");
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [inputEncoding, setInputEncoding] = useState("utf-8");
  const [outputEncoding, setOutputEncoding] = useState("utf-8");
  const [addBom, setAddBom] = useState(false);
  const [result, setResult] = useState<ConvertResult | null>(null);
  const [convertError, setConvertError] = useState("");
  const [busy, setBusy] = useState(false);
  const [garbled, setGarbled] = useState("");
  const [copied, setCopied] = useState<number | null>(null);
  const request = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>();
  const text = useDebouncedValue(input, input.length > WORKER_THRESHOLD ? 400 : 150);
  const garbledText = useDebouncedValue(garbled);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const readsBytes = Boolean(file) || format === "hex";
  const bom = addBom && UNICODE.has(outputEncoding);

  const source = useMemo(() => {
    if (file) return { source: { bytes: file.bytes, encoding: inputEncoding } };
    if (!text) return null;
    if (format === "text") return { source: { text } };
    try {
      return { source: { bytes: parseHexDump(text), encoding: inputEncoding } };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [file, text, format, inputEncoding]);

  useEffect(() => {
    if (mode !== "convert") return;
    const id = ++request.current;
    setConvertError("");
    if (!source?.source) {
      setResult(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    convertAsync(source.source, outputEncoding, bom).then(
      (next) => {
        if (id !== request.current) return;
        setResult(next);
        setBusy(false);
      },
      (e: Error) => {
        if (id !== request.current) return;
        setResult(null);
        setConvertError(e.message);
        setBusy(false);
      },
    );
  }, [mode, source, outputEncoding, bom]);

  const fixes = useMemo<{ list: MojibakeFix[]; error?: string } | null>(() => {
    if (mode !== "fix" || !garbledText) return null;
    if (garbledText.length > FIX_LIMIT) return { list: [], error: `Paste at most ${FIX_LIMIT.toLocaleString()} characters.` };
    return { list: fixMojibake(garbledText) };
  }, [mode, garbledText]);

  const openFile = async (picked: File | undefined) => {
    if (!picked) return;
    setFileError("");
    try {
      if (picked.size > MAX_FILE_BYTES) throw new Error(`Files are limited to ${MAX_FILE_BYTES / MIB} MiB.`);
      setFile({ name: picked.name, bytes: new Uint8Array(await picked.arrayBuffer()) });
    } catch (e) {
      setFileError((e as Error).message || "Could not read the file. Choose it again.");
    }
  };

  const clear = () => {
    setFile(null);
    setFileError("");
    setInput("");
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

  const download = async () => {
    if (!result) return;
    const name = `converted-${outputEncoding}.txt`;
    try {
      if (await saveFile(new Blob([result.bytes as BlobPart], { type: "application/octet-stream" }), name)) toast.success(`Saved ${name}.`);
    } catch (err) {
      toast.error((err as Error).message || "Unable to save the file.");
    }
  };

  const copyFix = async (fix: MojibakeFix, index: number) => {
    try {
      await navigator.clipboard.writeText(fix.result);
      setCopied(index);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 1500);
    } catch {
      toast.error("Could not copy. Select the text and copy it manually.");
    }
  };

  const shown = result ? result.bytes.subarray(0, SHOW_BYTES) : null;
  const hexText = shown ? spacedHex(shown) : "";

  const unmappable = result?.unmappable ?? [];
  const uniqueMissing = Array.from(new Set(unmappable.map((u) => u.char)));
  const missingList = uniqueMissing.slice(0, MAX_UNMAPPABLE_SHOWN).map(describeChar).join(" ");
  const missingMore = uniqueMissing.length > MAX_UNMAPPABLE_SHOWN ? ` and ${uniqueMissing.length - MAX_UNMAPPABLE_SHOWN} more` : "";

  const convertAlert = mode === "convert" ? source?.error || fileError || convertError : "";
  const fixAlert = mode === "fix" ? fixes?.error : "";
  const alert = convertAlert || fixAlert;
  const warnings: string[] = [];
  if (!alert && mode === "convert" && result) {
    if (result.invalidInput) warnings.push(`Some bytes are not valid ${encodingName(result.inputEncoding ?? inputEncoding)}. They became �.`);
    if (unmappable.length) {
      const count = unmappable.length === 1 ? "1 character" : `${unmappable.length.toLocaleString()} characters`;
      warnings.push(`${count} not in this encoding became ?: ${missingList}${missingMore}`);
    }
    if (result.bytes.length > SHOW_BYTES) warnings.push(`The hex shows the first ${SHOW_BYTES.toLocaleString()} bytes. Copy and Download get all of them.`);
  }
  const notice = alert ? (
    <div className="workspace-notice" data-tone="error" role="alert">{alert}</div>
  ) : warnings.length ? (
    <div className="workspace-notice" data-tone="warning" role="status">
      {warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
    </div>
  ) : undefined;

  const encodingSelect = (id: string, label: string, value: string, onChange: (next: string) => void, detect = false) => (
    <label className="indent-control" htmlFor={id}>
      {label}
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="charset-select">
        {detect && <option value="bom">Detect BOM</option>}
        {encodingOptions}
      </select>
    </label>
  );

  const convertPanes = {
    first: (
      <EditorPane
        title={file ? "File" : "Input"}
        htmlFor={file ? undefined : "charset-input"}
        scroll={false}
        actions={
          <>
            {!file && (
              <select aria-label="Input format" value={format} onChange={(e) => setFormat(e.target.value as InputFormat)} className="format-select">
                <option value="text">Text</option>
                <option value="hex">Hex bytes</option>
              </select>
            )}
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-label="Open a file"
              onChange={(e) => {
                void openFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button type="button" className="toolbar-text-button" onClick={() => fileInput.current?.click()}>
              <FileUp size={14} aria-hidden="true" />
              Open file
            </button>
            {(file || input) && (
              <button type="button" className="toolbar-text-button" onClick={clear}>
                Clear
              </button>
            )}
          </>
        }
      >
        <div className={`flex h-full min-h-0 flex-col ${dragging ? "bg-accent" : ""}`} data-dragging={dragging || undefined} {...dropProps}>
          {file ? (
            <div className="p-4">
              <p className="truncate rounded-md border bg-muted px-3 py-2 text-sm">{file.name}</p>
              <p className="pt-3 text-xs text-muted-foreground">{file.bytes.length.toLocaleString()} bytes, read on this device. The file is not uploaded.</p>
            </div>
          ) : (
            <CodeTextarea
              id="charset-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={format === "hex" ? "Hex bytes such as 43 61 66 e9, or an xxd dump" : "Type or paste text, or drop a file"}
            />
          )}
        </div>
      </EditorPane>
    ),
    second: (
      <EditorPane
        title="Output"
        scroll={false}
        actions={
          result && (
            <button type="button" className="toolbar-text-button" onClick={download}>
              <Download size={14} aria-hidden="true" />
              Download
            </button>
          )
        }
      >
        {result ? (
          <div className="charset-output">
            <div className="charset-block">
              <div className="charset-block-header">
                <label htmlFor="charset-hex">Hex</label>
                <CopyButton value={() => spacedHex(result.bytes)} ariaLabel="Copy hex" />
              </div>
              <CodeTextarea id="charset-hex" value={hexText} readOnly />
            </div>
            <div className="charset-block">
              <div className="charset-block-header">
                <label htmlFor="charset-text">Text</label>
                <CopyButton value={result.text} ariaLabel="Copy text" />
              </div>
              <CodeTextarea id="charset-text" value={result.text} readOnly />
            </div>
          </div>
        ) : (
          <PaneEmpty
            title={convertAlert ? "Check your input" : busy ? "Converting…" : "No input yet"}
            hint={convertAlert || busy ? undefined : "Type text, paste hex bytes, or open a file. Choose the output encoding above."}
          />
        )}
      </EditorPane>
    ),
  };

  const fixPanes = {
    first: (
      <EditorPane
        title="Input"
        htmlFor="charset-garbled"
        scroll={false}
        actions={garbled && <button type="button" className="toolbar-text-button" onClick={() => setGarbled("")}>Clear</button>}
      >
        <CodeTextarea id="charset-garbled" value={garbled} onChange={(e) => setGarbled(e.target.value)} placeholder="Paste text such as CafÃ© or Itâ€™s" />
      </EditorPane>
    ),
    second: (
      <EditorPane title="Fixes">
        {fixes && fixes.list.length > 0 ? (
          <ol className="charset-fixes" aria-label="Fixes, best first">
            {fixes.list.map((fix, i) => (
              <li key={`${fix.from}-${fix.to}-${fix.passes}`}>
                <button type="button" onClick={() => void copyFix(fix, i)} aria-label={`Copy fix ${i + 1}: ${pairLabel(fix)}`}>
                  <span className="charset-fix-text">{fix.result}</span>
                  <span className="charset-fix-meta">
                    <span>{pairLabel(fix)}</span>
                    <span>{copied === i ? "Copied" : `Score ${fix.score}`}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <PaneEmpty
            title={fixes ? (fixes.error ? "Check your input" : "No fix found") : "No input yet"}
            hint={fixes ? (fixes.error ? undefined : "The text shows no sign of a wrong encoding.") : "Paste garbled text. Each fix shows the encoding mistake it undoes. Click one to copy it."}
          />
        )}
        <span className="sr-only" aria-live="polite">{copied !== null ? "Copied" : ""}</span>
      </EditorPane>
    ),
  };

  const panes = mode === "convert" ? convertPanes : fixPanes;

  const status =
    mode === "fix" ? (
      fixes?.error ? <span className="text-destructive">Invalid input</span> : fixes ? <span>{fixes.list.length === 1 ? "1 fix" : `${fixes.list.length} fixes`}</span> : <span>Ready</span>
    ) : convertAlert ? (
      <span className="text-destructive">Invalid input</span>
    ) : result ? (
      <>
        <span>{result.bytes.length === 1 ? "1 byte" : `${result.bytes.length.toLocaleString()} bytes`}</span>
        {result.inputEncoding && <span>Read as {encodingName(result.inputEncoding)}{result.bomFound ? " (BOM)" : ""}</span>}
      </>
    ) : (
      <span>{busy ? "Converting…" : "Ready"}</span>
    );

  return (
    <ToolWorkspace
      id="charset-converter"
      wrapToolbar
      toolbar={
        <>
          <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
            <TabsList aria-label="Mode">
              <TabsTrigger value="convert">Convert</TabsTrigger>
              <TabsTrigger value="fix">Fix garbled text</TabsTrigger>
            </TabsList>
          </Tabs>
          {mode === "convert" && (
            <>
              {readsBytes && encodingSelect("charset-from", "Input encoding", inputEncoding, setInputEncoding, true)}
              {encodingSelect("charset-to", "Output encoding", outputEncoding, setOutputEncoding)}
              {UNICODE.has(outputEncoding) && (
                <label className="option-switch indent-control" htmlFor="charset-bom">
                  Add BOM
                  <Switch id="charset-bom" checked={addBom} onCheckedChange={setAddBom} />
                </label>
              )}
            </>
          )}
        </>
      }
      notice={notice}
      first={panes.first}
      second={panes.second}
      status={status}
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
