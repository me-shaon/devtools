/**
 * Latitude and longitude parsing and formatting: decimal degrees, DMS, DDM and geohash.
 * Zero dependencies.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

const GEOHASH_ALPHABET = "0123456789bcdefghjkmnpqrstuvwxyz";
const GEOHASH_SHAPE = /^[0-9a-z]+$/i;

function checkRange({ lat, lon }: LatLon): LatLon {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error("Latitude must be between -90 and 90.");
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw new Error("Longitude must be between -180 and 180.");
  return { lat, lon };
}

export function encodeGeohash(p: LatLon, precision = 9): string {
  const { lat, lon } = checkRange(p);
  const latRange = [-90, 90];
  const lonRange = [-180, 180];
  let hash = "";
  let bits = 0;
  let bitCount = 0;
  let evenBit = true;
  while (hash.length < precision) {
    const range = evenBit ? lonRange : latRange;
    const value = evenBit ? lon : lat;
    const mid = (range[0] + range[1]) / 2;
    bits <<= 1;
    if (value >= mid) {
      bits |= 1;
      range[0] = mid;
    } else {
      range[1] = mid;
    }
    evenBit = !evenBit;
    if (++bitCount === 5) {
      hash += GEOHASH_ALPHABET[bits];
      bits = 0;
      bitCount = 0;
    }
  }
  return hash;
}

/** Decodes a geohash to the center of its cell. The errors are half the cell size in degrees. */
export function decodeGeohash(hash: string): LatLon & { latErr: number; lonErr: number } {
  const text = hash.trim().toLowerCase();
  if (!text) throw new Error("Enter a geohash.");
  const latRange = [-90, 90];
  const lonRange = [-180, 180];
  let evenBit = true;
  for (const char of text) {
    const index = GEOHASH_ALPHABET.indexOf(char);
    if (index < 0) throw new Error("A geohash uses the digits and the letters b to z without a, i, l and o.");
    for (let bit = 4; bit >= 0; bit--) {
      const range = evenBit ? lonRange : latRange;
      const mid = (range[0] + range[1]) / 2;
      if ((index >> bit) & 1) range[0] = mid;
      else range[1] = mid;
      evenBit = !evenBit;
    }
  }
  return {
    lat: (latRange[0] + latRange[1]) / 2,
    lon: (lonRange[0] + lonRange[1]) / 2,
    latErr: (latRange[1] - latRange[0]) / 2,
    lonErr: (lonRange[1] - lonRange[0]) / 2,
  };
}

type Token = { kind: "number"; value: number; negative: boolean } | { kind: "hemisphere"; value: "N" | "S" | "E" | "W" };

interface Part {
  numbers: { value: number; negative: boolean }[];
  hemisphere?: "N" | "S" | "E" | "W";
}

const READ_ERROR = "Enter a latitude and a longitude, for example 51.5007, -0.1246, or a geohash.";

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /([NSEW])|([-+−]?)(\d+(?:\.\d+)?|\.\d+)|(\S)/gi;
  for (const match of text.replace(/[°º˚'′’"″”,;]/g, " ").matchAll(pattern)) {
    if (match[1]) tokens.push({ kind: "hemisphere", value: match[1].toUpperCase() as "N" | "S" | "E" | "W" });
    else if (match[3]) tokens.push({ kind: "number", value: Number(match[3]), negative: match[2] === "-" || match[2] === "−" });
    else throw new Error(READ_ERROR);
  }
  return tokens;
}

/** Splits the tokens into two parts: a latitude and a longitude. */
function splitParts(text: string, tokens: Token[]): Part[] {
  const hemispheres = tokens.filter((t) => t.kind === "hemisphere").length;
  if (hemispheres > 0) {
    if (hemispheres !== 2) throw new Error(READ_ERROR);
    const prefix = tokens[0].kind === "hemisphere";
    const parts: Part[] = [];
    let current: Part = { numbers: [] };
    for (const token of tokens) {
      if (token.kind === "number") {
        current.numbers.push(token);
        continue;
      }
      if (prefix) {
        if (current.numbers.length || current.hemisphere) parts.push(current);
        current = { numbers: [], hemisphere: token.value };
      } else {
        current.hemisphere = token.value;
        parts.push(current);
        current = { numbers: [] };
      }
    }
    if (prefix) parts.push(current);
    else if (current.numbers.length) throw new Error(READ_ERROR);
    return parts;
  }

  const numbers = tokens.map((t) => t as Extract<Token, { kind: "number" }>);
  const halves = text.split(/[,;]/);
  if (halves.length === 2) {
    const firstCount = tokenize(halves[0]).length;
    return [{ numbers: numbers.slice(0, firstCount) }, { numbers: numbers.slice(firstCount) }];
  }
  if (numbers.length % 2 !== 0) throw new Error(READ_ERROR);
  const half = numbers.length / 2;
  return [{ numbers: numbers.slice(0, half) }, { numbers: numbers.slice(half) }];
}

function partToDegrees(part: Part): number {
  const { numbers } = part;
  if (numbers.length < 1 || numbers.length > 3) throw new Error(READ_ERROR);
  if (numbers.slice(1).some((n) => n.negative)) throw new Error(READ_ERROR);
  const [degrees, minutes = { value: 0 }, seconds = { value: 0 }] = numbers;
  if (numbers.length > 1 && !Number.isInteger(degrees.value)) throw new Error(READ_ERROR);
  if (numbers.length > 2 && !Number.isInteger(minutes.value)) throw new Error(READ_ERROR);
  if (minutes.value >= 60) throw new Error("Minutes must be less than 60.");
  if (seconds.value >= 60) throw new Error("Seconds must be less than 60.");
  const magnitude = degrees.value + minutes.value / 60 + seconds.value / 3600;
  let negative = degrees.negative;
  if (part.hemisphere) {
    if (negative) throw new Error(READ_ERROR);
    negative = part.hemisphere === "S" || part.hemisphere === "W";
  }
  return negative ? -magnitude : magnitude;
}

/**
 * Reads decimal degrees ("51.5007, -0.1246"), DMS ("51°30'02.5\"N 0°07'28.6\"W"),
 * DDM ("N 51 30.042 W 0 7.476") or a geohash ("gcpuvpk44"). Throws on input it cannot read
 * and on out-of-range values.
 */
export function parseCoordinates(input: string): LatLon {
  const text = input.trim();
  if (!text) throw new Error(READ_ERROR);
  if (GEOHASH_SHAPE.test(text) && /[a-z]/i.test(text)) {
    const { lat, lon } = decodeGeohash(text);
    return { lat, lon };
  }

  const parts = splitParts(text, tokenize(text));
  if (parts.length !== 2) throw new Error(READ_ERROR);
  let [first, second] = parts;
  const isLon = (part: Part) => part.hemisphere === "E" || part.hemisphere === "W";
  const isLat = (part: Part) => part.hemisphere === "N" || part.hemisphere === "S";
  if (first.hemisphere && second.hemisphere) {
    if (isLon(first) && isLat(second)) [first, second] = [second, first];
    else if (!(isLat(first) && isLon(second))) throw new Error(READ_ERROR);
  }
  return checkRange({ lat: partToDegrees(first), lon: partToDegrees(second) });
}

export function formatDecimal(p: LatLon, digits = 6): string {
  const format = (value: number) => String(Number(value.toFixed(digits)) || 0);
  return `${format(p.lat)}, ${format(p.lon)}`;
}

const pad2 = (value: number) => String(value).padStart(2, "0");

function dms(value: number, positive: string, negative: string): string {
  // Round once in tenths of a second so 59.96" carries into the next minute.
  const tenths = Math.round(Math.abs(value) * 36000);
  const degrees = Math.floor(tenths / 36000);
  const minutes = Math.floor((tenths % 36000) / 600);
  const seconds = (tenths % 600) / 10;
  const hemisphere = value < 0 && tenths > 0 ? negative : positive;
  return `${degrees}°${pad2(minutes)}'${seconds.toFixed(1).padStart(4, "0")}"${hemisphere}`;
}

function ddm(value: number, positive: string, negative: string): string {
  const thousandths = Math.round(Math.abs(value) * 60000);
  const degrees = Math.floor(thousandths / 60000);
  const minutes = (thousandths % 60000) / 1000;
  const hemisphere = value < 0 && thousandths > 0 ? negative : positive;
  return `${degrees}°${minutes.toFixed(3).padStart(6, "0")}'${hemisphere}`;
}

/** Formats as 51°30'02.5"N 0°07'28.6"W. */
export function formatDms(p: LatLon): string {
  return `${dms(p.lat, "N", "S")} ${dms(p.lon, "E", "W")}`;
}

/** Formats as 51°30.042'N 0°07.476'W. */
export function formatDdm(p: LatLon): string {
  return `${ddm(p.lat, "N", "S")} ${ddm(p.lon, "E", "W")}`;
}
