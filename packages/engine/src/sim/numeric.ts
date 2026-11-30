/**
 * Numeric classification of entity state strings (R-10, R-40).
 * Source: .kiro/specs/temporal-simulator/design.md, "Numeric classification".
 *
 * Pure and total: never throws, no clock, no randomness.
 */

import type { NumericClass } from "./types";

/** Decimal digits with single underscores between digits only. */
const DIGITS = "[0-9](?:_?[0-9])*";

/**
 * Assumption R-40: mirrors the forms CPython `float()` accepts after ASCII whitespace trim:
 * optional sign, decimal digits (single underscores between digits), optional fraction,
 * optional exponent, and case-insensitive `nan`, `inf`, `infinity`.
 */
const HA_FLOAT = new RegExp(
  `^[+-]?(?:(?:${DIGITS}(?:\\.(?:${DIGITS})?)?|\\.${DIGITS})(?:e[+-]?${DIGITS})?|nan|inf(?:inity)?)$`,
  "i",
);

/** Leading and trailing ASCII whitespace. */
const ASCII_WS = /^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g;

/** Mirrors Python float() for the forms listed in R-40. Returns undefined where float() would raise. */
export function parseHaFloat(s: string): number | undefined {
  const t = s.replace(ASCII_WS, "");
  if (!HA_FLOAT.test(t)) return undefined; // rejects "", "0x10", "1__0", "_1"
  const body = t.replace(/^[+-]/, "").toLowerCase();
  const sign = t.startsWith("-") ? -1 : 1;
  if (body === "nan") return NaN;
  if (body === "inf" || body === "infinity") return sign * Infinity;
  return Number(t.replace(/_/g, "")); // only a validated decimal literal reaches Number()
}

/**
 * Classifies a state against `numeric_state` thresholds (R-10, R-40).
 * `no_match` for null, `unknown`, `unavailable` and out-of-range values;
 * `error` for values `parseHaFloat` rejects; thresholds are strict; NaN matches.
 */
export function classifyNumeric(v: string | null, above?: number, below?: number): NumericClass {
  if (v === null || v === "unknown" || v === "unavailable") return "no_match";
  const n = parseHaFloat(v);
  if (n === undefined) return "error"; // HA raises ConditionError here
  if (below !== undefined && n >= below) return "no_match";
  if (above !== undefined && n <= above) return "no_match";
  return "match"; // NaN fails both comparisons, so "nan" matches
}

/** True exactly when `classifyNumeric` returns `match`. */
export function inRange(v: string | null, above?: number, below?: number): boolean {
  return classifyNumeric(v, above, below) === "match";
}
