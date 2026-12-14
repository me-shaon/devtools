import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, Eye, EyeOff, FileUp } from "lucide-react";
import { toast } from "sonner";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { saveFile } from "@/lib/desktop";
import { formatBytes } from "@/utils/hash";
import { bytesToHex } from "@noble/hashes/utils.js";
import { base32ToBytes, bytesToBase32 } from "@/utils/base32";
import { BASE_ENCODINGS, decodeBase, encodeBase, type BaseEncoding } from "@/utils/base-encodings";
import {
  isBasicAuthHeader,
  base64ToBytes,
  buildBasicAuth,
  bytesToBase64,
  bytesToDataUri,
  extensionForMime,
  parseBasicAuth,
  parseDataUri,
  sniffFileType,
  sniffMimeType,
  type BasicAuth,
  type BasicAuthCredentials,
} from "@/utils/base64";

type Mode = "encode" | "decode";
/** "other" uses the encoding picked in the Other list. */
type Format = "base64" | "base32" | "other" | "basic-auth";

interface EncodedFile {
  name: string;
  size: number;
  mimeType: string;
  bytes: Uint8Array;
}

interface Decoded {
  text: string;
  /** Hex of the bytes when they are not UTF-8 text. */
  hex: string;
  bytes: number;
  binary: boolean;
  error: string;
}

type Outcome<T> = { value: T; error: "" } | { value: null; error: string };

// Larger binary data is too long to read as hex. Save it as a file instead.
const MAX_HEX_BYTES = 64 * 1024;

const readFileBytes = (file: File): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("Unable to read the file."));
    reader.readAsArrayBuffer(file);
  });


const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Is Base64 encryption?",
    a: "No. Base64 is only an encoding format that turns binary data into plain text characters, and anyone can decode it back without a secret key.",
  },
  {
    q: "When should I use Base64?",
    a: "Use it when a system expects text but you need to safely transport bytes, such as embedding binary data in JSON, HTML, or data URLs. It is a transport format, not a security feature.",
  },
  {
    q: "Why is the Base64 output longer than the original text?",
    a: "Base64 expands data because it represents every 3 bytes of input as 4 text characters. That usually adds about 33% overhead.",
  },
  {
    q: "Can I Base64-encode Unicode text?",
    a: "Yes. This tool encodes text as UTF-8 first, so characters outside plain ASCII are preserved when you decode them later.",
  },
  {
    q: "What is URL-safe Base64?",
    a: "It replaces + with - and / with _, and it drops the = padding. Use it in URLs, file names, and JWTs. The decoder accepts both forms.",
  },
  {
    q: "What is Base32 for?",
    a: "Two-factor (TOTP) secrets use Base32, and so do some IDs. A decoded TOTP secret is binary, so the tool shows it as hex. The decoder ignores case, spaces, and missing padding.",
  },
  {
    q: "What does Hex alphabet do?",
    a: "It switches to base32hex from RFC 4648, which uses 0-9 and A-V and keeps the sort order of the data. The two alphabets share characters, so set it the same way to decode.",
  },
  {
    q: "Which other encodings can I use?",
    a: "Choose Other to use Base58 (Bitcoin addresses), Base62, Base36, Ascii85 (PDF), Z85 (ZeroMQ), Base45 (QR codes and EU COVID certificates) or basE91.",
  },
  {
    q: "Why does Z85 refuse my input?",
    a: "Z85 encodes groups of 4 bytes. The data must have a byte count that is a multiple of 4. Text to decode must have a character count that is a multiple of 5.",
  },
  {
    q: "Is there a size limit?",
    a: "Base58, Base62 and Base36 treat the data as one large number. They work on up to 64 KB. Use Base64 or basE91 for larger files.",
  },
  {
    q: "What does Basic auth do?",
    a: "It builds an Authorization header for HTTP Basic authentication (RFC 7617). The header holds the user name and password in Base64, joined by a colon. Text is UTF-8.",
  },
  {
    q: "Is a Basic auth header safe to share?",
    a: "No. Anyone can decode it and read the password. Send it only over HTTPS. The tool keeps the password in memory and does not save it.",
  },
  {
    q: "Is my file uploaded?",
    a: "No. Files are read and converted on your device.",
  },
];

export function Base64Converter() {
  const [mode, setMode] = useState<Mode>("encode");
  const [textToEncode, setTextToEncode] = useState("");
  const [format, setFormat] = useState<Format>("base64");
  const [urlSafe, setUrlSafe] = useState(false);
  const [hexAlphabet, setHexAlphabet] = useState(false);
  const [otherEncoding, setOtherEncoding] = useState<BaseEncoding>("base58");
  const [adobeFraming, setAdobeFraming] = useState(false);
  const [padding, setPadding] = useState(true);
  const [asDataUri, setAsDataUri] = useState(false);
  const [encodedFile, setEncodedFile] = useState<EncodedFile | null>(null);
  const [base64ToDecode, setBase64ToDecode] = useState("");
  const [saveName, setSaveName] = useState("");
  // Basic auth credentials stay in component state only. They are never stored.
  const [authUser, setAuthUser] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const pendingText = useDebouncedValue(textToEncode);
  const pendingBase64 = useDebouncedValue(base64ToDecode);

  const base32 = format === "base32";
  const basicAuth = format === "basic-auth";
  const other = format === "other";
  const otherLabel = BASE_ENCODINGS.find((e) => e.id === otherEncoding)?.label ?? "";
  const formatName = base32 ? "Base32" : other ? otherLabel : "Base64";
  const variant = hexAlphabet ? "base32hex" : "base32";

  const encoded = useMemo<{ output: string; error: string }>(() => {
    const encode = (bytes: Uint8Array) =>
      format === "base32"
        ? bytesToBase32(bytes, { variant, padding })
        : format === "other"
          ? encodeBase(bytes, otherEncoding, { adobeFraming })
          : bytesToBase64(bytes, { urlSafe });
    try {
      if (encodedFile) {
        // Data URIs always use standard Base64 so that browsers can read them.
        const output = asDataUri && format === "base64"
          ? bytesToDataUri(encodedFile.bytes, encodedFile.mimeType)
          : encode(encodedFile.bytes);
        return { output, error: "" };
      }
      return { output: pendingText && !basicAuth ? encode(new TextEncoder().encode(pendingText)) : "", error: "" };
    } catch (err) {
      // Z85 needs whole 4-byte groups, and Base58, Base62 and Base36 have a size limit.
      return { output: "", error: (err as Error).message };
    }
  }, [encodedFile, asDataUri, format, urlSafe, variant, padding, otherEncoding, adobeFraming, pendingText, basicAuth]);
  const encodedOutput = encoded.output;

  const authEncoded = useMemo<Outcome<BasicAuth> | null>(() => {
    if (!basicAuth || (!authUser && !authPassword)) return null;
    try {
      return { value: buildBasicAuth(authUser, authPassword), error: "" };
    } catch (err) {
      return { value: null, error: (err as Error).message };
    }
  }, [basicAuth, authUser, authPassword]);

  const authDecoded = useMemo<Outcome<BasicAuthCredentials> | null>(() => {
    // A header is short, so it parses on each keystroke without the debounce.
    if (!basicAuth || !base64ToDecode.trim()) return null;
    try {
      return { value: parseBasicAuth(base64ToDecode), error: "" };
    } catch (err) {
      return { value: null, error: (err as Error).message };
    }
  }, [basicAuth, base64ToDecode]);

  // Base64 input may be a data URI, which also gives the MIME type.
  const decodeInput = (input: string): { bytes: Uint8Array; mimeType: string | null } => {
    if (base32) return { bytes: base32ToBytes(input, { variant }), mimeType: null };
    if (other) return { bytes: decodeBase(input, otherEncoding), mimeType: null };
    const parsed = parseDataUri(input);
    return { bytes: base64ToBytes(parsed ? parsed.base64 : input), mimeType: parsed?.mimeType ?? null };
  };

  const imagePreview = useMemo(() => {
    if (!encodedFile || !encodedFile.mimeType.startsWith("image/")) return "";
    return bytesToDataUri(encodedFile.bytes, encodedFile.mimeType);
  }, [encodedFile]);

  const decoded = useMemo<Decoded | null>(() => {
    if (basicAuth || !pendingBase64.trim()) return null;
    try {
      const { bytes } = decodeInput(pendingBase64);
      try {
        return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), hex: "", bytes: bytes.length, binary: false, error: "" };
      } catch {
        const hex = bytes.length <= MAX_HEX_BYTES ? bytesToHex(bytes) : "";
        return { text: "", hex, bytes: bytes.length, binary: true, error: "" };
      }
    } catch (err) {
      return { text: "", hex: "", bytes: 0, binary: false, error: (err as Error).message || `Invalid ${formatName} format` };
    }
    // decodeInput depends only on the format and the alphabet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingBase64, base32, variant, other, otherEncoding, basicAuth]);

  const handleEncodeFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const bytes = await readFileBytes(file);
      setEncodedFile({
        name: file.name,
        size: file.size,
        mimeType: file.type || sniffMimeType(bytes) || "application/octet-stream",
        bytes,
      });
    } catch {
      toast.error("Could not read the file. Choose it again.");
    }
  };

  const saveDecodedFile = async () => {
    try {
      const { bytes, mimeType: dataUriType } = decodeInput(base64ToDecode);
      // The detected type knows its own extension, for example docx. A data URI names only the MIME type.
      const sniffed = dataUriType ? null : sniffFileType(bytes);
      const mimeType = dataUriType ?? sniffed?.mime ?? "application/octet-stream";
      const fileName = saveName.trim() || `decoded.${sniffed?.ext ?? extensionForMime(mimeType)}`;
      const blob = new Blob([bytes as BlobPart], { type: mimeType });
      if (await saveFile(blob, fileName)) {
        toast.success(`Saved ${fileName}.`);
      }
    } catch (err) {
      toast.error((err as Error).message || "Unable to save the file.");
    }
  };

  // Move the result into the other direction's input
  const swap = () => {
    if (basicAuth) {
      if (mode === "encode") {
        setBase64ToDecode(authEncoded?.value?.header ?? "");
        setMode("decode");
      } else {
        setAuthUser(authDecoded?.value?.user ?? "");
        setAuthPassword(authDecoded?.value?.password ?? "");
        setMode("encode");
      }
      return;
    }
    if (mode === "encode") {
      setBase64ToDecode(encodedOutput);
      setMode("decode");
    } else {
      setEncodedFile(null);
      setTextToEncode(decoded?.text ?? "");
      setMode("encode");
    }
  };

  const encoding = mode === "encode";
  const decodedText = decoded?.text ?? "";
  const canSwap = basicAuth
    ? Boolean(encoding ? authEncoded?.value : authDecoded?.value)
    : encoding ? Boolean(encodedOutput) : Boolean(decodedText);
  const authOutcome = encoding ? authEncoded : authDecoded;
  // Pasted or typed header text in the encoder: offer to decode it instead.
  const headerInEncoder = encoding && !basicAuth && !encodedFile && isBasicAuthHeader(textToEncode.trim());
  const decodeHeader = () => {
    setBase64ToDecode(textToEncode.trim());
    setFormat("basic-auth");
    setMode("decode");
  };
  const errorText = basicAuth ? authOutcome?.error : encoding ? encoded.error : decoded?.error;

  const encodeStatus = () => {
    if (encoded.error) return <span className="text-destructive">Invalid input</span>;
    if (!encodedOutput) return <span>Ready</span>;
    const inBytes = encodedFile ? encodedFile.size : new TextEncoder().encode(pendingText).length;
    return <span>{formatBytes(inBytes)} in · {formatBytes(encodedOutput.length)} out</span>;
  };

  const authStatus = () => {
    if (!authOutcome) return <span>Ready</span>;
    if (authOutcome.error) return <span className="text-destructive">Invalid input</span>;
    return <span>RFC 7617</span>;
  };

  const decodeStatus = () => {
    if (!decoded) return <span>Ready</span>;
    if (decoded.error) return <span className="text-destructive">Invalid input</span>;
    return (
      <span>
        {formatBytes(pendingBase64.trim().length)} in · {formatBytes(decoded.bytes)} out{decoded.binary ? " (binary)" : ""}
      </span>
    );
  };

  return (
    <ToolWorkspace
      id="base64"
      wrapToolbar
      toolbar={
        <>
          <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
            <TabsList aria-label="Direction">
              <TabsTrigger value="encode">Encode</TabsTrigger>
              <TabsTrigger value="decode">Decode</TabsTrigger>
            </TabsList>
          </Tabs>
          <Tabs value={format} onValueChange={(v) => setFormat(v as Format)}>
            <TabsList aria-label="Encoding">
              <TabsTrigger value="base64">Base64</TabsTrigger>
              <TabsTrigger value="base32">Base32</TabsTrigger>
              <TabsTrigger value="other">Other</TabsTrigger>
              <TabsTrigger value="basic-auth">Basic auth</TabsTrigger>
            </TabsList>
          </Tabs>
          {other && (
            <label className="indent-control">
              <select aria-label="Other encoding" value={otherEncoding} onChange={(e) => setOtherEncoding(e.target.value as BaseEncoding)}>
                {BASE_ENCODINGS.map((e) => (
                  <option key={e.id} value={e.id}>{e.label} ({e.hint})</option>
                ))}
              </select>
            </label>
          )}
          {encoding && other && otherEncoding === "ascii85" && (
            <label className="option-switch whitespace-nowrap" htmlFor="b64-adobe-framing">
              {"<~ ~> framing"}
              <Switch id="b64-adobe-framing" checked={adobeFraming} onCheckedChange={setAdobeFraming} />
            </label>
          )}
          {encoding && format === "base64" && (
            <label className="option-switch indent-control" htmlFor="b64-urlsafe">
              URL-safe
              <Switch id="b64-urlsafe" checked={urlSafe} onCheckedChange={setUrlSafe} disabled={Boolean(encodedFile) && asDataUri} />
            </label>
          )}
          {base32 && (
            <label className="option-switch indent-control" htmlFor="b64-base32hex">
              Hex alphabet
              <Switch id="b64-base32hex" checked={hexAlphabet} onCheckedChange={setHexAlphabet} />
            </label>
          )}
          {encoding && base32 && (
            <label className="option-switch" htmlFor="b64-padding">
              Padding
              <Switch id="b64-padding" checked={padding} onCheckedChange={setPadding} />
            </label>
          )}
          {encoding && format === "base64" && encodedFile && (
            <label className="option-switch" htmlFor="b64-datauri">
              Data URI
              <Switch id="b64-datauri" checked={asDataUri} onCheckedChange={setAsDataUri} />
            </label>
          )}
          <button type="button" className="toolbar-text-button" onClick={swap} disabled={!canSwap}>
            Swap
          </button>
        </>
      }
      secondaryToolbar={
        encoding || basicAuth ? undefined : (
          <>
            <Label htmlFor="b64-save-name" className="text-xs">File name</Label>
            <Input
              id="b64-save-name"
              className="h-7 w-48 text-xs"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="decoded.bin (optional)"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className="native-button text-xs" onClick={() => void saveDecodedFile()} disabled={!base64ToDecode.trim()}>
              <Download size={14} aria-hidden="true" />
              Save as file
            </button>
          </>
        )
      }
      notice={
        errorText ? (
          <div className="workspace-notice" data-tone="error" role="alert">{errorText}</div>
        ) : headerInEncoder ? (
          <div className="workspace-notice" role="status">
            This looks like a Basic auth header.{" "}
            <button type="button" className="toolbar-text-button" onClick={decodeHeader}>
              Decode it
            </button>
          </div>
        ) : undefined
      }
      first={
        basicAuth && encoding ? (
          <EditorPane
            title="Credentials"
            actions={authUser || authPassword ? (
              <button type="button" className="toolbar-text-button" onClick={() => { setAuthUser(""); setAuthPassword(""); }}>
                Clear
              </button>
            ) : undefined}
          >
            <div className="space-y-4 p-4">
              <div className="space-y-1.5">
                <Label htmlFor="b64-auth-user">User name</Label>
                <Input
                  id="b64-auth-user"
                  value={authUser}
                  onChange={(e) => setAuthUser(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b64-auth-password">Password</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="b64-auth-password"
                    type={showPassword ? "text" : "password"}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="toolbar-text-button"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((shown) => !shown)}
                  >
                    {showPassword ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </div>
          </EditorPane>
        ) : encoding ? (
          <EditorPane
            title={encodedFile ? "File" : "Text"}
            htmlFor={encodedFile ? undefined : "b64-encode-input"}
            scroll={Boolean(encodedFile)}
            actions={
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    void handleEncodeFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <button type="button" className="toolbar-text-button" onClick={() => fileInputRef.current?.click()}>
                  <FileUp size={14} aria-hidden="true" />
                  Open file
                </button>
                {(encodedFile || textToEncode) && (
                  <button
                    type="button"
                    className="toolbar-text-button"
                    onClick={() => (encodedFile ? setEncodedFile(null) : setTextToEncode(""))}
                  >
                    Clear
                  </button>
                )}
              </>
            }
          >
            {encodedFile ? (
              <div className="space-y-3 p-4">
                <div className="flex items-center gap-2 rounded-md border bg-muted px-3 py-2 text-sm">
                  <FileUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{encodedFile.name}</span>
                  <span className="shrink-0 text-muted-foreground">{formatBytes(encodedFile.size)}</span>
                </div>
                {imagePreview && (
                  <img
                    src={imagePreview}
                    alt="Preview of the selected file"
                    className="max-h-48 rounded-md border bg-muted object-contain"
                  />
                )}
                <p className="text-xs text-muted-foreground">The file is read on this device. It is not uploaded.</p>
              </div>
            ) : (
              <CodeTextarea
                id="b64-encode-input"
                value={textToEncode}
                onChange={(e) => setTextToEncode(e.target.value)}
                placeholder={`Enter text to encode to ${formatName}...`}
              />
            )}
          </EditorPane>
        ) : (
          <EditorPane title={basicAuth ? "Header" : formatName} htmlFor="b64-decode-input" scroll={false}
            actions={base64ToDecode ? <button type="button" className="toolbar-text-button" onClick={() => setBase64ToDecode("")}>Clear</button> : undefined}>
            <CodeTextarea
              id="b64-decode-input"
              value={base64ToDecode}
              onChange={(e) => setBase64ToDecode(e.target.value)}
              placeholder={
                basicAuth
                  ? "Paste an Authorization header or token..."
                  : base32 || other ? `Enter ${formatName} string to decode...` : "Enter Base64 string or data URI to decode..."
              }
            />
          </EditorPane>
        )
      }
      second={
        basicAuth ? (
          <EditorPane title={encoding ? "Result" : "Credentials"}>
            {encoding && authEncoded?.value ? (
              <ValueList
                rows={[
                  ["Header", authEncoded.value.header],
                  ["Token", authEncoded.value.token],
                  ["curl", authEncoded.value.curl],
                ]}
              />
            ) : !encoding && authDecoded?.value ? (
              <ValueList rows={[["User name", authDecoded.value.user], ["Password", authDecoded.value.password]]} />
            ) : authOutcome?.error ? (
              <PaneEmpty title="Check your input" />
            ) : encoding ? (
              <PaneEmpty title="Header appears here" hint="Enter a user name and password." />
            ) : (
              <PaneEmpty title="User name and password appear here" hint="Paste a header or a token." />
            )}
          </EditorPane>
        ) : encoding ? (
          <EditorPane title={formatName} htmlFor={encodedOutput ? "b64-encode-output" : undefined} scroll={false}
            actions={<CopyButton value={encodedOutput} label={`Copy ${formatName}`} />}>
            {encodedOutput ? (
              <CodeTextarea id="b64-encode-output" value={encodedOutput} readOnly />
            ) : (
              <PaneEmpty title={`${formatName} appears here`} hint="Type text or open a file." />
            )}
          </EditorPane>
        ) : (
          <EditorPane title={decoded?.hex ? "Hex" : "Text"} htmlFor={decodedText || decoded?.hex ? "b64-decode-output" : undefined} scroll={false}
            actions={decoded?.hex
              ? <CopyButton value={decoded.hex} label="Copy hex" />
              : <CopyButton value={decodedText} label="Copy text" />}>
            {decodedText || decoded?.hex ? (
              <CodeTextarea id="b64-decode-output" value={decodedText || decoded?.hex} readOnly />
            ) : decoded?.binary ? (
              <PaneEmpty title="Binary data" hint="The data is not UTF-8 text. Use Save as file." />
            ) : (
              <PaneEmpty title="Decoded text appears here" hint={base32 ? "Paste Base32, such as a TOTP secret." : other ? `Paste ${formatName} text.` : "Paste Base64 or a data URI."} />
            )}
          </EditorPane>
        )
      }
      status={basicAuth ? authStatus() : encoding ? encodeStatus() : decodeStatus()}
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}

/** Labeled values, each with its own copy button. */
function ValueList({ rows }: { rows: [label: string, value: string][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3 p-4 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="pt-0.5 text-muted-foreground">{label}</dt>
          <dd className="pt-0.5 font-mono [overflow-wrap:anywhere]">{value || <span className="font-sans text-muted-foreground">(empty)</span>}</dd>
          <dd>
            <CopyButton value={value} iconOnly ariaLabel={`Copy ${label === "curl" ? "curl option" : label.toLowerCase()}`} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
