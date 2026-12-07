import { compactIban, ibanChecksumOk } from "./iban-mod97";
export const CRC_PRESETS = {
  "CRC-8/SMBUS": {
    width: 8,
    polynomial: 0x07,
    init: 0,
    xor: 0,
    reflected: false,
  },
  "CRC-16/ARC": {
    width: 16,
    polynomial: 0x8005,
    init: 0,
    xor: 0,
    reflected: true,
  },
  "CRC-16/MODBUS": {
    width: 16,
    polynomial: 0x8005,
    init: 0xffff,
    xor: 0,
    reflected: true,
  },
  "CRC-16/CCITT-FALSE": {
    width: 16,
    polynomial: 0x1021,
    init: 0xffff,
    xor: 0,
    reflected: false,
  },
  "CRC-32/ISO-HDLC": {
    width: 32,
    polynomial: 0x04c11db7,
    init: 0xffffffff,
    xor: 0xffffffff,
    reflected: true,
  },
  "CRC-32C": {
    width: 32,
    polynomial: 0x1edc6f41,
    init: 0xffffffff,
    xor: 0xffffffff,
    reflected: true,
  },
} as const;
export type CrcPreset = keyof typeof CRC_PRESETS;
export function decodeHex(input: string): Uint8Array {
  const text = input.replace(/\s/g, "");
  if (!/^(?:[a-f0-9]{2})*$/i.test(text))
    throw new Error(
      "Enter complete hex byte pairs, separated by optional spaces.",
    );
  return Uint8Array.from(text.match(/../g) ?? [], (x) => parseInt(x, 16));
}
const tables = new Map<CrcPreset, Uint32Array>();
// One 256-entry table per preset turns the 8 bit steps for each byte into one lookup.
function crcTable(preset: CrcPreset): Uint32Array {
  const cached = tables.get(preset);
  if (cached) return cached;
  const { width, polynomial, reflected } = CRC_PRESETS[preset];
  const top = 2 ** (width - 1);
  const mask = 2 ** width - 1;
  let poly: number = polynomial;
  if (reflected) {
    poly = 0;
    for (let i = 0; i < width; i++)
      poly = (poly * 2 + ((polynomial >>> i) & 1)) >>> 0;
  }
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = reflected ? n : n * 2 ** (width - 8);
    for (let bit = 0; bit < 8; bit++)
      value = reflected
        ? (value >>> 1) ^ (value & 1 ? poly : 0)
        : value >= top
          ? (((value - top) * 2) ^ poly) >>> 0
          : value * 2;
    table[n] = (value >>> 0) & mask;
  }
  tables.set(preset, table);
  return table;
}
export function crc(bytes: Uint8Array, preset: CrcPreset): string {
  const { width, init, xor, reflected } = CRC_PRESETS[preset];
  const table = crcTable(preset);
  const shift = width - 8;
  const mask = width === 32 ? 0xffffffff : (1 << width) - 1;
  let value: number = init;
  for (let i = 0; i < bytes.length; i++)
    value = reflected
      ? table[(value ^ bytes[i]) & 0xff] ^ (value >>> 8)
      : (table[((value >>> shift) ^ bytes[i]) & 0xff] ^ (value << 8)) & mask;
  return ((value ^ xor) >>> 0)
    .toString(16)
    .padStart(width / 4, "0")
    .toUpperCase();
}
export function luhnCheckDigit(input: string): string {
  if (!/^\d+$/.test(input))
    throw new Error("Enter digits only, without spaces or punctuation.");
  let sum = 0;
  for (let i = input.length - 1, double = true; i >= 0; i--, double = !double) {
    let digit = Number(input[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return String((10 - (sum % 10)) % 10);
}
export function luhnValid(input: string): boolean {
  if (!/^\d{2,}$/.test(input))
    throw new Error("Enter at least two digits, including the check digit.");
  return luhnCheckDigit(input.slice(0, -1)) === input.slice(-1);
}
export { ibanMod97 } from "./iban-mod97";

/** IBAN length and country name per country code, from the SWIFT IBAN Registry. */
export const IBAN_COUNTRIES: Record<string, readonly [number, string]> = {
  AD: [24, "Andorra"],
  AE: [23, "United Arab Emirates"],
  AL: [28, "Albania"],
  AT: [20, "Austria"],
  AZ: [28, "Azerbaijan"],
  BA: [20, "Bosnia and Herzegovina"],
  BE: [16, "Belgium"],
  BG: [22, "Bulgaria"],
  BH: [22, "Bahrain"],
  BI: [27, "Burundi"],
  BR: [29, "Brazil"],
  BY: [28, "Belarus"],
  CH: [21, "Switzerland"],
  CR: [22, "Costa Rica"],
  CY: [28, "Cyprus"],
  CZ: [24, "Czechia"],
  DE: [22, "Germany"],
  DJ: [27, "Djibouti"],
  DK: [18, "Denmark"],
  DO: [28, "Dominican Republic"],
  EE: [20, "Estonia"],
  EG: [29, "Egypt"],
  ES: [24, "Spain"],
  FI: [18, "Finland"],
  FK: [18, "Falkland Islands"],
  FO: [18, "Faroe Islands"],
  FR: [27, "France"],
  GB: [22, "United Kingdom"],
  GE: [22, "Georgia"],
  GI: [23, "Gibraltar"],
  GL: [18, "Greenland"],
  GR: [27, "Greece"],
  GT: [28, "Guatemala"],
  HN: [28, "Honduras"],
  HR: [21, "Croatia"],
  HU: [28, "Hungary"],
  IE: [22, "Ireland"],
  IL: [23, "Israel"],
  IQ: [23, "Iraq"],
  IS: [26, "Iceland"],
  IT: [27, "Italy"],
  JO: [30, "Jordan"],
  KW: [30, "Kuwait"],
  KZ: [20, "Kazakhstan"],
  LB: [28, "Lebanon"],
  LC: [32, "Saint Lucia"],
  LI: [21, "Liechtenstein"],
  LT: [20, "Lithuania"],
  LU: [20, "Luxembourg"],
  LV: [21, "Latvia"],
  LY: [25, "Libya"],
  MC: [27, "Monaco"],
  MD: [24, "Moldova"],
  ME: [22, "Montenegro"],
  MK: [19, "North Macedonia"],
  MN: [20, "Mongolia"],
  MR: [27, "Mauritania"],
  MT: [31, "Malta"],
  MU: [30, "Mauritius"],
  NI: [28, "Nicaragua"],
  NL: [18, "Netherlands"],
  NO: [15, "Norway"],
  OM: [23, "Oman"],
  PK: [24, "Pakistan"],
  PL: [28, "Poland"],
  PS: [29, "Palestine"],
  PT: [25, "Portugal"],
  QA: [29, "Qatar"],
  RO: [24, "Romania"],
  RS: [22, "Serbia"],
  RU: [33, "Russia"],
  SA: [24, "Saudi Arabia"],
  SC: [31, "Seychelles"],
  SD: [18, "Sudan"],
  SE: [24, "Sweden"],
  SI: [19, "Slovenia"],
  SK: [24, "Slovakia"],
  SM: [27, "San Marino"],
  SO: [23, "Somalia"],
  ST: [25, "Sao Tome and Principe"],
  SV: [28, "El Salvador"],
  TL: [23, "Timor-Leste"],
  TN: [24, "Tunisia"],
  TR: [26, "Türkiye"],
  UA: [29, "Ukraine"],
  VA: [22, "Vatican City"],
  VG: [24, "British Virgin Islands"],
  XK: [20, "Kosovo"],
  YE: [30, "Yemen"],
};

export interface IbanResult {
  valid: boolean;
  /** The compact form, without spaces. */
  electronic: string;
  /** Groups of 4 characters, separated by spaces. */
  printed: string;
  country: string;
  countryName?: string;
  checkDigits: string;
  bban: string;
  errors: string[];
}

/** Checks an IBAN's characters, country, length, and mod-97 check digits. Ignores spaces, case, and a leading "IBAN". */
export function validateIban(input: string): IbanResult {
  const electronic = compactIban(input);
  const country = electronic.slice(0, 2);
  const entry = /^[A-Z]{2}$/.test(country) ? IBAN_COUNTRIES[country] : undefined;
  const result: IbanResult = {
    valid: false,
    electronic,
    printed: electronic.replace(/(.{4})(?=.)/g, "$1 "),
    country,
    countryName: entry?.[1],
    checkDigits: electronic.slice(2, 4),
    bban: electronic.slice(4),
    errors: [],
  };
  if (!/^[A-Z0-9]*$/.test(electronic)) {
    result.errors.push("Only letters and digits are allowed.");
    return result;
  }
  if (!/^[A-Z]{2}\d{2}/.test(electronic)) {
    result.errors.push(
      "An IBAN starts with a two-letter country code and two check digits.",
    );
    return result;
  }
  if (!entry) result.errors.push(`Unknown country code ${country}.`);
  else if (electronic.length !== entry[0])
    result.errors.push(
      `${country} IBANs have ${entry[0]} characters. This one has ${electronic.length}.`,
    );
  if (!ibanChecksumOk(electronic))
    result.errors.push("The check digits do not match.");
  result.valid = result.errors.length === 0;
  return result;
}
