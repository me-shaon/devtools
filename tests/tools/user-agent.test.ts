import { describe, expect, it } from "vitest";
import { detectBot, looksLikeUserAgent, parseUserAgent, parseUserAgentLines } from "@/utils/user-agent";

const CHROME_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1";
const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const GOOGLEBOT_SMARTPHONE =
  "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.204 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

describe("parseUserAgent", () => {
  it("parses Chrome on Windows 10 x64", () => {
    const ua = parseUserAgent(CHROME_WINDOWS);
    expect(ua.browser).toMatchObject({ name: "Chrome", version: "120.0.0.0", major: "120" });
    expect(ua.engine.name).toBe("Blink");
    expect(ua.os).toMatchObject({ name: "Windows", version: "10" });
    expect(ua.cpu.architecture).toBe("amd64");
    expect(ua.device.type).toBeUndefined();
    expect(ua.bot).toBeUndefined();
  });

  it("parses Safari on an iPhone", () => {
    const ua = parseUserAgent(SAFARI_IPHONE);
    expect(ua.browser.name).toBe("Mobile Safari");
    expect(ua.os).toMatchObject({ name: "iOS", version: "17.1" });
    expect(ua.device).toMatchObject({ type: "mobile", vendor: "Apple", model: "iPhone" });
  });

  it("parses Firefox on Linux", () => {
    const ua = parseUserAgent(FIREFOX_LINUX);
    expect(ua.browser.name).toBe("Firefox");
    expect(ua.engine.name).toBe("Gecko");
    expect(ua.os.name).toBe("Linux");
  });

  it("names crawlers and HTTP clients", () => {
    expect(parseUserAgent(GOOGLEBOT).bot).toBe("Googlebot");
    expect(parseUserAgent(GOOGLEBOT_SMARTPHONE).bot).toBe("Googlebot");
    expect(parseUserAgent("curl/8.4.0").bot).toBe("curl");
    expect(parseUserAgent("python-requests/2.31.0").bot).toBe("python-requests");
    expect(parseUserAgent("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)").bot).toBe("Bingbot");
  });

  it("returns empty sections for text that is not a user agent", () => {
    const ua = parseUserAgent("hello world");
    expect(ua.browser.name).toBeUndefined();
    expect(ua.os.name).toBeUndefined();
    expect(ua.bot).toBeUndefined();
  });
});

describe("detectBot", () => {
  it("does not flag a normal browser", () => {
    expect(detectBot(SAFARI_IPHONE)).toBeUndefined();
    expect(detectBot(FIREFOX_LINUX)).toBeUndefined();
  });
});

describe("parseUserAgentLines", () => {
  it("parses each non-empty line and caps the count", () => {
    expect(parseUserAgentLines(`${CHROME_WINDOWS}\n\n  ${SAFARI_IPHONE}  \n`).items.map((r) => r.ua)).toEqual([CHROME_WINDOWS, SAFARI_IPHONE]);
    const many = parseUserAgentLines(Array.from({ length: 205 }, () => "curl/8.4.0").join("\n"), 200);
    expect(many.items).toHaveLength(200);
    expect(many.total).toBe(205);
  });
});

describe("looksLikeUserAgent", () => {
  it("accepts browser and client user agents", () => {
    expect(looksLikeUserAgent(CHROME_WINDOWS)).toBe(true);
    expect(looksLikeUserAgent(GOOGLEBOT)).toBe(true);
    expect(looksLikeUserAgent("curl/8.4.0")).toBe(true);
    expect(looksLikeUserAgent("Googlebot/2.1 (+http://www.google.com/bot.html)")).toBe(true);
  });

  it("rejects other text", () => {
    expect(looksLikeUserAgent('{"userAgent": "Mozilla/5.0"}')).toBe(false);
    expect(looksLikeUserAgent(`${CHROME_WINDOWS}\n${SAFARI_IPHONE}`)).toBe(false);
    expect(looksLikeUserAgent("curl -X POST https://example.com")).toBe(false);
    expect(looksLikeUserAgent(`Mozilla/5.0 ${"x".repeat(1100)}`)).toBe(false);
    expect(looksLikeUserAgent("Mozilla")).toBe(false);
  });
});
