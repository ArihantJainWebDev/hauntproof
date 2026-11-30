import type { SourcePos, SourceRange } from "../types";

/**
 * Source positions for the Spec_Engine (Req 2.1): 1-based `line` and `col`,
 * `col` counts UTF-16 code units, `end` is the position just after the last
 * character. Matches the `parse/range.ts` convention without importing it.
 */

/** Minimal structural shape of a Token; `tokenize.ts` Tokens satisfy it. */
export interface Ranged {
  readonly range: SourceRange;
}

export function pos(line: number, col: number): SourcePos {
  return { line, col };
}

export function range(start: SourcePos, end: SourcePos): SourceRange {
  return { start: pos(start.line, start.col), end: pos(end.line, end.col) };
}

/** Range covering exactly the one character at (line, col) (Req 2.4). */
export function charRange(line: number, col: number): SourceRange {
  return { start: pos(line, col), end: pos(line, col + 1) };
}

/**
 * One-column range starting just after the given Token, for errors where the
 * Sentence ends early (Req 8.1).
 */
export function afterLast(token: Ranged): SourceRange {
  const { line, col } = token.range.end;
  return charRange(line, col);
}
