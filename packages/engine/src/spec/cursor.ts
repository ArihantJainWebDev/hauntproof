import type { Diagnostic, SourceRange } from "../types";
import { err } from "./diagnostics";
import { afterLast, charRange } from "./range";
import type { Token } from "./tokenize";

/**
 * Token cursor shared by the recursive-descent parser files
 * (`atoms.ts`, `conditions.ts`, `parseSentence.ts`).
 *
 * Contract:
 * - A `TokenCursor` wraps the Tokens of ONE Sentence and a position index
 *   `pos` (0-based). `peek(c)` reads `tokens[pos]` without moving; `advance(c)`
 *   returns it and moves one Token forward. Both return `undefined` at the
 *   end of the Sentence.
 * - Every parse function takes the cursor positioned at the first Token it
 *   owns. On success it leaves `pos` just after the last Token it consumed and
 *   returns `{ ok: true, value }`. On failure it returns
 *   `{ ok: false, diagnostic }`; `pos` is then unspecified and the caller
 *   stops parsing the Sentence (one grammar error per Sentence).
 * - A parse function never consumes a Token it does not recognise. In
 *   particular a Condition_Clause stops BEFORE its stop Keyword (`THE`) and
 *   leaves it for the caller to match against its pattern template.
 * - `suggestion` is the template of the nearest Supported_Pattern, chosen by
 *   the caller before parsing (Req 8.3–8.5). `fail` and `expected` attach it
 *   to every grammar-mismatch Diagnostic (Req 8.1–8.3).
 * - End-of-Sentence errors are placed by `endRange(c)`: the position just
 *   after the Sentence's last Token (Req 8.1).
 *
 * The cursor is the only mutable state in the parser and is local to one
 * Sentence, so parsing stays deterministic (Req 1.4).
 */
export interface TokenCursor {
  readonly tokens: readonly Token[];
  /** Index of the next unread Token. */
  pos: number;
  /** Nearest Supported_Pattern template for mismatch Diagnostics. */
  readonly suggestion?: string;
}

/** Result of one parse step: a value, or the Diagnostic that stopped it. */
export type Parsed<T> = { ok: true; value: T } | { ok: false; diagnostic: Diagnostic };

export function createCursor(tokens: readonly Token[], suggestion?: string): TokenCursor {
  return suggestion === undefined ? { tokens, pos: 0 } : { tokens, pos: 0, suggestion };
}

/** The Token `offset` places ahead of the cursor, or `undefined` past the end. */
export function peek(c: TokenCursor, offset = 0): Token | undefined {
  return c.tokens[c.pos + offset];
}

/** Return the next Token and move past it; `undefined` (no move) at the end. */
export function advance(c: TokenCursor): Token | undefined {
  const tok = c.tokens[c.pos];
  if (tok !== undefined) c.pos++;
  return tok;
}

export function atEnd(c: TokenCursor): boolean {
  return c.pos >= c.tokens.length;
}

/** True when `tok` is the Keyword `keyword`, ignoring case (Req 2.2). */
export function isKw(tok: Token | undefined, keyword: string): boolean {
  return tok !== undefined && tok.text.toLowerCase() === keyword.toLowerCase();
}

/** Position just after the Sentence's last Token (Req 8.1). */
export function endRange(c: TokenCursor): SourceRange {
  const last = c.tokens[c.tokens.length - 1];
  // A Sentence always has at least one Token; the fallback keeps this total.
  return last === undefined ? charRange(1, 1) : afterLast(last);
}

/** Range of `tok`, or the end-of-Sentence position when `tok` is missing. */
export function rangeOf(c: TokenCursor, tok: Token | undefined): SourceRange {
  return tok === undefined ? endRange(c) : tok.range;
}

/** A failed result with the cursor's nearest-pattern `suggestion`. */
export function fail<T>(c: TokenCursor, message: string, where: SourceRange): Parsed<T> {
  const diagnostic =
    c.suggestion === undefined
      ? err(message, { range: where })
      : err(message, { range: where, suggestion: c.suggestion });
  return { ok: false, diagnostic };
}

/** "`X`" for a Token, or "the end of the sentence" when it is missing. */
export function describeFound(tok: Token | undefined): string {
  return tok === undefined ? "the end of the sentence" : `\`${tok.text}\``;
}

/** "Expected <what>, found <tok>." at `tok`, or just after the last Token (Req 8.1, 8.2). */
export function expected<T>(c: TokenCursor, what: string, tok: Token | undefined): Parsed<T> {
  return fail(c, `Expected ${what}, found ${describeFound(tok)}.`, rangeOf(c, tok));
}

/**
 * Consume the Keyword `keyword` (case-insensitive) or fail with
 * "Expected `KEYWORD`, found ..." at the Token that does not fit.
 */
export function expectKeyword(c: TokenCursor, keyword: string): Parsed<Token> {
  const tok = peek(c);
  if (!isKw(tok, keyword) || tok === undefined) {
    return expected(c, `\`${keyword.toUpperCase()}\``, tok);
  }
  c.pos++;
  return { ok: true, value: tok };
}
