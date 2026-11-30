import type { SpecCondition } from "../types";
import { parseAtom, type ParsedAtom } from "./atoms";
import { describeFound, expected, fail, isKw, peek, type Parsed, type TokenCursor } from "./cursor";
import type { Token } from "./tokenize";

/**
 * Condition_Clause parsing (Req 6.4, 6.7): one or more Atoms joined by `AND`.
 *
 * The clause ends just before its stop Keyword, which is `THE` for both
 * `WHILE <condition> THE HOUSE ...` and `WHEN <condition> THE HOUSE ...`.
 * The stop Keyword is left unconsumed for the caller's template to match.
 */

/** A parsed Condition_Clause: the IR value plus the Atoms with their Tokens. */
export interface ParsedCondition {
  /** One `SpecAtom` per Atom, in written order (Req 6.4). */
  readonly condition: SpecCondition;
  readonly atoms: readonly ParsedAtom[];
}

/** Connectives other than `AND` that users may try to write (Req 6.7). */
const OTHER_CONNECTIVES: ReadonlySet<string> = new Set([
  "or",
  "xor",
  "nor",
  "nand",
  "but",
  "unless",
  "&",
  "&&",
  "|",
  "||",
  ",",
  ";",
]);

/** True for `OR`, a parenthesis or another non-`AND` connective. */
function isUnsupportedConnective(tok: Token | undefined): tok is Token {
  if (tok === undefined) return false;
  if (tok.text.includes("(") || tok.text.includes(")")) return true;
  return OTHER_CONNECTIVES.has(tok.text.toLowerCase());
}

function onlyAnd(c: TokenCursor, tok: Token): Parsed<never> {
  return fail(
    c,
    `Only \`AND\` is supported to join conditions, found ${describeFound(tok)}; \`OR\`, parentheses and other connectives are not supported.`,
    tok.range,
  );
}

/**
 * Parse `<atom> (AND <atom>)*` up to, but not including, the stop Keyword
 * `stop` (case-insensitive, e.g. `"THE"`).
 *
 * Errors, each at the offending Token or just after the last Token:
 * - `OR`, a parenthesis or another connective where an Atom or `AND` is
 *   expected: only `AND` is supported (Req 6.7);
 * - any other Token after an Atom: "Expected `AND` or `STOP`, found ...";
 * - Atom errors from `parseAtom`.
 */
export function parseCondition(c: TokenCursor, stop: string): Parsed<ParsedCondition> {
  const atoms: ParsedAtom[] = [];
  const stopKw = stop.toUpperCase();
  for (;;) {
    const first = peek(c);
    if (isUnsupportedConnective(first)) return onlyAnd(c, first);
    const atom = parseAtom(c);
    if (!atom.ok) return atom;
    atoms.push(atom.value);

    const next = peek(c);
    if (isKw(next, "and")) {
      c.pos++;
      continue;
    }
    if (isKw(next, stop)) break;
    if (isUnsupportedConnective(next)) return onlyAnd(c, next);
    return expected(c, `\`AND\` or \`${stopKw}\``, next);
  }
  return { ok: true, value: { condition: atoms.map((a) => a.atom), atoms } };
}
