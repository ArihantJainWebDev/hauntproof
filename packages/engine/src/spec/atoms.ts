import type { SpecAtom } from "../types";
import {
  advance,
  describeFound,
  expected,
  fail,
  isKw,
  peek,
  rangeOf,
  type Parsed,
  type TokenCursor,
} from "./cursor";
import { isKeyword } from "./keywords";
import { parseThreshold } from "./threshold";
import { isEntityIdToken, isStateToken, isThresholdToken, type Token } from "./tokenize";

/**
 * Atom and consequent parsing (Req 4.3, 5.3, 6.1–6.3, 8.7).
 *
 * Results keep the source Tokens next to the frozen IR values so later
 * validation (entities, Req 9; states and numeric domains, Req 10) can place
 * its Diagnostics on the right Token without re-parsing.
 */

/** One parsed Atom with the Tokens it came from. */
export interface ParsedAtom {
  readonly atom: SpecAtom;
  /** The `<entity>` Token. */
  readonly entityTok: Token;
  /** The `IS`, `ABOVE` or `BELOW` Token. */
  readonly opTok: Token;
  /** The `NOT` Token of an `IS NOT` Atom. */
  readonly notTok?: Token;
  /** The `<state>` Token (IS Atoms) or the Threshold_Token (numeric Atoms). */
  readonly valueTok: Token;
}

/** `<entity> IS <state>` of an Invariant `forbidden` or Response `required`. */
export interface ParsedConsequent {
  readonly entityId: string;
  readonly state: string;
  readonly entityTok: Token;
  readonly stateTok: Token;
}

/** Which monitor's consequent is being parsed; selects the `IS NOT` message. */
export type ConsequentKind = "Invariant" | "Response";

/**
 * Consume an `<entity>` slot: an Entity_ID_Token (`^[a-z0-9_]+\.[a-z0-9_]+$`),
 * otherwise an error at that Token (Req 8.7). Membership in Known_Entities is
 * checked later (Req 9).
 */
export function parseEntitySlot(c: TokenCursor): Parsed<Token> {
  const tok = peek(c);
  if (tok === undefined || !isEntityIdToken(tok.text)) {
    return expected(c, "an entity ID of the form `domain.object_id` (for example `light.hall`)", tok);
  }
  c.pos++;
  return { ok: true, value: tok };
}

/**
 * Consume a `<state>` slot: one bare State_Token that is not a Keyword
 * (Req 2.6). Domain validity is checked later (Req 10).
 */
export function parseStateSlot(c: TokenCursor): Parsed<Token> {
  const tok = peek(c);
  if (tok !== undefined && isKeyword(tok.text)) {
    return fail(
      c,
      `Expected a state such as \`on\`, found the keyword ${describeFound(tok)}; a state cannot be a keyword.`,
      tok.range,
    );
  }
  if (tok === undefined || !isStateToken(tok.text)) {
    return expected(c, "a state such as `on`", tok);
  }
  c.pos++;
  return { ok: true, value: tok };
}

/** Consume a Threshold_Token and parse its value (Req 6.3, 6.5, 6.6). */
function parseThresholdSlot(c: TokenCursor): Parsed<{ tok: Token; value: number }> {
  const tok = peek(c);
  if (tok === undefined || !isThresholdToken(tok.text)) {
    return expected(c, "a number such as `25` or `-2.5`", tok);
  }
  const t = parseThreshold(tok);
  if (!t.ok) return t;
  c.pos++;
  return { ok: true, value: { tok, value: t.value } };
}

/**
 * Parse one Atom: `<entity> IS <state>`, `<entity> IS NOT <state>`,
 * `<entity> ABOVE <number>` or `<entity> BELOW <number>` (Req 6.1–6.3).
 */
export function parseAtom(c: TokenCursor): Parsed<ParsedAtom> {
  const entity = parseEntitySlot(c);
  if (!entity.ok) return entity;
  const entityTok = entity.value;

  const opTok = peek(c);
  if (opTok !== undefined && isKw(opTok, "is")) {
    c.pos++;
    let notTok: Token | undefined;
    if (isKw(peek(c), "not")) notTok = advance(c);
    const state = parseStateSlot(c);
    if (!state.ok) return state;
    const atom: SpecAtom = {
      kind: "is",
      entityId: entityTok.text,
      state: state.value.text,
      negated: notTok !== undefined,
    };
    const value: ParsedAtom =
      notTok === undefined
        ? { atom, entityTok, opTok, valueTok: state.value }
        : { atom, entityTok, opTok, notTok, valueTok: state.value };
    return { ok: true, value };
  }

  if (opTok !== undefined && (isKw(opTok, "above") || isKw(opTok, "below"))) {
    c.pos++;
    const th = parseThresholdSlot(c);
    if (!th.ok) return th;
    const atom: SpecAtom = {
      kind: "numeric",
      entityId: entityTok.text,
      op: isKw(opTok, "above") ? "above" : "below",
      value: th.value.value,
    };
    return { ok: true, value: { atom, entityTok, opTok, valueTok: th.value.tok } };
  }

  return expected(c, "`IS`, `ABOVE` or `BELOW`", opTok);
}

const NOT_IN_CONSEQUENT: Readonly<Record<ConsequentKind, string>> = {
  Invariant:
    "The forbidden state takes `IS <state>` only: `IS NOT` is not supported here because the forbidden state of a WHILE rule cannot be negated.",
  Response:
    "The required state takes `IS <state>` only: `IS NOT` is not supported here because the required state of a WHEN rule cannot be negated.",
};

/**
 * Parse the consequent `<entity> IS <state>` of a State_Driven (Invariant) or
 * Event_Driven (Response) Sentence. `IS NOT` is rejected at the `NOT` Token
 * because `Invariant.forbidden` and `Response.required` have no negation
 * (Req 4.3, 5.3).
 */
export function parseConsequent(c: TokenCursor, kind: ConsequentKind): Parsed<ParsedConsequent> {
  const entity = parseEntitySlot(c);
  if (!entity.ok) return entity;
  const entityTok = entity.value;

  const isTok = peek(c);
  if (!isKw(isTok, "is")) return expected(c, "`IS`", isTok);
  c.pos++;

  const notTok = peek(c);
  if (isKw(notTok, "not")) {
    return fail(c, NOT_IN_CONSEQUENT[kind], rangeOf(c, notTok));
  }

  const state = parseStateSlot(c);
  if (!state.ok) return state;
  return {
    ok: true,
    value: {
      entityId: entityTok.text,
      state: state.value.text,
      entityTok,
      stateTok: state.value,
    },
  };
}
