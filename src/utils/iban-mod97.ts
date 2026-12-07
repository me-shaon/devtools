/**
 * The ISO 13616 shape and mod-97 check for IBANs. The clipboard detector imports this
 * file, so it stays small and holds no country table.
 */

/** Strips spaces, case, and a leading "IBAN" label. */
export const compactIban = (input: string) =>
  input
    .replace(/\s+/g, "")
    .toUpperCase()
    .replace(/^IBAN:?/, "");

/** The remainder of a decimal digit string divided by 97. Reads 7 digits at a time, so no BigInt is needed. */
export function ibanMod97(digits: string): number {
  let rest = 0;
  for (let i = 0; i < digits.length; i += 7)
    rest = Number(String(rest) + digits.slice(i, i + 7)) % 97;
  return rest;
}

/** True when the check digits match: move the first 4 characters to the end, turn letters into 10 to 35, and get 1 mod 97. */
export function ibanChecksumOk(iban: string): boolean {
  const moved = iban.slice(4) + iban.slice(0, 4);
  const digits = moved.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return /^\d+$/.test(digits) && ibanMod97(digits) === 1;
}

/** A single pasted IBAN: two letters, two digits, 11 to 30 more characters, and a passing mod-97 check. */
export function looksLikeIban(text: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9 ]{11,40}$/i.test(text)) return false;
  const iban = compactIban(text);
  return iban.length >= 15 && iban.length <= 34 && ibanChecksumOk(iban);
}
