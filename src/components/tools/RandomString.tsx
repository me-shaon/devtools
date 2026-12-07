import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  CHARACTER_SETS,
  LENGTH_LIMITS,
  MAX_COUNT,
  alphabetForMode,
  buildAlphabet,
  entropyForOptions,
  generateMacAddresses,
  generateRandomStrings,
  isByteMode,
  macRandomBits,
  normalizeMacPrefix,
  validateAlphabet,
  type CharacterSet,
  type MacSeparator,
  type RandomStringMode,
} from "@/utils/random-string";

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "What is a Nano ID?",
    a: "A Nano ID is a short random identifier. The default uses 21 characters from A-Z, a-z, 0-9, _ and -. That gives about 126 bits of entropy, which is close to a UUID v4, in a shorter and URL-safe string.",
  },
  {
    q: "Are these strings safe to use as tokens?",
    a: "Yes. The tool uses the Web Crypto random source. It discards random values that do not map evenly to the alphabet, so every character has the same probability. 128 bits or more is a good minimum for secret tokens.",
  },
  {
    q: "What does the entropy value mean?",
    a: "Entropy is the number of random bits in one string. Each extra bit doubles the number of possible values. The prefix is fixed text, so it does not add entropy.",
  },
  {
    q: "Why do Hex and Base64URL use bytes for the length?",
    a: "These modes encode random bytes. One byte gives 2 hex characters or about 1.33 Base64URL characters. The entropy is always 8 bits for each byte.",
  },
  {
    q: "How are MAC addresses made?",
    a: "Without a prefix, all 6 bytes are random. The tool then sets 2 bits in the first byte: the unicast bit and the locally administered bit. Locally administered addresses do not clash with vendor addresses. With a prefix, the prefix bytes stay as you enter them and only the rest is random.",
  },
  {
    q: "Are the strings sent anywhere?",
    a: "No. The strings are made on your device and stay there.",
  },
];

const SET_LABELS: Record<CharacterSet, string> = {
  lowercase: "Lowercase",
  uppercase: "Uppercase",
  digits: "Digits",
  symbols: "Symbols",
};

const MAC_SEPARATORS: { value: MacSeparator; label: string }[] = [
  { value: ":", label: "Colon" },
  { value: "-", label: "Hyphen" },
  { value: ".", label: "Dot" },
  { value: "", label: "None" },
];

// Radix Select does not allow an empty item value, so "None" uses a stand-in key.
const NO_SEPARATOR = "none";

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const parseWhole = (text: string, fallback: number, min: number, max: number) => {
  const value = Number.parseInt(text, 10);
  return Number.isNaN(value) ? fallback : clamp(value, min, max);
};

export function RandomString() {
  const [mode, setMode] = useState<RandomStringMode>("nanoid");
  const [lengthText, setLengthText] = useState<Record<RandomStringMode, string>>({
    nanoid: String(LENGTH_LIMITS.nanoid.fallback),
    custom: String(LENGTH_LIMITS.custom.fallback),
    hex: String(LENGTH_LIMITS.hex.fallback),
    base64url: String(LENGTH_LIMITS.base64url.fallback),
    mac: String(LENGTH_LIMITS.mac.fallback),
  });
  const [countText, setCountText] = useState("5");
  const [prefix, setPrefix] = useState("");
  const [sets, setSets] = useState<Record<CharacterSet, boolean>>({ lowercase: true, uppercase: true, digits: true, symbols: false });
  const [customAlphabet, setCustomAlphabet] = useState("");
  const [macPrefix, setMacPrefix] = useState("");
  const [macSeparator, setMacSeparator] = useState<MacSeparator>(":");
  const [macUppercase, setMacUppercase] = useState(false);
  const [macUnicast, setMacUnicast] = useState(true);
  const [macLocal, setMacLocal] = useState(true);
  const [nonce, setNonce] = useState(0);
  const [output, setOutput] = useState("");

  const limits = LENGTH_LIMITS[mode];
  const length = parseWhole(lengthText[mode], limits.fallback, limits.min, limits.max);
  const count = parseWhole(countText, 1, 1, MAX_COUNT);
  const pendingPrefix = useDebouncedValue(prefix);
  const pendingAlphabet = useDebouncedValue(customAlphabet);
  const pendingMacPrefix = useDebouncedValue(macPrefix);
  const macMode = mode === "mac";
  const parsedMacPrefix = useMemo(() => normalizeMacPrefix(pendingMacPrefix), [pendingMacPrefix]);
  const macHasPrefix = parsedMacPrefix.bytes.length > 0;

  const alphabet = useMemo(
    () => (mode === "custom" ? buildAlphabet(sets, pendingAlphabet) : alphabetForMode(mode)),
    [mode, sets, pendingAlphabet],
  );
  const error = mode === "custom" ? validateAlphabet(alphabet) : macMode ? (parsedMacPrefix.error ?? "") : "";
  const bits = error ? 0 : macMode ? macRandomBits(parsedMacPrefix.bytes.length) : entropyForOptions({ mode, length, alphabet });
  const byteMode = isByteMode(mode);

  useEffect(() => {
    if (error) {
      setOutput("");
      return;
    }
    if (macMode) {
      const options = { prefix: pendingMacPrefix, separator: macSeparator, uppercase: macUppercase, unicast: macUnicast, local: macLocal };
      setOutput(generateMacAddresses(options, count).join("\n"));
      return;
    }
    setOutput(generateRandomStrings({ mode, length, count, prefix: pendingPrefix, alphabet }).join("\n"));
  }, [mode, macMode, length, count, pendingPrefix, alphabet, error, nonce, pendingMacPrefix, macSeparator, macUppercase, macUnicast, macLocal]);

  const setLength = (value: string) => setLengthText((current) => ({ ...current, [mode]: value }));

  return (
    <ToolWorkspace
      id="random-string"
      toolbar={
        <>
          <Tabs value={mode} onValueChange={(v) => setMode(v as RandomStringMode)}>
            <TabsList aria-label="Format">
              <TabsTrigger value="nanoid">Nano ID</TabsTrigger>
              <TabsTrigger value="custom">Custom</TabsTrigger>
              <TabsTrigger value="hex">Hex</TabsTrigger>
              <TabsTrigger value="base64url">Base64URL</TabsTrigger>
              <TabsTrigger value="mac">MAC address</TabsTrigger>
            </TabsList>
          </Tabs>
          <button type="button" className="toolbar-text-button indent-control" onClick={() => setNonce((n) => n + 1)} disabled={Boolean(error)}>
            <RefreshCw size={14} aria-hidden="true" />
            Regenerate
          </button>
        </>
      }
      notice={error ? <div className="workspace-notice" data-tone="error" role="alert">{error}</div> : undefined}
      first={
        <EditorPane title="Options">
          {!macMode && <div className="pane-options">
            <label htmlFor="random-length" className="w-20 font-medium">{byteMode ? "Bytes" : "Length"}</label>
            <Slider
              className="min-w-32 flex-1"
              value={[length]}
              onValueChange={([value]) => setLength(String(value))}
              min={limits.min}
              max={limits.max}
              step={1}
              aria-label={byteMode ? "Bytes slider" : "Length slider"}
            />
            <Input
              id="random-length"
              type="number"
              min={limits.min}
              max={limits.max}
              className="h-7 w-20 text-xs"
              value={lengthText[mode]}
              onChange={(e) => setLength(e.target.value)}
              onBlur={() => setLength(String(length))}
            />
          </div>}
          <div className="pane-options">
            <label htmlFor="random-count" className="w-20 font-medium">Count</label>
            <Input
              id="random-count"
              type="number"
              min={1}
              max={MAX_COUNT}
              className="h-7 w-20 text-xs"
              value={countText}
              onChange={(e) => setCountText(e.target.value)}
              onBlur={() => setCountText(String(count))}
            />
            <span className="text-muted-foreground">1 to {MAX_COUNT}</span>
          </div>
          {macMode ? (
            <>
              <div className="pane-options">
                <label htmlFor="mac-prefix" className="w-20 font-medium">Prefix</label>
                <Input
                  id="mac-prefix"
                  className="h-7 w-48 font-mono text-xs aria-[invalid=true]:border-destructive"
                  value={macPrefix}
                  onChange={(e) => setMacPrefix(e.target.value)}
                  placeholder="e.g. 00:1a:2b"
                  aria-invalid={Boolean(parsedMacPrefix.error)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="text-muted-foreground">Optional, up to 5 bytes</span>
              </div>
              <div className="pane-options">
                <span id="mac-separator-label" className="w-20 font-medium">Separator</span>
                <Select value={macSeparator || NO_SEPARATOR} onValueChange={(v) => setMacSeparator(v === NO_SEPARATOR ? "" : (v as MacSeparator))}>
                  <SelectTrigger className="h-7 w-32 text-xs" aria-labelledby="mac-separator-label">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MAC_SEPARATORS.map((item) => (
                      <SelectItem key={item.label} value={item.value || NO_SEPARATOR}>{item.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="pane-options">
                <label className="option-switch" htmlFor="mac-uppercase">
                  Uppercase
                  <Switch id="mac-uppercase" checked={macUppercase} onCheckedChange={setMacUppercase} />
                </label>
                <label className="option-switch" htmlFor="mac-unicast">
                  Unicast
                  <Switch id="mac-unicast" checked={macUnicast} onCheckedChange={setMacUnicast} disabled={macHasPrefix} />
                </label>
                <label className="option-switch" htmlFor="mac-local">
                  Locally administered
                  <Switch id="mac-local" checked={macLocal} onCheckedChange={setMacLocal} disabled={macHasPrefix} />
                </label>
                {macHasPrefix && <span className="text-muted-foreground">The prefix sets these bits.</span>}
              </div>
            </>
          ) : (
            <div className="pane-options">
              <label htmlFor="random-prefix" className="w-20 font-medium">Prefix</label>
              <Input
                id="random-prefix"
                className="h-7 w-48 font-mono text-xs"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="Optional, e.g. user_"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          )}
          {mode === "custom" && (
            <>
              <div className="pane-options">
                {(Object.keys(CHARACTER_SETS) as CharacterSet[]).map((key) => (
                  <label key={key} className="option-switch" htmlFor={`random-set-${key}`}>
                    {SET_LABELS[key]}
                    <Switch
                      id={`random-set-${key}`}
                      checked={sets[key]}
                      onCheckedChange={(checked) => setSets((current) => ({ ...current, [key]: checked }))}
                      disabled={Boolean(customAlphabet)}
                    />
                  </label>
                ))}
              </div>
              <div className="pane-options">
                <label htmlFor="random-alphabet" className="w-20 font-medium">Alphabet</label>
                <Input
                  id="random-alphabet"
                  className="h-7 min-w-48 flex-1 font-mono text-xs"
                  value={customAlphabet}
                  onChange={(e) => setCustomAlphabet(e.target.value)}
                  placeholder="Optional, e.g. 0123456789ABCDEF"
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="text-muted-foreground">A custom alphabet replaces the character sets.</span>
              </div>
            </>
          )}
          {!macMode && <div className="pane-options">
            <span className="w-20 font-medium">Characters</span>
            <code className="min-w-0 flex-1 break-all font-mono text-xs text-muted-foreground" data-testid="random-alphabet-preview">
              {byteMode ? `${alphabet.join("")} (encoded from random bytes)` : alphabet.join("") || "None"}
            </code>
          </div>}
        </EditorPane>
      }
      second={
        <EditorPane title="Output" htmlFor={output ? "random-output" : undefined} scroll={false}
          actions={<CopyButton value={output} label="Copy all" />}>
          {output ? (
            <CodeTextarea id="random-output" value={output} readOnly />
          ) : macMode ? (
            <PaneEmpty title="MAC addresses appear here" hint="Fix the prefix to generate addresses." />
          ) : (
            <PaneEmpty title="Random strings appear here" hint="Choose a character set or enter an alphabet." />
          )}
        </EditorPane>
      }
      status={
        error ? (
          <span className="text-destructive">{macMode ? "Invalid prefix" : "No alphabet"}</span>
        ) : macMode ? (
          <>
            <span>{bits} random bits</span>
            <span>{count} {count === 1 ? "address" : "addresses"}</span>
          </>
        ) : (
          <>
            <span>~{Math.round(bits)} bits</span>
            <span>{count} {count === 1 ? "string" : "strings"}</span>
            <span>{alphabet.length}-character alphabet</span>
          </>
        )
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
