/**
 * Epoch formats from other platforms: Windows FILETIME, WebKit, Apple Cocoa,
 * MongoDB ObjectId, and Snowflake IDs. Every 64-bit value goes through BigInt.
 */

export type EpochFormat = "filetime" | "webkit" | "cocoa" | "objectid" | "snowflake-twitter" | "snowflake-discord";

export const EPOCH_FORMATS: { id: EpochFormat; label: string; hint: string }[] = [
  { id: "filetime", label: "FILETIME / LDAP", hint: "100 ns ticks since 1601-01-01 UTC" },
  { id: "webkit", label: "WebKit / Chrome", hint: "Microseconds since 1601-01-01 UTC" },
  { id: "cocoa", label: "Apple Cocoa / Core Data", hint: "Seconds since 2001-01-01 UTC" },
  { id: "objectid", label: "MongoDB ObjectId", hint: "First 4 bytes are seconds since 1970" },
  { id: "snowflake-twitter", label: "Twitter/X Snowflake", hint: "ID >> 22 is ms since 2010-11-04" },
  { id: "snowflake-discord", label: "Discord Snowflake", hint: "ID >> 22 is ms since 2015-01-01" },
];

/** Milliseconds from 1601-01-01 to 1970-01-01. */
const MS_1601_TO_1970 = 11_644_473_600_000n;
const COCOA_EPOCH_MS = 978_307_200_000;
const SNOWFLAKE_EPOCH_MS: Record<"snowflake-twitter" | "snowflake-discord", bigint> = {
  "snowflake-twitter": 1_288_834_974_657n,
  "snowflake-discord": 1_420_070_400_000n,
};
const MAX_DATE_MS = 8_640_000_000_000_000n;
const UINT64_MAX = (1n << 64n) - 1n;
const UINT32_MAX = 0xffff_ffff;
/** A Snowflake keeps its time in 41 bits above 22 bits of worker and sequence. */
const SNOWFLAKE_TIME_MAX = (1n << 41n) - 1n;

const UNSIGNED = /^\d+$/;
const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const OBJECT_ID = /^(?:ObjectId\(\s*["']?)?([0-9a-f]{24})(?:["']?\s*\))?$/i;

function label(format: EpochFormat): string {
  return EPOCH_FORMATS.find((item) => item.id === format)?.label ?? format;
}

function outOfRange(format: EpochFormat): Error {
  return new RangeError(`This time is out of range for ${label(format)}.`);
}

function unsigned(value: string, format: EpochFormat, what: string): bigint {
  if (!UNSIGNED.test(value)) throw new Error(`Enter a ${label(format)} value as ${what}.`);
  const number = BigInt(value);
  if (number > UINT64_MAX) throw outOfRange(format);
  return number;
}

function checkedMs(ms: bigint, format: EpochFormat): number {
  if (ms > MAX_DATE_MS || ms < -MAX_DATE_MS) throw outOfRange(format);
  return Number(ms);
}

/** Reads a value in `format` and returns Unix milliseconds. Throws an Error with a clear message. */
export function toUnixMs(value: string, format: EpochFormat): number {
  const text = value.trim();
  switch (format) {
    case "filetime": {
      const ticks = unsigned(text, format, "a whole number of 100 ns ticks");
      return checkedMs(ticks / 10_000n - MS_1601_TO_1970, format);
    }
    case "webkit": {
      const micros = unsigned(text, format, "a whole number of microseconds");
      return checkedMs(micros / 1000n - MS_1601_TO_1970, format);
    }
    case "cocoa": {
      if (!DECIMAL.test(text)) throw new Error(`Enter a ${label(format)} value as seconds, such as 694224000.5.`);
      const ms = Math.round(Number(text) * 1000) + COCOA_EPOCH_MS;
      return checkedMs(BigInt(ms), format);
    }
    case "objectid": {
      const match = OBJECT_ID.exec(text);
      if (!match) throw new Error("Enter a MongoDB ObjectId as 24 hex digits.");
      return Number.parseInt(match[1].slice(0, 8), 16) * 1000;
    }
    case "snowflake-twitter":
    case "snowflake-discord": {
      const id = unsigned(text, format, "a whole number");
      return checkedMs((id >> 22n) + SNOWFLAKE_EPOCH_MS[format], format);
    }
  }
}

/** Formats a millisecond count as decimal seconds without a trailing zero, such as 1.25 or -3. */
function msToSeconds(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const abs = Math.abs(ms);
  const fraction = String(abs % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${sign}${Math.floor(abs / 1000)}${fraction ? `.${fraction}` : ""}`;
}

/**
 * Writes Unix milliseconds in `format`. An ObjectId gets 8 hex digits of time and 16 zero digits.
 * A Snowflake gets zero worker and sequence bits. Throws a RangeError when the format cannot hold the time.
 */
export function fromUnixMs(ms: number, format: EpochFormat): string {
  const whole = BigInt(Math.round(ms));
  switch (format) {
    case "filetime": {
      const ticks = (whole + MS_1601_TO_1970) * 10_000n;
      if (ticks < 0n || ticks > UINT64_MAX) throw outOfRange(format);
      return ticks.toString();
    }
    case "webkit": {
      const micros = (whole + MS_1601_TO_1970) * 1000n;
      if (micros < 0n || micros > UINT64_MAX) throw outOfRange(format);
      return micros.toString();
    }
    case "cocoa":
      return msToSeconds(Math.round(ms) - COCOA_EPOCH_MS);
    case "objectid": {
      const seconds = Math.floor(ms / 1000);
      if (seconds < 0 || seconds > UINT32_MAX) throw outOfRange(format);
      return `${seconds.toString(16).padStart(8, "0")}${"0".repeat(16)}`;
    }
    case "snowflake-twitter":
    case "snowflake-discord": {
      const time = whole - SNOWFLAKE_EPOCH_MS[format];
      if (time < 0n || time > SNOWFLAKE_TIME_MAX) throw outOfRange(format);
      return (time << 22n).toString();
    }
  }
}

/** Guesses a format from the shape of the value: 24 hex digits are an ObjectId, 18 digits are FILETIME. */
export function detectEpochFormat(value: string): EpochFormat | null {
  const text = value.trim();
  if (OBJECT_ID.test(text)) return "objectid";
  if (/^\d{18}$/.test(text)) return "filetime";
  return null;
}
