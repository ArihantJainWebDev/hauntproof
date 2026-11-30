import type { Diagnostic } from "../types";
import { err } from "./diagnostics";
import { isThresholdToken, type Token } from "./tokenize";

/**
 * Threshold parsing for `ABOVE` / `BELOW` Atoms (Req 6.3, 6.5, 6.6).
 */

/**
 * Max_Threshold_Digits: the most Significant_Digits a Threshold_Token may
 * have (Req 6.5). Any decimal with at most 15 significant digits maps to a
 * distinct double, so it prints back to an equivalent Threshold_Token.
 */
export const MAX_THRESHOLD_DIGITS = 15;

export type ThresholdResult =
  | { ok: true; value: number }
  | { ok: false; diagnostic: Diagnostic };

/**
 * Count the Significant_Digits of a Threshold_Token: remove the sign and the
 * `.`, strip all leading zeros, and count the digits left (trailing zeros
 * count). `0.000001` → 1, `-2.5` → 2, `300` → 3, `1.50` → 3, `-0.0` → 0.
 */
export function significantDigits(text: string): number {
  const digits = text.replace("-", "").replace(".", "");
  return digits.replace(/^0+/, "").length;
}

/**
 * Parse a Threshold_Token (`^-?[0-9]+(\.[0-9]+)?$`) into its numeric value.
 *
 * Errors (at the Token's range) when the Token is not a Threshold_Token, or
 * has more than MAX_THRESHOLD_DIGITS Significant_Digits (Req 6.5).
 * Negative zero (`-0`, `-0.0`, ...) is stored as `0` (Req 6.6).
 */
export function parseThreshold(tok: Token): ThresholdResult {
  const text = tok.text;
  if (!isThresholdToken(text)) {
    return {
      ok: false,
      diagnostic: err(
        `Expected a number such as 25 or -2.5, found "${text}".`,
        { range: tok.range },
      ),
    };
  }

  if (significantDigits(text) > MAX_THRESHOLD_DIGITS) {
    return {
      ok: false,
      diagnostic: err(`number has too many digits (max ${MAX_THRESHOLD_DIGITS})`, {
        range: tok.range,
      }),
    };
  }

  const parsed = Number(text);
  // Req 6.6: negative zero is stored as 0 (`-0 === 0` is true, so this maps both).
  const value = parsed === 0 ? 0 : parsed;
  return { ok: true, value };
}
