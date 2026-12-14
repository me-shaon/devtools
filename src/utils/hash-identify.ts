/**
 * Hash identifier: offline pattern matching that lists the algorithms that can produce a
 * given hash string, most likely first. No lookup and no cracking.
 *
 * Hashcat modes come from the hashcat example_hashes wiki and the hashcat module sources.
 * John the Ripper format names come from the FORMAT_LABEL values in the John (jumbo) sources.
 * A field is left out when the tool has no matching mode or format.
 */

export type HashConfidence = "high" | "medium" | "low";

export interface HashCandidate {
  name: string;
  hashcatMode?: number;
  johnFormat?: string;
  confidence: HashConfidence;
  note?: string;
}

type Candidate = Omit<HashCandidate, "confidence">;

interface PrefixRule {
  pattern: RegExp;
  candidates: Candidate[];
}

const B64 = "[A-Za-z0-9+/]";
const CRYPT64 = "[./A-Za-z0-9]";
const HASHCAT_BLAKE2_NOTE = "Hashcat needs the $BLAKE2$ prefix.";

// Formats with a sure prefix or shape. The first rule that matches wins. All results are "high".
const PREFIX_RULES: PrefixRule[] = [
  { pattern: new RegExp(`^\\$2[abxy]\\$\\d{2}\\$${CRYPT64}{53}$`), candidates: [{ name: "bcrypt", hashcatMode: 3200, johnFormat: "bcrypt" }] },
  { pattern: new RegExp(`^\\$1\\$[^$]{0,8}\\$${CRYPT64}{22}$`), candidates: [{ name: "md5crypt", hashcatMode: 500, johnFormat: "md5crypt" }] },
  { pattern: new RegExp(`^\\$apr1\\$[^$]{0,8}\\$${CRYPT64}{22}$`), candidates: [{ name: "Apache apr1", hashcatMode: 1600, johnFormat: "md5crypt" }] },
  { pattern: new RegExp(`^\\$5\\$(rounds=\\d+\\$)?[^$]{0,16}\\$${CRYPT64}{43}$`), candidates: [{ name: "sha256crypt", hashcatMode: 7400, johnFormat: "sha256crypt" }] },
  { pattern: new RegExp(`^\\$6\\$(rounds=\\d+\\$)?[^$]{0,16}\\$${CRYPT64}{86}$`), candidates: [{ name: "sha512crypt", hashcatMode: 1800, johnFormat: "sha512crypt" }] },
  { pattern: new RegExp(`^\\$y\\$${CRYPT64}+\\$${CRYPT64}*\\$${CRYPT64}+$`), candidates: [{ name: "yescrypt", hashcatMode: 36100, johnFormat: "crypt" }] },
  ...(["id", "i", "d"] as const).map((variant) => ({
    pattern: new RegExp(`^\\$argon2${variant}\\$(v=\\d+\\$)?m=\\d+,t=\\d+,p=\\d+\\$${B64}+\\$${B64}+$`),
    candidates: [{ name: `Argon2${variant}`, hashcatMode: 34000, johnFormat: "Argon2" }],
  })),
  { pattern: new RegExp(`^\\$7\\$${CRYPT64}+\\$${CRYPT64}+$`), candidates: [{ name: "scrypt", hashcatMode: 36300, johnFormat: "scrypt" }] },
  { pattern: new RegExp(`^SCRYPT:\\d+:\\d+:\\d+:${B64}+=*:${B64}+=*$`), candidates: [{ name: "scrypt", hashcatMode: 8900 }] },
  { pattern: /^\$scrypt\$ln=\d+,r=\d+,p=\d+\$[A-Za-z0-9+/.]+\$[A-Za-z0-9+/.]+$/, candidates: [{ name: "scrypt" }] },
  { pattern: new RegExp(`^pbkdf2_sha256\\$\\d+\\$[^$]+\\$${B64}+=*$`), candidates: [{ name: "Django PBKDF2-SHA256", hashcatMode: 10000 }] },
  { pattern: new RegExp(`^\\$P\\$${CRYPT64}{31}$`), candidates: [{ name: "phpass", hashcatMode: 400, johnFormat: "phpass" }] },
  { pattern: new RegExp(`^\\$H\\$${CRYPT64}{31}$`), candidates: [{ name: "phpass (phpBB3)", hashcatMode: 400, johnFormat: "phpass" }] },
  { pattern: new RegExp(`^\\$S\\$${CRYPT64}{52}$`), candidates: [{ name: "Drupal 7", hashcatMode: 7900, johnFormat: "Drupal7" }] },
  { pattern: new RegExp(`^\\$8\\$${CRYPT64}{14}\\$${CRYPT64}{43}$`), candidates: [{ name: "Cisco type 8", hashcatMode: 9200, johnFormat: "PBKDF2-HMAC-SHA256" }] },
  { pattern: new RegExp(`^\\$9\\$${CRYPT64}{14}\\$${CRYPT64}{43}$`), candidates: [{ name: "Cisco type 9", hashcatMode: 9300, johnFormat: "scrypt" }] },
  { pattern: new RegExp(`^\\{SHA\\}${B64}{27}=$`), candidates: [{ name: "LDAP {SHA}", hashcatMode: 101, johnFormat: "Raw-SHA1" }] },
  { pattern: new RegExp(`^\\{SSHA\\}${B64}{28,}=*$`), candidates: [{ name: "LDAP {SSHA}", hashcatMode: 111, johnFormat: "Salted-SHA1" }] },
  { pattern: new RegExp(`^\\{SSHA256\\}${B64}{44,}=*$`), candidates: [{ name: "LDAP {SSHA256}", hashcatMode: 1411 }] },
  { pattern: new RegExp(`^\\{SSHA512\\}${B64}{88,}=*$`), candidates: [{ name: "LDAP {SSHA512}", hashcatMode: 1711, johnFormat: "SSHA512" }] },
  { pattern: /^\*[0-9a-f]{40}$/i, candidates: [{ name: "MySQL 4.1+", hashcatMode: 300, johnFormat: "mysql-sha1", note: "Remove the * for hashcat." }] },
  { pattern: /^[^:\s]+::[^:\s]*:[0-9a-f]{16}:[0-9a-f]{32}:[0-9a-f]+$/i, candidates: [{ name: "NetNTLMv2", hashcatMode: 5600, johnFormat: "netntlmv2" }] },
  { pattern: /^\$krb5tgs\$23\$\S+$/, candidates: [{ name: "Kerberos 5 TGS-REP (RC4)", hashcatMode: 13100, johnFormat: "krb5tgs" }] },
  { pattern: /^\$krb5tgs\$17\$\S+$/, candidates: [{ name: "Kerberos 5 TGS-REP (AES128)", hashcatMode: 19600, johnFormat: "krb5tgs-sha1" }] },
  { pattern: /^\$krb5tgs\$18\$\S+$/, candidates: [{ name: "Kerberos 5 TGS-REP (AES256)", hashcatMode: 19700, johnFormat: "krb5tgs-sha1" }] },
  { pattern: /^\$krb5asrep\$23\$\S+$/, candidates: [{ name: "Kerberos 5 AS-REP (RC4)", hashcatMode: 18200, johnFormat: "krb5asrep" }] },
  { pattern: /^\$BLAKE2\$[0-9a-f]{128}$/i, candidates: [{ name: "BLAKE2b-512", hashcatMode: 600, johnFormat: "Raw-Blake2" }] },
  { pattern: /^\$BLAKE2\$[0-9a-f]{64}$/i, candidates: [{ name: "BLAKE2s-256", hashcatMode: 31000 }] },
];

// Bare hex, by length. The most common algorithm comes first and gets "medium"; the rest get "low".
const HEX_RULES: Record<number, Candidate[]> = {
  8: [{ name: "CRC32", hashcatMode: 11500, note: "Hashcat needs hash:salt, for example c762de4a:00000000." }],
  16: [
    { name: "MySQL 3.23", hashcatMode: 200, johnFormat: "mysql" },
    { name: "LM", hashcatMode: 3000, johnFormat: "LM", note: "One half of an LM hash." },
  ],
  32: [
    { name: "MD5", hashcatMode: 0, johnFormat: "Raw-MD5" },
    { name: "NTLM", hashcatMode: 1000, johnFormat: "NT" },
    { name: "MD4", hashcatMode: 900, johnFormat: "Raw-MD4" },
    { name: "LM", hashcatMode: 3000, johnFormat: "LM" },
  ],
  40: [
    { name: "SHA-1", hashcatMode: 100, johnFormat: "Raw-SHA1" },
    { name: "RIPEMD-160", hashcatMode: 6000, johnFormat: "ripemd-160" },
    { name: "MySQL 4.1+", hashcatMode: 300, note: "MySQL stores it with a leading *." },
  ],
  56: [
    { name: "SHA-224", hashcatMode: 1300, johnFormat: "Raw-SHA224" },
    { name: "SHA3-224", hashcatMode: 17300 },
    { name: "Keccak-224", hashcatMode: 17700 },
  ],
  64: [
    { name: "SHA-256", hashcatMode: 1400, johnFormat: "Raw-SHA256" },
    { name: "SHA3-256", hashcatMode: 17400 },
    { name: "Keccak-256", hashcatMode: 17800, johnFormat: "Raw-Keccak-256" },
    { name: "BLAKE2s-256", hashcatMode: 31000, note: HASHCAT_BLAKE2_NOTE },
    { name: "BLAKE2b-256" },
  ],
  96: [
    { name: "SHA-384", hashcatMode: 10800, johnFormat: "Raw-SHA384" },
    { name: "SHA3-384", hashcatMode: 17500 },
    { name: "Keccak-384", hashcatMode: 17900 },
  ],
  128: [
    { name: "SHA-512", hashcatMode: 1700, johnFormat: "Raw-SHA512" },
    { name: "SHA3-512", hashcatMode: 17600, johnFormat: "Raw-SHA3" },
    { name: "Keccak-512", hashcatMode: 18000, johnFormat: "Raw-Keccak" },
    { name: "BLAKE2b-512", hashcatMode: 600, johnFormat: "Raw-Blake2", note: HASHCAT_BLAKE2_NOTE },
  ],
};

const JWT_PATTERN = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]*)$/;

function decodeBase64Url(value: string): string | null {
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    return atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  } catch {
    return null;
  }
}

function isJwt(value: string): boolean {
  const match = JWT_PATTERN.exec(value);
  if (!match) return false;
  const header = decodeBase64Url(match[1]);
  if (!header) return false;
  try {
    const parsed: unknown = JSON.parse(header);
    return typeof parsed === "object" && parsed !== null && "alg" in parsed;
  } catch {
    return false;
  }
}

/** Lists the algorithms that can produce `input`, most likely first. Empty when nothing matches. */
export function identifyHash(input: string): HashCandidate[] {
  const value = input.trim();
  if (!value) return [];

  for (const rule of PREFIX_RULES) {
    if (rule.pattern.test(value)) return rule.candidates.map((c) => ({ ...c, confidence: "high" }));
  }

  if (isJwt(value)) {
    return [{ name: "JWT", hashcatMode: 16500, confidence: "high", note: "A signed token, not a hash. Open it in the JWT Decoder." }];
  }

  if (/^[0-9a-f]+$/i.test(value)) {
    const candidates = HEX_RULES[value.length] ?? [];
    return candidates.map((c, i) => ({ ...c, confidence: i === 0 || (value.length === 32 && i === 1) ? "medium" : "low" }));
  }

  // Raw digests in Base64, as some apps and LDAP exports store them.
  if (new RegExp(`^${B64}{27}=$`).test(value)) return [{ name: "SHA-1 (Base64)", confidence: "low" }];
  if (new RegExp(`^${B64}{43}=$`).test(value)) return [{ name: "SHA-256 (Base64)", confidence: "low" }];

  return [];
}
