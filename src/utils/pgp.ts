/**
 * OpenPGP key generation, encryption, signing and inspection.
 *
 * OpenPGP.js (LGPL-3.0-or-later) loads with a dynamic import, so it stays a separate file
 * that the app loads only when this tool runs. The library makes no network calls.
 * Keys, passphrases and text stay in memory. Nothing here writes to storage.
 */
import type * as OpenPgp from "openpgp";

type Lib = typeof OpenPgp;
let lib: Promise<Lib> | null = null;
const load = (): Promise<Lib> => (lib ??= import("openpgp"));

export type KeyType = "ecc" | "rsa";
export type SignMode = "cleartext" | "detached" | "inline";
export type KeyUsage = "certify" | "sign" | "encrypt" | "authenticate";

export interface GeneratedKey {
  publicKey: string;
  privateKey: string;
  revocationCertificate: string;
  fingerprint: string;
}

export interface KeyInfo {
  fingerprint: string;
  keyId: string;
  algorithm: string;
  created: Date;
  expires: Date | null;
  userIds: string[];
  usage: KeyUsage[];
  subkeys: { keyId: string; algorithm: string; usage: KeyUsage[]; created: Date; expires: Date | null }[];
  isPrivate: boolean;
  isLocked: boolean;
}

export interface SignatureCheck {
  keyId: string;
  valid: boolean;
  /** "unknown" means no given public key made the signature, so it was not checked. */
  status: "valid" | "invalid" | "unknown";
  /** The first user ID of the public key that made the signature. */
  userId?: string;
  created?: Date;
  /** Why the check failed, in plain words. */
  error?: string;
}

export interface MessageInfo {
  kind: "encrypted" | "signed" | "cleartext" | "signature";
  /** Key IDs the message is encrypted to. */
  recipientKeyIds: string[];
  /** Key IDs that signed the message, when the signature is readable without decrypting. */
  signingKeyIds: string[];
}

const DAY_SECONDS = 86_400;

const hexId = (id: { toHex(): string }) => id.toHex().toUpperCase();

/** Shows a fingerprint as ten groups of four, with a wider gap in the middle, as GnuPG does. */
export function formatFingerprint(fingerprint: string): string {
  const groups = fingerprint.toUpperCase().match(/.{1,4}/g) ?? [];
  if (groups.length !== 10) return groups.join(" ");
  return `${groups.slice(0, 5).join(" ")}  ${groups.slice(5).join(" ")}`;
}

/** Turns library errors into short messages a person can act on. */
function friendly(error: unknown, fallback: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/Incorrect key passphrase|passphrase.*incorrect/i.test(message)) return new Error("The passphrase is wrong.");
  if (/not of type private key/i.test(message)) return new Error("Paste a private key here, not a public key.");
  if (/Session key decryption failed|No decryption key packets found|decryption key.*not found/i.test(message)) {
    return new Error("The message is not encrypted to this key.");
  }
  if (/Misformed armored text|Unknown ASCII armor type|String contains invalid characters|armored text/i.test(message)) return new Error(fallback);
  return new Error(message ? `${fallback} ${message}` : fallback);
}

/** Why a signature check failed, in plain words. */
function signatureError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/Could not find signing key/i.test(message)) return "No public key for this signer. Add the signer's public key.";
  if (/digest did not match|verification failed|Signature is invalid/i.test(message)) return "The signature does not match the text.";
  if (/expired/i.test(message)) return "The signing key or signature has expired.";
  if (/revoked/i.test(message)) return "The signing key is revoked.";
  return message || "The signature is not valid.";
}

function algorithmName(info: OpenPgp.AlgorithmInfo): string {
  const curve = (info as { curve?: string }).curve;
  const curveName: Record<string, string> = {
    ed25519Legacy: "Ed25519",
    curve25519Legacy: "X25519",
    nistP256: "P-256",
    nistP384: "P-384",
    nistP521: "P-521",
    secp256k1: "secp256k1",
    brainpoolP256r1: "Brainpool P-256",
    brainpoolP384r1: "Brainpool P-384",
    brainpoolP512r1: "Brainpool P-512",
  };
  switch (info.algorithm) {
    case "rsaEncryptSign":
    case "rsaEncrypt":
    case "rsaSign":
      return `RSA ${info.bits ?? ""}`.trim();
    case "dsa":
      return `DSA ${info.bits ?? ""}`.trim();
    case "elgamal":
      return `ElGamal ${info.bits ?? ""}`.trim();
    case "eddsaLegacy":
      return curve ? (curveName[curve] ?? curve) : "EdDSA";
    case "ecdh":
      return curve === "curve25519Legacy" ? "X25519" : `ECDH ${curve ? (curveName[curve] ?? curve) : ""}`.trim();
    case "ecdsa":
      return `ECDSA ${curve ? (curveName[curve] ?? curve) : ""}`.trim();
    case "ed25519":
      return "Ed25519";
    case "x25519":
      return "X25519";
    case "ed448":
      return "Ed448";
    case "x448":
      return "X448";
    default:
      return info.algorithm;
  }
}

function usageFromFlags(flags: Uint8Array | null | undefined): KeyUsage[] {
  const bits = flags?.[0] ?? 0;
  const usage: KeyUsage[] = [];
  if (bits & 0x01) usage.push("certify");
  if (bits & 0x02) usage.push("sign");
  if (bits & 0x0c) usage.push("encrypt");
  if (bits & 0x20) usage.push("authenticate");
  return usage;
}

const toDate = (value: Date | number | null): Date | null => (value instanceof Date ? value : null);

async function readAnyKey(pgp: Lib, armored: string): Promise<OpenPgp.Key> {
  try {
    return await pgp.readKey({ armoredKey: armored.trim() });
  } catch (e) {
    throw friendly(e, "Paste an armored PGP key. It starts with -----BEGIN PGP PUBLIC KEY BLOCK----- or -----BEGIN PGP PRIVATE KEY BLOCK-----.");
  }
}

async function readPublicKeys(pgp: Lib, armored: string[]): Promise<OpenPgp.Key[]> {
  const keys: OpenPgp.Key[] = [];
  for (const text of armored) {
    if (!text.trim()) continue;
    try {
      keys.push(...(await pgp.readKeys({ armoredKeys: text.trim() })));
    } catch (e) {
      throw friendly(e, "A public key is not valid. Paste an armored key that starts with -----BEGIN PGP PUBLIC KEY BLOCK-----.");
    }
  }
  return keys;
}

/** Reads a private key and unlocks it with the passphrase when it is locked. */
async function unlockPrivateKey(pgp: Lib, armored: string, passphrase?: string): Promise<OpenPgp.PrivateKey> {
  let key: OpenPgp.PrivateKey;
  try {
    key = await pgp.readPrivateKey({ armoredKey: armored.trim() });
  } catch (e) {
    throw friendly(e, "The private key is not valid. Paste an armored key that starts with -----BEGIN PGP PRIVATE KEY BLOCK-----.");
  }
  if (key.isDecrypted()) return key;
  if (!passphrase) throw new Error("The private key is locked. Enter its passphrase.");
  try {
    return await pgp.decryptKey({ privateKey: key, passphrase });
  } catch (e) {
    throw friendly(e, "Could not unlock the private key.");
  }
}

function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(clean)) throw new Error("not base64");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Reads an armored message, or a binary message given as Base64. */
async function readAnyMessage(pgp: Lib, text: string): Promise<OpenPgp.Message<string | Uint8Array>> {
  const trimmed = text.trim();
  try {
    if (trimmed.startsWith("-----BEGIN")) return await pgp.readMessage({ armoredMessage: trimmed });
    return await pgp.readMessage({ binaryMessage: base64ToBytes(trimmed) });
  } catch (e) {
    throw friendly(e, "Paste an armored PGP message. It starts with -----BEGIN PGP MESSAGE-----.");
  }
}

async function checkSignatures(signatures: { keyID: OpenPgp.KeyID; verified: Promise<true>; signature: Promise<OpenPgp.Signature> }[], keys: OpenPgp.Key[]): Promise<SignatureCheck[]> {
  return Promise.all(
    signatures.map(async (sig) => {
      const signer = keys.find((key) => key.getKeys(sig.keyID).length > 0);
      const check: SignatureCheck = { keyId: hexId(sig.keyID), valid: false, status: signer ? "invalid" : "unknown" };
      const userId = signer?.getUserIDs()[0];
      if (userId) check.userId = userId;
      try {
        const signature = await sig.signature;
        check.created = signature.packets[0]?.created ?? undefined;
      } catch {
        /* The signature packet could not be read. The check below reports why. */
      }
      try {
        await sig.verified;
        check.valid = true;
        check.status = "valid";
      } catch (e) {
        check.error = signatureError(e);
      }
      return check;
    }),
  );
}

/** Makes a key pair. Randomness comes from Web Crypto, inside the library. */
export async function generateKey(opts: { name: string; email: string; type: KeyType; rsaBits?: 3072 | 4096; passphrase?: string; expiresDays?: number }): Promise<GeneratedKey> {
  const pgp = await load();
  const name = opts.name.trim();
  const email = opts.email.trim();
  if (!name && !email) throw new Error("Enter a name or an email.");
  const userID: OpenPgp.UserID = {};
  if (name) userID.name = name;
  if (email) userID.email = email;
  let result;
  try {
    result = await pgp.generateKey({
      userIDs: [userID],
      ...(opts.type === "rsa" ? { type: "rsa" as const, rsaBits: opts.rsaBits ?? 3072 } : { type: "ecc" as const, curve: "ed25519Legacy" as const }),
      passphrase: opts.passphrase || undefined,
      keyExpirationTime: opts.expiresDays ? Math.round(opts.expiresDays * DAY_SECONDS) : 0,
      format: "armored",
    });
  } catch (e) {
    throw friendly(e, "Could not make the key.");
  }
  const key = await pgp.readKey({ armoredKey: result.publicKey });
  return {
    publicKey: result.publicKey,
    privateKey: result.privateKey,
    revocationCertificate: result.revocationCertificate,
    fingerprint: key.getFingerprint().toUpperCase(),
  };
}

/** Lists the user IDs, algorithms, dates and subkeys of an armored public or private key. */
export async function inspectKey(armored: string): Promise<KeyInfo> {
  const pgp = await load();
  const key = await readAnyKey(pgp, armored);
  let usage: KeyUsage[] = [];
  try {
    usage = usageFromFlags((await key.getPrimaryUser()).selfCertification.keyFlags);
  } catch {
    usage = usageFromFlags(key.users[0]?.selfCertifications[0]?.keyFlags);
  }
  let expires: Date | null = null;
  try {
    expires = toDate(await key.getExpirationTime());
  } catch {
    /* No valid self-signature, so no expiry date. */
  }
  const subkeys = await Promise.all(
    key.getSubkeys().map(async (subkey) => {
      let subExpires: Date | null = null;
      try {
        subExpires = toDate(await subkey.getExpirationTime());
      } catch {
        /* No valid binding signature, so no expiry date. */
      }
      return {
        keyId: hexId(subkey.getKeyID()),
        algorithm: algorithmName(subkey.getAlgorithmInfo()),
        usage: usageFromFlags(subkey.bindingSignatures[0]?.keyFlags),
        created: subkey.getCreationTime(),
        expires: subExpires,
      };
    }),
  );
  const isPrivate = key.isPrivate();
  return {
    fingerprint: key.getFingerprint().toUpperCase(),
    keyId: hexId(key.getKeyID()),
    algorithm: algorithmName(key.getAlgorithmInfo()),
    created: key.getCreationTime(),
    expires,
    userIds: key.getUserIDs(),
    usage,
    subkeys,
    isPrivate,
    isLocked: isPrivate && !(key as OpenPgp.PrivateKey).isDecrypted(),
  };
}

/** Tells what an armored message is, and which key IDs it names, without a key. */
export async function inspectMessage(armored: string): Promise<MessageInfo> {
  const pgp = await load();
  const text = armored.trim();
  if (text.startsWith("-----BEGIN PGP SIGNED MESSAGE-----")) {
    const message = await pgp.readCleartextMessage({ cleartextMessage: text }).catch((e) => {
      throw friendly(e, "The signed message is not valid.");
    });
    return { kind: "cleartext", recipientKeyIds: [], signingKeyIds: message.getSigningKeyIDs().map(hexId) };
  }
  if (text.startsWith("-----BEGIN PGP SIGNATURE-----")) {
    const signature = await pgp.readSignature({ armoredSignature: text }).catch((e) => {
      throw friendly(e, "The signature is not valid.");
    });
    return { kind: "signature", recipientKeyIds: [], signingKeyIds: signature.getSigningKeyIDs().map(hexId) };
  }
  const message = await readAnyMessage(pgp, text);
  const recipients = message.getEncryptionKeyIDs().map(hexId);
  if (recipients.length || message.packets.some((p) => (p.constructor as { tag?: number }).tag === pgp.enums.packet.symEncryptedSessionKey)) {
    return { kind: "encrypted", recipientKeyIds: recipients, signingKeyIds: [] };
  }
  return { kind: "signed", recipientKeyIds: [], signingKeyIds: message.getSigningKeyIDs().map(hexId) };
}

/** Encrypts text to one or more public keys, and signs it when a signing key is given. */
export async function encrypt(opts: { text: string; publicKeys: string[]; signingKey?: string; passphrase?: string; armor?: boolean }): Promise<string> {
  const pgp = await load();
  const encryptionKeys = await readPublicKeys(pgp, opts.publicKeys);
  if (!encryptionKeys.length) throw new Error("Add the public key of at least one recipient.");
  const signingKeys = opts.signingKey?.trim() ? [await unlockPrivateKey(pgp, opts.signingKey, opts.passphrase)] : undefined;
  const message = await pgp.createMessage({ text: opts.text });
  try {
    if (opts.armor === false) {
      const bytes = await pgp.encrypt({ message, encryptionKeys, signingKeys, format: "binary" });
      return bytesToBase64(bytes as Uint8Array);
    }
    return (await pgp.encrypt({ message, encryptionKeys, signingKeys })) as string;
  } catch (e) {
    throw friendly(e, "Could not encrypt.");
  }
}

/** Decrypts a message with a private key and checks its signatures against the given public keys. */
export async function decrypt(opts: { message: string; privateKey: string; passphrase?: string; verifyKeys?: string[] }): Promise<{ text: string; signatures: SignatureCheck[] }> {
  const pgp = await load();
  const message = await readAnyMessage(pgp, opts.message);
  const decryptionKeys = await unlockPrivateKey(pgp, opts.privateKey, opts.passphrase);
  const verificationKeys = await readPublicKeys(pgp, opts.verifyKeys ?? []);
  let result;
  try {
    result = await pgp.decrypt({ message, decryptionKeys, verificationKeys, expectSigned: false });
  } catch (e) {
    const error = friendly(e, "Could not decrypt.");
    const recipients = message.getEncryptionKeyIDs().map(hexId);
    if (/not encrypted to this key/.test(error.message) && recipients.length) {
      throw new Error(`The message is not encrypted to this key. It is for key ID ${recipients.join(", ")}.`);
    }
    throw error;
  }
  const text = typeof result.data === "string" ? result.data : new TextDecoder().decode(result.data as Uint8Array);
  return { text, signatures: await checkSignatures(result.signatures, verificationKeys) };
}

/** Signs text as a cleartext message, a detached signature, or an inline signed message. */
export async function sign(opts: { text: string; privateKey: string; passphrase?: string; mode: SignMode }): Promise<string> {
  const pgp = await load();
  const signingKeys = await unlockPrivateKey(pgp, opts.privateKey, opts.passphrase);
  try {
    if (opts.mode === "cleartext") {
      const message = await pgp.createCleartextMessage({ text: opts.text });
      return await pgp.sign({ message, signingKeys });
    }
    const message = await pgp.createMessage({ text: opts.text });
    return (await pgp.sign({ message, signingKeys, detached: opts.mode === "detached" })) as string;
  } catch (e) {
    throw friendly(e, "Could not sign.");
  }
}

/**
 * Checks the signatures of a cleartext or inline signed message, or of a detached
 * signature over the original text. Returns the signed text and one check per signature.
 */
export async function verify(opts: { message?: string; publicKeys: string[]; detachedSignature?: string; originalText?: string }): Promise<{ text: string; signatures: SignatureCheck[] }> {
  const pgp = await load();
  const verificationKeys = await readPublicKeys(pgp, opts.publicKeys);
  if (!verificationKeys.length) throw new Error("Add the signer's public key.");
  if (opts.detachedSignature?.trim()) {
    const signature = await pgp.readSignature({ armoredSignature: opts.detachedSignature.trim() }).catch((e) => {
      throw friendly(e, "Paste an armored signature. It starts with -----BEGIN PGP SIGNATURE-----.");
    });
    const text = opts.originalText ?? "";
    const message = await pgp.createMessage({ text });
    const result = await pgp.verify({ message, signature, verificationKeys });
    return { text, signatures: await checkSignatures(result.signatures, verificationKeys) };
  }
  const armored = (opts.message ?? "").trim();
  if (armored.startsWith("-----BEGIN PGP SIGNED MESSAGE-----")) {
    const message = await pgp.readCleartextMessage({ cleartextMessage: armored }).catch((e) => {
      throw friendly(e, "The signed message is not valid.");
    });
    const result = await pgp.verify({ message, verificationKeys });
    return { text: result.data, signatures: await checkSignatures(result.signatures, verificationKeys) };
  }
  if (armored.startsWith("-----BEGIN PGP SIGNATURE-----")) throw new Error("This is a detached signature. Choose Detached and paste the signed text.");
  const message = await readAnyMessage(pgp, armored);
  if (message.getEncryptionKeyIDs().length) throw new Error("This message is encrypted. Open it in Decrypt.");
  const result = await pgp.verify({ message, verificationKeys });
  const text = typeof result.data === "string" ? result.data : new TextDecoder().decode(result.data as Uint8Array);
  return { text, signatures: await checkSignatures(result.signatures, verificationKeys) };
}
