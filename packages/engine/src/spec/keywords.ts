/**
 * Keywords and Duration_Units of the house-spec language (02 §6).
 * Both sets are stored lower-cased and matched case-insensitively (Req 2.2).
 */

/** Duration_Unit → milliseconds per unit, singular and plural (Req 7.1, 7.2). */
const DURATION_UNIT_MS: ReadonlyMap<string, number> = new Map<string, number>([
  ["second", 1_000],
  ["seconds", 1_000],
  ["minute", 60_000],
  ["minutes", 60_000],
  ["hour", 3_600_000],
  ["hours", 3_600_000],
]);

/** Lower-cased Duration_Units. */
export const DURATION_UNITS: readonly string[] = [...DURATION_UNIT_MS.keys()];

/** Lower-cased Keywords, excluding Duration_Units. */
export const BASE_KEYWORDS: readonly string[] = [
  "the",
  "house",
  "shall",
  "not",
  "flip",
  "more",
  "than",
  "time",
  "times",
  "in",
  "while",
  "when",
  "is",
  "for",
  "longer",
  "within",
  "above",
  "below",
  "and",
  "if",
  "then",
  "where",
];

const KEYWORD_SET: ReadonlySet<string> = new Set<string>([
  ...BASE_KEYWORDS,
  ...DURATION_UNITS,
]);

/** True when `text` is a Keyword or a Duration_Unit, ignoring case. */
export function isKeyword(text: string): boolean {
  return KEYWORD_SET.has(text.toLowerCase());
}

/** True when `text` is a Duration_Unit, ignoring case. */
export function isDurationUnit(text: string): boolean {
  return DURATION_UNIT_MS.has(text.toLowerCase());
}

/**
 * Milliseconds per unit for a Duration_Unit (ignoring case), or `undefined`
 * when `text` is not a Duration_Unit.
 */
export function durationUnitMs(text: string): number | undefined {
  return DURATION_UNIT_MS.get(text.toLowerCase());
}
