import { useMemo, useState } from "react";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { bytesToBase64 } from "@/utils/base64";
import { bytesToHex } from "@/utils/hexdump";
import { parseKeyMaterial, type KeyEncoding } from "@/utils/raw-cipher";
import {
  affine,
  atbash,
  bruteAffine,
  bruteCaesar,
  bruteXorSingleByte,
  caesar,
  railFence,
  rot13,
  rot47,
  vigenere,
  xorBytes,
  type BruteResult,
  type CipherDirection,
} from "@/utils/classic-ciphers";

type Cipher = "rot13" | "rot47" | "caesar" | "vigenere" | "atbash" | "affine" | "rail" | "xor";
type Encoding = KeyEncoding;

const CIPHERS: { id: Cipher; label: string }[] = [
  { id: "rot13", label: "ROT13" },
  { id: "rot47", label: "ROT47" },
  { id: "caesar", label: "Caesar" },
  { id: "vigenere", label: "Vigenère" },
  { id: "atbash", label: "Atbash" },
  { id: "affine", label: "Affine" },
  { id: "rail", label: "Rail fence" },
  { id: "xor", label: "XOR" },
];

/** Ciphers that undo themselves, so Encrypt and Decrypt are the same. */
const SELF_INVERSE = new Set<Cipher>(["rot13", "rot47", "atbash", "xor"]);
const BRUTE = new Set<Cipher>(["caesar", "affine", "xor"]);
/** Brute force ranks a sample, so 311 Affine keys stay fast on large input. */
const BRUTE_SAMPLE = 4096;
const BRUTE_ROWS = 50;
const PREVIEW_CHARS = 80;

const ENCODINGS: { id: Encoding; label: string }[] = [
  { id: "utf8", label: "Text" },
  { id: "hex", label: "Hex" },
  { id: "base64", label: "Base64" },
];

const FAQ_ITEMS: ToolFaqItem[] = [
  { q: "Are these ciphers secure?", a: "No. Anyone can break them in seconds, as Brute force shows. Use them for puzzles, CTF tasks and old data. Use Text Encryption for real secrets." },
  { q: "How does Brute force rank the keys?", a: "It tries every key on the first 4,096 characters. The score compares the letter frequencies with English and counts letters and spaces. A higher score looks more like English. Click a row to use that key." },
  { q: "Which characters change?", a: "Caesar, Vigenère, Atbash, Affine and ROT13 change only the letters A to Z and keep their case. ROT47 changes every printable ASCII character from ! to ~. Rail fence moves all characters. XOR changes bytes." },
  { q: "How does the Vigenère key work?", a: "Only the letters in the key count. Spaces and punctuation in the text stay and do not use up a key letter." },
  { q: "Which values of a work in Affine?", a: "a must have no common factor with 26. Use 1, 3, 5, 7, 9, 11, 15, 17, 19, 21, 23 or 25." },
  { q: "What does the rail fence offset do?", a: "The offset starts the zigzag that many steps in. An offset of 0 starts on the top rail." },
  { q: "How do I XOR with a hex key?", a: "Set the key format to Hex and enter bytes such as 42 or de ad be ef. The key repeats over the input. Set the input format to Hex or Base64 to XOR bytes that are not text." },
];

interface Outcome {
  output?: string;
  error?: string;
  notice?: string;
  empty?: { title: string; hint?: string };
}

// eslint-disable-next-line no-control-regex
const isPrintable = (text: string) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f�]/.test(text);

function formatBytes(bytes: Uint8Array, encoding: Encoding): { output: string; notice?: string } {
  if (encoding === "hex") return { output: bytesToHex(bytes) };
  if (encoding === "base64") return { output: bytesToBase64(bytes) };
  const text = new TextDecoder().decode(bytes);
  if (isPrintable(text)) return { output: text };
  return { output: bytesToHex(bytes), notice: "The result is not printable text, so it shows as hex." };
}

/** Show control bytes from a Latin-1 brute-force output as dots, so a preview stays on one line. */
const preview = (text: string) => {
  const short = text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text;
  // eslint-disable-next-line no-control-regex
  return short.replace(/[\u0000-\u001f\u007f-\u009f]/g, "·");
};

export function ClassicCiphers() {
  const [cipher, setCipher] = useState<Cipher>("rot13");
  const [direction, setDirection] = useState<CipherDirection>("encrypt");
  const [input, setInput] = useState("");
  const [shift, setShift] = useState(3);
  const [vigenereKey, setVigenereKey] = useState("");
  const [affineA, setAffineA] = useState("5");
  const [affineB, setAffineB] = useState("8");
  const [rails, setRails] = useState("3");
  const [offset, setOffset] = useState("0");
  const [xorKey, setXorKey] = useState("");
  const [xorKeyEncoding, setXorKeyEncoding] = useState<Encoding>("utf8");
  const [inputEncoding, setInputEncoding] = useState<Encoding>("utf8");
  const [outputEncoding, setOutputEncoding] = useState<Encoding>("hex");
  const [crib, setCrib] = useState("");
  const [brute, setBrute] = useState(false);
  const text = useDebouncedValue(input);

  const selfInverse = SELF_INVERSE.has(cipher);
  const canBrute = BRUTE.has(cipher);
  const bruting = brute && canBrute;
  const isXor = cipher === "xor";

  const result = useMemo<Outcome>(() => {
    if (!text) return { empty: { title: "No input yet", hint: "Type or paste text to encrypt or decrypt. Choose a cipher above." } };
    try {
      switch (cipher) {
        case "rot13":
          return { output: rot13(text) };
        case "rot47":
          return { output: rot47(text) };
        case "atbash":
          return { output: atbash(text) };
        case "caesar":
          return { output: caesar(text, direction === "encrypt" ? shift : -shift) };
        case "vigenere":
          if (!vigenereKey) return { empty: { title: "No key yet", hint: "Enter a key above." } };
          return { output: vigenere(text, vigenereKey, direction) };
        case "affine":
          return { output: affine(text, Number(affineA), Number(affineB), direction) };
        case "rail": {
          const n = Number(rails);
          if (!Number.isInteger(n) || n < 2 || n > 1000) throw new Error("Use from 2 to 1000 rails.");
          return { output: railFence(text, n, direction, Number(offset)) };
        }
        case "xor": {
          if (!xorKey) return { empty: { title: "No key yet", hint: "Enter a key above." } };
          const data = parseKeyMaterial(text, inputEncoding, "The input");
          const key = parseKeyMaterial(xorKey, xorKeyEncoding, "The key");
          return formatBytes(xorBytes(data, key), outputEncoding);
        }
      }
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [text, cipher, direction, shift, vigenereKey, affineA, affineB, rails, offset, xorKey, xorKeyEncoding, inputEncoding, outputEncoding]);

  const ranked = useMemo<{ rows: BruteResult[]; error?: string } | null>(() => {
    if (!bruting || !text) return null;
    try {
      if (cipher === "caesar") return { rows: bruteCaesar(text.slice(0, BRUTE_SAMPLE)) };
      if (cipher === "affine") return { rows: bruteAffine(text.slice(0, BRUTE_SAMPLE)) };
      const data = parseKeyMaterial(text, inputEncoding, "The input").subarray(0, BRUTE_SAMPLE);
      return { rows: bruteXorSingleByte(data, { crib }) };
    } catch (e) {
      return { rows: [], error: (e as Error).message };
    }
  }, [bruting, text, cipher, inputEncoding, crib]);

  const applyKey = (key: string) => {
    if (cipher === "caesar") setShift(Number(key));
    if (cipher === "affine") {
      const [, a, b] = /a=(\d+) b=(\d+)/.exec(key) ?? [];
      setAffineA(a);
      setAffineB(b);
    }
    if (cipher === "xor") {
      setXorKey(key);
      setXorKeyEncoding("hex");
      setOutputEncoding("utf8");
    }
    setDirection("decrypt");
    setBrute(false);
  };

  const output = bruting ? "" : (result.output ?? "");
  const swap = () => {
    setInput(output);
    if (!selfInverse) setDirection(direction === "encrypt" ? "decrypt" : "encrypt");
    if (isXor) {
      // The result is now the input, so it is read in the format it was shown in.
      setInputEncoding(result.notice ? "hex" : outputEncoding);
      setOutputEncoding(inputEncoding);
    }
  };

  const formatSelect = (label: string, value: Encoding, onChange: (next: Encoding) => void) => (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as Encoding)} className="format-select">
      {ENCODINGS.map((enc) => (
        <option key={enc.id} value={enc.id}>{enc.label}</option>
      ))}
    </select>
  );

  const numberField = (id: string, label: string, value: string, onChange: (next: string) => void, min: number, max: number) => (
    <label className="indent-control" htmlFor={id}>
      {label}
      <Input id={id} type="number" min={min} max={max} className="h-7 w-16 font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );

  const keyFields =
    bruting && !isXor ? null : bruting ? (
      <label className="indent-control" htmlFor="classic-crib">
        Contains
        <Input id="classic-crib" className="h-7 w-36 font-mono text-xs" value={crib} onChange={(e) => setCrib(e.target.value)} placeholder="Known text" spellCheck={false} autoComplete="off" />
      </label>
    ) : cipher === "caesar" ? (
      <label className="indent-control" htmlFor="classic-shift">
        Shift
        <input id="classic-shift" type="range" min={1} max={25} value={shift} onChange={(e) => setShift(Number(e.target.value))} className="w-40 accent-primary" />
        <output htmlFor="classic-shift" className="w-5 font-mono text-foreground">{shift}</output>
      </label>
    ) : cipher === "vigenere" ? (
      <label className="indent-control" htmlFor="classic-vigenere-key">
        Key
        <Input id="classic-vigenere-key" className="h-7 w-48 font-mono text-xs" value={vigenereKey} onChange={(e) => setVigenereKey(e.target.value)} placeholder="Letters A to Z" spellCheck={false} autoComplete="off" />
      </label>
    ) : cipher === "affine" ? (
      <>
        {numberField("classic-affine-a", "a", affineA, setAffineA, 1, 25)}
        <label className="indent-control">
          b
          <select value={affineB} onChange={(e) => setAffineB(e.target.value)}>
            {Array.from({ length: 26 }, (_, b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </label>
      </>
    ) : cipher === "rail" ? (
      <>
        {numberField("classic-rails", "Rails", rails, setRails, 2, 1000)}
        {numberField("classic-offset", "Offset", offset, setOffset, 0, 1000)}
      </>
    ) : isXor ? (
      <>
        <label className="indent-control" htmlFor="classic-xor-key">
          Key
          <Input id="classic-xor-key" className="h-7 w-48 font-mono text-xs" value={xorKey} onChange={(e) => setXorKey(e.target.value)} spellCheck={false} autoComplete="off" />
        </label>
        {formatSelect("Key format", xorKeyEncoding, setXorKeyEncoding)}
      </>
    ) : null;

  const error = bruting ? ranked?.error : result.error;
  const notice = error ? (
    <div className="workspace-notice" data-tone="error" role="alert">{error}</div>
  ) : !bruting && result.notice ? (
    <div className="workspace-notice" data-tone="warning" role="status">{result.notice}</div>
  ) : undefined;

  const bruteTable = ranked && ranked.rows.length > 0 && (
    <table className="brute-table" aria-label="Keys ranked by score">
      <thead>
        <tr>
          <th scope="col">Key</th>
          <th scope="col">Preview</th>
          <th scope="col" className="text-right">Score</th>
        </tr>
      </thead>
      <tbody>
        {ranked.rows.slice(0, BRUTE_ROWS).map((row) => (
          <tr key={row.key} onClick={() => applyKey(row.key)}>
            <td>
              <button type="button" aria-label={`Use key ${row.key}`} onClick={(e) => { e.stopPropagation(); applyKey(row.key); }}>
                {row.key}
              </button>
            </td>
            <td className="brute-preview">{preview(row.output)}</td>
            <td className="text-right">{Math.round(row.score)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <ToolWorkspace
      id="classic-ciphers"
      wrapToolbar
      toolbar={
        <>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Cipher
            <select
              className="h-8 rounded-md border border-input bg-background px-2 pr-7 text-sm text-foreground"
              value={cipher}
              onChange={(e) => {
                setCipher(e.target.value as Cipher);
                setBrute(false);
              }}
            >
              {CIPHERS.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </label>
          {!selfInverse && !bruting && (
            <Tabs value={direction} onValueChange={(v) => setDirection(v as CipherDirection)} className="indent-control">
              <TabsList aria-label="Direction">
                <TabsTrigger value="encrypt">Encrypt</TabsTrigger>
                <TabsTrigger value="decrypt">Decrypt</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {canBrute && (
            <label className="option-switch indent-control" htmlFor="classic-brute">
              Brute force
              <Switch id="classic-brute" checked={bruting} onCheckedChange={setBrute} />
            </label>
          )}
          {!bruting && (
            <button type="button" className="toolbar-text-button" onClick={swap} disabled={!output}>
              Swap
            </button>
          )}
        </>
      }
      secondaryToolbar={keyFields ? <div className="cipher-fields classic-fields">{keyFields}</div> : undefined}
      notice={notice}
      first={
        <EditorPane
          title="Input"
          htmlFor="classic-input"
          scroll={false}
          actions={
            <>
              {isXor && formatSelect("Input format", inputEncoding, setInputEncoding)}
              {input && <button type="button" className="toolbar-text-button" onClick={() => setInput("")}>Clear</button>}
            </>
          }
        >
          <CodeTextarea id="classic-input" value={input} onChange={(e) => setInput(e.target.value)} placeholder={isXor && inputEncoding !== "utf8" ? `${inputEncoding === "hex" ? "Hex" : "Base64"} bytes` : "Text"} />
        </EditorPane>
      }
      second={
        bruting ? (
          <EditorPane title="Ranked keys">
            {bruteTable || (
              <PaneEmpty
                title={ranked ? (ranked.error ? "Check your input" : "No key gives that text") : "No input yet"}
                hint={ranked ? undefined : "Paste ciphertext to try every key."}
              />
            )}
          </EditorPane>
        ) : (
          <EditorPane
            title="Output"
            htmlFor={output ? "classic-output" : undefined}
            scroll={false}
            actions={
              <>
                {isXor && formatSelect("Output format", outputEncoding, setOutputEncoding)}
                <CopyButton value={output} label="Copy" ariaLabel="Copy output" />
              </>
            }
          >
            {output ? (
              <CodeTextarea id="classic-output" value={output} readOnly />
            ) : (
              <PaneEmpty title={result.error ? "Check your input" : (result.empty?.title ?? "Empty result")} hint={result.empty?.hint} />
            )}
          </EditorPane>
        )
      }
      status={
        error ? (
          <span className="text-destructive">Invalid input</span>
        ) : bruting && ranked ? (
          <span>
            {ranked.rows.length.toLocaleString()} keys{ranked.rows.length > BRUTE_ROWS ? `, top ${BRUTE_ROWS} shown` : ""}
          </span>
        ) : output ? (
          <span>{output.length.toLocaleString()} characters</span>
        ) : (
          <span>Ready</span>
        )
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
