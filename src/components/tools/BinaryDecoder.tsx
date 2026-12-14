import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Download, FileUp } from "lucide-react";
import { toast } from "sonner";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { saveFile } from "@/lib/desktop";
import { bytesToBase64 } from "@/utils/base64";
import {
  decodeBinary,
  encodeBinary,
  FORMAT_EXTENSIONS,
  FORMAT_LABELS,
  guessFormat,
  parseInputBytes,
  parseJsonInput,
  type BinaryFormat,
  type InputEncoding,
} from "@/utils/binary-formats";
import { formatBytes } from "@/utils/hash";
import { bytesToHex } from "@/utils/hexdump";
import { decodeProtobuf, protobufToJson, readingsFor, WIRE_TYPE_NAMES, type ProtoField, type ProtoReading } from "@/utils/protobuf-raw";

type Direction = "decode" | "encode";
type EncodeFormat = Exclude<BinaryFormat, "protobuf">;
type View = "json" | "fields";

const DECODE_FORMATS: BinaryFormat[] = ["protobuf", "msgpack", "cbor", "bson"];
const ENCODE_FORMATS: EncodeFormat[] = ["msgpack", "cbor", "bson"];
const INPUT_ENCODINGS: { id: InputEncoding; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "hex", label: "Hex" },
  { id: "base64", label: "Base64" },
];
const MAX_FILE_BYTES = 16 * 1024 * 1024;
/** The Fields view shows at most this many rows. The JSON view has all of them. */
const MAX_ROWS = 2000;

const FAQ_ITEMS: ToolFaqItem[] = [
  { q: "Which input can I decode?", a: "Paste the bytes as hex or Base64, or open a file. Hex can have spaces, 0x prefixes or the layout of xxd and hexdump -C. Auto reads hex first and then Base64." },
  { q: "How does Auto find the format?", a: "BSON starts with its own length. CBOR and MessagePack must hold exactly one value from the first byte to the last. Protobuf must read as fields to the end. The first check that passes wins. Pick the format by hand when Auto is wrong." },
  { q: "How does Protobuf work without a .proto file?", a: "The wire data has field numbers and wire types but no names or types. The tool shows each field by number. A varint can be unsigned, zigzag, signed or bool. A 64-bit or 32-bit value can be unsigned, signed or a float. In Fields, pick a reading for a field, and the JSON uses it." },
  { q: "Why does a text field show as a message?", a: "Short text such as \"hi\" also reads as valid Protobuf fields. When bytes read both ways, the tool picks the message and keeps Text in the reading list." },
  { q: "Can I use a .proto schema?", a: "No. Schemas are not supported. Field names come only from a schema, so the JSON uses field numbers as keys." },
  { q: "How are values that JSON cannot hold shown?", a: "Integers past 2^53 become {\"$bigint\": \"...\"}. Bytes become {\"$binary\": \"<hex>\"}. A MessagePack timestamp becomes {\"$date\": \"...\"}. A CBOR tag becomes {\"$tag\": n, \"value\": ...}. A MessagePack extension becomes {\"$ext\": n, \"data\": \"<hex>\"}. A map with keys that are not text becomes {\"$map\": [[key, value]]}. Encode reads the same forms." },
  { q: "Why does BSON look different?", a: "BSON uses MongoDB Extended JSON, as mongosh and mongoexport do. An ObjectId is {\"$oid\": \"...\"}, and an int64 past 2^53 is {\"$numberLong\": \"...\"}." },
  { q: "Can I encode Protobuf?", a: "No. Protobuf needs a schema to encode JSON. Encode writes MessagePack, CBOR and BSON." },
  { q: "Is my data uploaded?", a: "No. Decoding and encoding run on this device." },
];

interface OpenedFile {
  name: string;
  bytes: Uint8Array;
}

type Decoded = { format: BinaryFormat; json: unknown; fields?: ProtoField[] } | { error: string } | null;

interface FieldRow {
  field: ProtoField;
  path: string;
  depth: number;
}

/** The fields in display order. Children follow a message or group when the picked reading opens it. */
function flatten(fields: ProtoField[], readings: Record<string, ProtoReading>, prefix = "", depth = 0, rows: FieldRow[] = []): FieldRow[] {
  for (const field of fields) {
    if (rows.length >= MAX_ROWS) break;
    const path = prefix ? `${prefix}.${field.field}` : String(field.field);
    rows.push({ field, path, depth });
    const v = field.value;
    const reading = readings[path];
    if (v.kind === "group" || (v.kind === "message" && (!reading || reading === "message"))) flatten(v.fields, readings, path, depth + 1, rows);
  }
  return rows;
}

function countFields(fields: ProtoField[]): number {
  let n = 0;
  for (const f of fields) n += 1 + (f.value.kind === "message" || f.value.kind === "group" ? countFields(f.value.fields) : 0);
  return n;
}

function FieldsTable({ fields, readings, onPick }: { fields: ProtoField[]; readings: Record<string, ProtoReading>; onPick: (path: string, reading: ProtoReading) => void }) {
  const rows = useMemo(() => flatten(fields, readings), [fields, readings]);
  return (
    <table className="brute-table proto-fields" aria-label="Protobuf fields">
      <thead>
        <tr>
          <th scope="col">Field</th>
          <th scope="col">Wire type</th>
          <th scope="col" className="text-right">Offset</th>
          <th scope="col">Value</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ field, path, depth }) => {
          const options = readingsFor(field);
          const picked = options.find((o) => o.id === readings[path]) ?? options[0];
          return (
            <tr key={`${field.offset}-${path}`}>
              <td style={{ paddingLeft: 10 + depth * 16 }} title={path}>{field.field}</td>
              <td>{WIRE_TYPE_NAMES[field.wireType]}</td>
              <td className="text-right">{field.offset}</td>
              <td className="proto-value">
                {options.length > 1 ? (
                  <select className="format-select" aria-label={`Reading of field ${path} at byte ${field.offset}`} value={picked.id} onChange={(e) => onPick(path, e.target.value as ProtoReading)}>
                    {options.map((o) => (
                      <option key={o.id} value={o.id}>{`${o.label}: ${o.text}`}</option>
                    ))}
                  </select>
                ) : (
                  <span>{`${picked.label}: ${picked.text}`}</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function BinaryDecoder() {
  const [direction, setDirection] = useState<Direction>("decode");
  const [format, setFormat] = useState<BinaryFormat | "auto">("auto");
  const [encodeFormat, setEncodeFormat] = useState<EncodeFormat>("msgpack");
  const [inputEncoding, setInputEncoding] = useState<InputEncoding>("auto");
  const [input, setInput] = useState("");
  const [file, setFile] = useState<OpenedFile | null>(null);
  const [jsonInput, setJsonInput] = useState("");
  const [view, setView] = useState<View>("json");
  const [readings, setReadings] = useState<Record<string, ProtoReading>>({});
  const [outputEncoding, setOutputEncoding] = useState<"hex" | "base64">("hex");
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const text = useDebouncedValue(input);
  const json = useDebouncedValue(jsonInput);
  const decoding = direction === "decode";

  const parsed = useMemo<{ bytes?: Uint8Array; error?: string }>(() => {
    if (file) return { bytes: file.bytes };
    try {
      return { bytes: parseInputBytes(text, inputEncoding) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [file, text, inputEncoding]);
  const bytes = parsed.bytes;
  const detected = useMemo(() => (bytes?.length && format === "auto" ? guessFormat(bytes) : null), [bytes, format]);
  const active: BinaryFormat | null = format === "auto" ? detected : format;

  // Protobuf decodes at once. The other formats load their library first.
  const protobuf = useMemo<{ fields?: ProtoField[]; error?: string } | null>(() => {
    if (!bytes?.length || active !== "protobuf") return null;
    try {
      return { fields: decodeProtobuf(bytes) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [bytes, active]);
  useEffect(() => setReadings({}), [bytes]);

  const [libraryResult, setLibraryResult] = useState<{ key: unknown; json?: unknown; error?: string } | null>(null);
  useEffect(() => {
    if (!bytes?.length || !active || active === "protobuf") return;
    let current = true;
    decodeBinary(bytes, active).then(
      (value) => current && setLibraryResult({ key: [bytes, active], json: value }),
      (e: Error) => current && setLibraryResult({ key: [bytes, active], error: e.message }),
    );
    return () => {
      current = false;
    };
  }, [bytes, active]);

  const decoded = useMemo<Decoded>(() => {
    if (parsed.error) return { error: parsed.error };
    if (!bytes?.length) return null;
    if (!active) return { error: "The format is unclear. Pick one in the Format list." };
    if (active === "protobuf") {
      if (!protobuf || protobuf.error || !protobuf.fields) return { error: protobuf?.error ?? "" };
      return { format: "protobuf", json: protobufToJson(protobuf.fields, readings), fields: protobuf.fields };
    }
    const key = libraryResult?.key as [Uint8Array, BinaryFormat] | undefined;
    if (!key || key[0] !== bytes || key[1] !== active) return null;
    return libraryResult?.error ? { error: libraryResult.error } : { format: active, json: libraryResult?.json };
  }, [parsed.error, bytes, active, protobuf, readings, libraryResult]);

  const decodedText = useMemo(() => (decoded && "json" in decoded ? JSON.stringify(decoded.json, null, 2) : ""), [decoded]);
  const fieldCount = useMemo(() => (decoded && "fields" in decoded && decoded.fields ? countFields(decoded.fields) : 0), [decoded]);

  // Encode
  const [encoded, setEncoded] = useState<{ key: unknown; bytes?: Uint8Array; error?: string } | null>(null);
  useEffect(() => {
    if (decoding || !json.trim()) return;
    let value: unknown;
    try {
      value = parseJsonInput(json);
    } catch (e) {
      setEncoded({ key: [json, encodeFormat], error: `Invalid JSON. ${(e as Error).message}` });
      return;
    }
    let current = true;
    encodeBinary(value, encodeFormat).then(
      (out) => current && setEncoded({ key: [json, encodeFormat], bytes: out }),
      (e: Error) => current && setEncoded({ key: [json, encodeFormat], error: e.message }),
    );
    return () => {
      current = false;
    };
  }, [decoding, json, encodeFormat]);
  const encodeKey = encoded?.key as [string, EncodeFormat] | undefined;
  const encodeResult = json.trim() && encodeKey && encodeKey[0] === json && encodeKey[1] === encodeFormat ? encoded : null;
  const encodedBytes = encodeResult?.bytes;
  const encodedText = useMemo(() => (encodedBytes ? (outputEncoding === "hex" ? bytesToHex(encodedBytes) : bytesToBase64(encodedBytes)) : ""), [encodedBytes, outputEncoding]);

  const openFile = async (picked: File | undefined) => {
    if (!picked) return;
    if (picked.size > MAX_FILE_BYTES) {
      toast.error(`The file is larger than ${formatBytes(MAX_FILE_BYTES)}.`);
      return;
    }
    try {
      setFile({ name: picked.name, bytes: new Uint8Array(await picked.arrayBuffer()) });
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

  const download = async () => {
    if (!encodedBytes) return;
    const name = `data.${FORMAT_EXTENSIONS[encodeFormat]}`;
    try {
      if (await saveFile(new Blob([encodedBytes as BlobPart], { type: "application/octet-stream" }), name)) toast.success(`Saved ${name}.`);
    } catch (err) {
      toast.error((err as Error).message || "Unable to save the file.");
    }
  };

  const changeFormat = (next: string) => {
    if (decoding) setFormat(next as BinaryFormat | "auto");
    else setEncodeFormat(next as EncodeFormat);
  };

  const error = decoding ? (decoded && "error" in decoded ? decoded.error : undefined) : encodeResult?.error;
  const isProtobuf = decoding && active === "protobuf" && Boolean(decoded && "fields" in decoded);
  const showFields = isProtobuf && view === "fields";

  const decodeOutput = () => {
    if (error) return <PaneEmpty title="Check your input" />;
    if (!bytes?.length) return <PaneEmpty title="No input yet" hint="Paste hex or Base64, or drop a file. Auto finds Protobuf, MessagePack, CBOR and BSON." />;
    if (!decoded) return <PaneEmpty title="Decoding…" />;
    if (showFields && decoded && "fields" in decoded && decoded.fields) {
      return <FieldsTable fields={decoded.fields} readings={readings} onPick={(path, reading) => setReadings((r) => ({ ...r, [path]: reading }))} />;
    }
    return <CodeTextarea id="binary-output" value={decodedText} readOnly />;
  };

  const status = () => {
    if (error) return <span className="text-destructive">Invalid input</span>;
    if (decoding) {
      if (!decoded || !bytes?.length || !active) return <span>Ready</span>;
      return (
        <span>
          {formatBytes(bytes.length)}
          {isProtobuf ? ` · ${fieldCount.toLocaleString()} ${fieldCount === 1 ? "field" : "fields"}` : ""}
        </span>
      );
    }
    return encodedBytes ? <span>{formatBytes(encodedBytes.length)}</span> : <span>Ready</span>;
  };

  const notice = error ? (
    <div className="workspace-notice" data-tone="error" role="alert">{error}</div>
  ) : showFields && fieldCount > MAX_ROWS ? (
    <div className="workspace-notice" role="status">Fields shows the first {MAX_ROWS.toLocaleString()} rows. JSON has all {fieldCount.toLocaleString()}.</div>
  ) : undefined;

  return (
    <ToolWorkspace
      id="binary-decoder"
      wrapToolbar
      toolbar={
        <>
          <Tabs value={direction} onValueChange={(v) => setDirection(v as Direction)}>
            <TabsList aria-label="Direction">
              <TabsTrigger value="decode">Decode</TabsTrigger>
              {(!decoding || format !== "protobuf") && <TabsTrigger value="encode">Encode</TabsTrigger>}
            </TabsList>
          </Tabs>
          <label className="indent-control">
            Format
            <select value={decoding ? format : encodeFormat} onChange={(e) => changeFormat(e.target.value)}>
              {decoding && <option value="auto">{detected ? `Auto (${FORMAT_LABELS[detected]})` : "Auto"}</option>}
              {(decoding ? DECODE_FORMATS : ENCODE_FORMATS).map((f) => (
                <option key={f} value={f}>{FORMAT_LABELS[f]}</option>
              ))}
            </select>
          </label>
        </>
      }
      notice={notice}
      first={
        decoding ? (
          <EditorPane
            title={file ? "File" : "Bytes"}
            htmlFor={file ? undefined : "binary-input"}
            scroll={Boolean(file)}
            actions={
              <>
                {!file && (
                  <select aria-label="Input encoding" className="format-select" value={inputEncoding} onChange={(e) => setInputEncoding(e.target.value as InputEncoding)}>
                    {INPUT_ENCODINGS.map((enc) => (
                      <option key={enc.id} value={enc.id}>{enc.label}</option>
                    ))}
                  </select>
                )}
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
                {(file || input) && (
                  <button type="button" className="toolbar-text-button" onClick={() => (file ? setFile(null) : setInput(""))}>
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
                    <span className="truncate">{file.name}</span>
                    <span className="shrink-0 text-muted-foreground">{formatBytes(file.bytes.length)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">The file is read on this device. It is not uploaded.</p>
                </div>
              ) : (
                <CodeTextarea id="binary-input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="08 96 01, or Base64 such as CJYB" />
              )}
            </div>
          </EditorPane>
        ) : (
          <EditorPane
            title="JSON"
            htmlFor="binary-json"
            scroll={false}
            actions={jsonInput && <button type="button" className="toolbar-text-button" onClick={() => setJsonInput("")}>Clear</button>}
          >
            <CodeTextarea id="binary-json" value={jsonInput} onChange={(e) => setJsonInput(e.target.value)} placeholder='{"a": 1}' />
          </EditorPane>
        )
      }
      second={
        decoding ? (
          <EditorPane
            title={isProtobuf ? "Result" : "JSON"}
            htmlFor={!showFields && decodedText && !error ? "binary-output" : undefined}
            scroll={showFields}
            actions={
              <>
                {isProtobuf && (
                  <div className="layout-switch" role="group" aria-label="View">
                    <button type="button" aria-pressed={view === "json"} onClick={() => setView("json")}>JSON</button>
                    <button type="button" aria-pressed={view === "fields"} onClick={() => setView("fields")}>Fields</button>
                  </div>
                )}
                <CopyButton value={error ? "" : decodedText} label="Copy" ariaLabel="Copy JSON" />
              </>
            }
          >
            {decodeOutput()}
          </EditorPane>
        ) : (
          <EditorPane
            title="Bytes"
            htmlFor={encodedText ? "binary-encoded" : undefined}
            scroll={false}
            actions={
              <>
                <select aria-label="Output encoding" className="format-select" value={outputEncoding} onChange={(e) => setOutputEncoding(e.target.value as "hex" | "base64")}>
                  <option value="hex">Hex</option>
                  <option value="base64">Base64</option>
                </select>
                <CopyButton value={encodedText} label="Copy" ariaLabel={`Copy ${outputEncoding === "hex" ? "hex" : "Base64"}`} />
                <button type="button" className="toolbar-text-button" onClick={download} disabled={!encodedBytes} aria-label={`Download ${FORMAT_LABELS[encodeFormat]} file`} title="Download">
                  <Download size={14} aria-hidden="true" />
                </button>
              </>
            }
          >
            {encodedText ? (
              <CodeTextarea id="binary-encoded" value={encodedText} readOnly />
            ) : (
              <PaneEmpty title={error ? "Check your input" : "No JSON yet"} hint={error ? undefined : "Type or paste JSON to encode. The FAQ lists the forms for bytes, big integers and dates."} />
            )}
          </EditorPane>
        )
      }
      status={status()}
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
