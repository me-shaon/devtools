import { describe, expect, it } from "vitest";
import { base32ToBytes } from "@/utils/base32";
import {
  buildOtpAuthUri,
  hotp,
  parseOtpAuthUri,
  randomSecret,
  totp,
  verifyOtp,
  type OtpAlgorithm,
  type OtpParams,
} from "@/utils/otp";

const ascii = (text: string) => new TextEncoder().encode(text);
const KEYS: Record<OtpAlgorithm, Uint8Array> = {
  SHA1: ascii("12345678901234567890"),
  SHA256: ascii("12345678901234567890123456789012"),
  SHA512: ascii("1234567890".repeat(6) + "1234"),
};

describe("hotp", () => {
  it("matches the RFC 4226 Appendix D values", async () => {
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    const params = { secret: KEYS.SHA1, algorithm: "SHA1" as const, digits: 6 as const };
    for (let counter = 0; counter < 10; counter++) {
      expect(await hotp(params, counter)).toBe(expected[counter]);
    }
    expect(await hotp(params, 9n)).toBe("520489");
  });

  it("rejects bad digits and an empty secret", async () => {
    await expect(hotp({ secret: KEYS.SHA1, algorithm: "SHA1", digits: 5 as 6 }, 0)).rejects.toThrow("6 to 8");
    await expect(hotp({ secret: new Uint8Array(), algorithm: "SHA1", digits: 6 }, 0)).rejects.toThrow("Enter a Base32 secret.");
  });
});

describe("totp", () => {
  const rows: [number, string, string, string][] = [
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"],
  ];

  it.each(rows)("matches RFC 6238 Appendix B at %i s", async (seconds, sha1, sha256, sha512) => {
    const codes = { SHA1: sha1, SHA256: sha256, SHA512: sha512 };
    for (const algorithm of ["SHA1", "SHA256", "SHA512"] as const) {
      const result = await totp({ secret: KEYS[algorithm], algorithm, digits: 8, period: 30 }, seconds * 1000);
      expect(result.code).toBe(codes[algorithm]);
    }
  });

  it("reports the counter and the seconds left in the step", async () => {
    const result = await totp({ secret: KEYS.SHA1, algorithm: "SHA1", digits: 8, period: 30 }, 59_000);
    expect(result).toEqual({ code: "94287082", counter: 1, remainingSeconds: 1 });
  });

  it("rejects a period outside 1 to 3600", async () => {
    await expect(totp({ secret: KEYS.SHA1, algorithm: "SHA1", digits: 6, period: 0 }, 0)).rejects.toThrow("1 to 3600");
    await expect(totp({ secret: KEYS.SHA1, algorithm: "SHA1", digits: 6, period: 3601 }, 0)).rejects.toThrow("1 to 3600");
  });
});

describe("verifyOtp", () => {
  const params: OtpParams = { secret: KEYS.SHA1, algorithm: "SHA1", digits: 6, period: 30 };
  const now = 1_000_000_000_000;

  it("finds the current and the previous step", async () => {
    const current = (await totp(params, now)).code;
    const previous = (await totp(params, now - 30_000)).code;
    expect(await verifyOtp(params, current, now)).toBe(0);
    expect(await verifyOtp(params, previous, now, 1)).toBe(-1);
  });

  it("rejects a code two steps old and malformed codes", async () => {
    const old = (await totp(params, now - 60_000)).code;
    expect(await verifyOtp(params, old, now, 1)).toBeNull();
    expect(await verifyOtp(params, "12a", now)).toBeNull();
  });
});

describe("otpauth URIs", () => {
  it("parses a TOTP URI", () => {
    const parsed = parseOtpAuthUri("otpauth://totp/ACME:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME&digits=8&algorithm=SHA256&period=60");
    expect(parsed).toEqual({
      type: "totp",
      label: "alice@example.com",
      issuer: "ACME",
      secret: "JBSWY3DPEHPK3PXP",
      algorithm: "SHA256",
      digits: 8,
      period: 60,
      counter: 0,
    });
  });

  it("uses defaults and the label prefix as the issuer", () => {
    const parsed = parseOtpAuthUri("otpauth://hotp/Example%20Co:bob?secret=jbswy3dpehpk3pxp");
    expect(parsed).toMatchObject({ type: "hotp", issuer: "Example Co", label: "bob", algorithm: "SHA1", digits: 6, period: 30, counter: 0 });
  });

  it("rejects bad URIs with clear messages", () => {
    expect(() => parseOtpAuthUri("otpauth://totp/x")).toThrow("The URI has no secret.");
    expect(() => parseOtpAuthUri("https://example.com/?secret=JBSWY3DPEHPK3PXP")).toThrow("otpauth://");
    expect(() => parseOtpAuthUri("otpauth://push/x?secret=JBSWY3DPEHPK3PXP")).toThrow("totp or hotp");
    expect(() => parseOtpAuthUri("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=9")).toThrow("6 to 8");
    expect(() => parseOtpAuthUri("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5")).toThrow("SHA1");
  });

  it("builds a URI that parses back to the same fields", () => {
    const fields = {
      type: "hotp" as const,
      label: "alice smith@example.com",
      issuer: "ACME & Co",
      secret: "JBSWY3DPEHPK3PXP",
      algorithm: "SHA512" as const,
      digits: 7 as const,
      period: 30,
      counter: 42,
    };
    const uri = buildOtpAuthUri(fields);
    expect(uri).toContain("ACME%20%26%20Co:alice%20smith%40example.com");
    expect(parseOtpAuthUri(uri)).toEqual(fields);
  });
});

describe("randomSecret", () => {
  it("makes a Base32 secret of 20 bytes by default", () => {
    const secret = randomSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(base32ToBytes(secret)).toHaveLength(20);
    expect(base32ToBytes(randomSecret(32))).toHaveLength(32);
    expect(randomSecret()).not.toBe(secret);
  });
});
