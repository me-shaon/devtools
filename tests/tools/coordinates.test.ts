import { describe, expect, it } from "vitest";
import {
  decodeGeohash,
  encodeGeohash,
  formatDdm,
  formatDecimal,
  formatDms,
  parseCoordinates,
} from "@/utils/coordinates";

describe("coordinates", () => {
  describe("geohash", () => {
    it("encodes the Wikipedia example", () => {
      // https://en.wikipedia.org/wiki/Geohash (57.64911, 10.40744 -> u4pruydqqvj)
      expect(encodeGeohash({ lat: 57.64911, lon: 10.40744 }, 11)).toBe("u4pruydqqvj");
    });

    it("decodes the Wikipedia example to the cell center", () => {
      // https://en.wikipedia.org/wiki/Geohash (ezs42 -> about 42.605, -5.603)
      const cell = decodeGeohash("ezs42");
      expect(cell.lat).toBeCloseTo(42.605, 3);
      expect(cell.lon).toBeCloseTo(-5.603, 3);
      // Cross-checked with a Python implementation: half-cell size 0.02197265625 on both axes.
      expect(cell.latErr).toBeCloseTo(0.02197265625, 12);
      expect(cell.lonErr).toBeCloseTo(0.02197265625, 12);
    });

    it("defaults to 9 characters and accepts upper case", () => {
      // Cross-checked with a Python implementation.
      expect(encodeGeohash({ lat: 51.5007, lon: -0.1246 })).toBe("gcpuvpmm2");
      expect(decodeGeohash("EZS42").lat).toBeCloseTo(42.605, 3);
    });

    it("encodes the corners of the world", () => {
      expect(encodeGeohash({ lat: 0, lon: 0 }, 5)).toBe("s0000");
      expect(encodeGeohash({ lat: -90, lon: -180 }, 3)).toBe("000");
      expect(encodeGeohash({ lat: 90, lon: 180 }, 3)).toBe("zzz");
    });

    it("rejects letters outside the alphabet", () => {
      expect(() => decodeGeohash("u4pa")).toThrow(/a, i, l and o/);
      expect(() => decodeGeohash("")).toThrow();
    });
  });

  describe("parseCoordinates", () => {
    it("reads decimal degrees", () => {
      expect(parseCoordinates("51.5007, -0.1246")).toEqual({ lat: 51.5007, lon: -0.1246 });
      expect(parseCoordinates("  -33.8568 151.2153 ")).toEqual({ lat: -33.8568, lon: 151.2153 });
    });

    it("reads DMS with hemisphere suffixes", () => {
      const p = parseCoordinates(`40°26'46"N 79°58'56"W`);
      // 40 + 26/60 + 46/3600 and 79 + 58/60 + 56/3600, checked with python3.
      expect(p.lat.toFixed(4)).toBe("40.4461");
      expect(p.lon.toFixed(4)).toBe("-79.9822");
    });

    it("reads DMS with decimal seconds and prime marks", () => {
      const p = parseCoordinates(`51°30′02.5″N, 0°07′28.6″W`);
      expect(p.lat).toBeCloseTo(51.500694, 6);
      expect(p.lon).toBeCloseTo(-0.124611, 6);
    });

    it("reads DDM with hemisphere prefixes", () => {
      const p = parseCoordinates("N 51 30.042 W 0 7.476");
      expect(p.lat).toBeCloseTo(51.5007, 9);
      expect(p.lon).toBeCloseTo(-0.1246, 9);
    });

    it("reads signed DMS without hemisphere letters", () => {
      const p = parseCoordinates("-33 51 24.5, 151 12 55");
      expect(p.lat).toBeCloseTo(-(33 + 51 / 60 + 24.5 / 3600), 9);
      expect(p.lon).toBeCloseTo(151 + 12 / 60 + 55 / 3600, 9);
    });

    it("swaps longitude-first input with hemisphere letters", () => {
      const p = parseCoordinates("10.40744E 57.64911N");
      expect(p).toEqual({ lat: 57.64911, lon: 10.40744 });
    });

    it("reads a geohash as the cell center", () => {
      const p = parseCoordinates("ezs42");
      expect(p.lat).toBeCloseTo(42.605, 3);
      expect(p.lon).toBeCloseTo(-5.603, 3);
    });

    it("rejects out-of-range values", () => {
      expect(() => parseCoordinates("91, 0")).toThrow("Latitude must be between -90 and 90.");
      expect(() => parseCoordinates("0, 181")).toThrow("Longitude must be between -180 and 180.");
      expect(() => parseCoordinates(`40°61'0"N 79°0'0"W`)).toThrow("Minutes must be less than 60.");
      expect(() => parseCoordinates(`40°1'60"N 79°0'0"W`)).toThrow("Seconds must be less than 60.");
    });

    it("rejects input it cannot read", () => {
      expect(() => parseCoordinates("51.5")).toThrow(/latitude and a longitude/);
      expect(() => parseCoordinates("51.5N 0.1N")).toThrow(/latitude and a longitude/);
      expect(() => parseCoordinates("hello world")).toThrow();
      expect(() => parseCoordinates("")).toThrow();
    });
  });

  describe("formatting", () => {
    const bigBen = { lat: 51.5007, lon: -0.1246 };

    it("formats decimal degrees", () => {
      expect(formatDecimal(bigBen)).toBe("51.5007, -0.1246");
      expect(formatDecimal({ lat: 57.649111, lon: 10.4 }, 2)).toBe("57.65, 10.4");
    });

    it("formats DMS", () => {
      // 0.5007 * 60 = 30.042 min = 30' 2.52"; 0.1246 * 60 = 7.476 min = 7' 28.56", checked with python3.
      expect(formatDms(bigBen)).toBe(`51°30'02.5"N 0°07'28.6"W`);
      expect(formatDms({ lat: -33.856786, lon: 151.215296 })).toBe(`33°51'24.4"S 151°12'55.1"E`);
    });

    it("formats DDM", () => {
      expect(formatDdm(bigBen)).toBe(`51°30.042'N 0°07.476'W`);
    });

    it("carries rounding into the next unit", () => {
      expect(formatDms({ lat: 10.99999999, lon: 0 })).toBe(`11°00'00.0"N 0°00'00.0"E`);
      expect(formatDdm({ lat: 10.99999999, lon: 0 })).toBe(`11°00.000'N 0°00.000'E`);
    });

    it("round-trips decimal to DMS and back within 0.00003", () => {
      for (const p of [bigBen, { lat: -33.856786, lon: 151.215296 }, { lat: 89.99999, lon: -179.99999 }, { lat: 0.000013, lon: -0.000013 }]) {
        const back = parseCoordinates(formatDms(p));
        expect(Math.abs(back.lat - p.lat)).toBeLessThan(0.00003);
        expect(Math.abs(back.lon - p.lon)).toBeLessThan(0.00003);
        const ddm = parseCoordinates(formatDdm(p));
        expect(Math.abs(ddm.lat - p.lat)).toBeLessThan(0.00003);
        expect(Math.abs(ddm.lon - p.lon)).toBeLessThan(0.00003);
      }
    });
  });
});
