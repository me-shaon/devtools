// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import { decrypt, encrypt, formatFingerprint, generateKey, inspectKey, inspectMessage, sign, verify, type GeneratedKey } from "@/utils/pgp";
import { GPG_PUBLIC_KEY, GPG_SIGNED_CLEARTEXT, GPG_SIGNED_TEXT } from "./pgp-fixtures";

let alice: GeneratedKey;
let bob: GeneratedKey;

beforeAll(async () => {
  [alice, bob] = await Promise.all([
    generateKey({ name: "Alice", email: "alice@example.com", type: "ecc", passphrase: "correct horse" }),
    generateKey({ name: "Bob", email: "bob@example.com", type: "ecc" }),
  ]);
});

describe("generateKey and inspectKey", () => {
  it("makes an armored key pair with a fingerprint", () => {
    expect(alice.publicKey).toContain("-----BEGIN PGP PUBLIC KEY BLOCK-----");
    expect(alice.privateKey).toContain("-----BEGIN PGP PRIVATE KEY BLOCK-----");
    expect(alice.revocationCertificate).toContain("-----BEGIN PGP PUBLIC KEY BLOCK-----");
    expect(alice.fingerprint).toMatch(/^[0-9A-F]{40}$/);
  });

  it("shows the user ID, algorithm and subkeys of the public key", async () => {
    const info = await inspectKey(alice.publicKey);
    expect(info.userIds).toEqual(["Alice <alice@example.com>"]);
    expect(info.fingerprint).toBe(alice.fingerprint);
    expect(info.keyId).toBe(alice.fingerprint.slice(-16));
    expect(info.algorithm).toBe("Ed25519");
    expect(info.isPrivate).toBe(false);
    expect(info.isLocked).toBe(false);
    expect(info.expires).toBeNull();
    expect(info.usage).toEqual(expect.arrayContaining(["certify", "sign"]));
    expect(info.subkeys).toHaveLength(1);
    expect(info.subkeys[0].algorithm).toBe("X25519");
    expect(info.subkeys[0].usage).toEqual(["encrypt"]);
  });

  it("reports a private key with a passphrase as locked", async () => {
    expect(await inspectKey(alice.privateKey)).toMatchObject({ isPrivate: true, isLocked: true });
    expect(await inspectKey(bob.privateKey)).toMatchObject({ isPrivate: true, isLocked: false });
  });

  it("sets the expiry date", async () => {
    const key = await generateKey({ name: "Temp", email: "", type: "ecc", expiresDays: 10 });
    const info = await inspectKey(key.publicKey);
    expect(info.userIds).toEqual(["Temp"]);
    const days = ((info.expires as Date).getTime() - info.created.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(10, 3);
  });

  it("rejects text that is not a key", async () => {
    await expect(inspectKey("hello")).rejects.toThrow(/armored PGP key/);
  });

  it("groups a fingerprint in blocks of four", () => {
    expect(formatFingerprint("0123456789ABCDEF0123456789ABCDEF01234567")).toBe("0123 4567 89AB CDEF 0123  4567 89AB CDEF 0123 4567");
  });
});

describe("encrypt and decrypt", () => {
  it("round-trips text with a signature that checks", async () => {
    const message = await encrypt({ text: "Meet at noon.", publicKeys: [bob.publicKey], signingKey: alice.privateKey, passphrase: "correct horse" });
    expect(message).toContain("-----BEGIN PGP MESSAGE-----");
    const out = await decrypt({ message, privateKey: bob.privateKey, verifyKeys: [alice.publicKey] });
    expect(out.text).toBe("Meet at noon.");
    expect(out.signatures).toEqual([{ keyId: alice.fingerprint.slice(-16), valid: true, status: "valid", userId: "Alice <alice@example.com>", created: expect.any(Date) }]);
  });

  it("encrypts to several recipients", async () => {
    const message = await encrypt({ text: "to both", publicKeys: [alice.publicKey, bob.publicKey] });
    const info = await inspectMessage(message);
    expect(info.kind).toBe("encrypted");
    expect(info.recipientKeyIds).toHaveLength(2);
    expect((await decrypt({ message, privateKey: alice.privateKey, passphrase: "correct horse" })).text).toBe("to both");
    expect((await decrypt({ message, privateKey: bob.privateKey })).text).toBe("to both");
  });

  it("marks a signature from another key as not checked", async () => {
    const message = await encrypt({ text: "hi", publicKeys: [bob.publicKey], signingKey: alice.privateKey, passphrase: "correct horse" });
    const out = await decrypt({ message, privateKey: bob.privateKey, verifyKeys: [bob.publicKey] });
    expect(out.signatures).toHaveLength(1);
    expect(out.signatures[0]).toMatchObject({ valid: false, status: "unknown" });
    expect(out.signatures[0].error).toMatch(/No public key/);
  });

  it("gives a clear error for a wrong passphrase", async () => {
    const message = await encrypt({ text: "secret", publicKeys: [alice.publicKey] });
    await expect(decrypt({ message, privateKey: alice.privateKey, passphrase: "wrong" })).rejects.toThrow("The passphrase is wrong.");
    await expect(decrypt({ message, privateKey: alice.privateKey })).rejects.toThrow("The private key is locked. Enter its passphrase.");
  });

  it("gives a clear error when the key is not a recipient", async () => {
    const message = await encrypt({ text: "secret", publicKeys: [alice.publicKey] });
    await expect(decrypt({ message, privateKey: bob.privateKey })).rejects.toThrow(/not encrypted to this key/);
  });

  it("gives a clear error for a public key in the private key field", async () => {
    const message = await encrypt({ text: "secret", publicKeys: [bob.publicKey] });
    await expect(decrypt({ message, privateKey: bob.publicKey })).rejects.toThrow(/private key/);
  });

  it("keeps line breaks and Unicode", async () => {
    const text = "line 1\nline 2\n\u00e9\u4e2d \ud83d\udd11\n";
    const message = await encrypt({ text, publicKeys: [bob.publicKey] });
    expect((await decrypt({ message, privateKey: bob.privateKey })).text).toBe(text);
  });

  it("can return Base64 instead of armor", async () => {
    const message = await encrypt({ text: "raw", publicKeys: [bob.publicKey], armor: false });
    expect(message).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect((await decrypt({ message, privateKey: bob.privateKey })).text).toBe("raw");
  });
});

describe("sign and verify", () => {
  it.each(["cleartext", "inline"] as const)("signs and checks a %s message", async (mode) => {
    const signed = await sign({ text: "Release 1.0", privateKey: alice.privateKey, passphrase: "correct horse", mode });
    expect(signed).toContain(mode === "cleartext" ? "-----BEGIN PGP SIGNED MESSAGE-----" : "-----BEGIN PGP MESSAGE-----");
    const result = await verify({ message: signed, publicKeys: [alice.publicKey] });
    expect(result.text).toBe("Release 1.0");
    expect(result.signatures).toHaveLength(1);
    expect(result.signatures[0]).toMatchObject({ valid: true, keyId: expect.stringMatching(/^[0-9A-F]{16}$/) });
    expect(result.signatures[0].created).toBeInstanceOf(Date);
  });

  it("signs and checks a detached signature", async () => {
    const signature = await sign({ text: "file body", privateKey: bob.privateKey, mode: "detached" });
    expect(signature).toContain("-----BEGIN PGP SIGNATURE-----");
    const good = await verify({ detachedSignature: signature, originalText: "file body", publicKeys: [bob.publicKey] });
    expect(good.signatures[0].valid).toBe(true);
    const bad = await verify({ detachedSignature: signature, originalText: "file b0dy", publicKeys: [bob.publicKey] });
    expect(bad.signatures[0].valid).toBe(false);
  });

  it("fails a tampered cleartext message", async () => {
    const signed = await sign({ text: "Pay 10 USD", privateKey: bob.privateKey, mode: "cleartext" });
    const result = await verify({ message: signed.replace("Pay 10 USD", "Pay 99 USD"), publicKeys: [bob.publicKey] });
    expect(result.signatures[0]).toMatchObject({ valid: false, status: "invalid", error: "The signature does not match the text." });
  });

  it("fails a signature from a key that is not given", async () => {
    const signed = await sign({ text: "x", privateKey: bob.privateKey, mode: "cleartext" });
    const result = await verify({ message: signed, publicKeys: [alice.publicKey] });
    expect(result.signatures[0].valid).toBe(false);
    expect(result.signatures[0].error).toMatch(/No public key/);
  });

  it("gives a clear error for a wrong passphrase", async () => {
    await expect(sign({ text: "x", privateKey: alice.privateKey, passphrase: "nope", mode: "cleartext" })).rejects.toThrow("The passphrase is wrong.");
  });
});

// The fixture key and message were made with GnuPG 2.5 in a temporary keyring.
describe("GnuPG interoperability", () => {
  it("reads a GnuPG public key", async () => {
    const info = await inspectKey(GPG_PUBLIC_KEY);
    expect(info.userIds).toEqual(["GnuPG Test <gpg-test@example.com>"]);
    expect(info.subkeys[0].usage).toEqual(["encrypt"]);
  });

  it("checks a cleartext message that GnuPG signed", async () => {
    const result = await verify({ message: GPG_SIGNED_CLEARTEXT, publicKeys: [GPG_PUBLIC_KEY] });
    expect(result.text).toBe(GPG_SIGNED_TEXT);
    expect(result.signatures[0].valid).toBe(true);
    const tampered = await verify({ message: GPG_SIGNED_CLEARTEXT.replace("GnuPG", "GnuPG!"), publicKeys: [GPG_PUBLIC_KEY] });
    expect(tampered.signatures[0].valid).toBe(false);
  });

  it("encrypts to a GnuPG public key", async () => {
    const message = await encrypt({ text: "for gpg", publicKeys: [GPG_PUBLIC_KEY] });
    const info = await inspectMessage(message);
    const key = await inspectKey(GPG_PUBLIC_KEY);
    expect(info.recipientKeyIds).toEqual([key.subkeys[0].keyId]);
  });
});
