import type { Diagnostic } from "../types";
import { err } from "./diagnostics";
import { durationUnitMs } from "./keywords";
import type { Token } from "./tokenize";
import { isIntegerToken } from "./tokenize";

/**
 * Durations and flip counts of the house-spec language (Req 3.4, 7).
 * Every error Diagnostic is placed at the offending Token.
 */

export type NumberResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly diagnostic: Diagnostic };

function fail(message: string, tok: Token): NumberResult {
  return { ok: false, diagnostic: err(message, { range: tok.range }) };
}

function notWholeNumber(tok: Token, what: string): NumberResult {
  return fail(`Expected a whole number for the ${what}, found "${tok.text}".`, tok);
}

function tooLarge(tok: Token, what: string): NumberResult {
  return fail(
    `The ${what} "${tok.text}" is too large; it must not exceed ${Number.MAX_SAFE_INTEGER}.`,
    tok,
  );
}

/**
 * Parse `<countTok> <unitTok>` into milliseconds (Req 7.1–7.5).
 * Units are matched ignoring case; singular and plural are accepted for any
 * count (Req 7.2).
 */
export function parseDuration(countTok: Token, unitTok: Token): NumberResult {
  if (!isIntegerToken(countTok.text)) return notWholeNumber(countTok, "duration");
  const n = Number(countTok.text);
  if (n === 0) {
    return fail(`Durations must be positive: "${countTok.text}" is zero.`, countTok);
  }
  const perUnit = durationUnitMs(unitTok.text);
  if (perUnit === undefined) {
    return fail(
      `Expected a duration unit (second, seconds, minute, minutes, hour or hours), found "${unitTok.text}".`,
      unitTok,
    );
  }
  if (!Number.isSafeInteger(n)) return tooLarge(countTok, "duration");
  const ms = n * perUnit;
  if (ms > Number.MAX_SAFE_INTEGER) {
    return fail(
      `The duration "${countTok.text} ${unitTok.text}" is too large; in milliseconds it must not exceed ${Number.MAX_SAFE_INTEGER}.`,
      countTok,
    );
  }
  return { ok: true, value: ms };
}

/** Parse a flip count: an Integer_Token, 0 allowed (Req 3.4, 7.4, 7.5). */
export function parseFlipCount(tok: Token): NumberResult {
  if (!isIntegerToken(tok.text)) return notWholeNumber(tok, "flip count");
  const n = Number(tok.text);
  if (!Number.isSafeInteger(n)) return tooLarge(tok, "flip count");
  return { ok: true, value: n };
}
