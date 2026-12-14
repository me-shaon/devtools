import { describe, expect, it } from "vitest";
import { desCipher, rc4, tripleDesCipher } from "@/utils/legacy-ciphers";
import { RAW_CIPHERS, parseKeyMaterial, rawDecrypt, rawEncrypt, type RawCipherInput } from "@/utils/raw-cipher";

const hex = (text: string) => parseKeyMaterial(text, "hex");
const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const utf8 = (text: string) => new TextEncoder().encode(text);
const WRONG = "Wrong key or IV, or the data was changed.";

async function roundTrip(input: RawCipherInput, plain: Uint8Array, expected: string) {
  const encrypted = await rawEncrypt(input, plain);
  expect(toHex(encrypted)).toBe(expected);
  expect(toHex(await rawDecrypt(input, encrypted))).toBe(toHex(plain));
}

// NIST SP 800-38A, appendix F. Also checked with openssl enc -nopad on this machine.
const NIST_KEY = hex("2b7e151628aed2a6abf7158809cf4f3c");
const NIST_BLOCK = hex("6bc1bee22e409f96e93d7e117393172a");

describe("AES (NIST SP 800-38A)", () => {
  it("F.1.1 ECB-AES128, first block", async () => {
    await roundTrip({ cipher: "aes-ecb", key: NIST_KEY, padding: "none" }, NIST_BLOCK, "3ad77bb40d7a3660a89ecaf32466ef97");
  });

  it("F.2.1 CBC-AES128, first block", async () => {
    const iv = hex("000102030405060708090a0b0c0d0e0f");
    await roundTrip({ cipher: "aes-cbc", key: NIST_KEY, iv, padding: "none" }, NIST_BLOCK, "7649abac8119b246cee98e9b12e9197d");
  });

  it("F.5.1 CTR-AES128, first block", async () => {
    const iv = hex("f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff");
    await roundTrip({ cipher: "aes-ctr", key: NIST_KEY, iv }, NIST_BLOCK, "874d6191b620e3261bef6864990db6ce");
  });

  it("CTR carries the counter over all 128 bits", async () => {
    // head -c 32 /dev/zero | openssl enc -aes-128-ctr -K 2b7e...4f3c -iv ff...ff gives a second block
    // equal to the first block for an IV of all zeros. The counter wraps over all 128 bits.
    const iv = hex("ffffffffffffffffffffffffffffffff");
    const two = await rawEncrypt({ cipher: "aes-ctr", key: NIST_KEY, iv }, new Uint8Array(32));
    const zero = await rawEncrypt({ cipher: "aes-ctr", key: NIST_KEY, iv: new Uint8Array(16) }, new Uint8Array(16));
    expect(toHex(two.subarray(16))).toBe(toHex(zero));
  });

  it("matches openssl enc -aes-256-cbc -K -iv with PKCS#7 padding", async () => {
    // printf 'hello world' | openssl enc -aes-256-cbc -K 000102...1f -iv 0f0e0d...00 | xxd -p
    const input: RawCipherInput = {
      cipher: "aes-cbc",
      key: hex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"),
      iv: hex("0f0e0d0c0b0a09080706050403020100"),
    };
    await roundTrip(input, utf8("hello world"), "7e9a97128ef0b4a45935313b08430fda");
  });

  it("pads AES-ECB with PKCS#7 by default", async () => {
    // printf 'hello world' | openssl enc -aes-128-ecb -K 2b7e151628aed2a6abf7158809cf4f3c | xxd -p
    await roundTrip({ cipher: "aes-ecb", key: NIST_KEY }, utf8("hello world"), "0af43483587b14039739ff1b1dd36cf4");
  });
});

// The Galois/Counter Mode of Operation (McGrew and Viega), test case 3.
describe("AES-GCM", () => {
  const input: RawCipherInput = {
    cipher: "aes-gcm",
    key: hex("feffe9928665731c6d6a8f9467308308"),
    iv: hex("cafebabefacedbaddecaf888"),
  };
  const plain = hex(
    "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b391aafd255",
  );
  const cipher =
    "42831ec2217774244b7221b784d0d49ce3aa212f2c02a4e035c17e2329aca12e21d514b25466931c7d8f6a5aac84aa051ba30b396a0aac973d58e091473f5985";
  const tag = "4d5c2af327cd64a62cf35abd2ba6fab4";

  it("test case 3 gives the ciphertext, then the tag", async () => {
    await roundTrip(input, plain, cipher + tag);
  });

  it("throws the wrong-key message and no plaintext for a changed tag", async () => {
    const data = hex(cipher + tag);
    data[data.length - 1] ^= 1;
    await expect(rawDecrypt(input, data)).rejects.toThrow(WRONG);
  });

  it("throws the wrong-key message for a changed AAD", async () => {
    const encrypted = await rawEncrypt({ ...input, aad: utf8("header") }, plain);
    await expect(rawDecrypt({ ...input, aad: utf8("Header") }, encrypted)).rejects.toThrow(WRONG);
  });
});

// RFC 8439. Both vectors were also checked with openssl (enc -chacha20 and the chacha20-poly1305 cipher).
const SUNSCREEN = utf8(
  "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
);

describe("ChaCha20 (RFC 8439)", () => {
  it("section 2.4.2: the IV is the 4-byte little-endian counter, then the nonce", async () => {
    const input: RawCipherInput = {
      cipher: "chacha20",
      key: hex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"),
      iv: hex("01000000" + "000000000000004a00000000"),
    };
    await roundTrip(
      input,
      SUNSCREEN,
      "6e2e359a2568f98041ba0728dd0d6981e97e7aec1d4360c20a27afccfd9fae0bf91b65c5524733ab8f593dabcd62b3571639d624e65152ab8f530c359f0861d807ca0dbf500d6a6156a38e088a22b65e52bc514d16ccf806818ce91ab77937365af90bbf74a35be6b40b8eedf2785e42874d",
    );
  });

  it("section 2.8.2: ChaCha20-Poly1305 with AAD", async () => {
    const input: RawCipherInput = {
      cipher: "chacha20-poly1305",
      key: hex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f"),
      iv: hex("070000004041424344454647"),
      aad: hex("50515253c0c1c2c3c4c5c6c7"),
    };
    await roundTrip(
      input,
      SUNSCREEN,
      "d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4def08e4b7a9de576d26586cec64b6116" +
        "1ae10b594f09e26a7e902ecbd0600691",
    );
    const changed = await rawEncrypt(input, SUNSCREEN);
    changed[0] ^= 1;
    await expect(rawDecrypt(input, changed)).rejects.toThrow(WRONG);
  });

  it("XChaCha20-Poly1305 round-trips with a 24-byte nonce and rejects a changed byte", async () => {
    const input: RawCipherInput = { cipher: "xchacha20-poly1305", key: new Uint8Array(32).fill(7), iv: new Uint8Array(24).fill(9) };
    const encrypted = await rawEncrypt(input, utf8("hi"));
    expect(encrypted.length).toBe(2 + 16);
    expect(toHex(await rawDecrypt(input, encrypted))).toBe(toHex(utf8("hi")));
    encrypted[1] ^= 1;
    await expect(rawDecrypt(input, encrypted)).rejects.toThrow(WRONG);
  });
});

describe("DES and 3DES", () => {
  it("DES block: FIPS 46-3 worked example (key 133457799BBCDFF1)", () => {
    // Also: printf 0123456789ABCDEF | xxd -r -p | openssl enc -des-ecb -provider legacy -K 133457799BBCDFF1 -nopad
    const des = desCipher(hex("133457799BBCDFF1"));
    const out = des.encrypt(hex("0123456789ABCDEF"));
    expect(toHex(out)).toBe("85e813540f0ab405");
    expect(toHex(des.decrypt(out))).toBe("0123456789abcdef");
  });

  it("3DES: NIST SP 800-67 rev. 1 example", async () => {
    // Also checked with openssl enc -des-ede3 -provider legacy -nopad.
    const key = hex("0123456789ABCDEF" + "23456789ABCDEF01" + "456789ABCDEF0123");
    await roundTrip(
      { cipher: "3des-ecb", key, padding: "none" },
      utf8("The qufck brown fox jump"),
      "a826fd8ce53b855fcce21c8112256fe668d5c05dd9b6b900",
    );
    expect(toHex(tripleDesCipher(key).encrypt(utf8("The qufck")))).toBe("a826fd8ce53b855f");
  });

  // The next three come from openssl enc with -provider legacy on this machine, for printf 'hello world'.
  it("DES-CBC matches openssl enc -des-cbc", async () => {
    const input: RawCipherInput = { cipher: "des-cbc", key: hex("133457799BBCDFF1"), iv: hex("0001020304050607") };
    await roundTrip(input, utf8("hello world"), "f63646b8b1d9a9023db55f88de4b30f5");
  });

  it("3DES-CBC matches openssl enc -des-ede3-cbc", async () => {
    const input: RawCipherInput = {
      cipher: "3des-cbc",
      key: hex("0123456789ABCDEF23456789ABCDEF01456789ABCDEF0123"),
      iv: hex("0001020304050607"),
    };
    await roundTrip(input, utf8("hello world"), "f4942aea01367955ef6ad771d57b13ae");
  });

  it("two-key 3DES-ECB matches openssl enc -des-ede-ecb", async () => {
    const input: RawCipherInput = { cipher: "3des-ecb", key: hex("0123456789ABCDEF23456789ABCDEF01") };
    await roundTrip(input, utf8("hello world"), "520ed4255b1a4d655ab03a6eb8e44136");
  });

  it("throws the wrong-key message for bad padding", async () => {
    const input: RawCipherInput = { cipher: "des-cbc", key: hex("133457799BBCDFF1"), iv: hex("0001020304050607") };
    const data = hex("f63646b8b1d9a9023db55f88de4b30f5");
    await expect(rawDecrypt({ ...input, key: hex("0000000000000000") }, data)).rejects.toThrow(WRONG);
  });
});

// RFC 6229, offset 0. Also checked with openssl enc -rc4-40 and -rc4 on this machine.
describe("RC4 (RFC 6229)", () => {
  it.each([
    ["0102030405", "b2396305f03dc027ccc3524a0a1118a8"],
    ["0102030405060708090a0b0c0d0e0f10", "9ac7cc9a609d1ef7b2932899cde41b97"],
  ])("key %s gives the published key stream", async (key, stream) => {
    expect(toHex(rc4(hex(key), new Uint8Array(16)))).toBe(stream);
    await roundTrip({ cipher: "rc4", key: hex(key) }, new Uint8Array(16), stream);
  });
});

describe("input checks", () => {
  it("names the AES key sizes", async () => {
    await expect(rawEncrypt({ cipher: "aes-cbc", key: new Uint8Array(10), iv: new Uint8Array(16) }, utf8("x"))).rejects.toThrow(
      "AES needs a 16, 24 or 32 byte key. This key has 10 bytes.",
    );
  });

  it.each([
    ["des-ecb", 7, "DES needs an 8 byte key. This key has 7 bytes."],
    ["3des-ecb", 8, "3DES needs a 16 or 24 byte key. This key has 8 bytes."],
    ["chacha20-poly1305", 16, "ChaCha20-Poly1305 needs a 32 byte key. This key has 16 bytes."],
    ["rc4", 0, "Enter a key."],
  ] as const)("%s with a %i byte key", async (cipher, size, message) => {
    await expect(rawEncrypt({ cipher, key: new Uint8Array(size), iv: new Uint8Array(12) }, utf8("x"))).rejects.toThrow(message);
  });

  it("names the IV size", async () => {
    await expect(rawEncrypt({ cipher: "aes-cbc", key: new Uint8Array(16), iv: new Uint8Array(8) }, utf8("x"))).rejects.toThrow(
      "AES-CBC needs a 16 byte IV. This IV has 8 bytes.",
    );
    await expect(rawEncrypt({ cipher: "xchacha20-poly1305", key: new Uint8Array(32) }, utf8("x"))).rejects.toThrow(
      "XChaCha20-Poly1305 needs a 24 byte nonce. Enter a nonce.",
    );
  });

  it("asks for whole blocks when padding is off", async () => {
    await expect(rawEncrypt({ cipher: "aes-ecb", key: NIST_KEY, padding: "none" }, utf8("short"))).rejects.toThrow(
      "With no padding, the data must be a multiple of 16 bytes. It has 5 bytes.",
    );
  });

  it("asks for whole blocks when the ciphertext is cut", async () => {
    await expect(rawDecrypt({ cipher: "des-ecb", key: new Uint8Array(8) }, new Uint8Array(5))).rejects.toThrow(
      "The data must be a multiple of 8 bytes. It has 5 bytes.",
    );
  });

  it("lists every cipher once and marks the old ones", () => {
    expect(new Set(RAW_CIPHERS.map((c) => c.id)).size).toBe(RAW_CIPHERS.length);
    expect(RAW_CIPHERS.filter((c) => c.insecure).map((c) => c.id)).toEqual([
      "aes-ecb",
      "des-cbc",
      "des-ecb",
      "3des-cbc",
      "3des-ecb",
      "rc4",
    ]);
  });
});

describe("parseKeyMaterial", () => {
  it("reads hex with spaces, colons and a 0x prefix", () => {
    expect(toHex(parseKeyMaterial("0x0A:0b 0C", "hex"))).toBe("0a0b0c");
  });

  it("reads UTF-8 and Base64", () => {
    expect(toHex(parseKeyMaterial("ab", "utf8"))).toBe("6162");
    expect(toHex(parseKeyMaterial("AQID", "base64"))).toBe("010203");
  });

  it("explains bad hex and Base64", () => {
    expect(() => parseKeyMaterial("abc", "hex", "The key")).toThrow("The key has an odd number of hex digits.");
    expect(() => parseKeyMaterial("zz", "hex", "The IV")).toThrow("The IV is not valid hex. Use 0-9 and a-f.");
    expect(() => parseKeyMaterial("@@", "base64", "The key")).toThrow("The key is not valid Base64.");
  });
});
