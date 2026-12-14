import { describe, expect, it } from "vitest";
import { ALL_TOOLS } from "@/app/toolRegistry";
import { detectPastedContent } from "@/utils/clipboard-detect";

const ids = new Set<string>([...ALL_TOOLS.map((tool) => tool.id), "certificate-decoder", "curl-to-code", "svg-to-css"]);
const first = (text: string) => detectPastedContent(text, ids)[0]?.toolId;

describe("detectPastedContent", () => {
  it("recognises common developer content", () => {
    expect(first("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U")).toBe("jwt-decoder");
    expect(first('{"name": "DevTools", "tools": [1, 2]}')).toBe("json-viewer");
    expect(detectPastedContent("{'name': 'Ada', 'admin': True}", ids)[0]).toMatchObject({ toolId: "json-viewer", label: "a data literal" });
    expect(first('{"id"=>1, :role=>:admin}')).toBe("json-viewer");
    expect(first("550e8400-e29b-41d4-a716-446655440000")).toBe("uuid-generator");
    expect(first("1761562800")).toBe("timestamp");
    expect(first("1761562800123")).toBe("timestamp");
    expect(first("1761562800123456")).toBe("timestamp");
    expect(first("1761562800123456789")).toBe("timestamp");
    expect(first("*/5 * * * *")).toBe("cron-calculator");
    expect(first("0 2 * * * /usr/bin/backup.sh --full")).toBe("cron-calculator");
    expect(first("0 0 12 ? * MON-FRI 2030")).toBe("cron-calculator");
    expect(first("@daily")).toBe("cron-calculator");
    expect(first("#3b82f6")).toBe("color-palette");
    expect(first("oklch(62.3% 0.188 259.8)")).toBe("color-palette");
    expect(first("0xDEADBEEF")).toBe("number-base");
    expect(first("0b1010_1010")).toBe("number-base");
    expect(first("https://example.com/search?q=dev%20tools")).toBe("url-encoder");
    expect(first("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP")).toBe("otp-generator");
    expect(first("SGVsbG8sIERldlRvb2xzIHVzZXJzIQ==")).toBe("base64");
    expect(first("curl -X POST https://api.example.com -d 'a=1'")).toBe("curl-to-code");
    expect(first("SELECT id, name FROM users WHERE id = 1")).toBe("code-formatter");
    expect(first("-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----")).toBe("certificate-decoder");
    expect(first("-----BEGIN PUBLIC KEY-----\nMCow\n-----END PUBLIC KEY-----")).toBe("key-generator");
    expect(first("-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl\n-----END OPENSSH PRIVATE KEY-----")).toBe("key-generator");
    expect(first("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBfYyoCo5kOuXXv58SdYgyMjzLnASszHpiVe7kzvD7mC me@laptop")).toBe("key-generator");
    expect(first('a:1:{s:4:"name";s:3:"bob";}')).toBe("php-tools");
    expect(first('user|s:3:"bob";')).toBe("php-tools");
    expect(first("<?php\nreturn [\n    'debug' => true,\n];")).toBe("php-tools");
    expect(first("array('a' => 1)")).toBe("php-tools");
  });

  it("recognises compressed data in Base64", () => {
    expect(detectPastedContent("H4sIAAAAAAAAE6tWykvMTVWyUipKzUlNLE5V0lEqSy0qzszPU7IyrAUAtwLMOh4AAAA=", ids)[0]).toMatchObject({ toolId: "compression", label: "GZIP data" });
    expect(first("H4sIAAAAAAAAE6tWykvMTVWyUipKzUlNLE5V0lEq\nSy0qzszPU7IyrAUAtwLMOh4AAAA=")).toBe("compression");
    expect(first("SDRzSUFBQUFBQUFBRTZ0V3lrdk1UVld5VWlwS3pVbE5MRTVWMGxFcVN5MHF6c3pQVTdJeXJBVUF0d0xNT2g0QUFBQT0=")).toBe("compression");
    expect(detectPastedContent("eJzLSM3JyVfIQCcBaAMIsQ==", ids)[0]).toMatchObject({ toolId: "compression", label: "zlib data" });
    expect(first("eJustSomeWordsThatLookLikeBase64")).not.toBe("compression");
  });

  it("sends pasted HAR JSON to the HAR viewer", () => {
    const har = '{"log": {"version": "1.2", "creator": {"name": "WebInspector"}, "entries": [{"request": {"method": "GET", "url": "https://example.com/"}}]}}';
    expect(detectPastedContent(har, ids)[0]).toMatchObject({ toolId: "har-viewer", label: "a HAR file" });
    expect(first('{"log": "just a message"}')).toBe("json-viewer");
  });

  it("sends pasted email headers to the header analyzer", () => {
    const headers = "Delivered-To: bob@example.org\nReceived: from a.example by b.example; Tue, 10 Mar 2026 16:00:00 +0000\nSubject: Hi";
    expect(detectPastedContent(headers, ids)[0]).toMatchObject({ toolId: "email-headers", label: "email headers" });
    expect(first("Authentication-Results: mx.example;\n spf=pass smtp.mailfrom=a.example")).toBe("email-headers");
    expect(first("name: Received\nvalue: 1")).not.toBe("email-headers");
  });

  it("sends IP blocks and IPv6 addresses to the CIDR calculator", () => {
    expect(detectPastedContent("10.0.0.0/8", ids)[0]).toMatchObject({ toolId: "ip-cidr", label: "a CIDR block" });
    expect(detectPastedContent("fe80::1", ids)[0]).toMatchObject({ toolId: "ip-cidr", label: "an IPv6 address" });
    expect(detectPastedContent("192.168.1.10 255.255.255.0", ids)[0]).toMatchObject({ toolId: "ip-cidr", label: "an IPv4 address and netmask" });
    expect(first("1.2.3.4")).toBeUndefined();
    expect(first("12:30:45")).toBeUndefined();
    expect(first("300.0.0.0/8")).toBeUndefined();
  });

  it("recognises TOON before YAML", () => {
    expect(detectPastedContent("users[2]{id,name}:\n  1,Ada\n  2,Bob", ids)[0]).toMatchObject({ toolId: "yaml-json", label: "TOON" });
    expect(detectPastedContent("name: demo\ntags[2]: a,b", ids)[0]).toMatchObject({ toolId: "yaml-json", label: "TOON" });
    expect(detectPastedContent("name: demo\nversion: 1", ids)[0]).toMatchObject({ toolId: "yaml-json", label: "YAML" });
  });

  it("recognises file modes and chmod commands", () => {
    expect(first("-rwxr-xr-x")).toBe("chmod-calculator");
    expect(first("drwxrwxrwt")).toBe("chmod-calculator");
    expect(detectPastedContent("sudo chmod -R 755 /var/www", ids)[0]).toMatchObject({ toolId: "chmod-calculator", label: "a chmod command" });
    expect(first("chmod --recursive u+x,go-w ./bin")).toBe("chmod-calculator");
    expect(first("chmod 755")).toBeUndefined();
  });

  it("ignores plain text, hex digests, and numbers that are not timestamps", () => {
    expect(first("hello world")).toBeUndefined();
    expect(first("d41d8cd98f00b204e9800998ecf8427e")).toBeUndefined();
    expect(first("42")).toBeUndefined();
    expect(first("9999999999999")).toBeUndefined();
    expect(first("3232235777")).not.toBe("ip-cidr");
    expect(first("0xC0A80101")).not.toBe("ip-cidr");
    expect(first("abcdefghijklmnopqrst")).toBeUndefined();
  });

  it("sends a docker run command to Docker Run to Compose", () => {
    expect(detectPastedContent("docker run -d -p 8080:80 nginx", ids)).toEqual([{ toolId: "docker-compose", label: "a docker run command", score: 95 }]);
    expect(first("sudo docker container run redis")).toBe("docker-compose");
    expect(first("podman run --rm alpine sh")).toBe("docker-compose");
    expect(first("docker run \\\n  --name web \\\n  nginx")).toBe("docker-compose");
    expect(first("docker run curlimages/curl curl https://example.com")).toBe("docker-compose");
    expect(first("curl https://example.com && docker run nginx")).toBe("curl-to-code");
    expect(first("docker ps -a")).toBeUndefined();
  });

  it("sends a user agent to the User-Agent Parser", () => {
    const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    expect(detectPastedContent(chrome, ids)).toEqual([{ toolId: "user-agent", label: "a user agent", score: 70 }]);
    expect(first("curl/8.4.0")).toBe("user-agent");
    expect(first("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")).toBe("user-agent");
    expect(first("curl -X GET https://example.com -A 'Mozilla/5.0'")).toBe("curl-to-code");
    expect(first('{"userAgent": "Mozilla/5.0 (X11; Linux x86_64)"}')).toBe("json-viewer");
    expect(first("https://example.com/?ua=Mozilla/5.0")).toBe("url-encoder");
    expect(detectPastedContent(`${chrome}\n${chrome}`, ids).map((s) => s.toolId)).not.toContain("user-agent");
  });

  it("sends a wrapped link to the URL Encoder", () => {
    const wrapped = { toolId: "url-encoder", label: "a wrapped link", score: 82 };
    expect(detectPastedContent("https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2F&data=05%7C02&reserved=0", ids)).toEqual([wrapped]);
    expect(detectPastedContent("https://urldefense.com/v3/__https://example.com/__;!!CQl3mcHX2A!Fz9$", ids)).toEqual([wrapped]);
    expect(detectPastedContent("https://www.google.com/url?q=https://example.com/&sa=D", ids)).toEqual([wrapped]);
    expect(detectPastedContent("https://example.com/path?url=https%3A%2F%2Fexample.org", ids)).toEqual([{ toolId: "url-encoder", label: "a URL", score: 80 }]);
  });

  it("sends defanged indicators to the Extractor", () => {
    expect(detectPastedContent("hxxps[://]evil[.]com/payload", ids)[0]).toEqual({ toolId: "text-extractor", label: "defanged indicators", score: 88 });
    expect(first("C2 servers:\nhxxp://203.0.113[.]9/a\nbad[.]example[.]net")).toBe("text-extractor");
    expect(first("Block evil[.]com and 198.51.100[.]7")).toBe("text-extractor");
    expect(first("https://example.com/a")).toBe("url-encoder");
    expect(detectPastedContent("const re = /x[.]y/;", ids).map((s) => s.toolId)).not.toContain("text-extractor");
  });

  it("sends a valid IBAN to the Checksum tool", () => {
    expect(detectPastedContent("GB82 WEST 1234 5698 7654 32", ids)[0]).toEqual({ toolId: "checksum", label: "an IBAN", score: 85 });
    expect(first("DE89370400440532013000")).toBe("checksum");
    expect(first("fr1420041010050500013m02606")).toBe("checksum");
    expect(first("GB82WEST12345698765433")).not.toBe("checksum");
    expect(first("AB12")).toBeUndefined();
    expect(first("79927398713")).toBeUndefined();
    expect(first("4111111111111111")).toBeUndefined();
  });

  it("sends a Basic auth header to the Base64 tool", () => {
    const header = { toolId: "base64", label: "a Basic auth header", score: 90 };
    expect(detectPastedContent("Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==", ids)[0]).toEqual(header);
    expect(detectPastedContent("basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==", ids)[0]).toEqual(header);
    expect(detectPastedContent("SGVsbG8sIERldlRvb2xzIHVzZXJzIQ==", ids)[0]).toEqual({ toolId: "base64", label: "Base64", score: 60 });
    // Plain text that starts with "Basic" is not a header.
    expect(detectPastedContent("Basic authentication", ids)[0]?.label).not.toBe("a Basic auth header");
    expect(detectPastedContent("Basic settings", ids)[0]?.label).not.toBe("a Basic auth header");
    expect(first("Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U")).not.toBe("base64");
    expect(first("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U")).toBe("jwt-decoder");
  });

  it("only suggests tools that exist", () => {
    expect(detectPastedContent("curl https://example.com", new Set(["json-viewer"]))).toEqual([]);
  });

  it("sends TOML and .env files to the config converter", () => {
    const detect = (text: string) => detectPastedContent(text, ids)[0];
    expect(detect('[package]\nname = "demo"\nversion = "0.1.0"')).toMatchObject({ toolId: "yaml-json", label: "TOML" });
    expect(detect("# local\nDB_HOST=localhost\nexport DB_PORT=5432")).toMatchObject({ toolId: "yaml-json", label: ".env" });
    expect(detect("name: demo\nversion: 1")).toMatchObject({ toolId: "yaml-json", label: "YAML" });
    expect(first("PATH=/usr/bin")).toBeUndefined();
    expect(first("[link]\nsee the docs")).toBeUndefined();
  });

  it("sends a JSON Schema to the schema validator", () => {
    const suggestions = detectPastedContent('{"$schema": "https://json-schema.org/draft/2020-12/schema", "type": "object"}', ids);
    expect(suggestions[0]).toMatchObject({ toolId: "json-schema", label: "a JSON Schema" });
    expect(suggestions.map((s) => s.toolId)).toContain("json-viewer");
  });

  it("returns at most three suggestions, surest first", () => {
    const suggestions = detectPastedContent('{"a": 1}', ids);
    expect(suggestions.map((s) => s.toolId)).toEqual(["json-viewer", "json-typescript"]);
  });
});
