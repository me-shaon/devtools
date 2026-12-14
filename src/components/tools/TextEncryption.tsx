import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Shuffle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { CopyButton } from "./CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "./ToolWorkspace";
import {
  GCM_ITERATIONS,
  OPENSSL_ITERATIONS,
  decryptText,
  detectFormat,
  encryptText,
  type CipherFormat,
} from "@/utils/text-encryption";
import { bytesToBase64 } from "@/utils/base64";
import {
  RAW_CIPHERS,
  cipherInfo,
  keySizeText,
  parseKeyMaterial,
  rawDecrypt,
  rawEncrypt,
  toHex,
  type KeyEncoding,
  type Padding,
  type RawCipher,
} from "@/utils/raw-cipher";

type Mode = "encrypt" | "decrypt";
type KeyType = "password" | "raw";
type DataFormat = "hex" | "base64";

const SELECT_CLASS = "h-8 rounded-md border border-input bg-background px-2 pr-7 text-sm text-foreground";
const NUMBER_CLASS = "h-8 w-28 rounded-md border border-input bg-background px-2 text-sm text-foreground";

const FIELD_CLASS = "h-7 font-mono text-xs";
// The secondary row uses h-7 controls, so its selects match the inputs.
const FIELD_SELECT_CLASS = "h-7 rounded-md border border-input bg-background px-2 pr-7 text-xs text-foreground";
const ENCODING_NAMES: Record<KeyEncoding, string> = { hex: "Hex", utf8: "UTF-8", base64: "Base64" };

const FORMAT_NAMES: Record<CipherFormat, string> = {
  "aes-gcm": "AES-256-GCM",
  "openssl-cbc": "OpenSSL AES-256-CBC",
};

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "What is the AES-256-GCM format?",
    a: 'The output is Base64 of these bytes: the 4 ASCII bytes "DTE1", a 16-byte salt, a 12-byte IV, then the ciphertext with its 16-byte GCM tag at the end. The key is 32 bytes of PBKDF2-SHA256 from the UTF-8 password and the salt, with 600,000 iterations.',
  },
  {
    q: "What is the OpenSSL format?",
    a: 'It is the same output as openssl enc -aes-256-cbc -pbkdf2 -md sha256 -a. The bytes are "Salted__", an 8-byte salt, then the AES-256-CBC ciphertext with PKCS#7 padding. PBKDF2-SHA256 gives 48 bytes: the first 32 are the key and the last 16 are the IV.',
  },
  {
    q: "How do I decrypt the OpenSSL format with the command line?",
    a: "Run printf '%s' 'U2FsdGVkX1...' | openssl enc -d -aes-256-cbc -pbkdf2 -iter 10000 -md sha256 -a -A -pass pass:YOUR_PASSWORD. Use the same iteration count as in the tool. Leave out -pass to type the password at a prompt.",
  },
  {
    q: "What does Raw key mode do?",
    a: "You give the key and the IV yourself, in hex, UTF-8 or Base64. No password and no salt are used. The output is the same as openssl enc -K <key hex> -iv <iv hex>, in hex or Base64. Decrypted bytes that are not UTF-8 text show as hex.",
  },
  {
    q: "How do I check Raw key output with the command line?",
    a: "Run printf 'hello' | openssl enc -aes-256-cbc -K <64 hex digits> -iv <32 hex digits> | xxd -p. For no padding, add -nopad. DES, 3DES and RC4 need -provider legacy -provider default in OpenSSL 3 and later.",
  },
  {
    q: "Where is the tag for AES-GCM and ChaCha20-Poly1305?",
    a: "The last 16 bytes of the output are the tag. To decrypt, give the ciphertext with the tag at the end. If the tag does not match the key, nonce, AAD and data, the tool shows an error and no text.",
  },
  {
    q: "What IV does ChaCha20 use?",
    a: "ChaCha20 takes a 16-byte IV, like openssl enc -chacha20. The first 4 bytes are the block counter, little-endian. The last 12 bytes are the nonce.",
  },
  {
    q: "Why are some ciphers marked insecure?",
    a: "DES has a 56-bit key that a single computer can find. 3DES and RC4 have known attacks. ECB mode shows which blocks of the data are the same. Use these only to read or make data for old systems.",
  },
  {
    q: "Is my password or key saved?",
    a: "No. The password, key and IV stay in memory while the tool is open. The tool does not save them, and nothing leaves your device.",
  },
  {
    q: "Can I recover a lost password?",
    a: "No. Nobody can decrypt the text without the password. Keep the password in a password manager.",
  },
];

interface Outcome {
  key: string;
  output: string;
  error: string;
  /** Decrypted bytes that are not UTF-8 show as hex. */
  binary?: boolean;
}

function decodeResult(bytes: Uint8Array): { output: string; binary: boolean } {
  try {
    return { output: new TextDecoder("utf-8", { fatal: true }).decode(bytes), binary: false };
  } catch {
    return { output: toHex(bytes), binary: true };
  }
}

const randomBytes = (count: number) => crypto.getRandomValues(new Uint8Array(count));

export function TextEncryption() {
  const [mode, setMode] = useState<Mode>("encrypt");
  const [keyType, setKeyType] = useState<KeyType>("password");
  const [format, setFormat] = useState<CipherFormat>("aes-gcm");
  const [iterationsText, setIterationsText] = useState(String(OPENSSL_ITERATIONS));
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // Raw key mode. Keys and IVs live in this state only and are never saved.
  const [cipher, setCipher] = useState<RawCipher>("aes-cbc");
  const [keyText, setKeyText] = useState("");
  const [keyEncoding, setKeyEncoding] = useState<KeyEncoding>("hex");
  const [ivText, setIvText] = useState("");
  const [ivEncoding, setIvEncoding] = useState<KeyEncoding>("hex");
  const [aadText, setAadText] = useState("");
  const [aadEncoding, setAadEncoding] = useState<KeyEncoding>("utf8");
  const [padding, setPadding] = useState<Padding>("pkcs7");
  const [dataFormat, setDataFormat] = useState<DataFormat>("hex");
  const [input, setInput] = useState("");
  const [detected, setDetected] = useState<CipherFormat | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const request = useRef(0);

  const raw = keyType === "raw";
  const info = cipherInfo(cipher);
  const text = useDebouncedValue(input, 300);
  const iterationsInput = useDebouncedValue(iterationsText, 300);
  // Each key derivation takes about half a second, so wait until typing stops.
  const passwordInput = useDebouncedValue(password, 300);
  const iterations = format === "aes-gcm" ? GCM_ITERATIONS : Number(iterationsInput);
  const ready = text.length > 0 && (raw ? keyText.length > 0 : passwordInput.length > 0);
  // A key for the inputs of a result, so a stale result never shows for new inputs.
  const key = raw
    ? JSON.stringify([mode, cipher, keyText, keyEncoding, ivText, ivEncoding, aadText, aadEncoding, padding, dataFormat, text])
    : JSON.stringify([mode, format, iterations, passwordInput, text]);

  useEffect(() => {
    if (!ready || raw) return;
    const id = ++request.current;
    const options = { format, iterations };
    const run = mode === "encrypt" ? encryptText(text, passwordInput, options) : decryptText(text, passwordInput, options);
    run
      .then((output) => id === request.current && setOutcome({ key, output, error: "" }))
      .catch((e: Error) => id === request.current && setOutcome({ key, output: "", error: e.message }));
  }, [ready, raw, mode, format, iterations, passwordInput, text, key]);

  useEffect(() => {
    if (!ready || !raw) return;
    const id = ++request.current;
    const run = async (): Promise<Omit<Outcome, "key" | "error">> => {
      const input = {
        cipher,
        key: parseKeyMaterial(keyText, keyEncoding, "The key"),
        iv: info.ivBytes ? parseKeyMaterial(ivText, ivEncoding, `The ${info.ivName}`) : undefined,
        aad: info.aead ? parseKeyMaterial(aadText, aadEncoding, "The AAD") : undefined,
        padding,
      };
      if (mode === "encrypt") {
        const bytes = await rawEncrypt(input, new TextEncoder().encode(text));
        return { output: dataFormat === "hex" ? toHex(bytes) : bytesToBase64(bytes) };
      }
      const data = parseKeyMaterial(text, dataFormat, "The input");
      if (data.length === 0) throw new Error(`Enter the ciphertext as ${dataFormat === "hex" ? "hex" : "Base64"}.`);
      return decodeResult(await rawDecrypt(input, data));
    };
    run()
      .then((result) => id === request.current && setOutcome({ key, error: "", ...result }))
      .catch((e: Error) => id === request.current && setOutcome({ key, output: "", error: e.message }));
  }, [ready, raw, mode, cipher, info, keyText, keyEncoding, ivText, ivEncoding, aadText, aadEncoding, padding, dataFormat, text, key]);

  const detectIn = (value: string, nextMode: Mode, nextKeyType: KeyType) => {
    const found = nextMode === "decrypt" && nextKeyType === "password" ? detectFormat(value) : null;
    setDetected(found);
    if (found) setFormat(found);
  };

  const changeInput = (value: string) => {
    setInput(value);
    if (mode === "decrypt") detectIn(value, mode, keyType);
  };

  const changeMode = (next: Mode) => {
    setMode(next);
    detectIn(input, next, keyType);
  };

  const changeKeyType = (next: KeyType) => {
    setKeyType(next);
    detectIn(input, mode, next);
  };

  const randomIv = () => {
    if (!info.ivBytes) return;
    const bytes = randomBytes(info.ivBytes);
    setIvText(ivEncoding === "base64" ? bytesToBase64(bytes) : toHex(bytes));
    if (ivEncoding === "utf8") setIvEncoding("hex");
  };

  const pending = ready && (input !== text || (!raw && iterationsText !== iterationsInput) || outcome?.key !== key);
  const current = ready && !pending && outcome?.key === key ? outcome : null;
  const error = current?.error ?? "";
  const output = current?.output ?? "";
  const ivLabel = info.ivName === "IV" ? "IV" : "Nonce";

  const encodingSelect = (label: string, value: KeyEncoding, onChange: (value: KeyEncoding) => void) => (
    <select className={FIELD_SELECT_CLASS} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as KeyEncoding)}>
      {(Object.keys(ENCODING_NAMES) as KeyEncoding[]).map((name) => (
        <option key={name} value={name}>
          {ENCODING_NAMES[name]}
        </option>
      ))}
    </select>
  );

  const passwordToolbar = (
    <>
      <select
        className={SELECT_CLASS}
        aria-label="Format"
        value={format}
        onChange={(e) => {
          setFormat(e.target.value as CipherFormat);
          setDetected(null);
        }}
      >
        {(Object.keys(FORMAT_NAMES) as CipherFormat[]).map((name) => (
          <option key={name} value={name}>
            {FORMAT_NAMES[name]}
          </option>
        ))}
      </select>
      {format === "openssl-cbc" && (
        <label className="flex items-center gap-1.5 text-xs">
          Iterations
          <input
            type="number"
            min={1}
            aria-label="Iterations"
            className={NUMBER_CLASS}
            value={iterationsText}
            onChange={(e) => setIterationsText(e.target.value)}
          />
        </label>
      )}
    </>
  );

  const rawToolbar = (
    <>
      <select className={SELECT_CLASS} aria-label="Cipher" value={cipher} onChange={(e) => setCipher(e.target.value as RawCipher)}>
        {RAW_CIPHERS.filter((c) => !c.insecure).map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
        <optgroup label="Insecure, for old data only">
          {RAW_CIPHERS.filter((c) => c.insecure).map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </optgroup>
      </select>
      {info.blockBytes && (
        <label className="indent-control">
          Padding
          <select value={padding} onChange={(e) => setPadding(e.target.value as Padding)}>
            <option value="pkcs7">PKCS#7</option>
            <option value="none">None</option>
          </select>
        </label>
      )}
      <label className="indent-control">
        Ciphertext
        <select value={dataFormat} onChange={(e) => setDataFormat(e.target.value as DataFormat)}>
          <option value="hex">Hex</option>
          <option value="base64">Base64</option>
        </select>
      </label>
    </>
  );

  const passwordFields = (
    <>
      <Label htmlFor="text-encryption-password" className="text-xs">
        Password
      </Label>
      <Input
        id="text-encryption-password"
        type={showPassword ? "text" : "password"}
        className="h-7 w-64 text-xs"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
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
    </>
  );

  const rawFields = (
    <div className="cipher-fields">
      <div className="flex items-center gap-1.5">
        <Label htmlFor="text-encryption-key" className="text-xs">
          Key
        </Label>
        <Input
          id="text-encryption-key"
          className={`${FIELD_CLASS} w-80`}
          value={keyText}
          onChange={(e) => setKeyText(e.target.value)}
          placeholder={keySizeText(info)}
          autoComplete="off"
          spellCheck={false}
        />
        {encodingSelect("Key encoding", keyEncoding, setKeyEncoding)}
      </div>
      {info.ivBytes !== null && (
        <div className="flex items-center gap-1.5">
          <Label htmlFor="text-encryption-iv" className="text-xs">
            {ivLabel}
          </Label>
          <Input
            id="text-encryption-iv"
            className={`${FIELD_CLASS} w-72`}
            value={ivText}
            onChange={(e) => setIvText(e.target.value)}
            placeholder={`${info.ivBytes} bytes`}
            autoComplete="off"
            spellCheck={false}
          />
          {encodingSelect(`${ivLabel} encoding`, ivEncoding, setIvEncoding)}
          <button type="button" className="toolbar-text-button" aria-label={`Random ${info.ivName}`} onClick={randomIv}>
            <Shuffle size={14} aria-hidden="true" />
            Random
          </button>
        </div>
      )}
      {info.aead && (
        <div className="flex items-center gap-1.5">
          <Label htmlFor="text-encryption-aad" className="text-xs">
            AAD
          </Label>
          <Input
            id="text-encryption-aad"
            className={`${FIELD_CLASS} w-64`}
            value={aadText}
            onChange={(e) => setAadText(e.target.value)}
            placeholder="Optional"
            autoComplete="off"
            spellCheck={false}
          />
          {encodingSelect("AAD encoding", aadEncoding, setAadEncoding)}
        </div>
      )}
    </div>
  );

  const emptyHint = raw
    ? mode === "encrypt"
      ? "Type text and a key."
      : `Paste ${dataFormat === "hex" ? "hex" : "Base64"} ciphertext and enter its key.`
    : mode === "encrypt"
      ? "Type text and a password."
      : "Paste encrypted text and enter its password.";

  const inputPlaceholder =
    mode === "encrypt"
      ? "Text to encrypt"
      : raw
        ? `Ciphertext as ${dataFormat === "hex" ? "hex" : "Base64"}`
        : "Base64 from this tool or openssl enc -a";

  const rawStatus = () => {
    const parts: string[] = [];
    if (current?.binary) parts.push("Not UTF-8 text, shown as hex");
    else if (info.aead) parts.push("Tag: last 16 bytes");
    return parts.join(" · ");
  };

  return (
    <ToolWorkspace
      wrapToolbar
      id="text-encryption"
      toolbar={
        <>
          <Tabs value={mode} onValueChange={(v) => changeMode(v as Mode)}>
            <TabsList aria-label="Operation">
              <TabsTrigger value="encrypt">Encrypt</TabsTrigger>
              <TabsTrigger value="decrypt">Decrypt</TabsTrigger>
            </TabsList>
          </Tabs>
          <Tabs value={keyType} onValueChange={(v) => changeKeyType(v as KeyType)}>
            <TabsList aria-label="Key type">
              <TabsTrigger value="password">Password</TabsTrigger>
              <TabsTrigger value="raw">Raw key</TabsTrigger>
            </TabsList>
          </Tabs>
          {raw ? rawToolbar : passwordToolbar}
        </>
      }
      secondaryToolbar={raw ? rawFields : passwordFields}
      notice={
        <>
          {!raw && mode === "decrypt" && detected && (
            <div className="workspace-notice" role="status">
              Detected {detected === "openssl-cbc" ? "OpenSSL" : "AES-256-GCM"} format
            </div>
          )}
          {raw && info.insecure && (
            <div className="workspace-notice" data-tone="warning">
              {info.label} is not secure. Use it only for old data.
            </div>
          )}
          {error && (
            <div className="workspace-notice" data-tone="error" role="alert">
              {error}
            </div>
          )}
        </>
      }
      first={
        <EditorPane
          title="Input"
          htmlFor="text-encryption-input"
          scroll={false}
          actions={
            input ? (
              <button type="button" className="toolbar-text-button" onClick={() => changeInput("")}>
                Clear
              </button>
            ) : undefined
          }
        >
          <CodeTextarea
            id="text-encryption-input"
            value={input}
            onChange={(e) => changeInput(e.target.value)}
            placeholder={inputPlaceholder}
          />
        </EditorPane>
      }
      second={
        <EditorPane title="Result" actions={<CopyButton value={output} />}>
          {!input ? (
            <PaneEmpty title="No input yet" hint={emptyHint} />
          ) : raw && !keyText ? (
            <PaneEmpty title="No key yet" hint="Enter a key above." />
          ) : !raw && !password ? (
            <PaneEmpty title="No password yet" hint="Enter a password above." />
          ) : pending ? (
            <PaneEmpty title={raw ? "Working" : "Deriving key"} />
          ) : error ? (
            <PaneEmpty title="Check your input" />
          ) : (
            <pre aria-label="Result" className="select-text whitespace-pre-wrap break-all p-4 font-mono text-sm">
              {output}
            </pre>
          )}
        </EditorPane>
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
      status={
        raw ? (
          rawStatus() ? <span>{rawStatus()}</span> : undefined
        ) : (
          <span>
            {/* The OpenSSL iteration count shows in the toolbar, so the status does not repeat it. */}
            {format === "aes-gcm" ? `PBKDF2-SHA256 · ${GCM_ITERATIONS.toLocaleString("en-US")} iterations` : "PBKDF2-SHA256"}
          </span>
        )
      }
    />
  );
}
