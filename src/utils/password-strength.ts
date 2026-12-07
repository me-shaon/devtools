/**
 * Password strength analysis with zxcvbn-ts.
 *
 * The library and its word lists load through dynamic import() on first use,
 * so they stay out of the main chunk and the Password Generator chunk.
 * No network matcher (such as the pwned matcher) is configured.
 */

import type { ZxcvbnFactory } from "@zxcvbn-ts/core";

export type StrengthScore = 0 | 1 | 2 | 3 | 4;
export type StrengthLabel = "Very weak" | "Weak" | "Fair" | "Strong" | "Very strong";

export interface StrengthResult {
  score: StrengthScore;
  label: StrengthLabel;
  guessesLog10: number;
  crackTimes: { online: string; offlineSlow: string; offlineFast: string };
  warning: string;
  suggestions: string[];
  /** True when the input was longer than MAX_ANALYZED_LENGTH and was cut. */
  truncated: boolean;
}

export const MAX_ANALYZED_LENGTH = 256;

const LABELS: readonly StrengthLabel[] = ["Very weak", "Weak", "Fair", "Strong", "Very strong"];

export function strengthLabel(score: StrengthScore): StrengthLabel {
  return LABELS[score];
}

let factoryPromise: Promise<ZxcvbnFactory> | null = null;

function loadFactory(): Promise<ZxcvbnFactory> {
  if (!factoryPromise) {
    factoryPromise = Promise.all([
      import("@zxcvbn-ts/core"),
      import("@zxcvbn-ts/language-common"),
      import("@zxcvbn-ts/language-en"),
    ]).then(
      ([core, common, en]) =>
        new core.ZxcvbnFactory({
          translations: en.translations,
          graphs: common.adjacencyGraphs,
          dictionary: { ...common.dictionary, ...en.dictionary },
          maxLength: MAX_ANALYZED_LENGTH,
        }),
    );
    // Allow a retry if a chunk fails to load.
    factoryPromise.catch(() => {
      factoryPromise = null;
    });
  }
  return factoryPromise;
}

/** Starts loading the word lists without analyzing anything. */
export function preloadPasswordStrength(): Promise<unknown> {
  return loadFactory();
}

export async function analyzePassword(password: string, userInputs: string[] = []): Promise<StrengthResult> {
  const factory = await loadFactory();
  const truncated = password.length > MAX_ANALYZED_LENGTH;
  const input = truncated ? password.slice(0, MAX_ANALYZED_LENGTH) : password;
  const result = factory.check(input, userInputs);
  const score = result.score as StrengthScore;
  return {
    score,
    label: strengthLabel(score),
    guessesLog10: result.guessesLog10,
    crackTimes: {
      online: result.crackTimes.onlineThrottlingXPerHour.display,
      offlineSlow: result.crackTimes.offlineSlowHashingXPerSecond.display,
      offlineFast: result.crackTimes.offlineFastHashingXPerSecond.display,
    },
    warning: result.feedback.warning ?? "",
    suggestions: result.feedback.suggestions,
    truncated,
  };
}
