import { describe, expect, it } from "vitest";
import { DEFAULT_KINDS, EXTRACT_KINDS, extract, type ExtractKind } from "@/utils/extract";
import { defang, refang, refangWithMap } from "@/utils/defang";

const values = (text: string, kind: ExtractKind, options = {}) => extract(text, [kind], options).map((hit) => hit.value);

const LOG = "2026-12-14 10:22:01 GET from 10.0.0.1 and 999.1.1.1 by user@example.com to https://a.example.com/x?y=1 via aa:bb:cc:dd:ee:ff";

describe("extract", () => {
  it("finds the kinds in a log line and skips 999.1.1.1", () => {
    const hits = extract(LOG, [...EXTRACT_KINDS]);
    const byKind = (kind: ExtractKind) => hits.filter((hit) => hit.kind === kind).map((hit) => hit.value);
    expect(byKind("ipv4")).toEqual(["10.0.0.1"]);
    expect(byKind("email")).toEqual(["user@example.com"]);
    expect(byKind("url")).toEqual(["https://a.example.com/x?y=1"]);
    expect(byKind("mac")).toEqual(["aa:bb:cc:dd:ee:ff"]);
    expect(byKind("date")).toEqual(["2026-12-14 10:22:01"]);
    expect(byKind("ipv6")).toEqual([]);
    expect(hits.some((hit) => hit.value.includes("999"))).toBe(false);
  });

  it("does not report a domain inside a URL or an email", () => {
    expect(values(LOG, "domain")).toEqual([]);
    expect(values("visit example.com or https://example.com/a", "domain")).toEqual(["example.com"]);
  });

  it("reports the index, length and line of each hit", () => {
    const [hit] = extract("first line\nsecond 192.0.2.7 here", ["ipv4"]);
    expect(hit).toMatchObject({ value: "192.0.2.7", index: 18, length: 9, line: 2, count: 1 });
  });

  it("counts repeats when unique is on and lists each one when it is off", () => {
    const text = "1.1.1.1 then 1.1.1.1, and 1.1.1.1.";
    expect(extract(text, ["ipv4"])).toEqual([expect.objectContaining({ value: "1.1.1.1", count: 3, index: 0 })]);
    expect(extract(text, ["ipv4"], { unique: false }).map((hit) => [hit.index, hit.count])).toEqual([[0, 1], [13, 1], [26, 1]]);
  });

  it("rejects octets over 255 and IPs inside longer dotted numbers", () => {
    expect(values("256.1.1.1 1.2.3.4.5 v1.2.3.4 01.2.3.4 8.8.8.8.", "ipv4")).toEqual(["8.8.8.8"]);
  });

  it("skips non-public IPs when private IPs are off", () => {
    const text = "10.0.0.1 127.0.0.1 192.168.1.1 8.8.8.8 fe80::1 2606:4700::1111";
    expect(values(text, "ipv4", { includePrivateIps: false })).toEqual(["8.8.8.8"]);
    expect(values(text, "ipv6", { includePrivateIps: false })).toEqual(["2606:4700::1111"]);
    expect(values(text, "ipv4")).toHaveLength(4);
  });

  it("finds IPv6 addresses but not times, MACs or C++ scopes", () => {
    const text = "[2001:db8::1]:443 ::ffff:192.0.2.1 fe80::1%eth0 at 10:22:01 aa:bb:cc:dd:ee:ff std::vector ::";
    expect(values(text, "ipv6")).toEqual(["2001:db8::1", "::ffff:192.0.2.1", "fe80::1"]);
  });

  it("trims punctuation from URLs but keeps balanced brackets", () => {
    const text = "See (https://en.wikipedia.org/wiki/Foo_(bar)). Or <http://x.io/a>, ftp://files.example.org/a.txt.";
    expect(values(text, "url")).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)", "http://x.io/a", "ftp://files.example.org/a.txt"]);
  });

  it("needs a known TLD shape for a domain and skips file names", () => {
    expect(values("mail.google.com, bad-site.xyz, report.pdf, app.js, this.state, evil.co.uk, xn--80ak6aa92e.com", "domain")).toEqual([
      "mail.google.com",
      "bad-site.xyz",
      "evil.co.uk",
      "xn--80ak6aa92e.com",
    ]);
  });

  it("finds MAC addresses in three notations", () => {
    expect(values("aa:bb:cc:dd:ee:ff AA-BB-CC-DD-EE-01 aabb.ccdd.eeff aa:bb-cc:dd:ee:ff", "mac")).toEqual(["aa:bb:cc:dd:ee:ff", "AA-BB-CC-DD-EE-01", "aabb.ccdd.eeff"]);
  });

  it("finds Unix and Windows paths", () => {
    const text = 'open /var/log/syslog. Read ~/.ssh/id_rsa and ./run.sh, not and/or or https://a.io/b/c. Then C:\\Windows\\System32\\cmd.exe and \\\\server\\share\\file.txt, run "C:\\Program Files\\App\\app.exe" now';
    expect(values(text, "path-unix")).toEqual(["/var/log/syslog", "~/.ssh/id_rsa", "./run.sh"]);
    expect(values(text, "path-windows")).toEqual(["C:\\Windows\\System32\\cmd.exe", "\\\\server\\share\\file.txt", "C:\\Program Files\\App\\app.exe"]);
  });

  it("finds hashes and names the likely algorithm", () => {
    // MD5 and SHA-256 of "hello", from python3 hashlib.
    const text = "md5=5d41402abc4b2a76b9719d911017c592 sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824 short=abc123 digits=12345678901234567890123456789012";
    expect(extract(text, ["hash"]).map((hit) => [hit.value.slice(0, 8), hit.label])).toEqual([
      ["5d41402a", "MD5"],
      ["2cf24dba", "SHA-256"],
    ]);
  });

  it("finds UUIDs", () => {
    expect(values("id={550e8400-e29b-41d4-a716-446655440000} x-550e8400-e29b-41d4-a716-4466554400001", "uuid")).toEqual(["550e8400-e29b-41d4-a716-446655440000"]);
  });

  it("finds dates in common log formats", () => {
    const text = "2026-12-14T10:22:01Z, 14/12/2026, 2026-13-01, [14/Dec/2026:10:22:01 +0000], Dec 14 10:22:01 host, 14 December 2026, Dec 14, 2026, 1.2.2026.5";
    expect(values(text, "date")).toEqual(["2026-12-14T10:22:01Z", "14/12/2026", "14/Dec/2026:10:22:01 +0000", "Dec 14 10:22:01", "14 December 2026", "Dec 14, 2026"]);
  });

  it("finds card numbers that pass the Luhn check", () => {
    // Test card numbers published by payment providers. Luhn checked with python3.
    expect(values("4111 1111 1111 1111", "card")).toEqual(["4111 1111 1111 1111"]);
    expect(values("4111 1111 1111 1112", "card")).toEqual([]);
    expect(values("amex 3782-822463-10005 mc 5555555555554444 ts 1702550000000 zeros 0000000000000", "card")).toEqual(["3782-822463-10005", "5555555555554444"]);
  });

  it("finds phone numbers but not dates or IPs", () => {
    const text = "+1 415-555-0132, (415) 555-0199, 415.555.0100, +44 20 7946 0958, 2026-12-14, 10.0.0.1, 12345";
    expect(values(text, "phone")).toEqual(["+1 415-555-0132", "(415) 555-0199", "415.555.0100", "+44 20 7946 0958"]);
  });

  it("reads defanged indicators with refangFirst", () => {
    const text = "C2 at hxxp://bad[.]com and 1.2.3[.]4, mail evil[@]bad[.]com";
    expect(values(text, "url", { refangFirst: true })).toEqual(["http://bad.com"]);
    expect(values(text, "ipv4", { refangFirst: true })).toEqual(["1.2.3.4"]);
    expect(values(text, "email", { refangFirst: true })).toEqual(["evil@bad.com"]);
    expect(values(text, "url")).toEqual([]);
    const [hit] = extract(text, ["url"], { refangFirst: true });
    expect(text.slice(hit.index, hit.index + hit.length)).toBe("hxxp://bad[.]com");
  });

  it("returns nothing for empty text or no kinds", () => {
    expect(extract("", [...DEFAULT_KINDS])).toEqual([]);
    expect(extract("8.8.8.8", [])).toEqual([]);
  });
});

describe("defang and refang", () => {
  it("defangs a URL", () => {
    expect(defang("https://evil.com/a")).toBe("hxxps[://]evil[.]com/a");
    expect(refang("hxxps[://]evil[.]com/a")).toBe("https://evil.com/a");
  });

  it("defangs emails, IPs and bare domains but not paths or versions", () => {
    expect(defang("Mail a.b@evil.com from 10.0.0.1 about evil.org/x.html, v1.2.3 and report.pdf")).toBe(
      "Mail a.b[@]evil[.]com from 10[.]0[.]0[.]1 about evil[.]org/x.html, v1.2.3 and report.pdf",
    );
  });

  it("refangs common variants", () => {
    expect(refang("1.2.3[.]4")).toBe("1.2.3.4");
    expect(refang("hXXps[:]//a(.)b{.}c[dot]d and x[at]y(@)z and fxp://f[.]io[/]x")).toBe("hTTps://a.b.c.d and x@y@z and ftp://f.io/x");
  });

  it("round-trips defanged text", () => {
    const text = "Block http://203.0.113.9:8080/a.php, ops@corp.example.com and cdn.evil.net";
    expect(refang(defang(text))).toBe(text);
  });

  it("maps refanged indexes back to the input", () => {
    const { text, toOriginal } = refangWithMap("x hxxp[://]a[.]b y");
    expect(text).toBe("x http://a.b y");
    expect(toOriginal(2)).toBe(2);
    expect(toOriginal(text.indexOf("y"))).toBe(17);
  });
});

describe("performance", () => {
  const time = (run: () => unknown) => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };

  it("extracts all kinds from 5 MB of mixed log text in under 2 s", () => {
    const lines = [
      '203.0.113.9 - - [14/Dec/2026:10:22:01 +0000] "GET /index.html HTTP/1.1" 200 512 "https://ref.example.com/a?b=1" "Mozilla/5.0"',
      "2026-12-14T10:22:01Z host sshd[123]: Failed password for root from 198.51.100.7 port 22 ssh2 mac aa:bb:cc:dd:ee:ff",
      "user=alice@example.org sha256=2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824 id=550e8400-e29b-41d4-a716-446655440000",
      "C:\\Windows\\System32\\cmd.exe /var/log/auth.log fe80::1 2001:db8::7 call +1 415-555-0132 card 4111111111111111 cdn.evil.net",
    ];
    const chunk = lines.join("\n") + "\n";
    const text = chunk.repeat(Math.ceil((5 * 1024 * 1024) / chunk.length));
    let hits = 0;
    const ms = time(() => {
      hits = extract(text, [...EXTRACT_KINDS], { unique: false }).length;
    });
    console.info(`5 MB log: ${Math.round(ms)} ms, ${hits} hits`);
    expect(hits).toBeGreaterThan(100_000);
    expect(ms).toBeLessThan(2000);
  });

  it.each([
    ["dots", ".".repeat(50_000)],
    ["a@a@", "a@".repeat(50_000)],
    ["labels", "a.".repeat(50_000) + "1"],
    ["colons", ":".repeat(50_000)],
    ["hex run", "a".repeat(200_000)],
    ["digits", "1".repeat(200_000)],
    ["digit groups", "1234 ".repeat(50_000)],
    ["slashes", "/a".repeat(50_000)],
    ["backslashes", "C:\\" + "a\\".repeat(50_000) + " x"],
    ["defanged", "[.]".repeat(50_000)],
  ])("finishes pathological input (%s) in under 500 ms", (_name, text) => {
    const ms = time(() => {
      extract(text, [...EXTRACT_KINDS], { refangFirst: true });
      defang(text);
    });
    expect(ms).toBeLessThan(500);
  });
});
