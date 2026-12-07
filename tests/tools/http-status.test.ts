import { describe, expect, it } from "vitest";
import { HTTP_STATUSES, searchStatuses, statusClass } from "@/utils/http-status";

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const IANA_CODES = [
  ...range(100, 103),
  ...range(200, 208),
  226,
  ...range(300, 308),
  ...range(400, 418),
  ...range(421, 426),
  428,
  429,
  431,
  451,
  ...range(500, 508),
  510,
  511,
];

const codes = (list: { code: number }[]) => list.map((s) => s.code);

describe("HTTP_STATUSES", () => {
  it("has unique codes in ascending order", () => {
    const all = codes(HTTP_STATUSES);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual([...all].sort((a, b) => a - b));
  });

  it("has every IANA-registered code as an official entry", () => {
    for (const code of IANA_CODES) {
      const entry = HTTP_STATUSES.find((s) => s.code === code);
      expect(entry, String(code)).toBeDefined();
      expect(entry?.unofficial, String(code)).toBeUndefined();
    }
  });

  it("has a name, summary, details, and spec for each entry", () => {
    for (const entry of HTTP_STATUSES) {
      expect(entry.name.trim(), String(entry.code)).not.toBe("");
      expect(entry.summary.trim(), String(entry.code)).not.toBe("");
      expect(entry.details.trim(), String(entry.code)).not.toBe("");
      expect(entry.spec.trim(), String(entry.code)).not.toBe("");
    }
  });

  it("uses the RFC 9110 names and sections", () => {
    const byCode = (code: number) => HTTP_STATUSES.find((s) => s.code === code);
    expect(byCode(404)).toMatchObject({ name: "Not Found", spec: "RFC 9110 §15.5.5" });
    expect(byCode(413)).toMatchObject({ name: "Content Too Large", spec: "RFC 9110 §15.5.14", formerly: "Payload Too Large" });
    expect(byCode(422)).toMatchObject({ name: "Unprocessable Content", spec: "RFC 9110 §15.5.21" });
    expect(byCode(502)).toMatchObject({ name: "Bad Gateway", spec: "RFC 9110 §15.6.3" });
    expect(byCode(308)).toMatchObject({ name: "Permanent Redirect", spec: "RFC 9110 §15.4.9" });
    expect(byCode(429)).toMatchObject({ name: "Too Many Requests", spec: "RFC 6585 §4" });
    expect(byCode(451)?.spec).toBe("RFC 7725 §3");
    expect(byCode(425)?.spec).toBe("RFC 8470 §5.2");
    expect(byCode(103)?.spec).toBe("RFC 8297 §2");
    expect(byCode(226)?.spec).toBe("RFC 3229 §10.4.1");
    expect(byCode(418)?.name).toBe("I'm a teapot");
  });

  it("does not use em dashes in any text", () => {
    for (const entry of HTTP_STATUSES) {
      expect(`${entry.name} ${entry.summary} ${entry.details}`, String(entry.code)).not.toContain("—");
    }
  });
});

describe("statusClass", () => {
  it("returns the class of a code", () => {
    expect(statusClass(101)).toBe("Informational");
    expect(statusClass(204)).toBe("Success");
    expect(statusClass(308)).toBe("Redirection");
    expect(statusClass(451)).toBe("Client error");
    expect(statusClass(599)).toBe("Server error");
  });
});

describe("searchStatuses", () => {
  it("returns all codes for an empty query", () => {
    expect(searchStatuses("")).toHaveLength(HTTP_STATUSES.length);
    expect(searchStatuses("   ")).toHaveLength(HTTP_STATUSES.length);
  });

  it("matches a number prefix", () => {
    const result = codes(searchStatuses("40"));
    expect(result[0]).toBe(400);
    expect(result).toEqual(range(400, 409));
    expect(result.some((c) => c >= 500)).toBe(false);
    expect(codes(searchStatuses("404"))).toEqual([404]);
  });

  it("matches the name, summary, and vendor without case", () => {
    expect(codes(searchStatuses("teapot"))).toEqual([418]);
    expect(codes(searchStatuses("NOT FOUND"))).toContain(404);
    expect(codes(searchStatuses("cloudflare"))).toEqual(range(520, 527));
    expect(codes(searchStatuses("nginx"))).toEqual([444, 494, 495, 496, 497, 499]);
  });

  it("matches a former name", () => {
    expect(codes(searchStatuses("payload too large"))).toEqual([413]);
  });

  it("matches a class pattern", () => {
    const result = codes(searchStatuses("4xx"));
    expect(result.length).toBeGreaterThan(20);
    expect(result.every((c) => c >= 400 && c <= 499)).toBe(true);
    expect(codes(searchStatuses("5XX")).every((c) => c >= 500 && c <= 599)).toBe(true);
  });
});
