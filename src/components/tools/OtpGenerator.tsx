import { useEffect, useMemo, useState } from "react";
import { KeyRound } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "./CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "./ToolWorkspace";
import { bytesToBase32 } from "@/utils/base32";
import { buildQrSvg, getQrMatrix } from "@/utils/qr";
import {
  OTP_ALGORITHMS,
  OTP_DIGITS,
  buildOtpAuthUri,
  decodeSecret,
  hotp,
  parseOtpAuthUri,
  randomSecret,
  verifyOtp,
  type OtpAlgorithm,
  type OtpDigits,
} from "@/utils/otp";

type OtpType = "totp" | "hotp";

const SELECT_CLASS = "h-8 rounded-md border border-input bg-background px-2 pr-7 text-sm text-foreground";
const NUMBER_CLASS = "h-8 w-20 rounded-md border border-input bg-background px-2 text-sm text-foreground";

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "What are TOTP and HOTP?",
    a: "Both make short codes from a shared secret with HMAC. TOTP (RFC 6238) uses the current time, so the code changes every period. HOTP (RFC 4226) uses a counter that goes up by one for each code.",
  },
  {
    q: "Does the secret leave my device?",
    a: "No. The tool calculates codes with the Web Crypto API on your computer. It does not save the secret. The secret is gone when you close the tool.",
  },
  {
    q: "Why does my code differ from the code in my authenticator app?",
    a: "TOTP codes depend on the clock. If the computer clock is wrong by more than a few seconds, the codes do not match. Also check that the algorithm, digits, and period are the same as in the app.",
  },
  {
    q: "What is an otpauth:// URI?",
    a: "It is the text inside the QR code that you scan to add an account. It holds the secret, the issuer, the account name, and the code settings. Paste one to fill in the fields.",
  },
];

const isUri = (text: string) => /^\s*otpauth:\/\//i.test(text);

const checkMessage = (drift: number | null) => {
  if (drift === null) return "No match in ±1 step";
  if (drift === 0) return "Matches the current code";
  return drift < 0 ? "Matches 1 step earlier" : "Matches 1 step later";
};

export function OtpGenerator() {
  const [input, setInput] = useState("");
  const [type, setType] = useState<OtpType>("totp");
  const [algorithm, setAlgorithm] = useState<OtpAlgorithm>("SHA1");
  const [digits, setDigits] = useState<OtpDigits>(6);
  const [periodText, setPeriodText] = useState("30");
  const [counterText, setCounterText] = useState("0");
  const [issuer, setIssuer] = useState("");
  const [account, setAccount] = useState("");
  const [check, setCheck] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [codes, setCodes] = useState<{ code: string; next: string; key: string } | null>(null);
  const [match, setMatch] = useState<{ drift: number | null; key: string } | null>(null);

  // The clock ticks only while the tool is open and shows a TOTP code.
  useEffect(() => {
    if (type !== "totp") return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [type]);

  const changeInput = (value: string) => {
    setInput(value);
    if (!isUri(value)) return;
    try {
      const uri = parseOtpAuthUri(value);
      setType(uri.type);
      setAlgorithm(uri.algorithm);
      setDigits(uri.digits);
      setPeriodText(String(uri.period));
      setCounterText(String(uri.counter));
      setIssuer(uri.issuer);
      setAccount(uri.label);
    } catch {
      /* The error shows from the secret below. */
    }
  };

  const secret = useMemo(() => {
    if (!input.trim()) return { bytes: null, error: "" };
    try {
      return { bytes: decodeSecret(isUri(input) ? parseOtpAuthUri(input).secret : input), error: "" };
    } catch (e) {
      return { bytes: null, error: (e as Error).message };
    }
  }, [input]);

  const period = Number(periodText);
  const counter = Number(counterText);
  const settingsError =
    type === "totp"
      ? Number.isInteger(period) && period >= 1 && period <= 3600
        ? ""
        : "The period must be 1 to 3600 seconds."
      : /^\d+$/.test(counterText.trim()) && Number.isSafeInteger(counter)
        ? ""
        : "The counter must be a whole number, 0 or more.";
  const error = secret.error || (secret.bytes ? settingsError : "");
  const bytes = error ? null : secret.bytes;

  const seconds = Math.floor(now / 1000);
  const step = type === "totp" ? Math.floor(seconds / period) : counter;
  const remaining = type === "totp" ? period - (seconds % period) : 0;
  // A key for the inputs of a result, so a stale result never shows for new inputs.
  const baseKey = bytes ? `${bytesToBase32(bytes)}|${algorithm}|${digits}|${type}` : "";
  const key = baseKey ? `${baseKey}|${step}` : "";

  useEffect(() => {
    if (!bytes) return;
    let active = true;
    const params = { secret: bytes, algorithm, digits };
    Promise.all([hotp(params, step), hotp(params, step + 1)])
      .then(([code, next]) => {
        if (active) setCodes({ code, next, key });
      })
      .catch(() => {
        if (active) setCodes(null);
      });
    return () => {
      active = false;
    };
  }, [bytes, algorithm, digits, step, key]);

  const candidate = check.replace(/\s+/g, "");
  const checkKey = `${key}|${candidate}`;
  useEffect(() => {
    if (!bytes || candidate.length !== digits) return;
    let active = true;
    const params = { secret: bytes, algorithm, digits, period: type === "totp" ? period : 30 };
    const verify = async () => {
      if (type === "totp") return verifyOtp(params, candidate, step * period * 1000, 1);
      for (const drift of [0, -1, 1]) {
        if (step + drift >= 0 && (await hotp(params, step + drift)) === candidate) return drift;
      }
      return null;
    };
    verify()
      .then((drift) => active && setMatch({ drift, key: checkKey }))
      .catch(() => active && setMatch(null));
    return () => {
      active = false;
    };
  }, [bytes, algorithm, digits, type, period, step, candidate, checkKey]);

  const uri = useMemo(() => {
    if (!bytes) return "";
    return buildOtpAuthUri({
      type,
      label: account.trim(),
      issuer: issuer.trim(),
      secret: bytesToBase32(bytes, { padding: false }),
      algorithm,
      digits,
      period,
      counter,
    });
  }, [bytes, type, account, issuer, algorithm, digits, period, counter]);

  const qrSrc = useMemo(() => {
    if (!uri) return "";
    try {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildQrSvg(getQrMatrix(uri), { size: 176 }))}`;
    } catch {
      return "";
    }
  }, [uri]);

  // At a rollover the new codes compute async. Show the previous "next" code meanwhile, so the code does not blank.
  const shown =
    codes && codes.key === key
      ? codes
      : codes && baseKey && codes.key === `${baseKey}|${step - 1}`
        ? { code: codes.next, next: "", key }
        : null;
  const matchText =
    candidate.length === 0
      ? ""
      : candidate.length !== digits || !/^\d+$/.test(candidate)
        ? `Enter ${digits} digits.`
        : match && match.key === checkKey
          ? checkMessage(match.drift)
          : "";

  return (
    <ToolWorkspace
      wrapToolbar
      id="otp-generator"
      toolbar={
        <>
          <select className={SELECT_CLASS} aria-label="Type" value={type} onChange={(e) => setType(e.target.value as OtpType)}>
            <option value="totp">TOTP</option>
            <option value="hotp">HOTP</option>
          </select>
          <select
            className={SELECT_CLASS}
            aria-label="Algorithm"
            value={algorithm}
            onChange={(e) => setAlgorithm(e.target.value as OtpAlgorithm)}
          >
            {OTP_ALGORITHMS.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            aria-label="Digits"
            value={digits}
            onChange={(e) => setDigits(Number(e.target.value) as OtpDigits)}
          >
            {OTP_DIGITS.map((count) => (
              <option key={count} value={count}>
                {count} digits
              </option>
            ))}
          </select>
          {type === "totp" ? (
            <label className="flex items-center gap-1.5 text-xs">
              Period
              <input
                type="number"
                min={1}
                max={3600}
                aria-label="Period"
                className={NUMBER_CLASS}
                value={periodText}
                onChange={(e) => setPeriodText(e.target.value)}
              />
              s
            </label>
          ) : (
            <label className="flex items-center gap-1.5 text-xs">
              Counter
              <input
                type="number"
                min={0}
                aria-label="Counter"
                className={NUMBER_CLASS}
                value={counterText}
                onChange={(e) => setCounterText(e.target.value)}
              />
            </label>
          )}
          <button type="button" className="toolbar-text-button" onClick={() => changeInput(randomSecret())}>
            <KeyRound size={14} aria-hidden="true" />
            New secret
          </button>
        </>
      }
      secondaryToolbar={
        <>
          <Label htmlFor="otp-issuer" className="text-xs">Issuer</Label>
          <Input
            id="otp-issuer"
            className="h-7 w-40 text-xs"
            value={issuer}
            onChange={(e) => setIssuer(e.target.value)}
            placeholder="Optional"
            autoComplete="off"
            spellCheck={false}
          />
          <Label htmlFor="otp-account" className="text-xs">Account</Label>
          <Input
            id="otp-account"
            className="h-7 w-56 text-xs"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            placeholder="alice@example.com"
            autoComplete="off"
            spellCheck={false}
          />
        </>
      }
      notice={
        error && (
          <div className="workspace-notice" data-tone="error" role="alert">
            {error}
          </div>
        )
      }
      first={
        <EditorPane
          title="Secret"
          htmlFor="otp-secret"
          scroll={false}
          actions={
            input ? (
              <button type="button" className="toolbar-text-button" onClick={() => setInput("")}>
                Clear
              </button>
            ) : undefined
          }
        >
          <CodeTextarea
            id="otp-secret"
            value={input}
            onChange={(e) => changeInput(e.target.value)}
            placeholder="Base32 secret or otpauth:// URI"
          />
        </EditorPane>
      }
      second={
        <EditorPane title="Code" actions={<CopyButton value={shown?.code ?? ""} />}>
          {error ? (
            <PaneEmpty title="Check your input" />
          ) : !bytes ? (
            <PaneEmpty title="No secret yet" hint="Paste a secret or choose New secret." />
          ) : (
            <div className="space-y-6 p-4">
              <div className="space-y-2">
                <output aria-label="Current code" className="block select-text font-mono text-4xl font-semibold tracking-[0.2em] tabular-nums">
                  {shown?.code ?? " "}
                </output>
                {type === "totp" && (
                  <div
                    role="progressbar"
                    aria-label="Seconds left"
                    aria-valuemin={0}
                    aria-valuemax={period}
                    aria-valuenow={remaining}
                    className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
                  >
                    <div className="h-full rounded-full bg-primary" style={{ width: `${(remaining / period) * 100}%` }} />
                  </div>
                )}
                <p className="text-xs tabular-nums text-muted-foreground">
                  {type === "totp" && `${remaining} s left · `}Next <span className="select-text font-mono">{shown?.next ?? ""}</span>
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="otp-check" className="text-xs">Check a code</Label>
                <Input
                  id="otp-check"
                  className="h-8 w-40 font-mono"
                  inputMode="numeric"
                  autoComplete="off"
                  value={check}
                  onChange={(e) => setCheck(e.target.value)}
                />
                <p className="min-h-4 text-xs text-muted-foreground" aria-live="polite">
                  {matchText}
                </p>
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium">otpauth URI</span>
                  <CopyButton value={uri} ariaLabel="Copy URI" />
                </div>
                <p className="select-text break-all font-mono text-xs">{uri}</p>
                {qrSrc && (
                  <img src={qrSrc} alt="QR code for the otpauth URI" width={176} height={176} className="rounded-md border border-border" />
                )}
              </div>
            </div>
          )}
        </EditorPane>
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
      status={
        <span>
          {type === "totp" ? `TOTP · ${algorithm} · ${period} s` : `HOTP · ${algorithm} · counter ${counterText}`}
        </span>
      }
    />
  );
}
