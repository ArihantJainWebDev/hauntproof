/**
 * Property test for the verdict text (task 7.13).
 *
 * Feature: fix-and-reverify, Property 16: Verdict text is a bound in the required shape.
 * For any generated Verdict, bound, and violated sentence, the verdict text matches the
 * required template for that verdict (no-violation sentence with N, K and seed;
 * "Ghost persists." / "New ghost introduced." prefixes; the minutes-and-seconds flip
 * period for a poltergeist; the time-limit and pre-existing-ghost appendices when
 * applicable).
 *
 * **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6**
 *
 * The expected shape is an anchored regular expression written from the requirement
 * wording in this file. It does not call the text helpers of `src/fix/text.ts`. The whole
 * text must match one expression: the main sentence, then the 13.3 period sentence (only
 * for a persisting poltergeist), then the 13.5 time-limit sentence (only when
 * `bound.timedOut`), then the 13.6 pre-existing-ghost sentence (only when there are
 * Pre_Existing_Ghosts). Each extra is therefore present iff its condition holds, and in
 * that order. User values (sentences, titles, entity ids) are escaped and matched verbatim.
 *
 * The 13.3 period is computed independently from the generator's ground truth
 * (`GenTrace.flipIndexes`, the Automation_Flips of the entity by construction): the final
 * flip's state, and the time back to the latest earlier flip into that state. The text's
 * "<M> min <S> s" is parsed and converted back to milliseconds. This follows the rule
 * recorded in `src/fix/verdict.ts` (the pair ends at the final flip).
 *
 * Generated user strings include adversarial values: sentences and titles ending with a
 * period, containing `@`, `;`, regex metacharacters, unicode, the empty string, and banned
 * words inside user values (e.g. `lock.safe`). After masking the user values, the text
 * contains none of "safe", "proves", "proven", "guaranteed".
 *
 * Case counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import type { GhostIdentity } from "../../src/fix/identity";
import { verdictText, type VerdictTextInput } from "../../src/fix/verdict";
import type { Counterexample, Finding, GhostClass, ReverifyOutcome, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { flipTraceArb, logCounts, tally, type GenTrace, type TraceCause } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 16: Verdict text is a bound in the required shape " +
  "(no-violation sentence with N, K and seed; \"Ghost persists.\" / \"New ghost introduced.\" " +
  "prefixes; the minutes-and-seconds flip period for a poltergeist; the time-limit and " +
  "pre-existing-ghost appendices when applicable)";

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const ADVERSARIAL: readonly string[] = [
  "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 3 TIMES IN 1 minute",
  "WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway BE off.",
  "Ends with a question?",
  "Loud!",
  "poltergeist:loop@light.living_room",
  "a@b.c; d.e",
  "regex (.*) [a-z]+ $^ \\d {2} |x|",
  "Fantôme dans le couloir 👻 ☃ 日本語",
  "lock.safe stays locked",
  "Guaranteed? Proven. Proves safe!",
  "x; y; z",
  "",
  " ",
  "...",
];

const userStringArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...ADVERSARIAL) },
  { weight: 1, arbitrary: fc.string({ maxLength: 30 }) },
  { weight: 1, arbitrary: fc.string({ unit: "grapheme", maxLength: 20 }) },
);

const ENTITIES: readonly string[] = ["light.living_room", "lock.safe", "switch.fan_ü", "light.a.b@c"];
const CLASSES: readonly GhostClass[] = ["poltergeist", "phantom", "unmet_response", "runaway"];

const CAUSES: readonly TraceCause[] = [
  { automationId: "a1", triggerIndex: 0, triggerDescription: "numeric_state sensor.lux below 50" },
  { automationId: "a2", triggerIndex: 0, triggerDescription: "numeric_state sensor.lux above 300" },
  { automationId: "a2", triggerIndex: 1, triggerDescription: "state binary_sensor.motion * -> on" },
];

interface GenCase {
  identity: GhostIdentity;
  kind: ReverifyOutcome["kind"];
  originalSentence: string;
  carriedSentence: string;
  newTitle: string;
  gen: GenTrace;
  bound: { sequences: number; maxCommands: number; timedOut: boolean };
  budgetSeed: number;
  preTitles: string[];
}

const caseArb: fc.Arbitrary<GenCase> = fc
  .record({
    ghostClass: fc.oneof(
      { weight: 3, arbitrary: fc.constant<GhostClass>("poltergeist") },
      { weight: 1, arbitrary: fc.constantFrom(...CLASSES) },
    ),
    entity: fc.constantFrom(...ENTITIES),
  })
  .chain(({ ghostClass, entity }) =>
    fc.record({
      identity: fc.constant<GhostIdentity>({ ghostClass, entity }),
      kind: fc.constantFrom<ReverifyOutcome["kind"]>("no_violation_in_bound", "ghost_persists", "new_ghost_introduced"),
      originalSentence: userStringArb,
      carriedSentence: userStringArb,
      newTitle: userStringArb,
      gen: flipTraceArb({ entityId: entity, causes: CAUSES, otherEntityId: "light.other", maxEvents: 25 }),
      bound: fc.record({
        sequences: fc.nat({ max: 100_000 }),
        maxCommands: fc.integer({ min: 1, max: 200 }),
        timedOut: fc.boolean(),
      }),
      budgetSeed: fc.integer({ min: -2_147_483_648, max: 2_147_483_647 }),
      preTitles: fc.array(userStringArb, { maxLength: 3 }),
    }),
  );

// ---------------------------------------------------------------------------
// Building the input
// ---------------------------------------------------------------------------

function counterexampleOf(c: GenCase): Counterexample {
  return {
    seed: 7,
    path: "0:1",
    commands: c.gen.commands,
    trace: c.gen.trace,
    violation: { sentence: c.carriedSentence, monitor: "oscillation", stepIndex: 0, time: 0 },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };
}

function newGhostOf(c: GenCase): Finding {
  const counterexample = counterexampleOf(c);
  return {
    id: `phantom:spec:1@light.new`,
    ghostClass: "phantom",
    title: c.newTitle,
    violation: counterexample.violation,
    involvedAutomationIds: [],
    counterexample,
  };
}

function inputOf(c: GenCase): VerdictTextInput {
  let verdict: ReverifyOutcome;
  if (c.kind === "no_violation_in_bound") verdict = { kind: "no_violation_in_bound" };
  else if (c.kind === "ghost_persists") verdict = { kind: "ghost_persists", counterexample: counterexampleOf(c) };
  else verdict = { kind: "new_ghost_introduced", finding: newGhostOf(c) };
  return {
    verdict,
    originalIdentity: c.identity,
    originalSentence: c.originalSentence,
    bound: c.bound,
    budgetSeed: c.budgetSeed,
    preExistingGhosts: c.preTitles.map((title) => ({ title })),
  };
}

// ---------------------------------------------------------------------------
// Independent reference
// ---------------------------------------------------------------------------

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A sentence written verbatim, then a full stop unless it already ends with one of `.!?`. */
function asSentence(s: string): string {
  return /[.!?]$/.test(s) ? esc(s) : `${esc(s)}\\.`;
}

/** Expected 13.3 period from the generator's ground-truth flip indexes. */
function expectedPeriod(trace: readonly TraceStep[], flipIndexes: readonly number[]): { state: string; ms: number } | null {
  const flips = flipIndexes.map((i) => ({ state: trace[i]!.effect!.new, time: trace[i]!.time }));
  const last = flips.at(-1);
  if (last === undefined) return null;
  for (let i = flips.length - 2; i >= 0; i -= 1) {
    if (flips[i]!.state === last.state) return { state: last.state, ms: last.time - flips[i]!.time };
  }
  return null;
}

const BANNED = /\b(safe|proves|proven|guaranteed)\b/i;

function userValuesOf(c: GenCase): string[] {
  return [c.originalSentence, c.carriedSentence, c.newTitle, c.identity.entity, "on", "off", ...c.preTitles];
}

function maskUserValues(text: string, values: readonly string[]): string {
  let masked = text;
  for (const v of values.filter((x) => x.length > 0).sort((a, b) => b.length - a.length)) {
    masked = masked.split(v).join(" ");
  }
  return masked;
}

// ---------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------

describe(TAG, () => {
  const counts: Record<string, number> = {};
  afterAll(() => logCounts("verdict text property 16", counts));

  it("the verdict text has the required shape, values and extras in order", () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const result = verdictText(inputOf(c));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const text = result.text;

        const N = String(c.bound.sequences);
        const K = String(c.bound.maxCommands);
        const S = String(c.budgetSeed);
        const boundPhrase = `${N} sequences of ≤${K} events \\(seed ${esc(S)} \\+ 3 fresh seeds\\)`;

        let main: string;
        if (c.kind === "no_violation_in_bound") {
          // 13.1
          main = `No violation of ${esc(c.originalSentence)} in ${boundPhrase}, under these assumptions\\.`;
        } else if (c.kind === "ghost_persists") {
          // 13.2
          main = `Ghost persists\\. Violated: ${asSentence(c.carriedSentence)} Explored bound: ${boundPhrase}\\.`;
        } else {
          // 13.4
          main =
            `New ghost introduced\\. ${asSentence(c.newTitle)} Violated: ${asSentence(c.carriedSentence)} ` +
            `Explored bound: ${boundPhrase}\\.`;
        }

        const parts = [main];
        const persistingPoltergeist = c.kind === "ghost_persists" && c.identity.ghostClass === "poltergeist";
        const period = persistingPoltergeist ? expectedPeriod(c.gen.trace, c.gen.flipIndexes) : null;
        if (persistingPoltergeist) {
          // 13.3
          parts.push(
            period === null
              ? `The carried counterexample has fewer than two automation flips of ${esc(c.identity.entity)} to the ` +
                  `same state, so no flip period is given\\.`
              : `In the carried counterexample, the last two flips of ${esc(c.identity.entity)} to ${esc(period.state)} ` +
                  `are (\\d+) min (\\d+(?:\\.\\d+)?) s apart\\.`,
          );
        }
        // 13.5
        if (c.bound.timedOut) parts.push(`The time limit was reached, so the bound is what was explored[^.]*\\.`);
        // 13.6
        if (c.preTitles.length > 0) {
          parts.push(`Other ghosts already known remain: ${c.preTitles.map(esc).join("; ")}\\.`);
        }

        const re = new RegExp(`^${parts.join(" ")}$`, "u");
        const m = re.exec(text);
        expect(m, `text did not match the required shape:\n${text}\nexpected /${re.source}/`).not.toBeNull();

        // 13.3: the period in minutes and seconds equals the independently computed value.
        if (period !== null && m !== null) {
          const minutes = Number(m[1]);
          const seconds = Number(m[2]);
          expect(seconds).toBeLessThan(60);
          expect(minutes * 60_000 + Math.round(seconds * 1000)).toBe(period.ms);
        }

        // 13.7 (also in Property 11): no banned word outside verbatim user values.
        expect(BANNED.exec(maskUserValues(text, userValuesOf(c)))).toBeNull();

        tally(counts, c.kind);
        if (persistingPoltergeist) tally(counts, period === null ? "extra: no period" : "extra: period");
        if (c.bound.timedOut) tally(counts, "extra: time limit");
        if (c.preTitles.length > 0) tally(counts, "extra: pre-existing");
      }),
      fcConfig,
    );
  });
});
