import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Eye, EyeOff, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { CopyButton } from "@/components/tools/CopyButton";
import {
  analyzePassword,
  MAX_ANALYZED_LENGTH,
  type StrengthResult,
  type StrengthScore,
} from "@/utils/password-strength";

const SCORE_TONE: Record<StrengthScore, { text: string; bg: string }> = {
  0: { text: "text-destructive", bg: "bg-destructive" },
  1: { text: "text-destructive", bg: "bg-destructive" },
  2: { text: "text-warning", bg: "bg-warning" },
  3: { text: "text-info", bg: "bg-info" },
  4: { text: "text-success", bg: "bg-success" },
};

/** Analyzes a password with zxcvbn. The word lists load on first use. */
function usePasswordStrength(password: string): { result: StrengthResult | null; loading: boolean } {
  const [state, setState] = useState<{ password: string; result: StrengthResult } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!password) return;
    let cancelled = false;
    analyzePassword(password)
      .then((result) => {
        if (!cancelled) setState({ password, result });
      })
      .catch(() => {
        // The strength check is optional. A failed chunk load leaves the meter empty.
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [password]);

  if (!password) return { result: null, loading: false };
  // Keep the last result while the next one computes, so the meter does not flicker.
  return { result: state?.result ?? null, loading: state === null && !failed };
}

function StrengthMeter({ result, label }: { result: StrengthResult; label: string }) {
  const tone = SCORE_TONE[result.score];
  return (
    <div className="flex items-center gap-3">
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={result.score}
        aria-valuetext={result.label}
        className="grid flex-1 grid-cols-5 gap-1"
      >
        {[0, 1, 2, 3, 4].map((step) => (
          <div
            key={step}
            className={`h-2 rounded-full ${step <= result.score ? tone.bg : "bg-muted"}`}
          />
        ))}
      </div>
      <span className={`w-24 text-right text-sm font-medium ${tone.text}`}>{result.label}</span>
    </div>
  );
}

function PasswordChecker() {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const { result, loading } = usePasswordStrength(value);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Check a password</CardTitle>
        <CardDescription>Checked on this device. The password is not saved or sent.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="password-check-input">Password to check</Label>
          <div className="flex gap-2">
            <Input
              id="password-check-input"
              type={shown ? "text" : "password"}
              className="font-mono"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="toolbar-text-button"
              aria-label={shown ? "Hide password" : "Show password"}
              aria-pressed={shown}
              title={shown ? "Hide password" : "Show password"}
              onClick={() => setShown((s) => !s)}
            >
              {shown ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            </button>
          </div>
        </div>

        {loading && <p className="text-sm text-muted-foreground" role="status">Loading word lists</p>}

        {result && (
          <div className="space-y-4">
            <StrengthMeter result={result} label="Checked password strength" />
            {result.truncated && (
              <p className="text-xs text-muted-foreground">
                Only the first {MAX_ANALYZED_LENGTH} characters were checked.
              </p>
            )}
            <div>
              <p className="mb-1 text-sm font-medium">Time to crack</p>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Online attack with rate limit</dt>
                <dd className="text-right tabular-nums">{result.crackTimes.online}</dd>
                <dt className="text-muted-foreground">Offline slow hash</dt>
                <dd className="text-right tabular-nums">{result.crackTimes.offlineSlow}</dd>
                <dt className="text-muted-foreground">Offline fast hash</dt>
                <dd className="text-right tabular-nums">{result.crackTimes.offlineFast}</dd>
              </dl>
            </div>
            {result.warning && <p className={`text-sm font-medium ${SCORE_TONE[result.score].text}`}>{result.warning}</p>}
            {result.suggestions.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground" aria-label="Suggestions">
                {result.suggestions.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function PasswordGenerator() {
  const [length, setLength] = useState(16);
  const [password, setPassword] = useState("");
  const [options, setOptions] = useState({
    uppercase: true,
    lowercase: true,
    numbers: true,
    symbols: true,
  });

  const generatePassword = useCallback(() => {
    const uppercase = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const lowercase = "abcdefghijklmnopqrstuvwxyz";
    const numbers = "0123456789";
    const symbols = "!@#$%^&*()_+-=[]{}|;:,.<>?";

    let chars = "";
    if (options.uppercase) chars += uppercase;
    if (options.lowercase) chars += lowercase;
    if (options.numbers) chars += numbers;
    if (options.symbols) chars += symbols;

    if (!chars) {
      toast.error("Please select at least one character type");
      return;
    }

    let result = "";
    const array = new Uint32Array(length);
    crypto.getRandomValues(array);

    for (let i = 0; i < length; i++) {
      result += chars[array[i] % chars.length];
    }

    setPassword(result);
  }, [length, options]);

  useEffect(() => {
    generatePassword();
  }, [generatePassword]);


  const { result: strength, loading: strengthLoading } = usePasswordStrength(password);

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="pt-6 space-y-6">
          <div className="space-y-2">
            <Label>Password Length: {length}</Label>
            <Slider
              value={[length]}
              onValueChange={([value]) => setLength(value)}
              min={4}
              max={64}
              step={1}
              className="w-full"
            />
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <Label htmlFor="uppercase">Uppercase (A-Z)</Label>
              <Switch
                id="uppercase"
                checked={options.uppercase}
                onCheckedChange={(checked) => setOptions({ ...options, uppercase: checked })}
              />
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor="lowercase">Lowercase (a-z)</Label>
              <Switch
                id="lowercase"
                checked={options.lowercase}
                onCheckedChange={(checked) => setOptions({ ...options, lowercase: checked })}
              />
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor="numbers">Numbers (0-9)</Label>
              <Switch
                id="numbers"
                checked={options.numbers}
                onCheckedChange={(checked) => setOptions({ ...options, numbers: checked })}
              />
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor="symbols">Symbols (!@#$...)</Label>
              <Switch
                id="symbols"
                checked={options.symbols}
                onCheckedChange={(checked) => setOptions({ ...options, symbols: checked })}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="generated-password">Generated Password</Label>
            <div className="flex gap-2">
              <Input id="generated-password" value={password} readOnly className="font-mono" />
              <CopyButton value={password} label="Copy password" iconOnly />
              <button type="button" className="toolbar-text-button" onClick={generatePassword} aria-label="Generate new password" title="Generate new password"><RefreshCw size={14} aria-hidden="true" /></button>
            </div>
          </div>

          <div className="space-y-2">
            <Label>Strength</Label>
            {strength ? (
              <>
                <StrengthMeter result={strength} label="Generated password strength" />
                <p className="text-xs text-muted-foreground">
                  Offline fast hash: <span className="tabular-nums">{strength.crackTimes.offlineFast}</span>
                </p>
              </>
            ) : (
              strengthLoading && <p className="text-sm text-muted-foreground">Loading word lists</p>
            )}
          </div>
        </CardContent>
      </Card>
      <PasswordChecker />
    </div>
  );
}
