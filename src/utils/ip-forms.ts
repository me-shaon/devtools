/**
 * IPv4 forms that inet_aton accepts: integer, hex, octal, and short forms. Only the IP / CIDR
 * Calculator imports this file, so it stays out of the main chunk.
 */
import { failed, type Failure, type Parsed } from "@/utils/ip-cidr";

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = (error: string): Failure => ({ ok: false, error });
const ordinal = (n: number) => ["first", "second", "third", "fourth"][n] ?? `${n + 1}th`;

export type LooseIPv4Form = "integer" | "hex" | "octal" | "short" | "mixed";

export interface LooseIPv4 {
  value: bigint;
  form: LooseIPv4Form;
}

type PartBase = "decimal" | "hex" | "octal";

/**
 * Reads an IPv4 address with inet_aton rules: 1 to 4 parts, each part decimal, 0x hex, or 0 octal.
 * The last part fills the bytes that remain, so 192.168.257 and 3232235777 are both 192.168.1.1.
 */
export function parseIPv4Loose(raw: string): Parsed<LooseIPv4> {
  const text = raw.trim();
  if (!text) return fail("Enter an IPv4 address.");
  const parts = text.split(".");
  if (parts.length > 4) return fail(`An IPv4 address has at most 4 parts. "${text}" has ${parts.length}.`);
  const bases: PartBase[] = [];
  const numbers: bigint[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    let base: PartBase;
    if (/^0x[0-9a-f]+$/i.test(part)) base = "hex";
    else if (/^0[0-7]+$/.test(part)) base = "octal";
    else if (/^(0|[1-9]\d*)$/.test(part)) base = "decimal";
    else return fail(`The ${ordinal(i)} part ("${part}") is not a decimal, 0x hex, or 0 octal number.`);
    bases.push(base);
    numbers.push(base === "octal" ? BigInt(`0o${part.slice(1)}`) : BigInt(part));
  }
  let value = 0n;
  for (let i = 0; i < numbers.length; i++) {
    const last = i === numbers.length - 1;
    const bytes = last ? 5 - numbers.length : 1;
    if (numbers[i] >= 1n << BigInt(bytes * 8)) {
      return fail(`The ${ordinal(i)} part ("${parts[i]}") is too large. It must fit in ${bytes === 1 ? "1 byte" : `${bytes} bytes`}.`);
    }
    value = (value << BigInt(bytes * 8)) | numbers[i];
  }
  let form: LooseIPv4Form;
  if (parts.length === 1) form = bases[0] === "decimal" ? "integer" : bases[0];
  else if (parts.length < 4) form = bases.every((base) => base === "decimal") ? "short" : "mixed";
  else if (!bases.includes("hex")) form = "octal";
  else form = bases.includes("octal") ? "mixed" : "hex";
  return ok({ value, form });
}

/**
 * The loose form to use for the main input, or null. It skips CIDR and netmask input. A short form
 * counts only when its last part is above 255 or the input is one hex number, so the user can type
 * 192.168.1 on the way to 192.168.1.1 and still see the normal message.
 */
export function readLooseIPv4(raw: string): LooseIPv4 | null {
  const text = raw.trim();
  if (!text || /[/\s]/.test(text)) return null;
  const result = parseIPv4Loose(text);
  if (failed(result)) return null;
  const parts = text.split(".");
  if (parts.length === 4 || result.value.form === "hex") return result.value;
  const lastPart = result.value.value & ((1n << BigInt(8 * (5 - parts.length))) - 1n);
  return lastPart > 255n ? result.value : null;
}

/** Dotted octal, such as 0300.0250.01.01. Zero stays 0. */
export const toOctalDotted = (value: bigint) =>
  [24n, 16n, 8n, 0n].map((shift) => {
    const octet = (value >> shift) & 255n;
    return octet === 0n ? "0" : `0${octet.toString(8)}`;
  }).join(".");
