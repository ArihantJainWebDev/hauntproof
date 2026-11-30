import fc from "fast-check";
import type { Monitor, SpecAtom, SpecCondition } from "../../../src/types";
import type { KnownEntities } from "../../../src/spec/entities";
import type { MonitorBody } from "../../../src/spec/parseSentence";
import { FIXED_STATE_DOMAINS, isFixedStateDomain } from "../../../src/spec/states";
import { domainOf } from "../../../src/spec/entities";
import { MAX_THRESHOLD_DIGITS, significantDigits } from "../../../src/spec/threshold";
import { isStateToken } from "../../../src/spec/tokenize";

/**
 * fast-check generators for house-spec Monitors and surface-form Sentences
 * (Req 11.4, 11.5, 11.6; design Properties 1–3).
 *
 * Everything generated here is accepted by the Spec_Parser for the given
 * Known_Entities: entity IDs come from the set, states are Valid_States of a
 * Fixed_State_Domain or bare non-Keyword State_Tokens otherwise, numeric
 * atoms use only non-fixed Domains, durations are positive whole seconds
 * within `Number.MAX_SAFE_INTEGER` ms, flip counts are safe integers ≥ 0 and
 * thresholds have at most 15 Significant_Digits in the normal double range.
 */

/** Default Known_Entities fixture: every Fixed_State_Domain plus numeric domains. */
export const DEFAULT_KNOWN: KnownEntities = {
  ids: [
    "binary_sensor.hall_motion",
    "group.family",
    "input_boolean.guest_mode",
    "input_number.target_temp",
    "light.hall",
    "light.living",
    "lock.front_door",
    "person.alice",
    "sensor.hall_lux",
    "sensor.outdoor_temp",
    "switch.fan",
  ],
};

/** Remove the meta fields `range` and `sentence`, leaving the comparable body. */
export function stripMeta(m: Monitor): MonitorBody {
  const { range: _range, sentence: _sentence, ...body } = m;
  return body as MonitorBody;
}

// ---------------------------------------------------------------------------
// Leaves: entities, states, counts, durations, thresholds
// ---------------------------------------------------------------------------

const MS_PER_UNIT = { second: 1_000, minute: 60_000, hour: 3_600_000 } as const;
export type UnitName = keyof typeof MS_PER_UNIT;
const UNIT_NAMES: readonly UnitName[] = ["second", "minute", "hour"];

/** A duration written as `<count> <unit>`; `ms = count * MS_PER_UNIT[unit]` is safe. */
export interface GenDuration {
  count: number;
  unit: UnitName;
  ms: number;
}

/** Positive whole-second durations, also as whole minutes/hours, within MAX_SAFE_INTEGER. */
export function durationArb(): fc.Arbitrary<GenDuration> {
  return fc.constantFrom(...UNIT_NAMES).chain((unit) => {
    const per = MS_PER_UNIT[unit];
    const maxCount = Math.floor(Number.MAX_SAFE_INTEGER / per);
    return fc
      .oneof(
        { weight: 4, arbitrary: fc.integer({ min: 1, max: 120 }) },
        { weight: 1, arbitrary: fc.integer({ min: 1, max: maxCount }) },
      )
      .map((count) => ({ count, unit, ms: count * per }));
  });
}

/** Flip counts: small integers mostly, sometimes any safe integer, always ≥ 0. */
export function flipCountArb(): fc.Arbitrary<number> {
  return fc.oneof(
    { weight: 4, arbitrary: fc.integer({ min: 0, max: 20 }) },
    { weight: 1, arbitrary: fc.maxSafeNat() },
  );
}

const STATE_CHARS = [
  ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-.:",
];

/** A bare State_Token (allowed characters only, not a Keyword). */
export function freeStateArb(): fc.Arbitrary<string> {
  return fc
    .string({ unit: fc.constantFrom(...STATE_CHARS), minLength: 1, maxLength: 12 })
    .filter(isStateToken);
}

/** A state the parser accepts for `entityId`: a Valid_State or, for other Domains, any State_Token. */
export function stateFor(entityId: string): fc.Arbitrary<string> {
  if (isFixedStateDomain(entityId)) {
    return fc.constantFrom(...FIXED_STATE_DOMAINS[domainOf(entityId)]!);
  }
  return fc.oneof(fc.constantFrom("on", "off", "idle", "heat", "25"), freeStateArb());
}

/**
 * A canonical Threshold_Token text with 1–15 Significant_Digits (or `0`), in
 * the normal double range: a significant digit string with a non-zero first
 * digit, placed with up to 20 leading fraction zeros or as an integer of at
 * most 15 digits. Integers carry trailing zeros only within the 15-digit limit.
 */
export function thresholdTextArb(): fc.Arbitrary<string> {
  const nonZero = fc
    .tuple(
      fc.boolean(),
      fc.integer({ min: 1, max: 9 }),
      fc.string({ unit: fc.constantFrom(..."0123456789"), maxLength: MAX_THRESHOLD_DIGITS - 1 }),
      fc.integer({ min: -20, max: MAX_THRESHOLD_DIGITS }),
    )
    .map(([negative, first, rest, point]) => {
      const digits = `${first}${rest}`;
      let body: string;
      if (point <= 0) {
        body = `0.${"0".repeat(-point)}${digits}`;
      } else if (point < digits.length) {
        body = `${digits.slice(0, point)}.${digits.slice(point)}`;
      } else {
        body = digits + "0".repeat(point - digits.length);
      }
      return negative ? `-${body}` : body;
    });
  return fc.oneof({ weight: 1, arbitrary: fc.constant("0") }, { weight: 9, arbitrary: nonZero });
}

/** Numeric value the parser stores for a Threshold_Token (negative zero becomes 0, Req 6.6). */
export function thresholdValue(text: string): number {
  const v = Number(text);
  return v === 0 ? 0 : v;
}

/**
 * A surface variant of a canonical threshold text with the same value and at
 * most 15 Significant_Digits: optional leading integer zeros, optional
 * trailing fraction zeros, and `-0`/`-0.0` spellings of zero.
 */
function thresholdSurfaceArb(canonical: string): fc.Arbitrary<string> {
  if (canonical === "0") return fc.constantFrom("0", "-0", "0.0", "-0.0", "000", "-0.000");
  const room = MAX_THRESHOLD_DIGITS - significantDigits(canonical);
  const hasDot = canonical.includes(".");
  return fc
    .tuple(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: hasDot ? room : 0 }))
    .map(([lead, trail]) => {
      const negative = canonical.startsWith("-");
      const unsigned = negative ? canonical.slice(1) : canonical;
      const text = "0".repeat(lead) + unsigned + "0".repeat(trail);
      return negative ? `-${text}` : text;
    });
}

// ---------------------------------------------------------------------------
// Conditions and Monitors
// ---------------------------------------------------------------------------

function partition(known: KnownEntities): { all: string[]; numeric: string[] } {
  if (known.ids.length === 0) throw new Error("specGen: Known_Entities must not be empty");
  return { all: [...known.ids], numeric: known.ids.filter((id) => !isFixedStateDomain(id)) };
}

/** An Atom paired with the threshold text it was generated from (numeric atoms only). */
interface GenAtom {
  atom: SpecAtom;
  thresholdText?: string;
}

function genAtomArb(known: KnownEntities): fc.Arbitrary<GenAtom> {
  const { all, numeric } = partition(known);
  const isAtom = fc
    .constantFrom(...all)
    .chain((entityId) =>
      fc.tuple(stateFor(entityId), fc.boolean()).map(([state, negated]) => ({
        atom: { kind: "is", entityId, state, negated } as SpecAtom,
      })),
    );
  if (numeric.length === 0) return isAtom;
  const numAtom = fc
    .tuple(fc.constantFrom(...numeric), fc.constantFrom("above", "below") as fc.Arbitrary<"above" | "below">, thresholdTextArb())
    .map(([entityId, op, text]) => ({
      atom: { kind: "numeric", entityId, op, value: thresholdValue(text) } as SpecAtom,
      thresholdText: text,
    }));
  return fc.oneof(isAtom, numAtom);
}

function genConditionArb(known: KnownEntities): fc.Arbitrary<GenAtom[]> {
  return fc.array(genAtomArb(known), { minLength: 1, maxLength: 4 });
}

/** Arbitrary valid SpecCondition (1–4 Atoms joined by AND). */
export function conditionArb(known: KnownEntities = DEFAULT_KNOWN): fc.Arbitrary<SpecCondition> {
  return genConditionArb(known).map((atoms) => atoms.map((a) => a.atom));
}

function targetArb(known: KnownEntities): fc.Arbitrary<{ entityId: string; state: string }> {
  const { all } = partition(known);
  return fc
    .constantFrom(...all)
    .chain((entityId) => stateFor(entityId).map((state) => ({ entityId, state })));
}

/** Internal generated shape: the body plus the surface choices it came from. */
interface GenMonitor {
  body: MonitorBody;
  duration: GenDuration;
  condition: GenAtom[];
}

function genMonitorArb(known: KnownEntities): fc.Arbitrary<GenMonitor> {
  const { all } = partition(known);
  const stability = fc
    .tuple(fc.constantFrom(...all), flipCountArb(), durationArb())
    .map(([entityId, maxFlips, duration]) => ({
      body: { kind: "Stability", entityId, maxFlips, windowMs: duration.ms } as MonitorBody,
      duration,
      condition: [],
    }));
  const invariant = fc
    .tuple(genConditionArb(known), targetArb(known), durationArb())
    .map(([condition, forbidden, duration]) => ({
      body: {
        kind: "Invariant",
        guard: condition.map((a) => a.atom),
        forbidden,
        toleranceMs: duration.ms,
      } as MonitorBody,
      duration,
      condition,
    }));
  const response = fc
    .tuple(genConditionArb(known), targetArb(known), durationArb())
    .map(([condition, required, duration]) => ({
      body: {
        kind: "Response",
        trigger: condition.map((a) => a.atom),
        required,
        withinMs: duration.ms,
      } as MonitorBody,
      duration,
      condition,
    }));
  return fc.oneof(stability, invariant, response);
}

/** Arbitrary valid Monitor body (no `range`, no `sentence`) of any kind. */
export function monitorBodyArb(known: KnownEntities = DEFAULT_KNOWN): fc.Arbitrary<MonitorBody> {
  return genMonitorArb(known).map((g) => g.body);
}

/**
 * Arbitrary valid `Monitor` of any of the three kinds over `known`. The meta
 * field `sentence` is the empty string and `range` is absent; compare with
 * `stripMeta`.
 */
export function monitorArb(known: KnownEntities = DEFAULT_KNOWN): fc.Arbitrary<Monitor> {
  return monitorBodyArb(known).map((body) => ({ ...body, sentence: "" }) as Monitor);
}

// ---------------------------------------------------------------------------
// Surface-form Sentences
// ---------------------------------------------------------------------------

/** One Token of a surface Sentence before case and spacing are applied. */
interface Piece {
  text: string;
  keyword: boolean;
}

const kw = (text: string): Piece => ({ text, keyword: true });
const word = (text: string): Piece => ({ text, keyword: false });

function conditionPieces(atoms: GenAtom[], thresholds: string[]): Piece[] {
  const out: Piece[] = [];
  let t = 0;
  atoms.forEach((g, i) => {
    if (i > 0) out.push(kw("AND"));
    const a = g.atom;
    out.push(word(a.entityId));
    if (a.kind === "is") {
      out.push(kw("IS"));
      if (a.negated) out.push(kw("NOT"));
      out.push(word(a.state));
    } else {
      out.push(kw(a.op === "above" ? "ABOVE" : "BELOW"), word(thresholds[t++]!));
    }
  });
  return out;
}

function durationPieces(d: GenDuration, plural: boolean): Piece[] {
  return [word(String(d.count)), kw(plural ? `${d.unit}s` : d.unit)];
}

function piecesOf(g: GenMonitor, thresholds: string[], plural: boolean, times: boolean): Piece[] {
  const b = g.body;
  switch (b.kind) {
    case "Stability":
      return [
        kw("THE"), kw("HOUSE"), kw("SHALL"), kw("NOT"), word(b.entityId),
        kw("FLIP"), kw("MORE"), kw("THAN"), word(String(b.maxFlips)), kw(times ? "TIMES" : "TIME"),
        kw("IN"), ...durationPieces(g.duration, plural),
      ];
    case "Invariant":
      return [
        kw("WHILE"), ...conditionPieces(g.condition, thresholds),
        kw("THE"), kw("HOUSE"), kw("SHALL"), kw("NOT"), word(b.forbidden.entityId),
        kw("IS"), word(b.forbidden.state), kw("FOR"), kw("LONGER"), kw("THAN"),
        ...durationPieces(g.duration, plural),
      ];
    case "Response":
      return [
        kw("WHEN"), ...conditionPieces(g.condition, thresholds),
        kw("THE"), kw("HOUSE"), kw("SHALL"), word(b.required.entityId),
        kw("IS"), word(b.required.state), kw("WITHIN"), ...durationPieces(g.duration, plural),
      ];
  }
}

/** Apply a per-character case mask to a Keyword. */
function applyCase(text: string, mode: number, mask: readonly boolean[]): string {
  if (mode === 0) return text.toUpperCase();
  if (mode === 1) return text.toLowerCase();
  if (mode === 2) return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  return [...text].map((ch, i) => (mask[i % Math.max(mask.length, 1)] ? ch.toUpperCase() : ch.toLowerCase())).join("");
}

const SEPARATOR = fc.constantFrom(" ", "  ", "\t", " \t", "\t ", "   ");
const EDGE_SPACE = fc.constantFrom("", "", " ", "\t", "  \t");
const COMMENT_CHARS = [..."abcxyz ABC 0123456789#.-_:\t()!?"];

/** A generated surface-form Line and the Monitor body the parser must produce for it. */
export interface GenSentence {
  /** One Line of Spec_Text (no line terminator). */
  line: string;
  /** Expected Monitor body for the Line (no `range`, no `sentence`). */
  body: MonitorBody;
}

/**
 * Arbitrary valid surface-form Line: varied Keyword case, runs of spaces and
 * tabs between Tokens and at the edges, singular or plural units for any
 * count, `TIME` or `TIMES`, threshold spellings with the same value and at
 * most 15 Significant_Digits, an optional trailing period (optionally after
 * whitespace) and an optional trailing Comment.
 */
export function sentenceArb(known: KnownEntities = DEFAULT_KNOWN): fc.Arbitrary<GenSentence> {
  return genMonitorArb(known).chain((g) => {
    const canonical = g.condition.flatMap((a) => (a.thresholdText !== undefined ? [a.thresholdText] : []));
    const thresholds = fc.tuple(...canonical.map(thresholdSurfaceArb)) as fc.Arbitrary<string[]>;
    return fc.tuple(thresholds, fc.boolean(), fc.boolean()).chain(([ths, plural, times]) => {
      const pieces = piecesOf(g, ths, plural, times);
      const caseArb = fc.tuple(fc.integer({ min: 0, max: 3 }), fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }));
      return fc
        .record({
          cases: fc.array(caseArb, { minLength: pieces.length, maxLength: pieces.length }),
          seps: fc.array(SEPARATOR, { minLength: pieces.length - 1, maxLength: pieces.length - 1 }),
          lead: EDGE_SPACE,
          trail: EDGE_SPACE,
          period: fc.option(EDGE_SPACE, { nil: undefined }),
          comment: fc.option(
            fc.tuple(EDGE_SPACE, fc.string({ unit: fc.constantFrom(...COMMENT_CHARS), maxLength: 20 })),
            { nil: undefined },
          ),
        })
        .map(({ cases, seps, lead, trail, period, comment }) => {
          let text = lead;
          pieces.forEach((p, i) => {
            if (i > 0) text += seps[i - 1]!;
            const [mode, mask] = cases[i]!;
            text += p.keyword ? applyCase(p.text, mode, mask) : p.text;
          });
          if (period !== undefined) text += `${period}.`;
          text += trail;
          if (comment !== undefined) text += `${comment[0]}#${comment[1]}`;
          return { line: text, body: g.body };
        });
    });
  });
}
