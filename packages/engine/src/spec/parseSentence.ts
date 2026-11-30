import type { Monitor, SourceRange } from "../types";
import { parseConsequent, parseEntitySlot, type ParsedConsequent } from "./atoms";
import { parseCondition, type ParsedCondition } from "./conditions";
import {
  atEnd,
  createCursor,
  describeFound,
  expectKeyword,
  expected,
  fail,
  isKw,
  peek,
  rangeOf,
  type Parsed,
  type TokenCursor,
} from "./cursor";
import { keywordSeqDistance } from "./distance";
import { parseDuration, parseFlipCount, type NumberResult } from "./durations";
import {
  SUPPORTED_PATTERNS,
  patternForLeadingKeyword,
  patternKeywordSequence,
  patternTemplate,
  type PatternId,
} from "./grammar";
import { isDurationUnit, isKeyword } from "./keywords";
import { isIntegerToken, type Token } from "./tokenize";

/**
 * Recursive-descent parser for ONE house-spec Sentence (Req 3, 4, 5, 8; 21.3).
 *
 * Input contract:
 * - `tokens` are the Tokens of one non-blank Sentence as returned by
 *   `tokenize`. The caller (`parseHouseSpec`) only calls `parseSentence` when
 *   the Tokenizer returned no error Diagnostics, so every Token here consists
 *   of allowed characters. This avoids reporting a bad character twice.
 * - An empty Token list is still handled (an error at the start), so the
 *   function is total.
 *
 * Output contract:
 * - At most one Diagnostic per Sentence: the first grammar or number error
 *   stops parsing (see `cursor.ts`).
 * - On success, a `ParsedSentence`: the provisional Monitor body plus the
 *   source Tokens of every entity, state and numeric atom, so entity
 *   membership (Req 9) and state/domain validation (Req 10) can be done by the
 *   caller at the right Token positions. Neither is done here.
 * - The provisional Monitor has no `sentence` and no `range`: per the design
 *   those are the Sentence text and the range covering it, which only
 *   `parseHouseSpec` knows (the Sentence's original spacing is not
 *   recoverable from Tokens). Use `completeMonitor` to add them.
 */

/** `T` without the keys `K`, applied to each member of a union. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A `Monitor` without the `sentence` and `range` set by `parseHouseSpec`. */
export type MonitorBody = DistributiveOmit<Monitor, "sentence" | "range">;

/** A parsed duration with its Tokens. */
export interface ParsedDuration {
  readonly ms: number;
  readonly countTok: Token;
  readonly unitTok: Token;
}

/** Successful parse of a Ubiquitous_Pattern Sentence. */
export interface ParsedStability {
  readonly kind: "Stability";
  readonly pattern: "ubiquitous";
  readonly monitor: Extract<MonitorBody, { kind: "Stability" }>;
  /** The `<entity>` Token. */
  readonly entityTok: Token;
  /** The `<n>` flip-count Token. */
  readonly countTok: Token;
  readonly window: ParsedDuration;
}

/** Successful parse of a State_Driven_Pattern Sentence. */
export interface ParsedInvariant {
  readonly kind: "Invariant";
  readonly pattern: "stateDriven";
  readonly monitor: Extract<MonitorBody, { kind: "Invariant" }>;
  /** The Condition_Clause after `WHILE`, with each Atom's Tokens. */
  readonly guard: ParsedCondition;
  /** `<entity> IS <state>` after `SHALL NOT`, with its Tokens. */
  readonly forbidden: ParsedConsequent;
  readonly tolerance: ParsedDuration;
}

/** Successful parse of an Event_Driven_Pattern Sentence. */
export interface ParsedResponse {
  readonly kind: "Response";
  readonly pattern: "eventDriven";
  readonly monitor: Extract<MonitorBody, { kind: "Response" }>;
  /** The Condition_Clause after `WHEN`, with each Atom's Tokens. */
  readonly trigger: ParsedCondition;
  /** `<entity> IS <state>` after `SHALL`, with its Tokens. */
  readonly required: ParsedConsequent;
  readonly within: ParsedDuration;
}

/** A successfully parsed Sentence; discriminated by `kind` (= `monitor.kind`). */
export type ParsedSentence = ParsedStability | ParsedInvariant | ParsedResponse;

/** Add the `sentence` text and `range` that `parseHouseSpec` owns (Req 1.7). */
export function completeMonitor(body: MonitorBody, sentence: string, range: SourceRange): Monitor {
  return { ...body, sentence, range };
}

/**
 * Every `<entity>` Token of a parsed Sentence, in written order. Convenience
 * for entity-membership validation (Req 9.2, 9.4: one Diagnostic per Token).
 */
export function entityTokensOf(p: ParsedSentence): Token[] {
  switch (p.kind) {
    case "Stability":
      return [p.entityTok];
    case "Invariant":
      return [...p.guard.atoms.map((a) => a.entityTok), p.forbidden.entityTok];
    case "Response":
      return [...p.trigger.atoms.map((a) => a.entityTok), p.required.entityTok];
  }
}

// ---------------------------------------------------------------------------
// Nearest pattern (Req 8.3–8.5)
// ---------------------------------------------------------------------------

/**
 * The Sentence's Keyword sequence: its Tokens that are Keywords (including
 * Duration_Units), in order, lower-cased (design: nearest-pattern keyword
 * sequences).
 */
function sentenceKeywordSequence(tokens: readonly Token[]): string[] {
  return tokens.filter((t) => isKeyword(t.text)).map((t) => t.text.toLowerCase());
}

/**
 * The nearest Supported_Pattern for a Sentence. A leading `THE`, `WHILE` or
 * `WHEN` selects its pattern directly (Req 8.4); otherwise the pattern whose
 * Keyword sequence has the smallest `keywordSeqDistance` to the Sentence's,
 * ties broken Ubiquitous, State_Driven, Event_Driven (Req 8.5).
 */
export function nearestPattern(tokens: readonly Token[]): PatternId {
  const first = tokens[0];
  const direct = first === undefined ? undefined : patternForLeadingKeyword(first.text);
  if (direct !== undefined) return direct;

  const seq = sentenceKeywordSequence(tokens);
  let best: PatternId = "ubiquitous";
  let bestDistance = Number.POSITIVE_INFINITY;
  // SUPPORTED_PATTERNS is in tie-break order; strict `<` keeps the earliest.
  for (const p of SUPPORTED_PATTERNS) {
    const d = keywordSeqDistance(seq, patternKeywordSequence(p.id));
    if (d < bestDistance) {
      best = p.id;
      bestDistance = d;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Shared slot parsers
// ---------------------------------------------------------------------------

/** A `NumberResult` failure as a `Parsed` failure (same shape). */
function fromNumber<T>(r: Extract<NumberResult, { ok: false }>): Parsed<T> {
  return { ok: false, diagnostic: r.diagnostic };
}

/**
 * Consume the `<n>` of the Ubiquitous_Pattern (Req 3.1, 3.4, 7.4, 7.5).
 * A missing Token or a Keyword in its place is a pattern mismatch (with the
 * pattern `suggestion`); any other Token is checked by `parseFlipCount`.
 */
function parseCountSlot(c: TokenCursor): Parsed<{ tok: Token; value: number }> {
  const tok = peek(c);
  if (tok === undefined || isKeyword(tok.text)) {
    return expected(c, "a flip count such as `3`", tok);
  }
  const r = parseFlipCount(tok);
  if (!r.ok) return fromNumber(r);
  c.pos++;
  return { ok: true, value: { tok, value: r.value } };
}

/**
 * Consume `<n> <unit>` (Req 7.1–7.5). Errors are reported at the first Token
 * that does not fit: a missing or Keyword count, then a bad count (not a
 * whole number, zero), then a missing or unknown unit, then overflow.
 */
function parseDurationSlot(c: TokenCursor): Parsed<ParsedDuration> {
  const countTok = peek(c);
  if (countTok === undefined || isKeyword(countTok.text)) {
    return expected(c, "a duration such as `5 seconds`", countTok);
  }
  const unitTok = peek(c, 1);
  if (unitTok === undefined || !isDurationUnit(unitTok.text)) {
    // The count comes first, so its own errors win. `parseDuration` checks the
    // count (whole number, positive) before it looks at the unit, so passing
    // the count Token as the unit only matters when the count is valid,
    // which this guard excludes.
    if (!isIntegerToken(countTok.text) || Number(countTok.text) === 0) {
      const r = parseDuration(countTok, countTok);
      if (!r.ok) return fromNumber(r);
    }
    return expected(c, "a duration unit (`seconds`, `minutes` or `hours`)", unitTok);
  }
  const r = parseDuration(countTok, unitTok);
  if (!r.ok) return fromNumber(r);
  c.pos += 2;
  return { ok: true, value: { ms: r.value, countTok, unitTok } };
}

/** Consume each Keyword in order (case-insensitive), failing at the first mismatch. */
function expectKeywords(c: TokenCursor, keywords: readonly string[]): Parsed<null> {
  for (const k of keywords) {
    const r = expectKeyword(c, k);
    if (!r.ok) return r;
  }
  return { ok: true, value: null };
}

/** Tokens after a complete pattern are an error at the first extra Token (Req 8.8). */
function expectEnd(c: TokenCursor): Parsed<null> {
  if (atEnd(c)) return { ok: true, value: null };
  return expected(c, "the end of the sentence", peek(c));
}

// ---------------------------------------------------------------------------
// The three patterns
// ---------------------------------------------------------------------------

/** `THE HOUSE SHALL NOT <entity> FLIP MORE THAN <n> TIME|TIMES IN <duration>` (Req 3). */
function parseUbiquitous(c: TokenCursor): Parsed<ParsedStability> {
  const head = expectKeywords(c, ["THE", "HOUSE", "SHALL", "NOT"]);
  if (!head.ok) return head;
  const entity = parseEntitySlot(c);
  if (!entity.ok) return entity;
  const mid = expectKeywords(c, ["FLIP", "MORE", "THAN"]);
  if (!mid.ok) return mid;
  const count = parseCountSlot(c);
  if (!count.ok) return count;

  // `TIME` and `TIMES` are both accepted (Req 3.2).
  const timesTok = peek(c);
  if (!isKw(timesTok, "times") && !isKw(timesTok, "time")) {
    return expected(c, "`TIMES`", timesTok);
  }
  c.pos++;

  const inKw = expectKeyword(c, "IN");
  if (!inKw.ok) return inKw;
  const window = parseDurationSlot(c);
  if (!window.ok) return window;
  const end = expectEnd(c);
  if (!end.ok) return end;

  return {
    ok: true,
    value: {
      kind: "Stability",
      pattern: "ubiquitous",
      monitor: {
        kind: "Stability",
        entityId: entity.value.text,
        maxFlips: count.value.value,
        windowMs: window.value.ms,
      },
      entityTok: entity.value,
      countTok: count.value.tok,
      window: window.value,
    },
  };
}

/** `WHILE <condition> THE HOUSE SHALL NOT <entity> IS <state> FOR LONGER THAN <duration>` (Req 4). */
function parseStateDriven(c: TokenCursor): Parsed<ParsedInvariant> {
  const lead = expectKeyword(c, "WHILE");
  if (!lead.ok) return lead;
  const guard = parseCondition(c, "THE");
  if (!guard.ok) return guard;
  const head = expectKeywords(c, ["THE", "HOUSE", "SHALL", "NOT"]);
  if (!head.ok) return head;
  const forbidden = parseConsequent(c, "Invariant");
  if (!forbidden.ok) return forbidden;
  const mid = expectKeywords(c, ["FOR", "LONGER", "THAN"]);
  if (!mid.ok) return mid;
  const tolerance = parseDurationSlot(c);
  if (!tolerance.ok) return tolerance;
  const end = expectEnd(c);
  if (!end.ok) return end;

  return {
    ok: true,
    value: {
      kind: "Invariant",
      pattern: "stateDriven",
      monitor: {
        kind: "Invariant",
        guard: guard.value.condition,
        forbidden: { entityId: forbidden.value.entityId, state: forbidden.value.state },
        toleranceMs: tolerance.value.ms,
      },
      guard: guard.value,
      forbidden: forbidden.value,
      tolerance: tolerance.value,
    },
  };
}

/** `WHEN <condition> THE HOUSE SHALL <entity> IS <state> WITHIN <duration>` (Req 5). */
function parseEventDriven(c: TokenCursor): Parsed<ParsedResponse> {
  const lead = expectKeyword(c, "WHEN");
  if (!lead.ok) return lead;
  const trigger = parseCondition(c, "THE");
  if (!trigger.ok) return trigger;
  const head = expectKeywords(c, ["THE", "HOUSE", "SHALL"]);
  if (!head.ok) return head;
  const required = parseConsequent(c, "Response");
  if (!required.ok) return required;
  const within = expectKeyword(c, "WITHIN");
  if (!within.ok) return within;
  const duration = parseDurationSlot(c);
  if (!duration.ok) return duration;
  const end = expectEnd(c);
  if (!end.ok) return end;

  return {
    ok: true,
    value: {
      kind: "Response",
      pattern: "eventDriven",
      monitor: {
        kind: "Response",
        trigger: trigger.value.condition,
        required: { entityId: required.value.entityId, state: required.value.state },
        withinMs: duration.value.ms,
      },
      trigger: trigger.value,
      required: required.value,
      within: duration.value,
    },
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const UNSUPPORTED_PATTERNS_MESSAGE =
  "The `IF … THEN` and `WHERE` EARS patterns are not supported in this version";

/**
 * Parse the Tokens of one Sentence into a provisional Monitor (Req 3.1, 4.1,
 * 5.1), or the single Diagnostic that stopped it (Req 8). Every grammar
 * mismatch carries `suggestion` = the nearest Supported_Pattern's template
 * (Req 8.3). See the file header for the input and output contracts.
 */
export function parseSentence(tokens: readonly Token[]): Parsed<ParsedSentence> {
  const nearest = nearestPattern(tokens);
  const c = createCursor(tokens, patternTemplate(nearest));
  const first = peek(c);

  if (first !== undefined && (isKw(first, "if") || isKw(first, "where"))) {
    return fail(
      c,
      `${UNSUPPORTED_PATTERNS_MESSAGE}; found ${describeFound(first)}. Write the rule with \`THE\`, \`WHILE\` or \`WHEN\` instead.`,
      rangeOf(c, first),
    );
  }

  switch (first === undefined ? undefined : patternForLeadingKeyword(first.text)) {
    case "ubiquitous":
      return parseUbiquitous(c);
    case "stateDriven":
      return parseStateDriven(c);
    case "eventDriven":
      return parseEventDriven(c);
    default:
      // The first Token fits none of the patterns (Req 8.1, 8.2, 8.5).
      return expected(c, "`THE`, `WHILE` or `WHEN`", first);
  }
}
