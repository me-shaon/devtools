/**
 * Test for Base64 utilities
 */

import { zipSync } from 'fflate';
import { describe, it, expect } from 'vitest';
import {
  encodeText,
  decodeText,
  isValidBase64,
  toUrlSafe,
  normalizeBase64,
  bytesToBase64,
  base64ToBytes,
  bytesToDataUri,
  parseDataUri,
  extensionForMime,
  sniffFileType,
  sniffMimeType,
  buildBasicAuth,
  parseBasicAuth,
} from '@/utils/base64';

describe('Base64 Utils', () => {
  describe('encodeText', () => {
    it('should encode text to base64', () => {
      const result = encodeText('Hello World');
      expect(result).toBe('SGVsbG8gV29ybGQ=');
    });

    it('should throw error for empty input', () => {
      expect(() => encodeText('')).toThrow('Please enter text to encode.');
      expect(() => encodeText('   ')).toThrow('Please enter text to encode.');
    });

    it('should handle special characters correctly', () => {
      const result = encodeText('Hello 🌟 World!');
      expect(result).toBe('SGVsbG8g8J+MnyBXb3JsZCE=');
    });

    it('should handle newlines and special characters', () => {
      const result = encodeText('Hello\nWorld\t!');
      expect(result).toBe('SGVsbG8KV29ybGQJIQ==');
    });
  });

  describe('decodeText', () => {
    it('should decode base64 to text', () => {
      const result = decodeText('SGVsbG8gV29ybGQ=');
      expect(result).toBe('Hello World');
    });

    it('should throw error for empty input', () => {
      expect(() => decodeText('')).toThrow('Please enter Base64 to decode.');
      expect(() => decodeText('   ')).toThrow('Please enter Base64 to decode.');
    });

    it('should throw error for invalid base64', () => {
      expect(() => decodeText('invalid-base64!@#')).toThrow();
    });

    it('should decode special characters correctly', () => {
      const result = decodeText('SGVsbG8g8J+MnyBXb3JsZCE=');
      expect(result).toBe('Hello 🌟 World!');
    });
  });

  describe('isValidBase64', () => {
    it('should validate correct base64 strings', () => {
      expect(isValidBase64('SGVsbG8gV29ybGQ=')).toBe(true);
      expect(isValidBase64('dGVzdA==')).toBe(true);
      expect(isValidBase64('SGVsbG8g8J+MnyBXb3JsZCE=')).toBe(true);
    });

    it('should reject invalid base64 strings', () => {
      expect(isValidBase64('invalid!@#')).toBe(false);
      expect(isValidBase64('')).toBe(false);
    });

    it('should handle edge cases', () => {
      expect(isValidBase64('QQ==')).toBe(true); // 'A' encoded
      expect(isValidBase64('QUI=')).toBe(true); // 'AB' encoded
      expect(isValidBase64('QUJD')).toBe(true); // 'ABC' encoded
    });
  });

  describe('URL-safe', () => {
    it('encodes with - and _ and no padding', () => {
      expect(encodeText('???>>>', { urlSafe: true })).toBe('Pz8_Pj4-');
      expect(encodeText('???>>>')).toBe('Pz8/Pj4+');
      expect(encodeText('a', { urlSafe: true })).toBe('YQ');
    });

    it('decodes standard and URL-safe input, padded or not', () => {
      expect(decodeText('Pz8_Pj4-')).toBe('???>>>');
      expect(decodeText('Pz8/Pj4+')).toBe('???>>>');
      expect(decodeText('YQ')).toBe('a');
      expect(decodeText('YQ==')).toBe('a');
    });

    it('round-trips Unicode', () => {
      const text = 'héllo 世界 🌟';
      expect(decodeText(encodeText(text, { urlSafe: true }))).toBe(text);
      expect(decodeText(encodeText(text))).toBe(text);
    });

    it('ignores whitespace and rejects bad input', () => {
      expect(decodeText('SGVs\nbG8=')).toBe('Hello');
      expect(() => normalizeBase64('A')).toThrow('Invalid Base64 format');
      expect(() => normalizeBase64('ab$d')).toThrow('Invalid Base64 format');
    });

    it('converts to URL-safe form', () => {
      expect(toUrlSafe('Pz8/Pj4+==')).toBe('Pz8_Pj4-');
    });
  });

  describe('bytes and data URIs', () => {
    it('round-trips binary bytes', () => {
      const bytes = new Uint8Array([0, 255, 128, 1, 2, 250]);
      expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
      expect(Array.from(base64ToBytes(bytesToBase64(bytes, { urlSafe: true })))).toEqual(
        Array.from(bytes)
      );
    });

    it('handles large byte arrays', () => {
      const bytes = new Uint8Array(100000).map((_, i) => i % 256);
      expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    });

    it('builds and parses data URIs', () => {
      const uri = bytesToDataUri(new TextEncoder().encode('hi'), 'text/plain');
      expect(uri).toBe('data:text/plain;base64,aGk=');
      expect(parseDataUri(uri)).toEqual({ mimeType: 'text/plain', base64: 'aGk=' });
      expect(parseDataUri('data:text/plain;charset=utf-8;base64,aGk=')?.base64).toBe('aGk=');
      expect(parseDataUri('aGk=')).toBeNull();
    });

    it('picks extensions and sniffs file types', () => {
      expect(extensionForMime('image/png')).toBe('png');
      expect(extensionForMime('foo/bar')).toBe('bin');
      expect(sniffMimeType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('image/png');
      expect(sniffMimeType(new Uint8Array([1, 2, 3]))).toBeNull();
    });

    it('does not take short text for a file with a two-byte signature', () => {
      const text = (value: string) => new TextEncoder().encode(value);
      expect(sniffMimeType(text('BM'))).toBeNull();
      expect(sniffMimeType(text('MZ hello world text'))).toBeNull();
      expect(sniffMimeType(text('BMW and Mazda, in a long line of plain text.'))).toBeNull();
      // A real BMP header has zero bytes after the size field.
      const bmp = new Uint8Array(54);
      bmp.set([0x42, 0x4d, 0x36, 0x00, 0x00, 0x00]);
      expect(sniffFileType(bmp)).toEqual({ mime: 'image/bmp', ext: 'bmp' });
      // Three-byte and longer signatures still match text-like data.
      expect(sniffFileType(text('%PDF-1.7\n'))).toEqual({ mime: 'application/pdf', ext: 'pdf' });
      expect(sniffMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    });

    it('gives the extension of a refined ZIP type', () => {
      const docx = zipSync({ '[Content_Types].xml': new Uint8Array(1), 'word/document.xml': new Uint8Array(1) });
      expect(sniffFileType(docx)?.ext).toBe('docx');
      expect(sniffFileType(zipSync({ 'a.txt': new Uint8Array(1) }))?.ext).toBe('zip');
    });

    it('rejects non UTF-8 data as text', () => {
      expect(() => decodeText(bytesToBase64(new Uint8Array([0xff, 0xfe, 0xfd])))).toThrow(
        'not valid UTF-8'
      );
    });
  });
});

describe('Basic auth', () => {
  it('builds the RFC 7617 example header', () => {
    const result = buildBasicAuth('Aladdin', 'open sesame');
    expect(result.token).toBe('QWxhZGRpbjpvcGVuIHNlc2FtZQ==');
    expect(result.header).toBe('Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==');
    expect(result.curl).toBe("-u 'Aladdin:open sesame'");
  });

  it('encodes the credentials as UTF-8 (RFC 7617 section 2.1)', () => {
    expect(buildBasicAuth('test', '123\u00a3').token).toBe('dGVzdDoxMjPCow==');
  });

  it('rejects a user name with a colon', () => {
    expect(() => buildBasicAuth('a:b', 'x')).toThrow('The user name cannot contain a colon (RFC 7617).');
  });

  it('shell-quotes the curl option', () => {
    expect(buildBasicAuth("o'neil", "it's $HOME").curl).toBe("-u 'o'\\''neil:it'\\''s $HOME'");
  });

  it('parses a header, a bare scheme, or a bare token', () => {
    const expected = { user: 'Aladdin', password: 'open sesame' };
    expect(parseBasicAuth('Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==')).toEqual(expected);
    expect(parseBasicAuth('authorization:basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==')).toEqual(expected);
    expect(parseBasicAuth('basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==')).toEqual(expected);
    expect(parseBasicAuth('  QWxhZGRpbjpvcGVuIHNlc2FtZQ==\n')).toEqual(expected);
  });

  it('round-trips a password with a colon and UTF-8 text', () => {
    const { token } = buildBasicAuth('j\u00fcrgen', 'a:b:c');
    expect(parseBasicAuth(token)).toEqual({ user: 'j\u00fcrgen', password: 'a:b:c' });
  });

  it('rejects bad input', () => {
    expect(() => parseBasicAuth('   ')).toThrow('Paste a Basic auth header or token.');
    expect(() => parseBasicAuth('aGVsbG8=')).toThrow('The decoded value has no colon.');
    expect(() => parseBasicAuth('Bearer abc.def')).toThrow('The header uses the Bearer scheme, not Basic.');
    expect(() => parseBasicAuth('Basic ***')).toThrow('Invalid Base64 format');
    expect(() => parseBasicAuth('Basic //79')).toThrow('The decoded value is not UTF-8 text.');
  });
});
