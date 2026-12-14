import { describe, expect, it } from "vitest";
import { EPOCH_FORMATS, detectEpochFormat, fromUnixMs, toUnixMs, type EpochFormat } from "@/utils/epoch-formats";

// Every expected value below was checked with `python3 -I -c` (integer arithmetic and datetime).
describe("toUnixMs", () => {
  it("reads Windows FILETIME (100 ns ticks since 1601)", () => {
    expect(toUnixMs("116444736000000000", "filetime")).toBe(0);
    expect(toUnixMs("133000000000000000", "filetime")).toBe(1655526400000);
    expect(toUnixMs("133497936000000000", "filetime")).toBe(1705320000000);
  });

  it("reads WebKit / Chrome time (microseconds since 1601)", () => {
    expect(toUnixMs("11644473600000000", "webkit")).toBe(0);
    expect(toUnixMs("13349793600000000", "webkit")).toBe(1705320000000);
  });

  it("reads Apple Cocoa time (seconds since 2001), with a fraction", () => {
    expect(toUnixMs("0", "cocoa")).toBe(978307200000);
    expect(toUnixMs("694224000", "cocoa")).toBe(1672531200000);
    expect(toUnixMs("727012800.5", "cocoa")).toBe(1705320000500);
    expect(toUnixMs("-978307200", "cocoa")).toBe(0);
  });

  it("reads the time in a MongoDB ObjectId", () => {
    expect(toUnixMs("5f1d7a4e0000000000000000", "objectid")).toBe(1595767374000);
    expect(toUnixMs('ObjectId("5F1D7A4E1C9D440000A1B2C3")', "objectid")).toBe(1595767374000);
  });

  it("reads Snowflake IDs", () => {
    // Discord developer docs, "Snowflakes" example: 175928847299117063 is 2016-04-30T11:18:25.796Z.
    expect(toUnixMs("175928847299117063", "snowflake-discord")).toBe(1462015105796);
    expect(toUnixMs("1746864807736246272", "snowflake-twitter")).toBe(1705320000000);
  });

  it("throws a clear error on bad input", () => {
    expect(() => toUnixMs("xyz", "filetime")).toThrow(/FILETIME/);
    expect(() => toUnixMs("-1", "filetime")).toThrow();
    expect(() => toUnixMs("", "webkit")).toThrow();
    expect(() => toUnixMs("1.5.2", "cocoa")).toThrow();
    expect(() => toUnixMs("5f1d7a4e", "objectid")).toThrow(/24 hex/);
    expect(() => toUnixMs("abc", "snowflake-discord")).toThrow();
    expect(() => toUnixMs("18446744073709551616", "snowflake-twitter")).toThrow();
    expect(() => toUnixMs("999999999999999999999999", "filetime")).toThrow(/range/);
  });
});

describe("fromUnixMs", () => {
  it("writes each format", () => {
    const ms = 1705320000000; // 2024-01-15T12:00:00Z
    expect(fromUnixMs(ms, "filetime")).toBe("133497936000000000");
    expect(fromUnixMs(ms, "webkit")).toBe("13349793600000000");
    expect(fromUnixMs(ms, "cocoa")).toBe("727012800");
    expect(fromUnixMs(ms + 250, "cocoa")).toBe("727012800.25");
    expect(fromUnixMs(ms, "objectid")).toBe("65a51e400000000000000000");
    expect(fromUnixMs(ms, "snowflake-twitter")).toBe("1746864807736246272");
    expect(fromUnixMs(ms, "snowflake-discord")).toBe("1196423538278400000");
  });

  it("writes negative Cocoa seconds before 2001", () => {
    expect(fromUnixMs(0, "cocoa")).toBe("-978307200");
    expect(fromUnixMs(-500, "cocoa")).toBe("-978307200.5");
  });

  it("throws when the time is outside the format", () => {
    expect(() => fromUnixMs(Date.UTC(1500, 0, 1), "filetime")).toThrow(/range/);
    expect(() => fromUnixMs(-1000, "objectid")).toThrow(/range/);
    expect(() => fromUnixMs(Date.UTC(2010, 0, 1), "snowflake-discord")).toThrow(/range/);
  });

  it.each(EPOCH_FORMATS.map((format) => format.id))("round-trips %s at three dates", (format: EpochFormat) => {
    for (const ms of [Date.UTC(2016, 3, 30, 11, 18, 25), Date.UTC(2024, 0, 15, 12), Date.UTC(2030, 6, 1, 8, 30)]) {
      expect(toUnixMs(fromUnixMs(ms, format), format)).toBe(ms);
    }
  });
});

describe("detectEpochFormat", () => {
  it("finds an ObjectId and an 18-digit FILETIME", () => {
    expect(detectEpochFormat("5f1d7a4e0000000000000000")).toBe("objectid");
    expect(detectEpochFormat(' ObjectId("5f1d7a4e0000000000000000") ')).toBe("objectid");
    expect(detectEpochFormat("133497936000000000")).toBe("filetime");
  });

  it("returns null for anything else", () => {
    expect(detectEpochFormat("1705320000")).toBeNull();
    expect(detectEpochFormat("hello")).toBeNull();
    expect(detectEpochFormat("5f1d7a4e000000000000000g")).toBeNull();
  });
});
