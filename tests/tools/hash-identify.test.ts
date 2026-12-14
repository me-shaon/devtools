import { describe, expect, it } from "vitest";
import { identifyHash } from "@/utils/hash-identify";

// Sample sources:
// - "password" digests, crypt strings and LDAP values: made with python3 hashlib/base64 and
//   `openssl passwd -1/-5/-6/-apr1 -salt saltsalt password`.
// - bcrypt: made with the repo's bcryptjs.
// - Other formats: the example hashes in the hashcat wiki (hashcat.net/wiki/doku.php?id=example_hashes).
const MD5 = "5f4dcc3b5aa765d61d8327deb882cf99";
const SHA1 = "5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8";
const SHA224 = "d63dc919e201d7bc4c825630d2cf25fdc93d4b2f0d46706d29038d01";
const SHA256 = "5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8";
const SHA384 = "a8b64babd0aca91a59bdbb7761b421d4f2bb38280d3a75ba0f21f2bebc45583d446c598660c94ce680c47d19c30783a7";
const SHA512 =
  "b109f3bbbc244eb82441917ed06d618b9008dd09b3befd1b5e07394c706a8bb980b1d7785e5976ec049b46df5f1326af5a2ea6d103fd07c95385ffab0cacbc86";

const names = (input: string) => identifyHash(input).map((c) => c.name);

describe("identifyHash", () => {
  it("returns an empty array for text that is not a hash", () => {
    expect(identifyHash("")).toEqual([]);
    expect(identifyHash("   ")).toEqual([]);
    expect(identifyHash("hello")).toEqual([]);
    expect(identifyHash("5f4dcc3b5aa765d61d8327deb882cf9z")).toEqual([]);
    expect(identifyHash("$9z$unknown")).toEqual([]);
  });

  it("lists MD5 first for 32 hex characters, then NTLM and MD4", () => {
    const result = identifyHash(MD5);
    expect(result[0]).toMatchObject({ name: "MD5", hashcatMode: 0, johnFormat: "Raw-MD5" });
    expect(result.find((c) => c.name === "NTLM")).toMatchObject({ hashcatMode: 1000, johnFormat: "NT" });
    expect(names(MD5).slice(0, 3)).toEqual(["MD5", "NTLM", "MD4"]);
    expect(result.find((c) => c.name === "MD4")).toMatchObject({ hashcatMode: 900 });
    expect(result.find((c) => c.name === "LM")).toMatchObject({ hashcatMode: 3000, johnFormat: "LM" });
  });

  it("accepts upper case hex and trims whitespace", () => {
    expect(identifyHash(`  ${MD5.toUpperCase()}\n`)[0].name).toBe("MD5");
  });

  it("lists SHA-1 first for 40 hex characters", () => {
    const result = identifyHash(SHA1);
    expect(result[0]).toMatchObject({ name: "SHA-1", hashcatMode: 100, johnFormat: "Raw-SHA1" });
    expect(result.find((c) => c.name === "RIPEMD-160")).toMatchObject({ hashcatMode: 6000, johnFormat: "ripemd-160" });
  });

  it("lists the SHA-2 algorithm first for each SHA-2 length", () => {
    expect(identifyHash(SHA224)[0]).toMatchObject({ name: "SHA-224", hashcatMode: 1300 });
    expect(identifyHash(SHA256)[0]).toMatchObject({ name: "SHA-256", hashcatMode: 1400, johnFormat: "Raw-SHA256" });
    expect(identifyHash(SHA384)[0]).toMatchObject({ name: "SHA-384", hashcatMode: 10800 });
    expect(identifyHash(SHA512)[0]).toMatchObject({ name: "SHA-512", hashcatMode: 1700, johnFormat: "Raw-SHA512" });
  });

  it("lists SHA-3, Keccak and BLAKE2 as other candidates for bare hex", () => {
    expect(names(SHA256)).toEqual(expect.arrayContaining(["SHA3-256", "Keccak-256", "BLAKE2s-256"]));
    expect(identifyHash(SHA256).find((c) => c.name === "Keccak-256")).toMatchObject({ hashcatMode: 17800, johnFormat: "Raw-Keccak-256" });
    const sha512 = identifyHash(SHA512);
    expect(sha512.find((c) => c.name === "SHA3-512")).toMatchObject({ hashcatMode: 17600, johnFormat: "Raw-SHA3" });
    expect(sha512.find((c) => c.name === "Keccak-512")).toMatchObject({ hashcatMode: 18000, johnFormat: "Raw-Keccak" });
    expect(sha512.find((c) => c.name === "BLAKE2b-512")).toMatchObject({ hashcatMode: 600, johnFormat: "Raw-Blake2" });
  });

  it("identifies hashcat BLAKE2 strings with the $BLAKE2$ prefix", () => {
    expect(identifyHash(`$BLAKE2$${"a".repeat(128)}`)).toEqual([
      expect.objectContaining({ name: "BLAKE2b-512", hashcatMode: 600, confidence: "high" }),
    ]);
    expect(identifyHash("$BLAKE2$2c719b484789ad5f6fc1739012182169b25484af156adc91d4f64f72400e574a")).toEqual([
      expect.objectContaining({ name: "BLAKE2s-256", hashcatMode: 31000, confidence: "high" }),
    ]);
  });

  it("identifies CRC32 and MySQL 3.23 by length", () => {
    expect(identifyHash("c762de4a")[0]).toMatchObject({ name: "CRC32", hashcatMode: 11500 });
    expect(identifyHash("7196759210defdc0")[0]).toMatchObject({ name: "MySQL 3.23", hashcatMode: 200, johnFormat: "mysql" });
  });

  it("identifies MySQL 4.1+ by the leading star", () => {
    expect(identifyHash("*2470C0C06DEE42FD1618BB99005ADCA2EC9D1E19")).toEqual([
      expect.objectContaining({ name: "MySQL 4.1+", hashcatMode: 300, johnFormat: "mysql-sha1", confidence: "high" }),
    ]);
  });

  it("identifies bcrypt only, with high confidence", () => {
    const result = identifyHash("$2b$10$hd0lmWE5ZIAxxAPqFmax3OkT3fnLr5VJxSjXWmRkRMCdNcylTILsK");
    expect(result).toEqual([{ name: "bcrypt", hashcatMode: 3200, johnFormat: "bcrypt", confidence: "high" }]);
    expect(identifyHash("$2a$05$MBCzKhG1KhezLh.0LRa0Kuw12nLJtpHy6DIaU.JAnqJUDYspHC.Ou")[0].name).toBe("bcrypt");
    expect(identifyHash("$2y$10$hd0lmWE5ZIAxxAPqFmax3OkT3fnLr5VJxSjXWmRkRMCdNcylTILsK")[0].name).toBe("bcrypt");
    expect(identifyHash("$2b$10$tooshort")).toEqual([]);
  });

  it("identifies Unix crypt formats", () => {
    expect(identifyHash("$1$saltsalt$qjXMvbEw8oaL.CzflDtaK/")).toEqual([
      expect.objectContaining({ name: "md5crypt", hashcatMode: 500, johnFormat: "md5crypt", confidence: "high" }),
    ]);
    expect(identifyHash("$apr1$saltsalt$yAAkm4libquA.ZWLHbSBq/")[0]).toMatchObject({ name: "Apache apr1", hashcatMode: 1600, johnFormat: "md5crypt" });
    expect(identifyHash("$5$saltsalt$gOjOtoMpVhru2uyjeJSEc/JaLQWOXMNmlOnj6T4AtC.")[0]).toMatchObject({ name: "sha256crypt", hashcatMode: 7400 });
    expect(
      identifyHash("$6$saltsalt$qFmFH.bQmmtXzyBY0s9v7Oicd2z4XSIecDzlB5KiA2/jctKu9YterLp8wwnSq.qc.eoxqOmSuNp2xS0ktL3nh/")[0]
    ).toMatchObject({ name: "sha512crypt", hashcatMode: 1800, johnFormat: "sha512crypt" });
    expect(identifyHash("$6$rounds=5000$saltsalt$qFmFH.bQmmtXzyBY0s9v7Oicd2z4XSIecDzlB5KiA2/jctKu9YterLp8wwnSq.qc.eoxqOmSuNp2xS0ktL3nh/")[0].name).toBe("sha512crypt");
    expect(identifyHash("$y$j9T$oJqQoBLMgF5$77xERSZazujSxPgj6nYmzH5r0O2HelZJUyfW.ta7vxD")[0]).toMatchObject({ name: "yescrypt", hashcatMode: 36100 });
  });

  it("identifies Argon2 variants", () => {
    const argon = "$argon2id$v=19$m=65536,t=3,p=1$FBMjI4RJBhIykCgol1KEJA$2ky5GAdhT1kH4kIgPN/oERE3Taiy43vNN70a3HpiKQU";
    expect(identifyHash(argon)).toEqual([
      expect.objectContaining({ name: "Argon2id", hashcatMode: 34000, johnFormat: "Argon2", confidence: "high" }),
    ]);
    expect(identifyHash("$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ")[0].name).toBe("Argon2id");
    expect(identifyHash(argon.replace("argon2id", "argon2i"))[0].name).toBe("Argon2i");
  });

  it("identifies scrypt strings", () => {
    expect(identifyHash("$7$C6..../....nRiFmykMMn62$SxIhqyA0SkQFM1dimuhCTqWH4zlIFIvfF.1IzSL.Rb/")[0]).toMatchObject({
      name: "scrypt",
      hashcatMode: 36300,
      johnFormat: "scrypt",
    });
    expect(identifyHash("SCRYPT:16384:8:1:OTEyNzU0ODg=:Cc8SPjRH1hFQhuIPCdF51uNGtJ2aOY/isuoMlMUsJ8c=")[0]).toMatchObject({ name: "scrypt", hashcatMode: 8900 });
    expect(identifyHash("$scrypt$ln=16,r=8,p=1$c2FsdA$aGFzaA")[0]).toMatchObject({ name: "scrypt", confidence: "high" });
  });

  it("identifies web framework and CMS formats", () => {
    expect(identifyHash("pbkdf2_sha256$600000$NaClNaCl$vnYZCIDV/5SUhUt12xZ/psxA4f7yvXpSpd+s3bXZzNk=")[0]).toMatchObject({
      name: "Django PBKDF2-SHA256",
      hashcatMode: 10000,
    });
    expect(identifyHash("$P$946647711V1klyitUYhtB8Yw5DMA/w.")[0]).toMatchObject({ name: "phpass", hashcatMode: 400, johnFormat: "phpass" });
    expect(identifyHash("$H$946647711V1klyitUYhtB8Yw5DMA/w.")[0]).toMatchObject({ hashcatMode: 400 });
    expect(identifyHash("$S$C20340258nzjDWpoQthrdNTR02f0pmev0K/5/Nx80WSkOQcPEQRh")[0]).toMatchObject({ name: "Drupal 7", hashcatMode: 7900, johnFormat: "Drupal7" });
  });

  it("identifies Cisco type 8 and type 9", () => {
    expect(identifyHash("$8$84486783037343$pYNyVrtyMalQrZLxRi7ZLQS1Fl.jkYCgASUi5P8JNb2")[0]).toMatchObject({
      name: "Cisco type 8",
      hashcatMode: 9200,
      johnFormat: "PBKDF2-HMAC-SHA256",
    });
    expect(identifyHash("$9$87023684531115$phio0TBQwaO7KZ8toQFyGFyDvyOzidaypRWN0uKX0hU")[0]).toMatchObject({
      name: "Cisco type 9",
      hashcatMode: 9300,
      johnFormat: "scrypt",
    });
  });

  it("identifies LDAP values", () => {
    expect(identifyHash("{SHA}W6ph5Mm5Pz8GgiULbPgzG37mj9g=")).toEqual([
      expect.objectContaining({ name: "LDAP {SHA}", hashcatMode: 101, johnFormat: "Raw-SHA1", confidence: "high" }),
    ]);
    expect(identifyHash("{SSHA}rXVtWiPAY6/w8MuTLKIjpBjj2mtzYWx0MTIzNA==")[0]).toMatchObject({ name: "LDAP {SSHA}", hashcatMode: 111, johnFormat: "Salted-SHA1" });
    expect(identifyHash("{SSHA256}L5Wk0zPY2lmoR5pH20zngq37KkxFwgTquEhx95rxfVk3Ng==")[0]).toMatchObject({ hashcatMode: 1411 });
  });

  it("identifies NetNTLMv2 and Kerberos strings", () => {
    const netntlm =
      "0UL5G37JOI0SX::6VB1IS0KA74:ebe1afa18b7fbfa6:aab8bf8675658dd2a939458a1077ba08:010100000000000031c8aa092510945398b9f7b7dde1a9fb00000000f7876f2b04b700";
    expect(identifyHash(netntlm)).toEqual([
      expect.objectContaining({ name: "NetNTLMv2", hashcatMode: 5600, johnFormat: "netntlmv2", confidence: "high" }),
    ]);
    expect(identifyHash("$krb5tgs$23$*user$realm$test/spn*$b548e10f5694ae018d7ad63c257af7dc$35e8e45658860bc31a859b41")[0]).toMatchObject({
      name: "Kerberos 5 TGS-REP (RC4)",
      hashcatMode: 13100,
      johnFormat: "krb5tgs",
    });
    expect(identifyHash("$krb5tgs$18$srv_http$synacktiv.local$16ce51f6eba20c8ee534ff8a$57d07b23643a5168")[0]).toMatchObject({ hashcatMode: 19700, johnFormat: "krb5tgs-sha1" });
    expect(identifyHash("$krb5asrep$23$user@domain.com:3e156ada591263b8aab0965f5aebd837$007497cb51b6c8116d64")[0]).toMatchObject({ hashcatMode: 18200, johnFormat: "krb5asrep" });
  });

  it("marks Base64 SHA-1 and SHA-256 as low", () => {
    expect(identifyHash("W6ph5Mm5Pz8GgiULbPgzG37mj9g=")).toEqual([expect.objectContaining({ name: "SHA-1 (Base64)", confidence: "low" })]);
    expect(identifyHash("XohImNooBHFR0OVvjcYpJ3NgPQ1qq73WKhHvch0VQtg=")).toEqual([expect.objectContaining({ name: "SHA-256 (Base64)", confidence: "low" })]);
  });

  it("returns one JWT candidate with a note", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyIzNDM2MzQyMCI6NTc2ODc1NDd9.f1nXZ3V_Hrr6ee-AFCTLaHRnrkiKmio2t3JqwL32guY";
    const result = identifyHash(jwt);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ name: "JWT", note: "A signed token, not a hash. Open it in the JWT Decoder." });
  });

  it("gives prefix formats high confidence and bare hex lower confidence", () => {
    expect(identifyHash("$1$saltsalt$qjXMvbEw8oaL.CzflDtaK/").every((c) => c.confidence === "high")).toBe(true);
    expect(identifyHash(MD5).some((c) => c.confidence === "high")).toBe(false);
  });
});
