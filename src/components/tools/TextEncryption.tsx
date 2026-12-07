import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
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

type Mode = "encrypt" | "decrypt";

const SELECT_CLASS = "h-8 rounded-md border border-input bg-background px-2 pr-7 text-sm text-foreground";
const NUMBER_CLASS = "h-8 w-28 rounded-md border border-input bg-background px-2 text-sm text-foreground";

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
    q: "Is my password saved?",
    a: "No. The password stays in memory while the tool is open. The tool does not save it, and nothing leaves your device.",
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
}

export function TextEncryption() {
  const [mode, setMode] = useState<Mode>("encrypt");
  const [format, setFormat] = useState<CipherFormat>("aes-gcm");
  const [iterationsText, setIterationsText] = useState(String(OPENSSL_ITERATIONS));
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [input, setInput] = useState("");
  const [detected, setDetected] = useState<CipherFormat | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const request = useRef(0);

  const text = useDebouncedValue(input, 300);
  const iterationsInput = useDebouncedValue(iterationsText, 300);
  // Each key derivation takes about half a second, so wait until typing stops.
  const passwordInput = useDebouncedValue(password, 300);
  const iterations = format === "aes-gcm" ? GCM_ITERATIONS : Number(iterationsInput);
  const ready = text.length > 0 && passwordInput.length > 0;
  // A key for the inputs of a result, so a stale result never shows for new inputs.
  const key = JSON.stringify([mode, format, iterations, passwordInput, text]);

  useEffect(() => {
    if (!ready) return;
    const id = ++request.current;
    const options = { format, iterations };
    const run = mode === "encrypt" ? encryptText(text, passwordInput, options) : decryptText(text, passwordInput, options);
    run
      .then((output) => id === request.current && setOutcome({ key, output, error: "" }))
      .catch((e: Error) => id === request.current && setOutcome({ key, output: "", error: e.message }));
  }, [ready, mode, format, iterations, passwordInput, text, key]);

  const changeInput = (value: string) => {
    setInput(value);
    if (mode !== "decrypt") return;
    const found = detectFormat(value);
    setDetected(found);
    if (found) setFormat(found);
  };

  const changeMode = (next: Mode) => {
    setMode(next);
    const found = next === "decrypt" ? detectFormat(input) : null;
    setDetected(found);
    if (found) setFormat(found);
  };

  const pending = ready && (input !== text || iterationsText !== iterationsInput || outcome?.key !== key);
  const current = ready && !pending && outcome?.key === key ? outcome : null;
  const error = current?.error ?? "";
  const output = current?.output ?? "";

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
      }
      secondaryToolbar={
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
      }
      notice={
        <>
          {mode === "decrypt" && detected && (
            <div className="workspace-notice" role="status">
              Detected {detected === "openssl-cbc" ? "OpenSSL" : "AES-256-GCM"} format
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
            placeholder={mode === "encrypt" ? "Text to encrypt" : "Base64 from this tool or openssl enc -a"}
          />
        </EditorPane>
      }
      second={
        <EditorPane title="Result" actions={<CopyButton value={output} />}>
          {!input ? (
            <PaneEmpty
              title="No input yet"
              hint={mode === "encrypt" ? "Type text and a password." : "Paste encrypted text and enter its password."}
            />
          ) : !password ? (
            <PaneEmpty title="No password yet" hint="Enter a password above." />
          ) : pending ? (
            <PaneEmpty title="Deriving key" />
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
        <span>
          {/* The OpenSSL iteration count shows in the toolbar, so the status does not repeat it. */}
          {format === "aes-gcm" ? `PBKDF2-SHA256 · ${GCM_ITERATIONS.toLocaleString("en-US")} iterations` : "PBKDF2-SHA256"}
        </span>
      }
    />
  );
}
