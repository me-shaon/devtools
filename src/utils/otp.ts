/**
 * One-time passwords: HOTP (RFC 4226) and TOTP (RFC 6238), and otpauth:// URIs.
 * HMAC runs through Web Crypto, so nothing leaves the device.
 */

import { base32ToBytes, bytesToBase32 } from "@/utils/base32";

export type OtpAlgorithm = "SHA1" | "SHA256" | "SHA512";
export type OtpDigits = 6 | 7 | 8;

export interface OtpParams {
  secret: Uint8Array;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  /** Step length in seconds (TOTP only). */
  period: number;
}

export interface OtpAuthUri {
  type: "totp" | "hotp";
  /** The account name, without the issuer prefix. */
  label: string;
  issuer: string;
  /** Base32, upper case, without spaces or padding. */
  secret: string;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period: number;
  counter: number;
}

export const OTP_ALGORITHMS: readonly OtpAlgorithm[] = ["SHA1", "SHA256", "SHA512"];
export const OTP_DIGITS: readonly OtpDigits[] = [6, 7, 8];

const HASH_NAMES: Record<OtpAlgorithm, string> = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" };
const MAX_COUNTER = (1n << 64n) - 1n;

function checkDigits(digits: number): asserts digits is OtpDigits {
  if (!OTP_DIGITS.includes(digits as OtpDigits)) throw new Error("Digits must be 6 to 8.");
}

function checkPeriod(period: number) {
  if (!Number.isInteger(period) || period < 1 || period > 3600) throw new Error("The period must be 1 to 3600 seconds.");
}

/** Decode a Base32 secret. Spaces, case, and padding do not matter. */
export function decodeSecret(secret: string): Uint8Array {
  if (!secret.replace(/[\s=]+/g, "")) throw new Error("Enter a Base32 secret.");
  return base32ToBytes(secret);
}

/** The HOTP code for one counter value (RFC 4226). */
export async function hotp(params: Omit<OtpParams, "period">, counter: bigint | number): Promise<string> {
  const { secret, algorithm, digits } = params;
  checkDigits(digits);
  if (!HASH_NAMES[algorithm]) throw new Error("The algorithm must be SHA1, SHA256, or SHA512.");
  if (secret.length === 0) throw new Error("Enter a Base32 secret.");
  if (typeof counter === "number" && !Number.isSafeInteger(counter)) throw new Error("The counter must be a whole number.");
  const value = BigInt(counter);
  if (value < 0n || value > MAX_COUNTER) throw new Error("The counter must be 0 or more and fit in 8 bytes.");

  // The counter is an 8-byte big-endian value.
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, value);
  const key = await crypto.subtle.importKey("raw", secret as BufferSource, { name: "HMAC", hash: HASH_NAMES[algorithm] }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));

  // Dynamic truncation, RFC 4226 section 5.3.
  const offset = mac[mac.length - 1] & 0x0f;
  const binary =
    ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** The TOTP code at a time, with its step counter and the seconds left in the step (RFC 6238). */
export async function totp(
  params: OtpParams,
  unixMs: number,
): Promise<{ code: string; counter: number; remainingSeconds: number }> {
  checkPeriod(params.period);
  const seconds = Math.floor(unixMs / 1000);
  const counter = Math.floor(seconds / params.period);
  const code = await hotp(params, counter);
  return { code, counter, remainingSeconds: params.period - (seconds % params.period) };
}

/**
 * Checks a TOTP code against the steps around a time.
 * @returns the drift in steps (0 is the current step, -1 the previous one), or null for no match
 */
export async function verifyOtp(params: OtpParams, code: string, unixMs: number, window = 1): Promise<number | null> {
  const candidate = code.replace(/\s+/g, "");
  if (!/^\d+$/.test(candidate) || candidate.length !== params.digits) return null;
  checkPeriod(params.period);
  const counter = Math.floor(Math.floor(unixMs / 1000) / params.period);
  // Check the nearest steps first: 0, -1, +1, -2, +2, ...
  const drifts = [0];
  for (let step = 1; step <= window; step++) drifts.push(-step, step);
  for (const drift of drifts) {
    if (counter + drift < 0) continue;
    if ((await hotp(params, counter + drift)) === candidate) return drift;
  }
  return null;
}

const parseIntParam = (value: string | null, fallback: number, message: string) => {
  if (value === null || value === "") return fallback;
  if (!/^\d+$/.test(value)) throw new Error(message);
  return Number(value);
};

const decodePart = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new Error("The URI label has invalid percent-encoding.");
  }
};

/**
 * Reads an otpauth:// URI (the Key URI format that authenticator apps use).
 * @throws Error with a clear message for a URI that is not a valid TOTP or HOTP key
 */
export function parseOtpAuthUri(uri: string): OtpAuthUri {
  const match = /^otpauth:\/\/([^/?#]*)\/?([^?#]*)(?:\?([^#]*))?/i.exec(uri.trim());
  if (!match) throw new Error("The URI must start with otpauth://.");
  const type = match[1].toLowerCase();
  if (type !== "totp" && type !== "hotp") throw new Error("The URI type must be totp or hotp.");
  const params = new URLSearchParams(match[3] ?? "");

  const rawSecret = params.get("secret")?.replace(/[\s=]+/g, "").toUpperCase();
  if (!rawSecret) throw new Error("The URI has no secret.");
  base32ToBytes(rawSecret);

  const algorithm = (params.get("algorithm") || "SHA1").toUpperCase().replace("-", "") as OtpAlgorithm;
  if (!OTP_ALGORITHMS.includes(algorithm)) throw new Error("The algorithm must be SHA1, SHA256, or SHA512.");
  const digits = parseIntParam(params.get("digits"), 6, "Digits must be 6 to 8.");
  checkDigits(digits);
  const period = parseIntParam(params.get("period"), 30, "The period must be 1 to 3600 seconds.");
  checkPeriod(period);
  const counter = parseIntParam(params.get("counter"), 0, "The counter must be a whole number.");
  if (!Number.isSafeInteger(counter)) throw new Error("The counter must be a whole number.");

  // The label is "Issuer:account" or "account". The issuer parameter wins over the prefix.
  const path = match[2];
  const colon = path.search(/:|%3A/i);
  const prefix = colon >= 0 ? decodePart(path.slice(0, colon)).trim() : "";
  const label = decodePart(colon >= 0 ? path.slice(path[colon] === ":" ? colon + 1 : colon + 3) : path).trim();
  const issuer = params.get("issuer")?.trim() || prefix;

  return { type, label, issuer, secret: rawSecret, algorithm, digits, period, counter };
}

/** Builds an otpauth:// URI. Default values are written too, because some apps ignore defaults. */
export function buildOtpAuthUri(fields: OtpAuthUri): string {
  const label = fields.issuer
    ? `${encodeURIComponent(fields.issuer)}:${encodeURIComponent(fields.label)}`
    : encodeURIComponent(fields.label);
  const query = [
    ["secret", fields.secret.replace(/[\s=]+/g, "").toUpperCase()],
    ...(fields.issuer ? [["issuer", fields.issuer]] : []),
    ["algorithm", fields.algorithm],
    ["digits", String(fields.digits)],
    fields.type === "totp" ? ["period", String(fields.period)] : ["counter", String(fields.counter)],
  ]
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `otpauth://${fields.type}/${label}?${query}`;
}

/** A random Base32 secret. 20 bytes (160 bits) is the RFC 4226 recommendation. */
export function randomSecret(bytes = 20): string {
  return bytesToBase32(crypto.getRandomValues(new Uint8Array(bytes)), { padding: false });
}
