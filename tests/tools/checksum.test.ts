import { describe, it, expect } from "vitest";
import {
  IBAN_COUNTRIES,
  crc,
  decodeHex,
  ibanMod97,
  luhnCheckDigit,
  luhnValid,
  validateIban,
  type CrcPreset,
} from "@/utils/checksum";
describe("checksums", () => {
  it.each<[CrcPreset, string]>([
    ["CRC-8/SMBUS", "F4"],
    ["CRC-16/ARC", "BB3D"],
    ["CRC-16/MODBUS", "4B37"],
    ["CRC-16/CCITT-FALSE", "29B1"],
    ["CRC-32/ISO-HDLC", "CBF43926"],
    ["CRC-32C", "E3069283"],
  ])("matches the check vector for %s", (name, expected) =>
    expect(crc(new TextEncoder().encode("123456789"), name)).toBe(expected),
  );
  it("matches longer known values", () => {
    const fox = new TextEncoder().encode(
      "The quick brown fox jumps over the lazy dog",
    );
    expect(crc(fox, "CRC-32/ISO-HDLC")).toBe("414FA339");
    expect(crc(fox, "CRC-32C")).toBe("22620404");
  });
  it("handles empty data and binary bytes", () => {
    expect(crc(new Uint8Array(), "CRC-32/ISO-HDLC")).toBe("00000000");
    expect(
      crc(decodeHex("31 32 33 34 35 36 37 38 39"), "CRC-32/ISO-HDLC"),
    ).toBe("CBF43926");
    expect(() => decodeHex("abc")).toThrow();
    expect(() => decodeHex("xx")).toThrow();
  });
  it("generates and validates check digits without dropping zeroes", () => {
    expect(luhnCheckDigit("7992739871")).toBe("3");
    expect(luhnValid("79927398713")).toBe(true);
    expect(luhnValid("79927398714")).toBe(false);
    expect(luhnCheckDigit("000")).toBe("0");
    expect(() => luhnCheckDigit("12x")).toThrow();
    expect(() => luhnValid("1")).toThrow();
  });
  describe("IBAN", () => {
    it.each([
      "GB82 WEST 1234 5698 7654 32",
      "DE89370400440532013000",
      "FR1420041010050500013M02606",
      "NL91ABNA0417164300",
      "gb82 west 1234 5698 7654 32",
      "IBAN GB82 WEST 1234 5698 7654 32",
      "NO9386011117947",
      "MT84MALT011000012345MTLCAST001S",
    ])("accepts %s", (input) => {
      const result = validateIban(input);
      expect(result.errors).toEqual([]);
      expect(result.valid).toBe(true);
    });

    it("splits a valid IBAN into its parts", () => {
      expect(validateIban(" gb82 west 1234 5698 7654 32 ")).toEqual({
        valid: true,
        electronic: "GB82WEST12345698765432",
        printed: "GB82 WEST 1234 5698 7654 32",
        country: "GB",
        countryName: "United Kingdom",
        checkDigits: "82",
        bban: "WEST12345698765432",
        errors: [],
      });
    });

    it("rejects wrong check digits", () => {
      const result = validateIban("GB82WEST12345698765433");
      expect(result.valid).toBe(false);
      expect(result.errors).toEqual(["The check digits do not match."]);
    });

    it("rejects a wrong length for the country", () => {
      const result = validateIban("DE8937040044053201300");
      expect(result.valid).toBe(false);
      expect(result.errors).toContain(
        "DE IBANs have 22 characters. This one has 21.",
      );
    });

    it("rejects an unknown country code", () => {
      const result = validateIban("XX82WEST12345698765432");
      expect(result.valid).toBe(false);
      expect(result.countryName).toBeUndefined();
      expect(result.errors).toContain("Unknown country code XX.");
    });

    it("rejects characters other than letters and digits", () => {
      expect(validateIban("GB82-WEST-1234").errors).toEqual([
        "Only letters and digits are allowed.",
      ]);
      expect(validateIban("1234WEST").errors).toEqual([
        "An IBAN starts with a two-letter country code and two check digits.",
      ]);
    });

    it("computes mod 97 over long digit strings without BigInt", () => {
      expect(ibanMod97("3214282912345698765432161182")).toBe(1);
      expect(ibanMod97("98")).toBe(1);
      expect(ibanMod97("1".repeat(60))).toBe(Number(BigInt("1".repeat(60)) % 97n));
    });

    it("lists the SWIFT registry lengths", () => {
      expect(Object.keys(IBAN_COUNTRIES)).toHaveLength(89);
      const lengths = Object.fromEntries(
        Object.entries(IBAN_COUNTRIES).map(([code, [length]]) => [code, length]),
      );
      expect(lengths).toMatchObject({
        DE: 22, GB: 22, FR: 27, NL: 18, NO: 15, MT: 31, RU: 33, LC: 32,
        SC: 31, BI: 27, DJ: 27, LY: 25, SD: 18, SO: 23, YE: 30, MN: 20,
        NI: 28, FK: 18, OM: 23,
      });
    });
  });
});
