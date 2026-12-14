/**
 * Reads Protocol Buffers wire data without a schema. Every field shows its number, wire type,
 * offset and each possible reading of its value. Pure functions with no dependencies.
 * Wire format: https://protobuf.dev/programming-guides/encoding/
 */

export type ProtoValue =
  /** `int` is set only when the value reads as a negative int64. `bool` only for 0 and 1. */
  | { kind: "varint"; uint: string; sint: string; int?: string; bool?: boolean }
  | { kind: "fixed64"; uint: string; int: string; double: number }
  | { kind: "fixed32"; uint: number; int: number; float: number }
  /** `text` is set when the bytes are also printable UTF-8 text. */
  | { kind: "message"; fields: ProtoField[]; text?: string }
  | { kind: "string"; text: string }
  | { kind: "packed"; values: string[] }
  | { kind: "bytes"; hex: string }
  | { kind: "group"; fields: ProtoField[] };

export interface ProtoField {
  field: number;
  wireType: number;
  /** Offset of the tag in the input. */
  offset: number;
  /** Length of the whole field: tag, length prefix and data. */
  length: number;
  value: ProtoValue;
  /** The payload of a length-delimited field. A view into the input, not a copy. */
  data?: Uint8Array;
}

export type ProtoReading = "uint" | "sint" | "int" | "bool" | "double" | "float" | "message" | "string" | "packed" | "bytes" | "group";

/** A decode error. `offset` is the byte where the reading failed. */
export class ProtoDecodeError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
    this.name = "ProtoDecodeError";
  }
}

/** Nesting deeper than this is not read as a message. Groups deeper than this are an error. */
export const MAX_DEPTH = 64;
/** Total field reads, including tries of nested messages that fail. Keeps hostile input fast. */
export const MAX_FIELDS = 500_000;

export const WIRE_TYPE_NAMES: Record<number, string> = { 0: "varint", 1: "fixed64", 2: "len", 3: "group", 5: "fixed32" };

const TWO_64 = 1n << 64n;
const TWO_63 = 1n << 63n;

class Budget {
  left = MAX_FIELDS;
}

/** Thrown inside a try of a nested message, so the caller falls back to text or bytes. */
class NotAMessage extends ProtoDecodeError {}

function readVarint(bytes: Uint8Array, pos: number, end: number, fail: (message: string, offset: number) => never): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  for (let i = 0; i < 10; i++) {
    if (pos >= end) fail(`The varint at byte ${pos} is cut off.`, pos);
    const byte = bytes[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) {
      if (result >= TWO_64) fail(`The varint before byte ${pos} is larger than 64 bits.`, pos - 1);
      return [result, pos];
    }
    shift += 7n;
  }
  return fail(`The varint before byte ${pos} is longer than 10 bytes.`, pos - 1);
}

/** Fast path for tags and lengths, which fit in 32 bits. */
function readSmallVarint(bytes: Uint8Array, pos: number, end: number, fail: (message: string, offset: number) => never): [number, number] {
  let result = 0;
  let multiplier = 1;
  for (let i = 0; i < 5; i++) {
    if (pos >= end) fail(`The varint at byte ${pos} is cut off.`, pos);
    const byte = bytes[pos++];
    result += (byte & 0x7f) * multiplier;
    if (!(byte & 0x80)) return [result, pos];
    multiplier *= 128;
  }
  const [big, next] = readVarint(bytes, pos - 5, end, fail);
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) fail(`The value before byte ${next} is too large.`, pos - 5);
  return [Number(big), next];
}

const zigzag = (n: bigint) => (n & 1n ? -((n >> 1n) + 1n) : n >> 1n);

function varintValue(n: bigint): ProtoValue {
  const value: ProtoValue = { kind: "varint", uint: n.toString(), sint: zigzag(n).toString() };
  if (n >= TWO_63) value.int = (n - TWO_64).toString();
  if (n <= 1n) value.bool = n === 1n;
  return value;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The text when the bytes are valid UTF-8 and at least 90% printable. */
function readableText(data: Uint8Array): string | undefined {
  let text: string;
  try {
    text = utf8.decode(data);
  } catch {
    return undefined;
  }
  let odd = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if ((c < 0x20 && c !== 9 && c !== 10 && c !== 13) || (c >= 0x7f && c < 0xa0) || c === 0xfffd) odd++;
  }
  return odd * 10 <= text.length ? text : undefined;
}

function readPacked(data: Uint8Array): string[] | undefined {
  const values: string[] = [];
  let pos = 0;
  const fail = (): never => {
    throw new NotAMessage("", 0);
  };
  try {
    while (pos < data.length) {
      const [n, next] = readVarint(data, pos, data.length, fail);
      values.push(n.toString());
      pos = next;
    }
  } catch (e) {
    if (e instanceof NotAMessage) return undefined;
    throw e;
  }
  return values;
}

function hexOf(data: Uint8Array): string {
  let hex = "";
  for (const b of data) hex += b.toString(16).padStart(2, "0");
  return hex;
}

function lengthDelimited(bytes: Uint8Array, start: number, end: number, depth: number, budget: Budget): ProtoValue {
  const data = bytes.subarray(start, end);
  if (!data.length) return { kind: "string", text: "" };
  const text = readableText(data);
  if (depth < MAX_DEPTH) {
    try {
      const fields = readFields(bytes, start, end, depth + 1, budget, true, null).fields;
      return text === undefined ? { kind: "message", fields } : { kind: "message", fields, text };
    } catch (e) {
      if (!(e instanceof NotAMessage)) throw e;
    }
  }
  if (text !== undefined) return { kind: "string", text };
  const packed = readPacked(data);
  if (packed) return { kind: "packed", values: packed };
  return { kind: "bytes", hex: hexOf(data) };
}

/**
 * Reads fields from `start` to `end`. With `group` set, stops at the end-group tag of that field number.
 * In `trying` mode, malformed data throws NotAMessage, so the caller can read the bytes another way.
 */
function readFields(
  bytes: Uint8Array,
  start: number,
  end: number,
  depth: number,
  budget: Budget,
  trying: boolean,
  group: number | null,
): { fields: ProtoField[]; pos: number } {
  const fail = (message: string, offset: number): never => {
    throw trying ? new NotAMessage(message, offset) : new ProtoDecodeError(message, offset);
  };
  const fields: ProtoField[] = [];
  let pos = start;
  while (pos < end) {
    if (--budget.left < 0) throw new ProtoDecodeError(`The data has too many fields. The limit is ${MAX_FIELDS.toLocaleString("en-US")}.`, pos);
    const offset = pos;
    const [tag, afterTag] = readSmallVarint(bytes, pos, end, fail);
    pos = afterTag;
    const wireType = tag % 8;
    const field = Math.floor(tag / 8);
    if (field === 0) fail(`The tag at byte ${offset} has field number 0, which is not allowed.`, offset);
    if (field > 0x1fffffff) fail(`The tag at byte ${offset} has a field number above 536,870,911.`, offset);
    let value: ProtoValue;
    let data: Uint8Array | undefined;
    switch (wireType) {
      case 0: {
        const [n, next] = readVarint(bytes, pos, end, fail);
        pos = next;
        value = varintValue(n);
        break;
      }
      case 1: {
        if (end - pos < 8) fail(`The 8-byte value at byte ${pos} is cut off.`, end);
        const view = new DataView(bytes.buffer, bytes.byteOffset + pos, 8);
        const n = view.getBigUint64(0, true);
        value = { kind: "fixed64", uint: n.toString(), int: view.getBigInt64(0, true).toString(), double: view.getFloat64(0, true) };
        pos += 8;
        break;
      }
      case 5: {
        if (end - pos < 4) fail(`The 4-byte value at byte ${pos} is cut off.`, end);
        const view = new DataView(bytes.buffer, bytes.byteOffset + pos, 4);
        value = { kind: "fixed32", uint: view.getUint32(0, true), int: view.getInt32(0, true), float: view.getFloat32(0, true) };
        pos += 4;
        break;
      }
      case 2: {
        const [length, next] = readSmallVarint(bytes, pos, end, fail);
        if (length > end - next) fail(`The field at byte ${offset} needs ${length} bytes, but only ${end - next} are left.`, end);
        value = lengthDelimited(bytes, next, next + length, depth, budget);
        data = bytes.subarray(next, next + length);
        pos = next + length;
        break;
      }
      case 3: {
        if (depth >= MAX_DEPTH) fail(`The groups are nested too deep. The limit is ${MAX_DEPTH} levels.`, offset);
        const inner = readFields(bytes, pos, end, depth + 1, budget, trying, field);
        value = { kind: "group", fields: inner.fields };
        pos = inner.pos;
        break;
      }
      case 4:
        if (group === field) return { fields, pos };
        return fail(`The end group tag at byte ${offset} has no matching start group.`, offset);
      default:
        return fail(`The tag at byte ${offset} has wire type ${wireType}, which is not used.`, offset);
    }
    const entry: ProtoField = { field, wireType, offset, length: pos - offset, value };
    if (data) entry.data = data;
    fields.push(entry);
  }
  if (group !== null) fail(`The group of field ${group} has no end group tag.`, end);
  return { fields, pos };
}

/** Reads Protobuf wire data without a schema. @throws ProtoDecodeError with the offset of the bad byte */
export function decodeProtobuf(bytes: Uint8Array): ProtoField[] {
  return readFields(bytes, 0, bytes.length, 0, new Budget(), false, null).fields;
}

export interface ProtoReadingOption {
  id: ProtoReading;
  label: string;
  /** The value in this reading, short enough for a list. */
  text: string;
}

const PREVIEW = 40;
const short = (text: string) => (text.length > PREVIEW ? `${text.slice(0, PREVIEW)}…` : text);

/** Each way to read the value of a field. The first is the default. */
export function readingsFor(field: ProtoField): ProtoReadingOption[] {
  const v = field.value;
  const bytes = (): ProtoReadingOption => ({ id: "bytes", label: "Bytes", text: short(hexOf(field.data ?? new Uint8Array())) });
  switch (v.kind) {
    case "varint":
      return [
        { id: "uint", label: "Unsigned", text: v.uint },
        { id: "sint", label: "Zigzag", text: v.sint },
        ...(v.int !== undefined ? [{ id: "int" as const, label: "Signed", text: v.int }] : []),
        ...(v.bool !== undefined ? [{ id: "bool" as const, label: "Bool", text: String(v.bool) }] : []),
      ];
    case "fixed64":
      return [
        { id: "uint", label: "Unsigned", text: v.uint },
        { id: "int", label: "Signed", text: v.int },
        { id: "double", label: "Double", text: String(v.double) },
      ];
    case "fixed32":
      return [
        { id: "uint", label: "Unsigned", text: String(v.uint) },
        { id: "int", label: "Signed", text: String(v.int) },
        { id: "float", label: "Float", text: String(v.float) },
      ];
    case "message":
      return [
        { id: "message", label: "Message", text: `${v.fields.length} ${v.fields.length === 1 ? "field" : "fields"}` },
        ...(v.text !== undefined ? [{ id: "string" as const, label: "Text", text: short(JSON.stringify(v.text)) }] : []),
        bytes(),
      ];
    case "string":
      return [{ id: "string", label: "Text", text: short(JSON.stringify(v.text)) }, bytes()];
    case "packed":
      return [{ id: "packed", label: "Packed varints", text: short(v.values.join(", ")) }, bytes()];
    case "bytes":
      return [{ id: "bytes", label: "Bytes", text: short(v.hex) }];
    case "group":
      return [{ id: "group", label: "Group", text: `${v.fields.length} ${v.fields.length === 1 ? "field" : "fields"}` }];
  }
}

/** A decimal integer as a JSON number when it is exact, or as {"$bigint": "..."}. */
function integer(text: string): unknown {
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : { $bigint: text };
}

function fieldJson(field: ProtoField, path: string, readings: Record<string, ProtoReading>): unknown {
  const v = field.value;
  const picked = readings[path];
  const options = readingsFor(field);
  const reading = options.some((o) => o.id === picked) ? picked : options[0].id;
  switch (reading) {
    case "uint":
    case "sint":
    case "int":
      if (v.kind === "fixed32") return v[reading as "uint" | "int"];
      return integer((v as { uint: string; sint?: string; int?: string })[reading] ?? "0");
    case "bool":
      return v.kind === "varint" && v.bool;
    case "double":
    case "float": {
      const n = v.kind === "fixed64" ? v.double : v.kind === "fixed32" ? v.float : NaN;
      return Number.isFinite(n) ? n : { $float: String(n) };
    }
    case "message":
    case "group":
      return v.kind === "message" || v.kind === "group" ? fieldsJson(v.fields, path, readings) : null;
    case "string":
      return v.kind === "string" || v.kind === "message" ? (v.text ?? "") : null;
    case "packed":
      return v.kind === "packed" ? v.values.map(integer) : null;
    case "bytes":
      return { $binary: v.kind === "bytes" ? v.hex : hexOf(field.data ?? new Uint8Array()) };
  }
}

function fieldsJson(fields: ProtoField[], prefix: string, readings: Record<string, ProtoReading>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const counts = new Map<number, number>();
  for (const f of fields) counts.set(f.field, (counts.get(f.field) ?? 0) + 1);
  for (const f of fields) {
    const path = prefix ? `${prefix}.${f.field}` : String(f.field);
    const value = fieldJson(f, path, readings);
    const key = String(f.field);
    if (counts.get(f.field)! > 1) ((out[key] ??= []) as unknown[]).push(value);
    else out[key] = value;
  }
  return out;
}

/**
 * The fields as JSON. Field numbers are the keys, and a field that repeats becomes an array.
 * `readings` picks a reading per field path, such as "3.1" for field 1 inside field 3.
 */
export function protobufToJson(fields: ProtoField[], readings: Record<string, ProtoReading> = {}): unknown {
  return fieldsJson(fields, "", readings);
}

/** True when the bytes read as Protobuf from start to end. */
export function looksLikeProtobuf(bytes: Uint8Array): boolean {
  if (!bytes.length) return false;
  try {
    return decodeProtobuf(bytes).length > 0;
  } catch {
    return false;
  }
}
