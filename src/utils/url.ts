/**
 * URL Encoder/Decoder utility functions
 */

export interface UrlEncodeOptions {
  component?: boolean; // Use encodeURIComponent vs encodeURI
  form?: boolean; // Use application/x-www-form-urlencoded format
}

/**
 * Encode a string for use in URLs
 */
export function encodeUrl(input: string, options: UrlEncodeOptions = {}): string {
  const { component = false, form = false } = options;

  if (form) {
    // For form data, encode spaces as + and use encodeURIComponent
    return encodeURIComponent(input).replace(/%20/g, '+');
  }

  if (component) {
    return encodeURIComponent(input);
  }

  return encodeURI(input);
}

/**
 * Decode a URL-encoded string
 */
export function decodeUrl(input: string, options: UrlEncodeOptions = {}): string {
  const { component = false, form = false } = options;

  if (form) {
    // For form data, convert + back to spaces before decoding
    const withSpaces = input.replace(/\+/g, ' ');
    return decodeURIComponent(withSpaces);
  }

  if (component) {
    return decodeURIComponent(input);
  }

  return decodeURI(input);
}

/**
 * Encode all parameters in a URL query string
 */
export function encodeQueryParams(params: Record<string, string | number | boolean>): string {
  const pairs = Object.entries(params).map(([key, value]) => {
    const encodedKey = encodeURIComponent(key);
    const encodedValue = encodeURIComponent(String(value));
    return `${encodedKey}=${encodedValue}`;
  });
  return pairs.join('&');
}

/**
 * Decode a percent-encoded string. Return the input unchanged if it is malformed.
 */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export interface QueryPair {
  key: string;
  value: string;
}

/**
 * Parse a query string into an ordered list of pairs. Repeated keys are kept.
 * A "+" is read as a space (form encoding).
 */
export function parseQueryPairs(queryString: string): QueryPair[] {
  const str = queryString.replace(/^\?/, '');
  if (!str) return [];
  const pairs: QueryPair[] = [];
  for (const part of str.split('&')) {
    if (!part) continue;
    const index = part.indexOf('=');
    const rawKey = index === -1 ? part : part.slice(0, index);
    const rawValue = index === -1 ? '' : part.slice(index + 1);
    pairs.push({
      key: safeDecode(rawKey.replace(/\+/g, ' ')),
      value: safeDecode(rawValue.replace(/\+/g, ' ')),
    });
  }
  return pairs;
}

/**
 * Build a query string (without "?") from an ordered list of pairs.
 * Pairs with an empty key are skipped.
 */
export function buildQueryString(pairs: QueryPair[]): string {
  return pairs
    .filter((pair) => pair.key !== '')
    .map((pair) => `${encodeURIComponent(pair.key)}=${encodeURIComponent(pair.value)}`)
    .join('&');
}

export interface ParsedUrlDetails {
  protocol: string;
  username: string;
  password: string;
  hostname: string;
  port: string;
  pathname: string;
  hash: string;
  params: QueryPair[];
}

export type ParseUrlResult =
  | { ok: true; value: ParsedUrlDetails }
  | { ok: false; error: string };

/**
 * Parse an absolute URL into parts. Return an error message for invalid input.
 */
export function parseUrlDetails(input: string): ParseUrlResult {
  const text = input.trim();
  if (!text) return { ok: false, error: 'Enter a URL to parse.' };
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, error: 'Invalid URL. Include a protocol, for example https://example.com.' };
  }
  return {
    ok: true,
    value: {
      protocol: parsed.protocol.replace(/:$/, ''),
      username: safeDecode(parsed.username),
      password: safeDecode(parsed.password),
      hostname: parsed.hostname,
      port: parsed.port,
      pathname: parsed.pathname,
      hash: parsed.hash.replace(/^#/, ''),
      params: parseQueryPairs(parsed.search),
    },
  };
}

/**
 * Rebuild a URL string from parsed details (use after the parameters are edited).
 */
export function buildUrlFromDetails(details: ParsedUrlDetails): string {
  let url = `${details.protocol}:`;
  const hasHost = details.hostname !== '';
  if (hasHost) {
    url += '//';
    if (details.username) {
      url += encodeURIComponent(details.username);
      if (details.password) url += ':' + encodeURIComponent(details.password);
      url += '@';
    }
    url += details.hostname.includes(':') && !details.hostname.startsWith('[')
      ? `[${details.hostname}]`
      : details.hostname;
    if (details.port) url += ':' + details.port;
  }
  if (details.pathname) {
    url += hasHost && !details.pathname.startsWith('/') ? '/' + details.pathname : details.pathname;
  }
  const query = buildQueryString(details.params);
  if (query) url += '?' + query;
  if (details.hash) url += '#' + details.hash;
  return url;
}

/**
 * Parse a URL query string into an object
 */
export function parseQueryString(queryString: string): Record<string, string> {
  const params: Record<string, string> = {};

  if (!queryString) {
    return params;
  }

  // Remove leading ? if present
  const str = queryString.startsWith('?') ? queryString.slice(1) : queryString;

  str.split('&').forEach((pair) => {
    if (!pair) return;
    const [key, ...valueParts] = pair.split('=');
    const value = valueParts.join('=');
    if (key) {
      params[safeDecode(key)] = value ? safeDecode(value) : '';
    }
  });

  return params;
}

/**
 * Parse a complete URL into its components
 */
export function parseUrl(url: string): {
  protocol?: string;
  hostname?: string;
  port?: string;
  pathname?: string;
  search?: string;
  hash?: string;
} {
  try {
    const parsed = new URL(url);
    return {
      protocol: parsed.protocol.replace(/:$/, ''),
      hostname: parsed.hostname,
      port: parsed.port,
      pathname: parsed.pathname,
      search: parsed.search.replace(/^\?/, ''),
      hash: parsed.hash.replace(/^#/, ''),
    };
  } catch {
    // Fallback for relative URLs or invalid URLs
    return {};
  }
}

/**
 * Build a URL from components
 */
export function buildUrl(parts: {
  protocol?: string;
  hostname?: string;
  port?: string;
  pathname?: string;
  search?: string | Record<string, string | number | boolean>;
  hash?: string;
}): string {
  let url = '';

  if (parts.protocol) {
    url += parts.protocol + '://';
  }

  if (parts.hostname) {
    url += parts.hostname;
  }

  if (parts.port) {
    url += ':' + parts.port;
  }

  if (parts.pathname) {
    url += parts.pathname.startsWith('/') ? parts.pathname : '/' + parts.pathname;
  }

  if (parts.search) {
    if (typeof parts.search === 'string') {
      url += parts.search.startsWith('?') ? parts.search : '?' + parts.search;
    } else {
      url += '?' + encodeQueryParams(parts.search);
    }
  }

  if (parts.hash) {
    url += parts.hash.startsWith('#') ? parts.hash : '#' + parts.hash;
  }

  return url;
}

export interface UnwrapStep {
  /** The service that wrapped the link. */
  service: string;
  /** The URL found inside this layer. */
  url: string;
}

export interface UnwrapResult {
  /** The innermost URL. Empty when the first layer cannot be resolved. */
  target: string;
  steps: UnwrapStep[];
  /** The service whose link needs its own server to resolve. */
  unresolved?: string;
  /** A remark about a partial decode. */
  note?: string;
}

const MAX_UNWRAP_LEVELS = 5;

/** Decode percent-escapes once. Malformed escapes stay as they are. */
function lenientDecode(value: string): string {
  return value.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** Decode URL-safe Base64 (padding optional) as UTF-8. Return null when it is not valid. */
function decodeBase64UrlText(value: string): string | null {
  const clean = value.replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(clean) || clean.length % 4 === 1) return null;
  try {
    const binary = atob(clean.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(clean.length / 4) * 4, '='));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

const PROOFPOINT = 'Proofpoint URL Defense';
const PROOFPOINT_V3 = /^https?:\/\/urldefense(?:\.proofpoint)?\.com\/v3\/__(.+?)__;([^!]*)!/i;
/** "**A" is a run of 2 characters, "**B" of 3, and so on through "**_". */
const V3_RUN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Proofpoint v3: the URL sits between "__" markers. Each "*" stands for one character, and
 * "**X" for a run of characters, taken in order from the Base64 text after ";".
 */
function decodeProofpointV3(match: RegExpMatchArray): { url: string; note?: string } {
  let url = match[1].replace(/^([a-z0-9+.-]+:\/)([^/])/i, '$1/$2');
  url = lenientDecode(url);
  const decoded = decodeBase64UrlText(match[2]);
  const chars = decoded === null ? null : Array.from(decoded);
  let cursor = 0;
  let missing = false;
  const result = url.replace(/\*(\*.)?/g, (token, run: string | undefined) => {
    const length = run ? V3_RUN_ALPHABET.indexOf(run[1]) + 2 : 1;
    if (!chars || length < 1 || (run && length === 1) || cursor + length > chars.length) {
      missing = true;
      return token;
    }
    const text = chars.slice(cursor, cursor + length).join('');
    cursor += length;
    return text;
  });
  return missing ? { url: result, note: 'Some characters could not be decoded. They show as *.' } : { url: result };
}

type Layer = { service: string; url: string; note?: string } | { unresolved: string } | null;

function unwrapOnce(input: string): Layer {
  const v3 = input.match(PROOFPOINT_V3);
  if (v3) return { service: PROOFPOINT, ...decodeProofpointV3(v3) };
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  const params = url.searchParams;
  const found = (service: string, value: string | null): Layer => (value ? { service, url: value } : null);

  if (host.endsWith('.safelinks.protection.outlook.com')) return found('Microsoft Safe Links', params.get('url'));
  if (/^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host) && path === '/url')
    return found('Google redirect', params.get('q') || params.get('url'));
  if ((host === 'l.facebook.com' || host === 'lm.facebook.com') && path === '/l.php') return found('Facebook', params.get('u'));
  if (host === 'urldefense.proofpoint.com') {
    const u = params.get('u');
    if (path === '/v1/url') return found(PROOFPOINT, u);
    if (path === '/v2/url' && u) return found(PROOFPOINT, lenientDecode(u.replace(/-/g, '%').replace(/_/g, '/')));
  }
  if (host === 'slack-redir.net' && path === '/link') return found('Slack', params.get('url'));
  if ((host === 'www.linkedin.com' || host === 'linkedin.com') && path === '/redir/redirect') return found('LinkedIn', params.get('url'));
  if (/^protect-[a-z0-9-]+\.mimecast\.com$/.test(host)) return { unresolved: 'Mimecast' };
  return null;
}

/**
 * Find the real target of a wrapped link without opening it. Follows up to 5 nested wrappers
 * and decodes each layer once. Returns null when the input is not a wrapped link.
 */
export function unwrapRedirect(input: string): UnwrapResult | null {
  let current = input.trim();
  const steps: UnwrapStep[] = [];
  let note: string | undefined;
  while (steps.length < MAX_UNWRAP_LEVELS) {
    const layer = unwrapOnce(current);
    if (!layer) break;
    if ('unresolved' in layer) return { target: steps.length ? current : '', steps, unresolved: layer.unresolved, ...(note ? { note } : {}) };
    steps.push({ service: layer.service, url: layer.url });
    if (layer.note) note = layer.note;
    current = layer.url;
  }
  if (!steps.length) return null;
  return note ? { target: current, steps, note } : { target: current, steps };
}

/** True only for an absolute http or https URL. Other schemes such as javascript: are not safe to open. */
export function isSafeHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value.trim());
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
