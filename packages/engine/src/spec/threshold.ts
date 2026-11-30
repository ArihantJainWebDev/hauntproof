import type { Diagnostic } from "../types";
import { err } from "./diagnostics";
import { isThresholdToken, type Token } from "./tokenize";

/**
 * Threshold parsing for `ABOVE` / `BELOW` Atoms (Req 6.3, 6.5, 6.6).
 */

/** Maximum integer digits in a Threshold_Token (Req 6.5). */
export const MAX_THRESHOLD_INTEGER_DIGITS = 15;
/** Maximum fraction digits in a Threshold_Token (Req 6.5). */
export const MAX_THRESHOLD_FRACTION_DIGITS = 6;

export type ThresholdResult =
  | { ok: true; value: number }
  | { ok: false; diagnostic: Diagnostic };

/**
 * Parse a Threshold_Token (`^-?[0-9]+(\.[0-9]+)?$`) into its numeric value.
 *
 * Errors (at the Token's range) when the Token is not a Threshold_Token, or
 * has more than 15 integer digits or more than 6 fraction digits (Req 6.5).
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

  const unsigned = text.startsWith("-") ? text.slice(1) : text;
  const dot = unsigned.indexOf(".");
  const intDigits = dot < 0 ? unsigned.length : dot;
  const fracDigits = dot < 0 ? 0 : unsigned.length - dot - 1;

  if (intDigits > MAX_THRESHOLD_INTEGER_DIGITS) {
    return {
      ok: false,
      diagnostic: err(
        `Threshold "${text}" has ${intDigits} integer digits; at most ${MAX_THRESHOLD_INTEGER_DIGITS} are allowed.`,
        { range: tok.range },
      ),
    };
  }
  if (fracDigits > MAX_THRESHOLD_FRACTION_DIGITS) {
    return {
      ok: false,
      diagnostic: err(
        `Threshold "${text}" has ${fracDigits} fraction digits; at most ${MAX_THRESHOLD_FRACTION_DIGITS} are allowed.`,
        { range: tok.range },
      ),
    };
  }

  const parsed = Number(text);
  // Req 6.6: negative zero is stored as 0 (`-0 === 0` is true, so this maps both).
  const value = parsed === 0 ? 0 : parsed;
  return { ok: true, value };
}
