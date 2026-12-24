import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { base64ToBytes } from "@/utils/base64";
import { CATEGORIES, OPERATIONS, defaultArgs, getOperation, readableText, text, toText, type Data, type Operation } from "@/utils/recipe/ops";

// The web build of brotli-wasm fetches its .wasm file, which Node cannot do. Use the Node build here.
vi.mock("brotli-wasm", () => ({ default: Promise.resolve(createRequire(import.meta.url)("brotli-wasm")) }));

const exampleInput = (op: Operation): Data =>
  op.exampleEncoding === "base64" ? { kind: "bytes", bytes: base64ToBytes(op.example) } : text(op.example);

const run = async (id: string, input: Data | string, args: Record<string, unknown> = {}) => {
  const op = getOperation(id)!;
  return op.run(typeof input === "string" ? text(input) : input, { ...defaultArgs(op), ...args });
};

describe("recipe operations", () => {
  it("have unique ids, a known category and at least 45 entries", () => {
    const ids = OPERATIONS.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(OPERATIONS.length).toBeGreaterThanOrEqual(45);
    for (const op of OPERATIONS) expect(CATEGORIES).toContain(op.category);
  });

  it.each(OPERATIONS.map((o) => [o.id, o] as const))("%s runs on its example", async (_id, op) => {
    const out = await op.run(exampleInput(op), { ...defaultArgs(op), ...op.exampleArgs });
    expect(out.kind === "text" ? typeof out.text : out.bytes).toBeTruthy();
  });

  it("marks only keys as secret", () => {
    const secret = OPERATIONS.flatMap((o) => o.args.filter((a) => a.secret).map((a) => `${o.id}.${a.id}`));
    expect(secret).toEqual(["hmac.key", "aes-encrypt.key", "aes-decrypt.key", "xor.key", "vigenere.key"]);
  });

  // Vectors from Python's base64, gzip, zlib and bz2 modules, and the brotli, zstd and lz4 command-line tools.
  it.each(["gunzip", "inflate", "brotli-decompress", "zstd-decompress", "lz4-decompress", "bunzip2"])("%s decodes hello", async (id) => {
    const op = getOperation(id)!;
    expect(readableText(await op.run(exampleInput(op), defaultArgs(op)))).toBe("hello");
  });

  it.each([
    ["to-base64", "hello", "aGVsbG8="],
    ["to-base32", "hello", "NBSWY3DP"],
    ["to-base58", "hello world", "StV1DL6CwTryKyV"],
    ["to-base62", "hello world", "AAwf93rvy4aWQVw"],
    ["to-base85", "hello world", "BOu!rD]j7BEbo7"],
    ["to-hex", "hello", "68656c6c6f"],
    ["to-binary", "hi", "01101000 01101001"],
    ["url-encode", "a b&c", "a%20b%26c"],
    ["html-encode", "<b>", "&lt;b&gt;"],
    ["to-punycode", "bücher.example", "xn--bcher-kva.example"],
    ["to-morse", "sos", "... --- ..."],
    ["rot13", "hello", "uryyb"],
    ["atbash", "hello", "svool"],
    ["caesar", "abc", "def"],
    // RFC 1321 and FIPS 180 values, checked with Python hashlib.
    ["md5", "hello", "5d41402abc4b2a76b9719d911017c592"],
    ["sha1", "hello", "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d"],
    ["sha256", "hello", "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"],
    ["crc32", "hello", "3610a686"],
    ["json-minify", '{ "a": 1 }', '{"a":1}'],
    ["reverse", "abc", "cba"],
    ["unique-lines", "a\na\nb", "a\nb"],
    ["sort-lines", "b\na", "a\nb"],
    ["defang", "https://example.com", "hxxps[://]example[.]com"],
    ["refang", "hxxps[://]example[.]com", "https://example.com"],
    ["timestamp-to-date", "1700000000", "2023-11-14T22:13:20.000Z"],
  ])("%s(%j) gives %j", async (id, input, expected) => {
    expect(toText(await run(id, input))).toBe(expected);
  });

  it("encodes and decodes Base32 in the Nano (XNO) alphabet", async () => {
    expect(toText(await run("to-base32", "hello", { variant: "nano" }))).toBe("f3kpru5h");
    expect(toText(await run("from-base32", "f3kpru5h", { variant: "nano" }))).toBe("hello");
  });

  it("round-trips through each encoder and its decoder", async () => {
    const pairs = [["to-base64", "from-base64"], ["to-base32", "from-base32"], ["to-base58", "from-base58"], ["to-base62", "from-base62"], ["to-base45", "from-base45"], ["to-base85", "from-base85"], ["to-hex", "from-hex"], ["to-binary", "from-binary"], ["gzip", "gunzip"], ["deflate", "inflate"], ["lz-string-compress", "lz-string-decompress"], ["url-encode", "url-decode"], ["escape-unicode", "unescape-unicode"], ["escape-backslash", "unescape-backslash"]];
    for (const [enc, dec] of pairs) expect(toText(await run(dec, await run(enc, "Grüße, \"hi\"\n")))).toBe("Grüße, \"hi\"\n");
  });

  it("encrypts and decrypts with AES-CBC", async () => {
    const args = { key: "000102030405060708090a0b0c0d0e0f", iv: "0f0e0d0c0b0a09080706050403020100" };
    const sealed = await run("aes-encrypt", "secret text", args);
    expect(sealed.kind).toBe("bytes");
    expect(toText(await run("aes-decrypt", sealed, args))).toBe("secret text");
    await expect(run("aes-decrypt", sealed, { ...args, key: "" })).rejects.toThrow("Enter a key.");
  });

  it("XORs with a hex key", async () => {
    const out = await run("xor", "hello", { key: "20" });
    expect(toText(out)).toBe("HELLO");
  });

  it("replaces text and regex matches", async () => {
    expect(toText(await run("replace", "a.b.c", { find: ".", replace: "-" }))).toBe("a-b-c");
    expect(toText(await run("replace", "a1b22", { find: "\\d+", replace: "#", regex: true }))).toBe("a#b#");
    expect(toText(await run("replace", "Hello", { find: "h", replace: "$", ignoreCase: true }))).toBe("$ello");
  });

  it("decodes a JWT", async () => {
    const out = JSON.parse(toText(await run("jwt-decode", getOperation("jwt-decode")!.example)));
    expect(out).toEqual({ header: { alg: "HS256" }, payload: { sub: "1" } });
  });

  it("reports an error for bad input", async () => {
    await expect(run("from-hex", "zz")).rejects.toThrow();
    await expect(run("gunzip", "not gzip")).rejects.toThrow("not valid GZIP");
    await expect(run("json-format", "{")).rejects.toThrow("not valid JSON");
  });
});
