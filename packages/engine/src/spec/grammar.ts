/**
 * The three Supported_Patterns of the house-spec language (02 §6) as data.
 *
 * Each pattern is an ordered list of elements: a fixed Keyword or a slot.
 * The parser walks these templates, the nearest-pattern suggestion compares
 * their keyword sequences (Req 8.3–8.5), and the pretty-printer emits their
 * keywords in canonical upper case (Req 11.1).
 */

/** Identifier of a Supported_Pattern, listed in tie-break order (Req 8.5). */
export type PatternId = "ubiquitous" | "stateDriven" | "eventDriven";

/** Kinds of variable slot in a pattern template. */
export type SlotKind = "entity" | "state" | "count" | "duration" | "condition";

/** One element of a pattern template. `keyword` is canonical upper case. */
export type GrammarElement =
  | { readonly type: "keyword"; readonly keyword: string }
  | { readonly type: "slot"; readonly slot: SlotKind };

export interface SupportedPattern {
  readonly id: PatternId;
  /** Display name used in messages. */
  readonly name: string;
  /** Ordered template elements. */
  readonly elements: readonly GrammarElement[];
  /** Human-readable template used as a Diagnostic `suggestion` (Req 8.3). */
  readonly template: string;
}

function kw(keyword: string): GrammarElement {
  return { type: "keyword", keyword: keyword.toUpperCase() };
}

function slot(s: SlotKind): GrammarElement {
  return { type: "slot", slot: s };
}

const SLOT_PLACEHOLDER: Readonly<Record<SlotKind, string>> = {
  entity: "<entity>",
  state: "<state>",
  count: "<n>",
  duration: "<duration>",
  condition: "<condition>",
};

function renderTemplate(elements: readonly GrammarElement[]): string {
  return elements
    .map((e) => (e.type === "keyword" ? e.keyword : SLOT_PLACEHOLDER[e.slot]))
    .join(" ");
}

function pattern(
  id: PatternId,
  name: string,
  elements: readonly GrammarElement[],
): SupportedPattern {
  return { id, name, elements, template: renderTemplate(elements) };
}

/** `THE HOUSE SHALL NOT <entity> FLIP MORE THAN <n> TIMES IN <duration>` */
export const UBIQUITOUS_PATTERN: SupportedPattern = pattern(
  "ubiquitous",
  "Ubiquitous_Pattern",
  [
    kw("the"),
    kw("house"),
    kw("shall"),
    kw("not"),
    slot("entity"),
    kw("flip"),
    kw("more"),
    kw("than"),
    slot("count"),
    // Canonical form; the parser also accepts `TIME` (Req 3.2).
    kw("times"),
    kw("in"),
    slot("duration"),
  ],
);

/** `WHILE <condition> THE HOUSE SHALL NOT <entity> IS <state> FOR LONGER THAN <duration>` */
export const STATE_DRIVEN_PATTERN: SupportedPattern = pattern(
  "stateDriven",
  "State_Driven_Pattern",
  [
    kw("while"),
    slot("condition"),
    kw("the"),
    kw("house"),
    kw("shall"),
    kw("not"),
    slot("entity"),
    kw("is"),
    slot("state"),
    kw("for"),
    kw("longer"),
    kw("than"),
    slot("duration"),
  ],
);

/** `WHEN <condition> THE HOUSE SHALL <entity> IS <state> WITHIN <duration>` */
export const EVENT_DRIVEN_PATTERN: SupportedPattern = pattern(
  "eventDriven",
  "Event_Driven_Pattern",
  [
    kw("when"),
    slot("condition"),
    kw("the"),
    kw("house"),
    kw("shall"),
    slot("entity"),
    kw("is"),
    slot("state"),
    kw("within"),
    slot("duration"),
  ],
);

/** All Supported_Patterns in tie-break order: Ubiquitous, State_Driven, Event_Driven (Req 8.5). */
export const SUPPORTED_PATTERNS: readonly SupportedPattern[] = [
  UBIQUITOUS_PATTERN,
  STATE_DRIVEN_PATTERN,
  EVENT_DRIVEN_PATTERN,
];

const PATTERN_BY_ID: Readonly<Record<PatternId, SupportedPattern>> = {
  ubiquitous: UBIQUITOUS_PATTERN,
  stateDriven: STATE_DRIVEN_PATTERN,
  eventDriven: EVENT_DRIVEN_PATTERN,
};

/** The pattern with the given id. */
export function getPattern(id: PatternId): SupportedPattern {
  return PATTERN_BY_ID[id];
}

/** Display template of a pattern, for a Diagnostic `suggestion` (Req 8.3). */
export function patternTemplate(id: PatternId): string {
  return PATTERN_BY_ID[id].template;
}

/**
 * The fixed Keywords of a pattern's template, in order, in canonical upper
 * case. Slots (entity, state, count, duration, condition) are skipped, as
 * recorded in the design's nearest-pattern decision. Compare with
 * `keywordSeqDistance`, which lower-cases both sides.
 */
export function patternKeywordSequence(id: PatternId): readonly string[] {
  const out: string[] = [];
  for (const e of PATTERN_BY_ID[id].elements) {
    if (e.type === "keyword") out.push(e.keyword);
  }
  return out;
}

/**
 * The pattern a Sentence's first Token selects directly (Req 8.4): `THE`,
 * `WHILE` or `WHEN`, ignoring case. Returns `undefined` for any other Token.
 */
export function patternForLeadingKeyword(text: string): PatternId | undefined {
  switch (text.toLowerCase()) {
    case "the":
      return "ubiquitous";
    case "while":
      return "stateDriven";
    case "when":
      return "eventDriven";
    default:
      return undefined;
  }
}
