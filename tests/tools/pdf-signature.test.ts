import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { checkPdfSignatures, findSignatureFields } from "@/utils/pdf-signature";

/**
 * The fixtures were signed once with OpenSSL CMS (SHA-256, detached) and checked with poppler pdfsig.
 * signed.pdf has a leaf and a root certificate. The other signers are self-signed.
 */
const fixture = (name: string) => new Uint8Array(readFileSync(resolve(__dirname, "fixtures/pdf-signature", name)));
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const fromLatin1 = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));

describe("checkPdfSignatures", () => {
  it("accepts a valid RSA signature that covers the whole file", async () => {
    const { signatures, error } = await checkPdfSignatures(fixture("signed.pdf"));
    expect(error).toBeNull();
    expect(signatures).toHaveLength(1);
    const [signature] = signatures;
    expect(signature).toMatchObject({
      status: "valid",
      digestMatches: true,
      signatureValid: true,
      coversWholeDocument: true,
      signer: "DevTools Test Signer",
      algorithm: "RSA PKCS#1 v1.5 with SHA-256",
      byteRange: [0, 874, 9068, 826],
      error: null,
      hasTimestamp: false,
    });
    expect(signature.signingTime).toBeInstanceOf(Date);
    expect(signature.certificates.map((cert) => cert.name)).toEqual(["DevTools Test Signer", "DevTools Test Root"]);
    expect(signature.chain).toEqual({ ok: true, message: "Chain links verify" });
  });

  it("accepts ECDSA P-256 and RSA-PSS signatures", async () => {
    const [ec] = (await checkPdfSignatures(fixture("signed-ec.pdf"))).signatures;
    expect(ec).toMatchObject({ status: "valid", signatureValid: true, algorithm: "ECDSA P-256 with SHA-256", signer: "DevTools Test Signer EC" });
    expect(ec.chain).toEqual({ ok: true, message: "Self-signed certificate" });
    const [pss] = (await checkPdfSignatures(fixture("signed-pss.pdf"))).signatures;
    expect(pss).toMatchObject({ status: "valid", signatureValid: true, algorithm: "RSA-PSS with SHA-256" });
  });

  it("checks a signature without signed attributes over the signed bytes", async () => {
    const [signature] = (await checkPdfSignatures(fixture("signed-noattr.pdf"))).signatures;
    expect(signature).toMatchObject({ status: "valid", signatureValid: true, digestMatches: null });
    // Without a signingTime attribute the time comes from /M in the signature dictionary.
    expect(signature.signingTime?.toISOString()).toBe("2026-12-07T12:00:00.000Z");
  });

  it("binds attached content to the signed bytes", async () => {
    // Both carry a valid CMS signature by the same signer. Only the first signs the SHA-1 digest of the PDF bytes.
    const [sha1] = (await checkPdfSignatures(fixture("signed-sha1.pdf"))).signatures;
    expect(sha1).toMatchObject({ status: "valid", digestMatches: true, signatureValid: true });
    expect(sha1.notes).toContain("SHA-1 is weak. A forged signature is possible.");
    const [forged] = (await checkPdfSignatures(fixture("signed-attached-forged.pdf"))).signatures;
    expect(forged).toMatchObject({ status: "invalid", digestMatches: false, signatureValid: true });
  });

  it("reports a change after signing", async () => {
    const [signature] = (await checkPdfSignatures(fixture("signed-then-changed.pdf"))).signatures;
    expect(signature).toMatchObject({ status: "changed", signatureValid: true, digestMatches: true, coversWholeDocument: false });
  });

  it("reports a changed byte inside the signed range as invalid", async () => {
    const [signature] = (await checkPdfSignatures(fixture("signed-tampered.pdf"))).signatures;
    expect(signature).toMatchObject({ status: "invalid", digestMatches: false, coversWholeDocument: true });
  });

  it("reports a changed signature value as invalid", async () => {
    const text = latin1(fixture("signed-ec.pdf"));
    const start = text.indexOf("/Contents <") + "/Contents <".length;
    // The DER ends with the signature value. Its length is in the header: 30 82 hi lo.
    const end = start + (parseInt(text.slice(start + 4, start + 8), 16) + 4) * 2;
    const flipped = text[end - 1] === "0" ? "1" : "0";
    const [signature] = (await checkPdfSignatures(fromLatin1(text.slice(0, end - 1) + flipped + text.slice(end)))).signatures;
    expect(signature).toMatchObject({ status: "invalid", digestMatches: true, signatureValid: false });
  });

  it("returns no signatures for an unsigned PDF", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    expect(await checkPdfSignatures(await doc.save())).toEqual({ signatures: [], error: null });
  });

  it("reports unreadable signature data without throwing", async () => {
    const text = latin1(fixture("signed.pdf"));
    const start = text.indexOf("/Contents <") + "/Contents <".length;
    const broken = fromLatin1(text.slice(0, start) + "ZZ" + text.slice(start + 2));
    const { signatures, error } = await checkPdfSignatures(broken);
    expect(error).toBeNull();
    expect(signatures).toHaveLength(1);
    expect(signatures[0]).toMatchObject({ status: "unreadable", error: "The signature data cannot be read." });
  });

  it("reports byte ranges that do not exclude only the signature data as invalid", async () => {
    const text = latin1(fixture("signed.pdf"));
    const broken = fromLatin1(text.replace("/ByteRange [0 874 9068 826]", "/ByteRange [0 870 9068 826]"));
    const [signature] = (await checkPdfSignatures(broken)).signatures;
    expect(signature).toMatchObject({ status: "invalid", error: "The signed byte ranges do not match the signature data." });
  });

  it("survives a huge /Name and many /ByteRange keys", async () => {
    const bigName = fromLatin1(`%PDF-1.7\n1 0 obj << /ByteRange [0 10 20 5] /Name <${"41".repeat(300_000)}> >> endobj`);
    const named = await checkPdfSignatures(bigName);
    expect(named.error).toBeNull();
    expect(named.signatures).toHaveLength(1);

    const many = fromLatin1("%PDF-1.7\n" + "x".repeat(2_000_000) + Array.from({ length: 5000 }, (_, i) => `/ByteRange [0 ${i} 2 3]`).join(""));
    const started = performance.now();
    const result = await checkPdfSignatures(many);
    expect(result.signatures).toHaveLength(100);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it("rejects a file that is not a PDF", async () => {
    expect(await checkPdfSignatures(fromLatin1("hello"))).toEqual({ signatures: [], error: "This file is not a PDF." });
  });
});

describe("findSignatureFields", () => {
  it("finds the byte range and the signature data", () => {
    const fields = findSignatureFields(fixture("signed.pdf"));
    expect(fields).toHaveLength(1);
    expect(fields[0].byteRange).toEqual([0, 874, 9068, 826]);
    expect(fields[0].dictionary).toContain("/Type /Sig");
  });

  it("ignores /ByteRange that is not followed by an array", () => {
    const pdf = fromLatin1("%PDF-1.7\n1 0 obj\n<< /Length 30 >>\nstream\n(/ByteRange is a key) Tj\nendstream\nendobj\n%%EOF\n");
    expect(findSignatureFields(pdf)).toEqual([]);
  });
});
