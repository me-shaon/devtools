import UAParser from "ua-parser-js";
export { looksLikeUserAgent } from "./user-agent-detect";

export interface ParsedUserAgent {
  ua: string;
  browser: { name?: string; version?: string; major?: string };
  engine: { name?: string; version?: string };
  os: { name?: string; version?: string };
  /** An undefined type means a desktop computer. */
  device: { type?: string; vendor?: string; model?: string };
  cpu: { architecture?: string };
  /** The crawler or HTTP client name, if the string is from one. */
  bot?: string;
}

/** Crawlers, link previewers, and HTTP clients, most specific first. */
const BOTS: ReadonlyArray<[name: string, pattern: RegExp]> = [
  ["Googlebot", /googlebot/i],
  ["Google-InspectionTool", /google-inspectiontool/i],
  ["AdsBot-Google", /adsbot-google/i],
  ["Bingbot", /bingbot/i],
  ["DuckDuckBot", /duckduckbot/i],
  ["YandexBot", /yandex(bot|images)/i],
  ["Baiduspider", /baiduspider/i],
  ["Applebot", /applebot/i],
  ["GPTBot", /gptbot/i],
  ["ChatGPT-User", /chatgpt-user/i],
  ["ClaudeBot", /claudebot|claude-web/i],
  ["PerplexityBot", /perplexitybot/i],
  ["CCBot", /ccbot/i],
  ["AhrefsBot", /ahrefsbot/i],
  ["SemrushBot", /semrushbot/i],
  ["facebookexternalhit", /facebookexternalhit|facebookcatalog/i],
  ["Twitterbot", /twitterbot/i],
  ["LinkedInBot", /linkedinbot/i],
  ["Slackbot", /slackbot|slack-imgproxy/i],
  ["Discordbot", /discordbot/i],
  ["TelegramBot", /telegrambot/i],
  ["WhatsApp", /^whatsapp\//i],
  ["curl", /^curl\//i],
  ["Wget", /^wget\//i],
  ["python-requests", /^python-requests\//i],
  ["Python urllib", /^python-urllib\//i],
  ["aiohttp", /aiohttp\//i],
  ["httpx", /^python-httpx\//i],
  ["Go-http-client", /^go-http-client\//i],
  ["okhttp", /^okhttp\//i],
  ["axios", /^axios\//i],
  ["node-fetch", /^node-fetch/i],
  ["undici", /^undici/i],
  ["PostmanRuntime", /^postmanruntime\//i],
  ["insomnia", /^insomnia\//i],
  ["Java HTTP client", /^java(-http-client)?\//i],
  ["Apache-HttpClient", /^apache-httpclient\//i],
  ["libwww-perl", /^libwww-perl\//i],
  ["HeadlessChrome", /headlesschrome/i],
];

/** Returns the name of a crawler or HTTP client, or undefined for a normal browser. */
export function detectBot(ua: string): string | undefined {
  return BOTS.find(([, pattern]) => pattern.test(ua))?.[0];
}

/** Copies only the set fields, so the JSON result has no empty keys. */
const pick = <T extends object>(source: T, keys: readonly (keyof T)[]) => {
  const out: Partial<T> = {};
  for (const key of keys) if (source[key] !== undefined) out[key] = source[key];
  return out;
};

/** Parses one User-Agent string with ua-parser-js 1.x and a local bot list. */
export function parseUserAgent(ua: string): ParsedUserAgent {
  const text = ua.trim();
  const result = new UAParser(text).getResult();
  const parsed: ParsedUserAgent = {
    ua: text,
    browser: pick(result.browser, ["name", "version", "major"]),
    engine: pick(result.engine, ["name", "version"]),
    os: pick(result.os, ["name", "version"]),
    device: pick(result.device, ["type", "vendor", "model"]),
    cpu: pick(result.cpu, ["architecture"]),
  };
  const bot = detectBot(text);
  if (bot) parsed.bot = bot;
  return parsed;
}

/** Parses each non-empty line, up to `limit` lines. `total` counts all non-empty lines. */
export function parseUserAgentLines(text: string, limit = 200): { items: ParsedUserAgent[]; total: number } {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return { items: lines.slice(0, limit).map(parseUserAgent), total: lines.length };
}
