/**
 * Checks the digital signatures in a PDF on this device. Each signature is a CMS SignedData blob in
 * /Contents. /ByteRange names the bytes it signs. The check confirms the digest of those bytes, the
 * signature with the signer's public key, and whether bytes were added after signing. It never goes
 * online: revocation (OCSP, CRL) and trust in the root certificate are not checked.
 *
 * This module is loaded on demand from PDF Tools, so @peculiar/x509 stays out of the main bundle.
 */

import { decodeCertificates } from "@/utils/certificate";
import { parseAsn1, type AsnNode } from "@/utils/asn1-inspector";
import { isPdf, MAX_PDF_BYTES } from "@/utils/pdf-tools";

export type SignatureStatus = "valid" | "invalid" | "changed" | "unreadable" | "unsupported";

export interface SignatureCertificate {
  /** The common name, or the full subject when there is no CN. */
  name: string;
  subject: string;
  issuer: string;
  /** The issuer's common name, or the full issuer when there is no CN. */
  issuerName: string;
  notBefore: Date;
  notAfter: Date;
}

export interface PdfSignature {
  /** Position in the file, starting at 1. */
  index: number;
  status: SignatureStatus;
  byteRange: [number, number, number, number];
  signer: string | null;
  signingTime: Date | null;
  /** For example "RSA PKCS#1 v1.5 with SHA-256". */
  algorithm: string | null;
  /** Null when the signature has no messageDigest attribute to compare. */
  digestMatches: boolean | null;
  signatureValid: boolean | null;
  coversWholeDocument: boolean;
  /** Leaf first when the chain can be ordered. */
  certificates: SignatureCertificate[];
  chain: { ok: boolean; message: string } | null;
  hasTimestamp: boolean;
  notes: string[];
  error: string | null;
}

export interface SignatureReport {
  signatures: PdfSignature[];
  /** A problem with the whole file, such as "This file is not a PDF." */
  error: string | null;
}

export interface SignatureField {
  byteRange: [number, number, number, number];
  /** The text of the signature dictionary around /ByteRange, without the /Contents data. */
  dictionary: string;
}

const UNREADABLE = "The signature data cannot be read.";
const MAX_FIELDS = 100;
const DICTIONARY_WINDOW = 4096;
const MAX_NAME_BYTES = 1024;
const SHA1_NOTE = "SHA-1 is weak. A forged signature is possible.";
const BAD_RANGES = "The signed byte ranges do not match the signature data.";

const OID = {
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
  timeStampToken: "1.2.840.113549.1.9.16.2.14",
  tstInfo: "1.2.840.113549.1.9.16.1.4",
  data: "1.2.840.113549.1.7.1",
  rsaEncryption: "1.2.840.113549.1.1.1",
  rsaPss: "1.2.840.113549.1.1.10",
  ecPublicKey: "1.2.840.10045.2.1",
  subjectKeyId: "2.5.29.14",
};

type HashName = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

const HASHES: Record<string, HashName> = {
  "1.3.14.3.2.26": "SHA-1",
  "2.16.840.1.101.3.4.2.1": "SHA-256",
  "2.16.840.1.101.3.4.2.2": "SHA-384",
  "2.16.840.1.101.3.4.2.3": "SHA-512",
};

/** Signature algorithm OIDs that name their hash. */
const SIGNATURE_HASHES: Record<string, { kind: "rsa" | "ecdsa"; hash: HashName }> = {
  "1.2.840.113549.1.1.5": { kind: "rsa", hash: "SHA-1" },
  "1.2.840.113549.1.1.11": { kind: "rsa", hash: "SHA-256" },
  "1.2.840.113549.1.1.12": { kind: "rsa", hash: "SHA-384" },
  "1.2.840.113549.1.1.13": { kind: "rsa", hash: "SHA-512" },
  "1.2.840.10045.4.1": { kind: "ecdsa", hash: "SHA-1" },
  "1.2.840.10045.4.3.2": { kind: "ecdsa", hash: "SHA-256" },
  "1.2.840.10045.4.3.3": { kind: "ecdsa", hash: "SHA-384" },
  "1.2.840.10045.4.3.4": { kind: "ecdsa", hash: "SHA-512" },
};

const CURVES: Record<string, { name: "P-256" | "P-384" | "P-521"; size: number }> = {
  "1.2.840.10045.3.1.7": { name: "P-256", size: 32 },
  "1.3.132.0.34": { name: "P-384", size: 48 },
  "1.3.132.0.35": { name: "P-521", size: 66 },
};

/** A failure that becomes this signature's status and message. */
class SignatureFailure extends Error {
  constructor(
    message: string,
    readonly status: SignatureStatus,
  ) {
    super(message);
  }
}

/** One character per byte. TextDecoder("latin1") is windows-1252 and changes bytes 0x80 to 0x9F. */
function latin1(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return text;
}

const isWhite = (byte: number) => byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 || byte === 0x0c || byte === 0x00;

/**
 * Finds every /ByteRange [a b c d] in the file with a byte scan, so signatures in incremental
 * updates are found too. The key must be followed by an array of four integers.
 */
export function findSignatureFields(bytes: Uint8Array): SignatureField[] {
  const text = latin1(bytes);
  const fields: SignatureField[] = [];
  const seen = new Set<string>();
  const pattern = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  for (const match of text.matchAll(pattern)) {
    const byteRange = [1, 2, 3, 4].map((group) => Number(match[group])) as SignatureField["byteRange"];
    const key = byteRange.join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    if (fields.length >= MAX_FIELDS) break;
    const at = match.index ?? 0;
    const [, b, c] = byteRange;
    // Search a bounded window on each side, skipping the signature data, so a crafted file cannot make the scan quadratic.
    const back = b > 0 && b < at ? b : at;
    const windowStart = Math.max(0, back - DICTIONARY_WINDOW);
    const objStart = text.slice(windowStart, back).lastIndexOf(" obj");
    const start = objStart >= 0 ? windowStart + objStart : Math.max(0, at - DICTIONARY_WINDOW);
    const ahead = c > at && c < text.length ? c : at;
    const endAt = text.slice(ahead, ahead + DICTIONARY_WINDOW).indexOf("endobj");
    const end = endAt >= 0 ? ahead + endAt : Math.min(text.length, ahead + DICTIONARY_WINDOW);
    // Leave out the signature data: it is long and has no dictionary keys.
    const dictionary = b > start && c < end ? text.slice(start, b) + text.slice(c, end) : text.slice(start, end);
    fields.push({ byteRange, dictionary });
  }
  return fields;
}

/** Reads the hex string between the two signed ranges into bytes. */
function readContents(bytes: Uint8Array, [a, b, c, d]: SignatureField["byteRange"]): Uint8Array {
  if (a !== 0 || b <= 0 || c <= b + 1 || c + d > bytes.length) throw new SignatureFailure(BAD_RANGES, "invalid");
  if (bytes[b] !== 0x3c || bytes[c - 1] !== 0x3e) throw new SignatureFailure(BAD_RANGES, "invalid");
  const hex: number[] = [];
  for (let i = b + 1; i < c - 1; i++) {
    const byte = bytes[i];
    if (isWhite(byte)) continue;
    const value = byte >= 0x30 && byte <= 0x39 ? byte - 0x30 : byte >= 0x41 && byte <= 0x46 ? byte - 55 : byte >= 0x61 && byte <= 0x66 ? byte - 87 : -1;
    if (value < 0) throw new SignatureFailure(UNREADABLE, "unreadable");
    hex.push(value);
  }
  if (hex.length % 2) hex.push(0);
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = (hex[i * 2] << 4) | hex[i * 2 + 1];
  return out;
}

/** The length of the first DER element, so the zero padding after it is dropped. */
function derLength(bytes: Uint8Array): number {
  if (bytes.length < 2 || bytes[0] !== 0x30) throw new SignatureFailure(UNREADABLE, "unreadable");
  let length = bytes[1];
  let header = 2;
  if (length === 0x80) throw new SignatureFailure("BER indefinite-length signatures are not supported here.", "unsupported");
  if (length & 0x80) {
    const size = length & 0x7f;
    if (size === 0 || size > 4 || bytes.length < 2 + size) throw new SignatureFailure(UNREADABLE, "unreadable");
    length = 0;
    for (let i = 0; i < size; i++) length = length * 256 + bytes[2 + i];
    header += size;
  }
  if (header + length > bytes.length) throw new SignatureFailure(UNREADABLE, "unreadable");
  return header + length;
}

const raw = (der: Uint8Array, node: AsnNode) => der.subarray(node.offset, node.offset + node.header + node.length);
const body = (der: Uint8Array, node: AsnNode) => der.subarray(node.offset + node.header, node.offset + node.header + node.length);
const isContext = (node: AsnNode | undefined, tag: number) => node?.tagClass === "Context-specific" && node.tag === tag;
const isUniversal = (node: AsnNode | undefined, tag: number) => node?.tagClass === "Universal" && node.tag === tag;

const equalBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((byte, i) => byte === right[i]);

const concatRanges = (bytes: Uint8Array, [a, b, c, d]: SignatureField["byteRange"]) => {
  const out = new Uint8Array(b + d);
  out.set(bytes.subarray(a, a + b), 0);
  out.set(bytes.subarray(c, c + d), b);
  return out;
};

const digest = async (hash: HashName, data: Uint8Array) => new Uint8Array(await crypto.subtle.digest(hash, data.slice()));

function hashOf(oid: string | undefined): HashName {
  const hash = oid ? HASHES[oid] : undefined;
  if (!hash) throw new SignatureFailure("This digest algorithm is not supported here.", "unsupported");
  return hash;
}

/** Reads ASN.1 UTCTime or GeneralizedTime. */
function readTime(node: AsnNode | undefined): Date | null {
  if (!node || (!isUniversal(node, 23) && !isUniversal(node, 24))) return null;
  const match = /^(\d{2}|\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\.\d+)?Z$/.exec(node.value);
  if (!match) return null;
  let year = Number(match[1]);
  if (match[1].length === 2) year += year < 50 ? 2000 : 1900;
  return new Date(Date.UTC(year, Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] ?? 0)));
}

/** Reads a PDF date such as D:20261207120000+01'00'. */
export function parsePdfDate(value: string): Date | null {
  const match = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?'?/.exec(value.trim());
  if (!match) return null;
  const [, year, month = "01", day = "01", hour = "00", minute = "00", second = "00", sign, offsetHours = "0", offsetMinutes = "0"] = match;
  const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  const offset = (Number(offsetHours) * 60 + Number(offsetMinutes)) * 60_000;
  return new Date(sign === "+" ? utc - offset : sign === "-" ? utc + offset : utc);
}

/** Reads a PDF literal or hex string value of a key in the dictionary text. */
function dictionaryString(dictionary: string, key: string): string | null {
  const literal = new RegExp(`/${key}\\s*\\(((?:\\\\.|[^\\\\)])*)\\)`).exec(dictionary);
  let bytes: number[];
  if (literal) {
    const text = literal[1].replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, esc: string) =>
      /^[0-7]/.test(esc) ? String.fromCharCode(parseInt(esc, 8)) : ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" } as Record<string, string>)[esc] ?? esc,
    );
    bytes = Array.from(text, (c) => c.charCodeAt(0) & 0xff);
  } else {
    const hex = new RegExp(`/${key}\\s*<([0-9A-Fa-f\\s]*)>`).exec(dictionary);
    if (!hex) return null;
    const digits = hex[1].replace(/\s/g, "");
    bytes = (digits.match(/.{1,2}/g) ?? []).map((pair) => parseInt(pair.padEnd(2, "0"), 16));
  }
  // Names and dates are short. A cap keeps a huge crafted value from overflowing the call stack.
  bytes = bytes.slice(0, MAX_NAME_BYTES);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(Uint8Array.from(bytes.slice(2)));
  return String.fromCharCode(...bytes);
}

interface ParsedCertificateDer {
  der: Uint8Array;
  serial: Uint8Array;
  issuer: Uint8Array;
  spki: Uint8Array;
  keyOid: string;
  curveOid: string;
  subjectKeyId: Uint8Array | null;
}

function readCertificateDer(der: Uint8Array, node: AsnNode): ParsedCertificateDer | null {
  const tbs = node.children[0];
  if (!tbs) return null;
  const fields = isContext(tbs.children[0], 0) ? tbs.children.slice(1) : tbs.children;
  const [serial, , issuer, , , spki] = fields;
  if (!serial || !issuer || !spki) return null;
  const keyAlgorithm = spki.children[0];
  let subjectKeyId: Uint8Array | null = null;
  const extensions = fields.find((field) => isContext(field, 3));
  for (const extension of extensions?.children[0]?.children ?? []) {
    if (extension.children[0]?.value !== OID.subjectKeyId) continue;
    const octets = extension.children[extension.children.length - 1];
    const inner = parseAsn1(body(der, octets))[0];
    if (inner) subjectKeyId = body(body(der, octets), inner);
  }
  return {
    der: raw(der, node),
    serial: body(der, serial),
    issuer: raw(der, issuer),
    spki: raw(der, spki),
    keyOid: keyAlgorithm?.children[0]?.value ?? "",
    curveOid: keyAlgorithm?.children[1]?.value ?? "",
    subjectKeyId,
  };
}

/** Turns a DER ECDSA signature (SEQUENCE of two INTEGERs) into raw r||s for Web Crypto. */
function ecdsaRaw(signature: Uint8Array, size: number): Uint8Array {
  const [sequence] = parseAsn1(signature);
  const [r, s] = sequence?.children ?? [];
  if (!r || !s) throw new SignatureFailure(UNREADABLE, "unreadable");
  const out = new Uint8Array(size * 2);
  [r, s].forEach((part, i) => {
    let value = body(signature, part);
    while (value.length > size && value[0] === 0) value = value.subarray(1);
    if (value.length > size) throw new SignatureFailure(UNREADABLE, "unreadable");
    out.set(value, i * size + size - value.length);
  });
  return out;
}

interface VerifyPlan {
  label: string;
  importAlgorithm: RsaHashedImportParams | EcKeyImportParams;
  verifyAlgorithm: AlgorithmIdentifier | RsaPssParams | EcdsaParams;
  signature: Uint8Array;
  hash: HashName;
}

function planVerify(algorithm: AsnNode, signature: Uint8Array, cert: ParsedCertificateDer, digestHash: HashName): VerifyPlan {
  const oid = algorithm.children[0]?.value ?? "";
  const named = SIGNATURE_HASHES[oid];
  if (oid === OID.rsaPss) {
    const params = algorithm.children[1];
    const hashParam = params?.children.find((child) => isContext(child, 0));
    const saltParam = params?.children.find((child) => isContext(child, 2));
    const hash = hashParam ? hashOf(hashParam.children[0]?.children[0]?.value) : "SHA-1";
    const saltLength = saltParam ? Number(saltParam.children[0]?.value ?? 20) : 20;
    return {
      label: `RSA-PSS with ${hash}`,
      importAlgorithm: { name: "RSA-PSS", hash },
      verifyAlgorithm: { name: "RSA-PSS", saltLength },
      signature,
      hash,
    };
  }
  if (oid === OID.rsaEncryption || named?.kind === "rsa") {
    const hash = named?.hash ?? digestHash;
    if (cert.keyOid !== OID.rsaEncryption) throw new SignatureFailure("The signer certificate does not have an RSA key.", "invalid");
    return {
      label: `RSA PKCS#1 v1.5 with ${hash}`,
      importAlgorithm: { name: "RSASSA-PKCS1-v1_5", hash },
      verifyAlgorithm: { name: "RSASSA-PKCS1-v1_5" },
      signature,
      hash,
    };
  }
  if (oid === OID.ecPublicKey || named?.kind === "ecdsa") {
    const hash = named?.hash ?? digestHash;
    const curve = CURVES[cert.curveOid];
    if (cert.keyOid !== OID.ecPublicKey) throw new SignatureFailure("The signer certificate does not have an EC key.", "invalid");
    if (!curve) throw new SignatureFailure("This elliptic curve is not supported here.", "unsupported");
    return {
      label: `ECDSA ${curve.name} with ${hash}`,
      importAlgorithm: { name: "ECDSA", namedCurve: curve.name },
      verifyAlgorithm: { name: "ECDSA", hash },
      signature: ecdsaRaw(signature, curve.size),
      hash,
    };
  }
  throw new SignatureFailure("This signature algorithm is not supported here.", "unsupported");
}

async function verifyWithKey(plan: VerifyPlan, spki: Uint8Array, data: Uint8Array): Promise<boolean> {
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("spki", spki.slice(), plan.importAlgorithm, false, ["verify"]);
  } catch {
    throw new SignatureFailure("The signer's public key cannot be used here.", "unsupported");
  }
  try {
    return await crypto.subtle.verify(plan.verifyAlgorithm, key, plan.signature.slice(), data.slice());
  } catch {
    return false;
  }
}

const commonName = (subject: string) => /(?:^|,\s*)CN=([^,]+)/.exec(subject)?.[1]?.trim() ?? subject;

const toPem = (der: Uint8Array) => {
  let binary = "";
  for (const byte of der) binary += String.fromCharCode(byte);
  return `-----BEGIN CERTIFICATE-----\n${btoa(binary).replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----`;
};

async function readChain(certs: ParsedCertificateDer[], signerCert: ParsedCertificateDer): Promise<Pick<PdfSignature, "certificates" | "chain">> {
  // The signer goes first, so a single path orders leaf to root.
  const ordered = [signerCert, ...certs.filter((cert) => cert !== signerCert)];
  try {
    const result = await decodeCertificates(ordered.map((cert) => toPem(cert.der)).join("\n"));
    const certificates = result.certificates.map((cert) => ({
      name: commonName(cert.subjectText),
      subject: cert.subjectText,
      issuer: cert.issuerText,
      issuerName: commonName(cert.issuerText),
      notBefore: cert.notBefore,
      notAfter: cert.notAfter,
    }));
    let chain: PdfSignature["chain"];
    if (result.chain) chain = { ok: result.chain.ok, message: result.chain.message };
    else if (result.certificates[0]?.selfSigned) chain = { ok: true, message: "Self-signed certificate" };
    else chain = { ok: false, message: "The issuer certificate is not included" };
    return { certificates, chain };
  } catch {
    return { certificates: [], chain: { ok: false, message: "The certificates cannot be read" } };
  }
}

async function checkSignature(bytes: Uint8Array, field: SignatureField, index: number): Promise<PdfSignature> {
  const [, , c, d] = field.byteRange;
  const nameInDictionary = dictionaryString(field.dictionary, "Name");
  const timeInDictionary = dictionaryString(field.dictionary, "M");
  const result: PdfSignature = {
    index,
    status: "unreadable",
    byteRange: field.byteRange,
    signer: nameInDictionary,
    signingTime: timeInDictionary ? parsePdfDate(timeInDictionary) : null,
    algorithm: null,
    digestMatches: null,
    signatureValid: null,
    coversWholeDocument: c + d === bytes.length,
    certificates: [],
    chain: null,
    hasTimestamp: false,
    notes: [],
    error: null,
  };
  try {
    const contents = readContents(bytes, field.byteRange);
    const der = contents.subarray(0, derLength(contents));
    let root: AsnNode;
    try {
      [root] = parseAsn1(der);
    } catch {
      throw new SignatureFailure(UNREADABLE, "unreadable");
    }
    if (root.children[0]?.value !== OID.signedData || !isContext(root.children[1], 0)) throw new SignatureFailure(UNREADABLE, "unreadable");
    const signedData = root.children[1].children[0];
    const parts = signedData?.children ?? [];
    const encap = parts[2];
    const certSet = parts.find((part, i) => i > 2 && isContext(part, 0));
    const signerInfos = parts[parts.length - 1];
    const signerInfo = isUniversal(signerInfos, 17) ? signerInfos.children[0] : undefined;
    if (!encap || !signerInfo) throw new SignatureFailure(UNREADABLE, "unreadable");
    if (signerInfos.children.length > 1) result.notes.push("Only the first signer is checked.");

    const certs = (certSet?.children ?? []).filter((node) => isUniversal(node, 16)).flatMap((node) => readCertificateDer(der, node) ?? []);
    const [, sid, digestAlgorithm, ...rest] = signerInfo.children;
    const signedAttrs = isContext(rest[0], 0) ? rest.shift() : undefined;
    const [signatureAlgorithm, signatureValue, unsignedAttrs] = rest;
    if (!sid || !digestAlgorithm || !signatureAlgorithm || !signatureValue) throw new SignatureFailure(UNREADABLE, "unreadable");
    if (unsignedAttrs?.children.some((attr) => attr.children[0]?.value === OID.timeStampToken)) result.hasTimestamp = true;

    let signerCert: ParsedCertificateDer | undefined;
    if (isContext(sid, 0)) {
      const keyId = body(der, sid);
      signerCert = certs.find((cert) => cert.subjectKeyId && equalBytes(cert.subjectKeyId, keyId));
    } else {
      const [issuer, serial] = sid.children;
      if (issuer && serial) signerCert = certs.find((cert) => equalBytes(cert.issuer, raw(der, issuer)) && equalBytes(cert.serial, body(der, serial)));
    }
    if (!signerCert) throw new SignatureFailure("The signer certificate is not in the signature.", "unreadable");

    Object.assign(result, await readChain(certs, signerCert));
    if (result.certificates[0]) result.signer = result.certificates[0].name;

    const digestHash = hashOf(digestAlgorithm.children[0]?.value);
    const signed = concatRanges(bytes, field.byteRange);
    const plan = planVerify(signatureAlgorithm, body(der, signatureValue), signerCert, digestHash);
    result.algorithm = plan.label;
    if (digestHash === "SHA-1" || plan.hash === "SHA-1") result.notes.push(SHA1_NOTE);

    // A document timestamp signs a TSTInfo. Its message imprint holds the digest of the signed bytes.
    const eContent = encap.children.find((child) => isContext(child, 0))?.children[0];
    let content: Uint8Array = signed;
    if (eContent) {
      content = body(der, eContent);
      if (encap.children[0]?.value === OID.tstInfo) {
        const imprint = parseAsn1(content)[0]?.children[2];
        const imprintHash = hashOf(imprint?.children[0]?.children[0]?.value);
        const expected = imprint?.children[1] ? body(content, imprint.children[1]) : new Uint8Array();
        if (!equalBytes(await digest(imprintHash, signed), expected)) result.digestMatches = false;
        result.notes.push("This is a document timestamp.");
      } else if (encap.children[0]?.value === OID.data) {
        // adbe.pkcs7.sha1 signs the SHA-1 digest of the signed bytes. Other content does not bind the PDF.
        if (!equalBytes(await digest("SHA-1", signed), content)) result.digestMatches = false;
        if (!result.notes.includes(SHA1_NOTE)) result.notes.push(SHA1_NOTE);
      } else {
        throw new SignatureFailure("This signature format is not supported here.", "unsupported");
      }
    }

    let verifyData: Uint8Array;
    if (signedAttrs) {
      const attrs = new Map(signedAttrs.children.map((attr) => [attr.children[0]?.value ?? "", attr.children[1]?.children[0]]));
      const messageDigest = attrs.get(OID.messageDigest);
      if (!messageDigest) throw new SignatureFailure(UNREADABLE, "unreadable");
      if (result.digestMatches !== false) result.digestMatches = equalBytes(await digest(digestHash, content), body(der, messageDigest));
      const time = readTime(attrs.get(OID.signingTime));
      if (time) result.signingTime = time;
      // The signature covers the attributes as a DER SET, not with the [0] tag they have in SignerInfo.
      verifyData = raw(der, signedAttrs).slice();
      verifyData[0] = 0x31;
    } else {
      verifyData = content;
    }
    result.signatureValid = await verifyWithKey(plan, signerCert.spki, verifyData);
    if (result.digestMatches === false || !result.signatureValid) result.status = "invalid";
    else result.status = result.coversWholeDocument ? "valid" : "changed";
  } catch (error) {
    if (error instanceof SignatureFailure) {
      result.status = error.status;
      result.error = error.message;
    } else {
      result.status = "unreadable";
      result.error = UNREADABLE;
    }
  }
  return result;
}

/** Checks every signature in the PDF. Never throws: each signature carries its own error. */
export async function checkPdfSignatures(bytes: Uint8Array): Promise<SignatureReport> {
  if (bytes.length > MAX_PDF_BYTES) return { signatures: [], error: "The file is larger than 200 MB." };
  if (!isPdf(bytes)) return { signatures: [], error: "This file is not a PDF." };
  const fields = findSignatureFields(bytes);
  const signatures: PdfSignature[] = [];
  for (const [i, field] of fields.entries()) signatures.push(await checkSignature(bytes, field, i + 1));
  return { signatures, error: null };
}
