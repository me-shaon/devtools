/**
 * The paste check for the User-Agent Parser. The clipboard detector imports this file,
 * so it stays small and does not import ua-parser-js or the bot list.
 */

/** A known crawler or HTTP client token with a version at the start, such as curl/8.4.0. */
const CLIENT_TOKEN = /^(curl|wget|python-(requests|urllib|httpx)|go-http-client|okhttp|axios|node-fetch|undici|postmanruntime|insomnia|apache-httpclient|libwww-perl|java|[\w-]*bot)\/\d/i;

/**
 * True for one line that starts with Mozilla/5.0, or with a known client token such as
 * curl/8.4.0. Used to suggest the User-Agent Parser for a paste.
 */
export function looksLikeUserAgent(text: string): boolean {
  const line = text.trim();
  if (!line || line.length >= 1024 || /[\r\n]/.test(line)) return false;
  if (/^Mozilla\/5\.0[ (]/.test(line)) return true;
  return CLIENT_TOKEN.test(line);
}
