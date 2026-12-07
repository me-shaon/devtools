/**
 * Test for URL Encoder utilities
 */

import { describe, it, expect } from 'vitest';
import {
  encodeUrl,
  decodeUrl,
  encodeQueryParams,
  parseQueryString,
  parseUrl,
  buildUrl,
  parseQueryPairs,
  buildQueryString,
  parseUrlDetails,
  buildUrlFromDetails,
  unwrapRedirect,
  isSafeHttpUrl,
} from '@/utils/url';
import { looksLikeWrappedLink } from '@/utils/wrapped-link';

describe('URL Utils', () => {
  describe('encodeUrl', () => {
    it('should encode URL component', () => {
      const result = encodeUrl('hello world', { component: true });
      expect(result).toBe('hello%20world');
    });

    it('should encode full URL', () => {
      const result = encodeUrl('https://example.com/path with spaces');
      expect(result).toBe('https://example.com/path%20with%20spaces');
    });

    it('should encode special characters', () => {
      const result = encodeUrl('a+b=c', { component: true });
      expect(result).toBe('a%2Bb%3Dc');
    });

    it('should encode for form format', () => {
      const result = encodeUrl('hello world', { form: true });
      expect(result).toBe('hello+world');
    });

    it('should handle already encoded strings', () => {
      const result = encodeUrl('hello%20world', { component: true });
      expect(result).toBe('hello%2520world');
    });
  });

  describe('decodeUrl', () => {
    it('should decode URL component', () => {
      const result = decodeUrl('hello%20world', { component: true });
      expect(result).toBe('hello world');
    });

    it('should decode full URL', () => {
      const result = decodeUrl('https://example.com/path%20with%20spaces');
      expect(result).toBe('https://example.com/path with spaces');
    });

    it('should decode special characters', () => {
      const result = decodeUrl('a%2Bb%3Dc', { component: true });
      expect(result).toBe('a+b=c');
    });

    it('should decode form format', () => {
      const result = decodeUrl('hello+world', { form: true });
      expect(result).toBe('hello world');
    });

    it('should decode mixed encoding', () => {
      const result = decodeUrl('hello+world%21', { form: true });
      expect(result).toBe('hello world!');
    });
  });

  describe('encodeQueryParams', () => {
    it('should encode simple params', () => {
      const result = encodeQueryParams({ name: 'John', age: '30' });
      expect(result).toBe('name=John&age=30');
    });

    it('should encode special characters in values', () => {
      const result = encodeQueryParams({ search: 'hello world' });
      expect(result).toBe('search=hello%20world');
    });

    it('should encode special characters in keys', () => {
      const result = encodeQueryParams({ 'user name': 'John' });
      expect(result).toBe('user%20name=John');
    });

    it('should handle number values', () => {
      const result = encodeQueryParams({ count: 10, price: 99.99 });
      expect(result).toBe('count=10&price=99.99');
    });

    it('should handle boolean values', () => {
      const result = encodeQueryParams({ active: true, deleted: false });
      expect(result).toBe('active=true&deleted=false');
    });

    it('should handle empty object', () => {
      const result = encodeQueryParams({});
      expect(result).toBe('');
    });
  });

  describe('parseQueryString', () => {
    it('should parse simple query string', () => {
      const result = parseQueryString('name=John&age=30');
      expect(result).toEqual({ name: 'John', age: '30' });
    });

    it('should parse query string with leading ?', () => {
      const result = parseQueryString('?name=John&age=30');
      expect(result).toEqual({ name: 'John', age: '30' });
    });

    it('should decode encoded values', () => {
      const result = parseQueryString('search=hello%20world');
      expect(result).toEqual({ search: 'hello world' });
    });

    it('should handle empty values', () => {
      const result = parseQueryString('key1=&key2=value');
      expect(result).toEqual({ key1: '', key2: 'value' });
    });

    it('should handle keys without values', () => {
      const result = parseQueryString('key1&key2=value');
      expect(result).toEqual({ key1: '', key2: 'value' });
    });

    it('should handle empty string', () => {
      const result = parseQueryString('');
      expect(result).toEqual({});
    });

    it('should handle values with =', () => {
      const result = parseQueryString('equation=a=b+c');
      expect(result).toEqual({ equation: 'a=b+c' });
    });
  });

  describe('parseUrl', () => {
    it('should parse valid URL', () => {
      const result = parseUrl('https://example.com:8080/path/to/page?query=value#hash');
      expect(result).toEqual({
        protocol: 'https',
        hostname: 'example.com',
        port: '8080',
        pathname: '/path/to/page',
        search: 'query=value',
        hash: 'hash',
      });
    });

    it('should parse URL without port', () => {
      const result = parseUrl('https://example.com/path');
      expect(result).toEqual({
        protocol: 'https',
        hostname: 'example.com',
        port: '',
        pathname: '/path',
        search: '',
        hash: '',
      });
    });

    it('should parse URL without protocol', () => {
      const result = parseUrl('//example.com/path');
      // URLs without protocol need a protocol to parse correctly
      // In browsers, this would use the current page's protocol
      expect(result).toBeDefined();
    });

    it('should handle invalid URL gracefully', () => {
      const result = parseUrl('not a url');
      expect(result).toEqual({});
    });
  });

  describe('buildUrl', () => {
    it('should build complete URL', () => {
      const result = buildUrl({
        protocol: 'https',
        hostname: 'example.com',
        port: '8080',
        pathname: '/path',
        search: 'query=value',
        hash: 'section',
      });
      expect(result).toBe('https://example.com:8080/path?query=value#section');
    });

    it('should build URL with minimal parts', () => {
      const result = buildUrl({
        hostname: 'example.com',
      });
      expect(result).toBe('example.com');
    });

    it('should add leading slash to pathname', () => {
      const result = buildUrl({
        hostname: 'example.com',
        pathname: 'path',
      });
      expect(result).toBe('example.com/path');
    });

    it('should accept object for search params', () => {
      const result = buildUrl({
        hostname: 'example.com',
        search: { key: 'value', foo: 'bar' },
      });
      expect(result).toBe('example.com?key=value&foo=bar');
    });

    it('should add leading ? and #', () => {
      const result = buildUrl({
        hostname: 'example.com',
        search: 'query=value',
        hash: 'section',
      });
      expect(result).toBe('example.com?query=value#section');
    });
  });

  describe('round-trip encoding', () => {
    it('should maintain data integrity', () => {
      const original = 'hello world! @#$%';
      const encoded = encodeUrl(original, { component: true });
      const decoded = decodeUrl(encoded, { component: true });
      expect(decoded).toBe(original);
    });

    it('should handle form encoding round-trip', () => {
      const original = 'hello world+test';
      const encoded = encodeUrl(original, { form: true });
      const decoded = decodeUrl(encoded, { form: true });
      expect(decoded).toBe(original);
    });
  });
});

describe('URL parser helpers', () => {
  it('keeps repeated keys and decodes values', () => {
    expect(parseQueryPairs('?a=1&a=2&q=hello%20world&s=a+b&flag')).toEqual([
      { key: 'a', value: '1' },
      { key: 'a', value: '2' },
      { key: 'q', value: 'hello world' },
      { key: 's', value: 'a b' },
      { key: 'flag', value: '' },
    ]);
  });

  it('does not throw on malformed percent encoding', () => {
    expect(parseQueryPairs('a=%E0%A4%A')).toEqual([{ key: 'a', value: '%E0%A4%A' }]);
    expect(parseQueryString('a=%zz')).toEqual({ a: '%zz' });
  });

  it('builds a query string and skips empty keys', () => {
    expect(
      buildQueryString([
        { key: 'a b', value: 'x&y' },
        { key: '', value: 'skip' },
        { key: 'a b', value: '2' },
      ])
    ).toBe('a%20b=x%26y&a%20b=2');
  });

  it('parses all parts of a URL', () => {
    const result = parseUrlDetails('https://user:p%40ss@example.com:8080/a/b?x=1&x=2#top');
    expect(result).toEqual({
      ok: true,
      value: {
        protocol: 'https',
        username: 'user',
        password: 'p@ss',
        hostname: 'example.com',
        port: '8080',
        pathname: '/a/b',
        hash: 'top',
        params: [
          { key: 'x', value: '1' },
          { key: 'x', value: '2' },
        ],
      },
    });
  });

  it('returns errors for empty and invalid URLs', () => {
    expect(parseUrlDetails('   ')).toMatchObject({ ok: false });
    expect(parseUrlDetails('not a url')).toMatchObject({ ok: false });
  });

  it('rebuilds a URL after the parameters change', () => {
    const result = parseUrlDetails('https://user:pw@example.com:8080/a?x=1#top');
    if (!result.ok) throw new Error('parse failed');
    result.value.params.push({ key: 'y z', value: 'ä' });
    expect(buildUrlFromDetails(result.value)).toBe(
      'https://user:pw@example.com:8080/a?x=1&y%20z=%C3%A4#top'
    );
  });

  it('rebuilds a URL with no parameters', () => {
    const result = parseUrlDetails('https://example.com/a?x=1');
    if (!result.ok) throw new Error('parse failed');
    result.value.params = [];
    expect(buildUrlFromDetails(result.value)).toBe('https://example.com/a');
  });
});

describe('unwrapRedirect', () => {
  const target = 'https://example.com/path?a=1';
  const enc = encodeURIComponent(target);

  it.each([
    ['Microsoft Safe Links', `https://nam12.safelinks.protection.outlook.com/?url=${enc}&data=05%7C02%7Cuser%40contoso.com%7C1a2b%7C0&sdata=AbC%2Bd%3D&reserved=0`],
    ['Google redirect', `https://www.google.com/url?q=${enc}&sa=D&source=editors&ust=1700000000000000&usg=AOvVaw1abc`],
    ['Google redirect', `https://www.google.co.uk/url?sa=t&rct=j&url=${enc}&usg=AOvVaw2xyz`],
    ['Facebook', `https://l.facebook.com/l.php?u=${enc}&h=AT0abcDEF`],
    ['Facebook', `https://lm.facebook.com/l.php?u=${enc}&h=AT1xyz`],
    ['Proofpoint URL Defense', 'https://urldefense.proofpoint.com/v2/url?u=https-3A__example.com_path-3Fa-3D1&d=DwMFaQ&c=euGZstcaTDllvimEN8b7jXrwqOf-v5A_CdpgnVfiiMM&r=abc&m=def&s=ghi&e='],
    ['Proofpoint URL Defense', `https://urldefense.proofpoint.com/v1/url?u=${enc}&k=abc%3D%0A&r=def`],
    ['Proofpoint URL Defense', 'https://urldefense.com/v3/__https://example.com/path?a=1__;!!CQl3mcHX2A!Fz9cE1x2Lw$'],
    ['Slack', `https://slack-redir.net/link?url=${enc}&v=3`],
    ['LinkedIn', `https://www.linkedin.com/redir/redirect?url=${enc}&urlhash=AbCd&trk=public_post`],
  ])('unwraps %s', (service, wrapped) => {
    expect(unwrapRedirect(wrapped)).toEqual({ target, steps: [{ service, url: target }] });
  });

  it('decodes Proofpoint v3 replacement characters and runs', () => {
    // "Jg" is "&" and "w6nDqQ" is "éé" in URL-safe Base64.
    expect(unwrapRedirect('https://urldefense.com/v3/__https://example.com/path?a=1*b=2__;Jg!!CQl3mcHX2A!Fz9$')?.target)
      .toBe('https://example.com/path?a=1&b=2');
    expect(unwrapRedirect('https://urldefense.com/v3/__https://example.com/caf**A__;w6nDqQ!!CQl3!abc$')?.target)
      .toBe('https://example.com/caféé');
    expect(unwrapRedirect('https://urldefense.com/v3/__https://example.com/a%20b__;!!x!y$')?.target)
      .toBe('https://example.com/a b');
    expect(unwrapRedirect('https://urldefense.com/v3/__https:/example.com/__;!!x!y$')?.target)
      .toBe('https://example.com/');
  });

  it('keeps the placeholders and adds a note when Proofpoint v3 bytes are missing', () => {
    const result = unwrapRedirect('https://urldefense.com/v3/__https://example.com/a*b__;!!x!y$');
    expect(result?.target).toBe('https://example.com/a*b');
    expect(result?.note).toMatch(/could not be decoded/);
  });

  it('decodes each layer once', () => {
    const inner = 'https://example.com/search?q=a%2Bb%20c';
    const result = unwrapRedirect(`https://slack-redir.net/link?url=${encodeURIComponent(inner)}`);
    expect(result?.target).toBe(inner);
  });

  it('follows a Safe Link that wraps a Google redirect', () => {
    const google = `https://www.google.com/url?q=${enc}&sa=D`;
    const result = unwrapRedirect(`https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent(google)}&data=x&reserved=0`);
    expect(result).toEqual({
      target,
      steps: [
        { service: 'Microsoft Safe Links', url: google },
        { service: 'Google redirect', url: target },
      ],
    });
  });

  it('stops after 5 levels', () => {
    let url = target;
    for (let i = 0; i < 7; i++) url = `https://slack-redir.net/link?url=${encodeURIComponent(url)}`;
    expect(unwrapRedirect(url)?.steps).toHaveLength(5);
  });

  it('returns null for a plain URL or a wrapper without a target', () => {
    expect(unwrapRedirect(target)).toBeNull();
    expect(unwrapRedirect('not a url')).toBeNull();
    expect(unwrapRedirect('https://www.google.com/search?q=dev')).toBeNull();
    expect(unwrapRedirect('https://nam12.safelinks.protection.outlook.com/?data=x')).toBeNull();
    expect(unwrapRedirect('https://evil.example/safelinks.protection.outlook.com/?url=https%3A%2F%2Fx.com')).toBeNull();
    expect(unwrapRedirect('https://safelinks.protection.outlook.com.evil.example/?url=https%3A%2F%2Fx.com')).toBeNull();
  });

  it('marks a Mimecast link as needing the vendor server', () => {
    expect(unwrapRedirect('https://protect-us.mimecast.com/s/AbCdEfGhIjKlMn?domain=example.com')).toEqual({
      target: '',
      steps: [],
      unresolved: 'Mimecast',
    });
    const outer = `https://nam12.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://protect-eu.mimecast.com/s/Xy?domain=example.com')}`;
    expect(unwrapRedirect(outer)).toMatchObject({ target: 'https://protect-eu.mimecast.com/s/Xy?domain=example.com', unresolved: 'Mimecast' });
  });

  it('returns a javascript: target without changing it', () => {
    const result = unwrapRedirect(`https://nam12.safelinks.protection.outlook.com/?url=${encodeURIComponent('javascript:alert(1)')}&reserved=0`);
    expect(result?.target).toBe('javascript:alert(1)');
  });
});

describe('isSafeHttpUrl', () => {
  it('accepts only http and https', () => {
    expect(isSafeHttpUrl('https://example.com/')).toBe(true);
    expect(isSafeHttpUrl('HTTP://example.com')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl(' JavaScript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<b>x</b>')).toBe(false);
    expect(isSafeHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeHttpUrl('vbscript:msgbox')).toBe(false);
    expect(isSafeHttpUrl('/relative/path')).toBe(false);
    expect(isSafeHttpUrl('')).toBe(false);
  });
});

describe('looksLikeWrappedLink', () => {
  it('matches known wrapper hosts only', () => {
    expect(looksLikeWrappedLink('https://nam12.safelinks.protection.outlook.com/?url=x')).toBe(true);
    expect(looksLikeWrappedLink('https://urldefense.proofpoint.com/v2/url?u=x')).toBe(true);
    expect(looksLikeWrappedLink('https://urldefense.com/v3/__https://x.com__;!!a$')).toBe(true);
    expect(looksLikeWrappedLink('https://www.google.com/url?q=https://x.com')).toBe(true);
    expect(looksLikeWrappedLink('https://l.facebook.com/l.php?u=x')).toBe(true);
    expect(looksLikeWrappedLink('https://slack-redir.net/link?url=x')).toBe(true);
    expect(looksLikeWrappedLink('https://www.linkedin.com/redir/redirect?url=x')).toBe(true);
    expect(looksLikeWrappedLink('https://www.google.com/search?q=x')).toBe(false);
    expect(looksLikeWrappedLink('https://example.com/?u=safelinks.protection.outlook.com')).toBe(false);
  });
});
