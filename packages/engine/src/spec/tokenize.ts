import type { Diagnostic, SourceRange } from "../types";
import { err } from "./diagnostics";
import { isKeyword } from "./keywords";
import { charRange, pos, range } from "./range";

/**
 * Tokenizer for one house-spec Sentence (Req 2).
 *
 * The Tokenizer stays dumb: it splits on runs of spaces and tabs, keeps the
 * text exactly as written (Req 2.3) and attaches a SourceRange to each Token
 * (Req 2.1). Classification is done lazily by the parser through the helpers
 * exported below; Keyword matching is case-insensitive via `keywords.ts`
 * (Req 2.2).
 */

export interface Token {
  /** The Token text, case preserved. */
  readonly text: string;
  /** 1-based range; `end` is just after the last character (Req 2.1). */
  readonly range: SourceRange;
}

export interface TokenizeResult {
  tokens: Token[];
  diagnostics: Diagnostic[];
}

const ALLOWED_CHAR = /^[A-Za-z0-9_\-.:]$/;
const ENTITY_ID_TOKEN = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const INTEGER_TOKEN = /^[0-9]+$/;
const THRESHOLD_TOKEN = /^-?[0-9]+(\.[0-9]+)?$/;
const STATE_TOKEN = /^[A-Za-z0-9_\-.:]+$/;

function isSeparator(ch: string): boolean {
  return ch === " " || ch === "\t";
}

/** Human-readable name for a disallowed character (Req 2.4). */
function describeChar(ch: string): string {
  const code = ch.charCodeAt(0);
  const hex = code.toString(16).toUpperCase().padStart(4, "0");
  // Control and other invisible characters are named by code point only.
  if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
    return `U+${hex}`;
  }
  return `"${ch}" (U+${hex})`;
}

function badCharDiagnostic(ch: string, lineNo: number, col: number): Diagnostic {
  const where = charRange(lineNo, col);
  if (ch === '"' || ch === "'") {
    return err(
      `Quoted values are not supported: found ${describeChar(ch)}. Write the state or entity ID as one bare word without quotes.`,
      { range: where },
    );
  }
  return err(
    `Character ${describeChar(ch)} is not allowed in a house spec word; use only letters, digits, "_", "-", "." and ":".`,
    { range: where },
  );
}

/**
 * Split `sentence` into Tokens.
 *
 * @param sentence  Sentence text (Comment removed, trimmed).
 * @param lineNo    1-based line number of the Sentence.
 * @param colOffset 1-based column of the Sentence's first character in the Line.
 *
 * Every Token is returned, even one containing a disallowed character; such a
 * Token also produces one error Diagnostic at its first bad character (Req 2.4).
 */
export function tokenize(sentence: string, lineNo: number, colOffset: number): TokenizeResult {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  const n = sentence.length;
  let i = 0;
  while (i < n) {
    while (i < n && isSeparator(sentence.charAt(i))) i++;
    if (i >= n) break;
    const start = i;
    let badIndex = -1;
    while (i < n && !isSeparator(sentence.charAt(i))) {
      if (badIndex < 0 && !ALLOWED_CHAR.test(sentence.charAt(i))) badIndex = i;
      i++;
    }
    const text = sentence.slice(start, i);
    tokens.push({
      text,
      range: range(pos(lineNo, colOffset + start), pos(lineNo, colOffset + i)),
    });
    if (badIndex >= 0) {
      diagnostics.push(badCharDiagnostic(sentence.charAt(badIndex), lineNo, colOffset + badIndex));
    }
  }
  return { tokens, diagnostics };
}

/** Entity_ID_Token: `^[a-z0-9_]+\.[a-z0-9_]+$`. */
export function isEntityIdToken(text: string): boolean {
  return ENTITY_ID_TOKEN.test(text);
}

/** Integer_Token: `^[0-9]+$`. */
export function isIntegerToken(text: string): boolean {
  return INTEGER_TOKEN.test(text);
}

/** Threshold_Token: `^-?[0-9]+(\.[0-9]+)?$`. */
export function isThresholdToken(text: string): boolean {
  return THRESHOLD_TOKEN.test(text);
}

/**
 * State_Token: one bare word of allowed characters that is not a Keyword or
 * Duration_Unit (Req 2.6).
 */
export function isStateToken(text: string): boolean {
  return STATE_TOKEN.test(text) && !isKeyword(text);
}
