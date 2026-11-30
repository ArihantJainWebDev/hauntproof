import fc from "fast-check";
import { describe, it } from "vitest";
import { parseHouseSpec } from "../../src/spec/parseHouseSpec";
import type { KnownEntities } from "../../src/spec/entities";
import { fcConfig } from "../helpers/fc";
import { DEFAULT_KNOWN, sentenceArb } from "./helpers/specGen";

// Feature: house-spec-and-monitors, Property 4: Parser is total and never throws
// **Validates: Requirements 1.1, 1.3, 1.7, 1.8, 21.5**

/**
 * 1-based line numbers of the non-blank Sentences of `text`, computed from the
 * requirements' definitions (Line, Comment, Sentence) independently of
 * `src/spec/lines.ts`.
 */
function sentenceLineNumbers(text: string): number[] {
  const out: number[] = [];
  text.split(/\r\n|\r|\n/).forEach((line, i) => {
    const hash = line.indexOf("#");
    let s = (hash === -1 ? line : line.slice(0, hash)).trim();
    if (s.endsWith(".")) s = s.slice(0, -1).trim();
    if (s.length > 0) out.push(i + 1);
  });
  return out;
}

function check(text: string, known: KnownEntities): void {
  const spec = parseHouseSpec(text, known); // must not throw
  if (typeof spec !== "object" || spec === null) throw new Error("no HouseSpec returned");
  if (!Array.isArray(spec.monitors) || !Array.isArray(spec.diagnostics)) {
    throw new Error(`malformed HouseSpec: ${JSON.stringify(spec)}`);
  }
  for (const d of spec.diagnostics) {
    if (typeof d.message !== "string" || d.message.trim().length === 0) {
      throw new Error(`empty diagnostic message: ${JSON.stringify(d)}`);
    }
  }

  const errorLines = new Set<number>();
  for (const d of spec.diagnostics) {
    if (d.severity !== "error") continue;
    if (d.range === undefined) {
      throw new Error(`error Diagnostic without a range, cannot attribute it to a Sentence: ${JSON.stringify(d)}`);
    }
    errorLines.add(d.range.start.line);
  }
  const clean = sentenceLineNumbers(text).filter((n) => !errorLines.has(n)).length;
  if (spec.monitors.length !== clean) {
    throw new Error(
      `monitor count ${spec.monitors.length} != clean Sentence count ${clean}; ` +
        `error lines ${JSON.stringify([...errorLines])}; diagnostics ${JSON.stringify(spec.diagnostics)}`,
    );
  }
}

// --- Known_Entities -----------------------------------------------------------

const ID_CHARS = [..."abcdefghijklmnopqrstuvwxyz0123456789_."];
const randomId = fc.oneof(
  fc
    .tuple(
      fc.constantFrom("light", "switch", "sensor", "lock", "person", "binary_sensor", "input_boolean", "foo"),
      fc.string({ unit: fc.constantFrom(...ID_CHARS), minLength: 1, maxLength: 8 }),
    )
    .map(([d, o]) => `${d}.${o}`),
  fc.string({ maxLength: 10 }),
);

/** Arbitrary Known_Entities: subsets of the default fixture plus random IDs, sometimes empty. */
const knownArb: fc.Arbitrary<KnownEntities> = fc
  .tuple(fc.subarray(DEFAULT_KNOWN.ids), fc.array(randomId, { maxLength: 5 }))
  .map(([sub, extra]) => ({ ids: [...new Set([...sub, ...extra])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) }));

// --- Sentences: valid and corrupted --------------------------------------------

const JUNK = fc.constantFrom(
  "", " ", "\t", "#", ".", "..", "AND", "NOT", "IS", "WITHIN", "THE HOUSE SHALL", "0", "-1", "1.5", "1e9",
  "light.", ".hall", "light.hall", "sensor.nope", "on", "5 seconds", "@", "\u0000", "\u00e9", "\ud83d\udc7b", "\ud800",
  "\n", "\r", "\r\n", "99999999999999999999", "123456789012345.6",
);

const validLine = sentenceArb(DEFAULT_KNOWN).map((s) => s.line);

/** Apply one random edit to a Line: delete, insert, replace, truncate, or swap two words. */
const corruptedLine = fc
  .tuple(validLine, fc.constantFrom("delete", "insert", "replace", "truncate", "swap"), fc.nat(200), fc.nat(200), JUNK)
  .map(([line, op, a, b, junk]) => {
    const i = line.length === 0 ? 0 : a % line.length;
    switch (op) {
      case "delete":
        return line.slice(0, i) + line.slice(i + 1);
      case "insert":
        return line.slice(0, i) + junk + line.slice(i);
      case "replace": {
        const words = line.split(/\s+/);
        words[a % words.length] = junk;
        return words.join(" ");
      }
      case "truncate":
        return line.slice(0, i);
      case "swap": {
        const words = line.split(/\s+/);
        const x = a % words.length;
        const y = b % words.length;
        [words[x], words[y]] = [words[y]!, words[x]!];
        return words.join(" ");
      }
    }
  });

const otherLine = fc.oneof(
  fc.constantFrom("", "   ", "\t", "# comment", "  # only a comment", ".", " . ", "#", "random words here"),
  fc.string({ maxLength: 40 }),
);

const terminator = fc.constantFrom("\n", "\r\n", "\r");

const mixedSpec = fc
  .array(
    fc.tuple(
      fc.oneof({ weight: 3, arbitrary: validLine }, { weight: 3, arbitrary: corruptedLine }, { weight: 1, arbitrary: otherLine }),
      terminator,
    ),
    { maxLength: 12 },
  )
  .map((parts) => parts.map(([l, t]) => l + t).join(""));

describe("Feature: house-spec-and-monitors, Property 4: Parser is total and never throws", () => {
  it("holds for arbitrary strings and arbitrary Known_Entities", () => {
    fc.assert(fc.property(fc.string({ maxLength: 300 }), knownArb, check), fcConfig);
  });

  it("holds for arbitrary unicode strings and arbitrary Known_Entities", () => {
    fc.assert(fc.property(fc.string({ unit: "binary", maxLength: 200 }), knownArb, check), fcConfig);
  });

  it("holds for mixtures of valid and corrupted Sentences against arbitrary Known_Entities", () => {
    fc.assert(fc.property(mixedSpec, knownArb, check), fcConfig);
  });

  it("holds for mixtures of valid and corrupted Sentences against the default Known_Entities", () => {
    fc.assert(fc.property(mixedSpec, (text) => check(text, DEFAULT_KNOWN)), fcConfig);
  });
});
