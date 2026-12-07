import { beforeAll, describe, expect, it } from "vitest";
import { analyzePassword, MAX_ANALYZED_LENGTH, strengthLabel } from "@/utils/password-strength";
import { generatePassword } from "@/utils/password";

describe("analyzePassword", () => {
  beforeAll(async () => {
    // Load the dictionaries once for the whole file.
    await analyzePassword("warm-up");
  }, 30_000);

  it("rates a common password as very weak with a warning", async () => {
    const result = await analyzePassword("password");
    expect(result.score).toBe(0);
    expect(result.label).toBe("Very weak");
    expect(result.warning).not.toBe("");
    expect(result.truncated).toBe(false);
  });

  it("rates the xkcd passphrase with its real score", async () => {
    const result = await analyzePassword("correct horse battery staple");
    expect(result.score).toBe(4);
    expect(result.label).toBe("Very strong");
  });

  it("rates a 24-character random password as very strong", async () => {
    const password = generatePassword({ length: 24, includeSymbols: true });
    const result = await analyzePassword(password);
    expect(result.score).toBe(4);
  });

  it("lowers the score when the password contains a user input", async () => {
    const plain = await analyzePassword("acme2024!");
    const withInput = await analyzePassword("acme2024!", ["acme"]);
    expect(withInput.guessesLog10).toBeLessThan(plain.guessesLog10);
    expect(withInput.score).toBeLessThan(plain.score);
  });

  it("gives score 0 for an empty string without throwing", async () => {
    const result = await analyzePassword("");
    expect(result.score).toBe(0);
    expect(result.label).toBe("Very weak");
  });

  it("returns crack-time display strings", async () => {
    const result = await analyzePassword("password");
    expect(result.crackTimes.online).toMatch(/\S/);
    expect(result.crackTimes.offlineSlow).toMatch(/\S/);
    expect(result.crackTimes.offlineFast).toMatch(/\S/);
    expect(Array.isArray(result.suggestions)).toBe(true);
  });

  it("analyzes only the first 256 characters of long input", async () => {
    const long = "a".repeat(MAX_ANALYZED_LENGTH) + "Zq9!xY";
    const result = await analyzePassword(long);
    expect(result.truncated).toBe(true);
    const cut = await analyzePassword("a".repeat(MAX_ANALYZED_LENGTH));
    expect(result.guessesLog10).toBe(cut.guessesLog10);
  });

  it("maps scores to labels", () => {
    expect([0, 1, 2, 3, 4].map((s) => strengthLabel(s as 0 | 1 | 2 | 3 | 4))).toEqual([
      "Very weak",
      "Weak",
      "Fair",
      "Strong",
      "Very strong",
    ]);
  });
});
