import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Download, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "@/components/tools/CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { saveFile } from "@/lib/desktop";
import { decrypt, encrypt, formatFingerprint, generateKey, inspectKey, sign, verify, type GeneratedKey, type KeyInfo, type KeyUsage, type SignatureCheck, type SignMode } from "@/utils/pgp";

type Tab = "keys" | "encrypt" | "decrypt" | "sign" | "verify";
type NewKeyType = "ecc" | "rsa3072" | "rsa4096";
type KeyPart = "publicKey" | "privateKey" | "revocationCertificate";
type VerifyMode = "message" | "detached";

const KEY_TYPES: { id: NewKeyType; label: string }[] = [
  { id: "ecc", label: "ECC" },
  { id: "rsa3072", label: "RSA 3072" },
  { id: "rsa4096", label: "RSA 4096" },
];
const EXPIRY: { days: number; label: string }[] = [
  { days: 0, label: "Never" },
  { days: 365, label: "1 year" },
  { days: 730, label: "2 years" },
  { days: 1825, label: "5 years" },
];
const KEY_PARTS: { id: KeyPart; label: string; file: string }[] = [
  { id: "publicKey", label: "Public key", file: "public" },
  { id: "privateKey", label: "Private key", file: "private" },
  { id: "revocationCertificate", label: "Revocation certificate", file: "revocation" },
];
const SIGN_MODES: { id: SignMode; label: string }[] = [
  { id: "cleartext", label: "Cleartext" },
  { id: "detached", label: "Detached" },
  { id: "inline", label: "Inline" },
];
const USAGE_LABELS: Record<KeyUsage, string> = { certify: "Certify", sign: "Sign", encrypt: "Encrypt", authenticate: "Authenticate" };

const FAQ_ITEMS: ToolFaqItem[] = [
  { q: "Are my keys saved or uploaded?", a: "No. Keys, passphrases and text stay in memory on this device. Nothing is written to disk or sent over the network. Download the keys to keep them." },
  { q: "Can it find keys on a keyserver?", a: "No. The tool makes no network calls. Paste the public key that you got from the other person." },
  { q: "Which key type should I pick?", a: "ECC makes an Ed25519 key for signing with an X25519 subkey for encryption. It is fast, and GnuPG 2.1 and later can read it. Pick RSA only for old software. An RSA 4096 key can take several seconds to make." },
  { q: "What is the revocation certificate for?", a: "Import it to mark the key as revoked when you lose the private key or it is stolen. Keep it offline and apart from the private key." },
  { q: "Which signature should I pick?", a: "Cleartext keeps the text readable and puts the signature below it. Detached gives only the signature, for text that you send separately. Inline puts the text and the signature in one PGP message." },
  { q: "Why is the decrypted text hidden?", a: "A signature in the message does not match the sender's public key. The text may have been changed after it was signed, so the tool does not show it." },
  { q: "Does it work with GnuPG?", a: "Yes. Keys, messages and signatures use the OpenPGP standard. GnuPG reads what this tool makes, and this tool reads what GnuPG makes." },
  { q: "Which library does it use?", a: "OpenPGP.js 6.3.3, copyright Recurity Labs GmbH, Proton AG and the OpenPGP.js contributors. Its license is the GNU Lesser General Public License 3.0 or later. The app loads the library unmodified, as a separate file, only when you open this tool. The source is at https://github.com/openpgpjs/openpgpjs." },
];

interface AsyncState<T> {
  key: string;
  value?: T;
  error?: string;
}

/** Runs `run` when `key` changes and keeps only the latest result. A null run clears the result. */
function useAsyncResult<T>(key: string, run: (() => Promise<T>) | null): { value?: T; error?: string; pending: boolean } {
  const [state, setState] = useState<AsyncState<T> | null>(null);
  useEffect(() => {
    if (!run) return;
    let current = true;
    run().then(
      (value) => current && setState({ key, value }),
      (e: unknown) => current && setState({ key, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      current = false;
    };
    // The key holds every input of run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!run) return { pending: false };
  if (!state || state.key !== key) return { pending: true };
  return { value: state.value, error: state.error, pending: false };
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const shortId = (check: SignatureCheck) => check.userId ?? `key ID ${check.keyId}`;
const fileStem = (info: { name: string; email: string }) => (info.name || info.email.split("@")[0] || "key").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "key";

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="pgp-field">
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

function ArmorField({ id, label, value, onChange, placeholder, grow = false }: { id: string; label: string; value: string; onChange: (value: string) => void; placeholder: string; grow?: boolean }) {
  return (
    <div className={`pgp-field ${grow ? "pgp-grow" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <textarea id={id} className="pgp-textarea" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} spellCheck={false} autoCapitalize="off" autoCorrect="off" rows={grow ? 8 : 4} />
    </div>
  );
}

function PassphraseField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field id={id} label="Passphrase">
      <Input id={id} type="password" className="h-7 text-xs" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Leave empty if the key has none" autoComplete="off" spellCheck={false} />
    </Field>
  );
}

function KeyDetails({ info }: { info: KeyInfo }) {
  const fingerprint = formatFingerprint(info.fingerprint);
  return (
    <div>
      <div className="result-list">
        <div className="result-row">
          <span className="result-row-label">User IDs</span>
          <span className="result-row-value">{info.userIds.map((id) => <span key={id} className="block">{id}</span>)}</span>
          <span aria-hidden="true" />
        </div>
        <div className="result-row">
          <span className="result-row-label">Fingerprint</span>
          <span className="result-row-value" data-testid="pgp-fingerprint">{fingerprint}</span>
          <CopyButton value={info.fingerprint} iconOnly label="Copy fingerprint" />
        </div>
        <div className="result-row">
          <span className="result-row-label">Key ID</span>
          <span className="result-row-value">{info.keyId}</span>
          <span aria-hidden="true" />
        </div>
        <div className="result-row">
          <span className="result-row-label">Algorithm</span>
          <span className="result-row-value">{info.algorithm}</span>
          <span aria-hidden="true" />
        </div>
        <div className="result-row">
          <span className="result-row-label">Usage</span>
          <span className="result-row-value">{info.usage.map((u) => USAGE_LABELS[u]).join(", ")}</span>
          <span aria-hidden="true" />
        </div>
        <div className="result-row">
          <span className="result-row-label">Created</span>
          <span className="result-row-value">{isoDate(info.created)}</span>
          <span aria-hidden="true" />
        </div>
        <div className="result-row">
          <span className="result-row-label">Expires</span>
          <span className="result-row-value">{info.expires ? isoDate(info.expires) : "Never"}</span>
          <span aria-hidden="true" />
        </div>
        <div className="result-row">
          <span className="result-row-label">Secret part</span>
          <span className="result-row-value">{info.isPrivate ? (info.isLocked ? "Present, locked with a passphrase" : "Present, not locked") : "None. This is a public key."}</span>
          <span aria-hidden="true" />
        </div>
      </div>
      {info.subkeys.length > 0 && (
        <div className="result-list" role="list" aria-label="Subkeys">
          {info.subkeys.map((sub) => (
            <div key={sub.keyId} className="result-row" role="listitem">
              <span className="result-row-label">Subkey</span>
              <span className="result-row-value">
                <span className="block">{sub.keyId}</span>
                <span className="block text-muted-foreground">
                  {sub.algorithm} · {sub.usage.map((u) => USAGE_LABELS[u]).join(", ")} · {sub.expires ? `expires ${isoDate(sub.expires)}` : "no expiry"}
                </span>
              </span>
              <span aria-hidden="true" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** One notice per signature. A failed check is an alert. */
function signatureNotices(checks: SignatureCheck[], senderGiven: boolean): ReactNode[] {
  return checks.map((check) => {
    const when = check.created ? ` on ${isoDate(check.created)}` : "";
    if (check.status === "valid") {
      return (
        <div key={check.keyId} className="workspace-notice" data-tone="success" role="status">
          Good signature from {shortId(check)}{when}.
        </div>
      );
    }
    if (check.status === "unknown") {
      return (
        <div key={check.keyId} className="workspace-notice" data-tone="warning" role="alert">
          Signed by key ID {check.keyId}{when}, but not checked. {senderGiven ? "The given public key did not make this signature." : "Add the sender's public key to check it."}
        </div>
      );
    }
    return (
      <div key={check.keyId} className="workspace-notice" data-tone="error" role="alert">
        Bad signature from {shortId(check)}. {check.error}
      </div>
    );
  });
}

export function PgpTools() {
  const [tab, setTab] = useState<Tab>("keys");

  // Keys
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [newKeyType, setNewKeyType] = useState<NewKeyType>("ecc");
  const [expiryDays, setExpiryDays] = useState(730);
  const [newPassphrase, setNewPassphrase] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const [generated, setGenerated] = useState<(GeneratedKey & { stem: string }) | null>(null);
  const [keyPart, setKeyPart] = useState<KeyPart>("publicKey");
  const [keyText, setKeyText] = useState("");

  // Keys and passphrase shared by the other tabs. They live in memory only.
  const [recipients, setRecipients] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [senderKey, setSenderKey] = useState("");

  const [plain, setPlain] = useState("");
  const [signWhenEncrypting, setSignWhenEncrypting] = useState(false);
  const [cipherText, setCipherText] = useState("");
  const [signText, setSignText] = useState("");
  const [signMode, setSignMode] = useState<SignMode>("cleartext");
  const [verifyMode, setVerifyMode] = useState<VerifyMode>("message");
  const [signedMessage, setSignedMessage] = useState("");
  const [detachedText, setDetachedText] = useState("");
  const [detachedSignature, setDetachedSignature] = useState("");

  const shownKey = generated ? generated[keyPart] : keyText;
  const inputs = useMemo(
    () => ({ tab, shownKey, keyPart: generated ? keyPart : null, recipients, privateKey, passphrase, senderKey, plain, signWhenEncrypting, cipherText, signText, signMode, verifyMode, signedMessage, detachedText, detachedSignature }),
    [tab, shownKey, generated, keyPart, recipients, privateKey, passphrase, senderKey, plain, signWhenEncrypting, cipherText, signText, signMode, verifyMode, signedMessage, detachedText, detachedSignature],
  );
  const d = useDebouncedValue(inputs, 250);
  const runKey = JSON.stringify(d);

  const keyResult = useAsyncResult<KeyInfo>(runKey, d.tab === "keys" && d.shownKey.trim() && d.keyPart !== "revocationCertificate" ? () => inspectKey(d.shownKey) : null);
  const encryptResult = useAsyncResult<string>(
    runKey,
    d.tab === "encrypt" && d.plain && d.recipients.trim()
      ? () => encrypt({ text: d.plain, publicKeys: [d.recipients], signingKey: d.signWhenEncrypting ? d.privateKey : undefined, passphrase: d.passphrase })
      : null,
  );
  const decryptResult = useAsyncResult(
    runKey,
    d.tab === "decrypt" && d.cipherText.trim() && d.privateKey.trim() ? () => decrypt({ message: d.cipherText, privateKey: d.privateKey, passphrase: d.passphrase, verifyKeys: [d.senderKey] }) : null,
  );
  const signResult = useAsyncResult<string>(runKey, d.tab === "sign" && d.signText && d.privateKey.trim() ? () => sign({ text: d.signText, privateKey: d.privateKey, passphrase: d.passphrase, mode: d.signMode }) : null);
  const verifyReady = d.tab === "verify" && d.senderKey.trim() && (d.verifyMode === "message" ? d.signedMessage.trim() : d.detachedSignature.trim());
  const verifyResult = useAsyncResult(
    runKey,
    verifyReady
      ? () =>
          d.verifyMode === "message"
            ? verify({ message: d.signedMessage, publicKeys: [d.senderKey] })
            : verify({ detachedSignature: d.detachedSignature, originalText: d.detachedText, publicKeys: [d.senderKey] })
      : null,
  );

  const runGenerate = async () => {
    setGenerating(true);
    setGenerateError("");
    try {
      const key = await generateKey({
        name,
        email,
        type: newKeyType === "ecc" ? "ecc" : "rsa",
        rsaBits: newKeyType === "rsa4096" ? 4096 : 3072,
        passphrase: newPassphrase,
        expiresDays: expiryDays,
      });
      setGenerated({ ...key, stem: fileStem({ name, email }) });
      setKeyPart("publicKey");
      // Fill the empty key fields of the other tabs, so the new key is ready to try.
      if (!recipients.trim()) setRecipients(key.publicKey);
      if (!senderKey.trim()) setSenderKey(key.publicKey);
      if (!privateKey.trim()) {
        setPrivateKey(key.privateKey);
        setPassphrase(newPassphrase);
      }
    } catch (e) {
      setGenerateError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const download = async (value: string, fileName: string) => {
    try {
      if (await saveFile(new Blob([value], { type: "application/pgp-keys" }), fileName)) toast.success(`Saved ${fileName}.`);
    } catch (err) {
      toast.error((err as Error).message || "Unable to save the file.");
    }
  };

  const stale = JSON.stringify(inputs) !== runKey;

  // The active result, error and notices.
  let error: string | undefined;
  let notices: ReactNode[] = [];
  let output = "";
  let hidden = false;
  let pending = false;
  if (tab === "keys") {
    error = generateError || keyResult.error;
  } else if (tab === "encrypt") {
    ({ error, pending } = encryptResult);
    output = encryptResult.value ?? "";
  } else if (tab === "decrypt") {
    ({ error, pending } = decryptResult);
    const result = decryptResult.value;
    if (result) {
      const senderGiven = Boolean(d.senderKey.trim());
      notices = signatureNotices(result.signatures, senderGiven);
      if (!result.signatures.length && senderGiven) {
        notices.push(<div key="unsigned" className="workspace-notice" data-tone="warning" role="alert">The message is not signed, so the sender is not proven.</div>);
      }
      hidden = result.signatures.some((s) => s.status === "invalid");
      output = hidden ? "" : result.text;
    }
  } else if (tab === "sign") {
    ({ error, pending } = signResult);
    output = signResult.value ?? "";
  } else {
    ({ error, pending } = verifyResult);
    const result = verifyResult.value;
    if (result) {
      notices = signatureNotices(result.signatures, true);
      if (!result.signatures.length) notices.push(<div key="none" className="workspace-notice" data-tone="error" role="alert">The message has no signature.</div>);
      hidden = !result.signatures.length || result.signatures.some((s) => s.status !== "valid");
      output = hidden ? "" : result.text;
    }
  }
  if (stale) pending = true;

  const toolbar = (
    <>
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList aria-label="Operation">
          <TabsTrigger value="keys">Keys</TabsTrigger>
          <TabsTrigger value="encrypt">Encrypt</TabsTrigger>
          <TabsTrigger value="decrypt">Decrypt</TabsTrigger>
          <TabsTrigger value="sign">Sign</TabsTrigger>
          <TabsTrigger value="verify">Verify</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "encrypt" && (
        <label className="indent-control">
          <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={signWhenEncrypting} onChange={(e) => setSignWhenEncrypting(e.target.checked)} />
          Sign too
        </label>
      )}
      {tab === "sign" && (
        <label className="indent-control">
          Signature
          <select value={signMode} onChange={(e) => setSignMode(e.target.value as SignMode)}>
            {SIGN_MODES.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </label>
      )}
      {tab === "verify" && (
        <label className="indent-control">
          Signature
          <select value={verifyMode} onChange={(e) => setVerifyMode(e.target.value as VerifyMode)}>
            <option value="message">In the message</option>
            <option value="detached">Detached</option>
          </select>
        </label>
      )}
    </>
  );

  const generateForm = (
    <form
      className="cipher-fields"
      onSubmit={(e) => {
        e.preventDefault();
        void runGenerate();
      }}
    >
      <label className="flex items-center gap-1.5 text-xs" htmlFor="pgp-name">
        Name
        <Input id="pgp-name" className="h-7 w-28 text-xs" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <label className="flex items-center gap-1.5 text-xs" htmlFor="pgp-email">
        Email
        <Input id="pgp-email" type="email" className="h-7 w-40 text-xs" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <label className="indent-control">
        Type
        <select value={newKeyType} onChange={(e) => setNewKeyType(e.target.value as NewKeyType)}>
          {KEY_TYPES.map((t) => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
        </select>
      </label>
      <label className="indent-control">
        Expires
        <select value={expiryDays} onChange={(e) => setExpiryDays(Number(e.target.value))}>
          {EXPIRY.map((x) => (
            <option key={x.days} value={x.days}>{x.label}</option>
          ))}
        </select>
      </label>
      <label className="indent-control" htmlFor="pgp-new-passphrase">
        Passphrase
        <Input id="pgp-new-passphrase" type="password" className="h-7 w-28 text-xs" value={newPassphrase} onChange={(e) => setNewPassphrase(e.target.value)} placeholder="Optional" autoComplete="new-password" spellCheck={false} />
      </label>
      <button type="submit" className="toolbar-text-button indent-control" disabled={generating || (!name.trim() && !email.trim())}>
        <KeyRound size={14} aria-hidden="true" />
        {generating ? "Generating…" : "Generate"}
      </button>
    </form>
  );

  const keysPanes = {
    first: (
      <EditorPane
        title="Key"
        htmlFor="pgp-key"
        scroll={false}
        actions={
          <>
            {generated && (
              <select aria-label="Part of the new key" className="format-select" value={keyPart} onChange={(e) => setKeyPart(e.target.value as KeyPart)}>
                {KEY_PARTS.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            )}
            <CopyButton value={shownKey} iconOnly label="Copy key" />
            {generated && (
              <button
                type="button"
                className="toolbar-text-button"
                aria-label={`Download the ${KEY_PARTS.find((p) => p.id === keyPart)?.label.toLowerCase()} file`}
                title="Download"
                onClick={() => void download(shownKey, `${generated.stem}-${KEY_PARTS.find((p) => p.id === keyPart)?.file}.asc`)}
              >
                <Download size={14} aria-hidden="true" />
              </button>
            )}
            {shownKey && (
              <button
                type="button"
                className="toolbar-text-button"
                onClick={() => {
                  setGenerated(null);
                  setKeyText("");
                }}
              >
                Clear
              </button>
            )}
          </>
        }
      >
        <CodeTextarea
          id="pgp-key"
          className="break-all"
          value={shownKey}
          onChange={(e) => {
            setGenerated(null);
            setKeyText(e.target.value);
          }}
          placeholder="Paste an armored public or private key to see its details."
        />
      </EditorPane>
    ),
    second: (
      <EditorPane title="Details">
        {generated && keyPart === "revocationCertificate" ? (
          <PaneEmpty title="Keep this certificate safe" hint="Import it to revoke the key if you lose the private key or it is stolen." />
        ) : keyResult.value && !keyResult.error && !stale ? (
          <KeyDetails info={keyResult.value} />
        ) : keyResult.error ? (
          <PaneEmpty title="Check your input" />
        ) : shownKey.trim() ? (
          <PaneEmpty title="Reading the key…" />
        ) : (
          <PaneEmpty
            icon={<KeyRound size={20} aria-hidden="true" />}
            title={generating ? "Generating the key…" : "No key yet"}
            hint="Enter a name or email above and select Generate. Or paste a key to see its user IDs, fingerprint and subkeys."
          />
        )}
      </EditorPane>
    ),
  };

  const passphraseField = <PassphraseField id={`pgp-passphrase-${tab}`} value={passphrase} onChange={setPassphrase} />;
  const privateKeyField = (label: string) => (
    <ArmorField id={`pgp-private-${tab}`} label={label} value={privateKey} onChange={setPrivateKey} placeholder="-----BEGIN PGP PRIVATE KEY BLOCK-----" />
  );

  const form = () => {
    switch (tab) {
      case "encrypt":
        return (
          <>
            <ArmorField id="pgp-recipients" label="Recipient public keys" value={recipients} onChange={setRecipients} placeholder="Paste one or more public keys" />
            {signWhenEncrypting && privateKeyField("Your private key")}
            {signWhenEncrypting && passphraseField}
            <ArmorField id="pgp-plain" label="Text" value={plain} onChange={setPlain} placeholder="Text to encrypt" grow />
          </>
        );
      case "decrypt":
        return (
          <>
            {privateKeyField("Your private key")}
            {passphraseField}
            <ArmorField id="pgp-sender-decrypt" label="Sender public key" value={senderKey} onChange={setSenderKey} placeholder="Optional. Checks the signature." />
            <ArmorField id="pgp-cipher" label="Message" value={cipherText} onChange={setCipherText} placeholder="-----BEGIN PGP MESSAGE-----" grow />
          </>
        );
      case "sign":
        return (
          <>
            {privateKeyField("Your private key")}
            {passphraseField}
            <ArmorField id="pgp-sign-text" label="Text" value={signText} onChange={setSignText} placeholder="Text to sign" grow />
          </>
        );
      default:
        return (
          <>
            <ArmorField id="pgp-sender-verify" label="Signer public key" value={senderKey} onChange={setSenderKey} placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----" />
            {verifyMode === "message" ? (
              <ArmorField id="pgp-signed" label="Signed message" value={signedMessage} onChange={setSignedMessage} placeholder="-----BEGIN PGP SIGNED MESSAGE----- or -----BEGIN PGP MESSAGE-----" grow />
            ) : (
              <>
                <ArmorField id="pgp-detached-signature" label="Signature" value={detachedSignature} onChange={setDetachedSignature} placeholder="-----BEGIN PGP SIGNATURE-----" />
                <ArmorField id="pgp-detached-text" label="Signed text" value={detachedText} onChange={setDetachedText} placeholder="The exact text that was signed" grow />
              </>
            )}
          </>
        );
    }
  };

  const missing = (): { title: string; hint: string } | null => {
    switch (tab) {
      case "encrypt":
        if (!recipients.trim()) return { title: "No recipient yet", hint: "Paste the public key of each person who should read the text. Make a key in Keys to try it." };
        if (!plain) return { title: "No text yet", hint: "Type the text to encrypt." };
        return null;
      case "decrypt":
        if (!privateKey.trim()) return { title: "No private key yet", hint: "Paste your private key. The message must be encrypted to it." };
        if (!cipherText.trim()) return { title: "No message yet", hint: "Paste an armored message. Add the sender's public key to check its signature." };
        return null;
      case "sign":
        if (!privateKey.trim()) return { title: "No private key yet", hint: "Paste your private key. Make one in Keys to try it." };
        if (!signText) return { title: "No text yet", hint: "Type the text to sign." };
        return null;
      default:
        if (!senderKey.trim()) return { title: "No public key yet", hint: "Paste the public key of the person who signed." };
        if (verifyMode === "message" ? !signedMessage.trim() : !detachedSignature.trim()) {
          return { title: "No signature yet", hint: verifyMode === "message" ? "Paste a cleartext or inline signed message." : "Paste the detached signature and the text it signs." };
        }
        return null;
    }
  };

  const resultPane = () => {
    const empty = missing();
    if (empty) return <PaneEmpty title={empty.title} hint={empty.hint} />;
    if (error) return <PaneEmpty title="Check your input" />;
    if (pending) return <PaneEmpty title="Working…" />;
    if (hidden) return <PaneEmpty title="Text hidden" hint="The signature check failed. The text may have been changed." />;
    return <CodeTextarea id="pgp-output" className="break-all" value={output} readOnly />;
  };

  const resultTitle = tab === "decrypt" || tab === "verify" ? "Text" : tab === "sign" && signMode === "detached" ? "Signature" : "Message";
  const outputFile = tab === "sign" && signMode === "detached" ? "signature.asc" : "message.asc";

  const status = () => {
    if (error) return <span className="text-destructive">{tab === "keys" ? "Invalid key" : "Failed"}</span>;
    if (tab === "keys") {
      if (generating) return <span>Generating…</span>;
      // The details pane shows the algorithm and key kind, so the status bar does not repeat them.
      return keyResult.value && !stale ? undefined : <span>Ready</span>;
    }
    if (hidden) return <span className="text-destructive">Not verified</span>;
    if (pending || !output) return <span>Ready</span>;
    return <span>{output.length.toLocaleString()} characters</span>;
  };

  const notice =
    error || notices.length ? (
      <>
        {error && <div className="workspace-notice" data-tone="error" role="alert">{error}</div>}
        {!error && !pending && notices}
      </>
    ) : undefined;

  return (
    <ToolWorkspace
      id="pgp-tools"
      wrapToolbar
      toolbar={toolbar}
      secondaryToolbar={tab === "keys" ? generateForm : undefined}
      notice={notice}
      first={
        tab === "keys" ? (
          keysPanes.first
        ) : (
          <EditorPane title="Input">
            <div className="pgp-form">{form()}</div>
          </EditorPane>
        )
      }
      second={
        tab === "keys" ? (
          keysPanes.second
        ) : (
          <EditorPane
            title={resultTitle}
            htmlFor={output && !pending ? "pgp-output" : undefined}
            scroll={false}
            actions={
              <>
                <CopyButton value={pending ? "" : output} label="Copy" ariaLabel={`Copy ${resultTitle.toLowerCase()}`} />
                {(tab === "encrypt" || tab === "sign") && (
                  <button type="button" className="toolbar-text-button" disabled={!output || pending} aria-label={`Download ${outputFile}`} title="Download" onClick={() => void download(output, outputFile)}>
                    <Download size={14} aria-hidden="true" />
                  </button>
                )}
              </>
            }
          >
            {resultPane()}
          </EditorPane>
        )
      }
      status={status()}
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
