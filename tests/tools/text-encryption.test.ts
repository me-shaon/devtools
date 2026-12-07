import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64 } from "@/utils/base64";
import { decryptText, detectFormat, encryptText, type CipherOptions } from "@/utils/text-encryption";

// Low iteration counts keep the tests fast. The format does not depend on the count.
const GCM: CipherOptions = { format: "aes-gcm", iterations: 1000 };
const CBC: CipherOptions = { format: "openssl-cbc", iterations: 1000 };
const WRONG = "Wrong password, or the encrypted text was changed.";

// printf 'hello world' | openssl enc -aes-256-cbc -pbkdf2 -iter 10000 -md sha256 -a -A -pass pass:secret
const OPENSSL_VECTOR = "U2FsdGVkX19mLH5lQRRQjGewVt1L2rRTbPCU/YQCyLA=";

const flipByte = (encoded: string, index: number) => {
  const bytes = base64ToBytes(encoded);
  bytes[index] ^= 0x01;
  return bytesToBase64(bytes);
};

describe("AES-256-GCM", () => {
  it.each([
    ["ASCII", "hello world"],
    ["emoji", "Grüße 👋🏽 from 東京"],
    ["100 KB", "abcdefghij".repeat(10_240)],
  ])("round-trips %s text", async (_name, text) => {
    const encoded = await encryptText(text, "pa55word", GCM);
    expect(await decryptText(encoded, "pa55word", GCM)).toBe(text);
  });

  it("starts the output with the DTE1 magic, then salt and IV", async () => {
    const bytes = base64ToBytes(await encryptText("x", "pw", GCM));
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("DTE1");
    // 4 magic + 16 salt + 12 IV + 1 ciphertext + 16 tag
    expect(bytes.length).toBe(49);
  });

  it("gives a different output each time", async () => {
    const a = await encryptText("same", "pw", GCM);
    const b = await encryptText("same", "pw", GCM);
    expect(a).not.toBe(b);
  });

  it("rejects a wrong password", async () => {
    const encoded = await encryptText("secret text", "right", GCM);
    await expect(decryptText(encoded, "wrong", GCM)).rejects.toThrow(WRONG);
  });

  it("rejects changed ciphertext", async () => {
    const encoded = await encryptText("secret text", "pw", GCM);
    await expect(decryptText(flipByte(encoded, 40), "pw", GCM)).rejects.toThrow(WRONG);
  });

  it("rejects text without the magic", async () => {
    await expect(decryptText(OPENSSL_VECTOR, "secret", GCM)).rejects.toThrow(
      "This text was not made by this tool. Try the OpenSSL format.",
    );
  });

  it("encrypts empty text", async () => {
    const encoded = await encryptText("", "pw", GCM);
    expect(await decryptText(encoded, "pw", GCM)).toBe("");
  });
});

describe("OpenSSL AES-256-CBC", () => {
  it("decrypts output from the openssl CLI", async () => {
    expect(await decryptText(OPENSSL_VECTOR, "secret", { format: "openssl-cbc", iterations: 10000 })).toBe(
      "hello world",
    );
  });

  it("uses 10000 iterations by default", async () => {
    expect(await decryptText(OPENSSL_VECTOR, "secret", { format: "openssl-cbc" })).toBe("hello world");
  });

  it("accepts output wrapped at 64 characters", async () => {
    const encoded = await encryptText("x".repeat(200), "pw", CBC);
    const wrapped = encoded.replace(/(.{64})/g, "$1\n");
    expect(await decryptText(wrapped, "pw", CBC)).toBe("x".repeat(200));
  });

  it("round-trips text and starts with the Salted__ header", async () => {
    const text = "Grüße 👋🏽\nline two";
    const encoded = await encryptText(text, "pw", CBC);
    expect(encoded.startsWith("U2FsdGVkX1")).toBe(true);
    expect(await decryptText(encoded, "pw", CBC)).toBe(text);
  });

  it("rejects a wrong password", async () => {
    await expect(decryptText(OPENSSL_VECTOR, "nope", { format: "openssl-cbc" })).rejects.toThrow(WRONG);
  });

  it("rejects text without the Salted__ header", async () => {
    const gcm = await encryptText("x", "pw", GCM);
    await expect(decryptText(gcm, "pw", CBC)).rejects.toThrow("Try the AES-256-GCM format.");
  });

  it("rejects a bad iteration count", async () => {
    await expect(encryptText("x", "pw", { format: "openssl-cbc", iterations: 0 })).rejects.toThrow(
      "Iterations must be a whole number from 1 to 10,000,000.",
    );
  });
});

describe("input checks", () => {
  it("asks for a password", async () => {
    await expect(encryptText("x", "", GCM)).rejects.toThrow("Enter a password.");
    await expect(decryptText(OPENSSL_VECTOR, "", CBC)).rejects.toThrow("Enter a password.");
  });

  it("rejects bad Base64", async () => {
    await expect(decryptText("not base64!", "pw", GCM)).rejects.toThrow("The encrypted text is not valid Base64.");
    await expect(decryptText("not base64!", "pw", CBC)).rejects.toThrow("The encrypted text is not valid Base64.");
  });
});

describe("detectFormat", () => {
  it("detects both formats", async () => {
    expect(detectFormat(OPENSSL_VECTOR)).toBe("openssl-cbc");
    expect(detectFormat(`  ${await encryptText("x", "pw", GCM)}\n`)).toBe("aes-gcm");
  });

  it("returns null for other text", () => {
    expect(detectFormat("")).toBeNull();
    expect(detectFormat("hello world")).toBeNull();
    expect(detectFormat("aGVsbG8gd29ybGQ=")).toBeNull();
  });
});
