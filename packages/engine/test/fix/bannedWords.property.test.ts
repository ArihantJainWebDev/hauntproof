/**
 * Property test for the claims-policy guard on every rendered fix text (task 7.14).
 *
 * Feature: fix-and-reverify, Property 11: No banned words in any rendered text.
 * For any template rendered with arbitrary (including adversarial) field values, and for
 * every verdict text over generated bounds and sentences, the output contains none of the
 * words "safe", "proves", "proven", "guaranteed".
 *
 * **Validates: Requirements 13.7**
 *
 * Requirement 8.4 renders user values (automation ids, aliases, entity ids, area names,
 * EARS sentences, finding titles) verbatim, and the engine cannot reword a user's
 * `lock.safe`. So the property is: every banned word in a rendered text lies inside an
 * occurrence of a user value. The generators inject banned words into those values on
 * purpose ("safe-motion-light-0", "light.safe", "Safe Area 0", alias "Proven Hall lamp",
 * sentences such as "This home is proven safe"), so the check has something to excuse and
 * a fixed-text banned word cannot hide behind a clean scenario.
 *
 * The check here is independent of `checkBannedWords`: it marks every character covered
 * by any occurrence of any user value in the original text, then requires each
 * whole-word, case-insensitive banned-word match to be fully covered. Unlike sequential
 * longest-first masking, this cannot report a false hit when two values overlap.
 * `checkBannedWords` is also run, so the product guard and this check must agree.
 *
 * Part 2 is a fixed scan of every string literal and template-literal static part in
 * every `.ts` file under `src/fix/` (found recursively, so `templates/motionClearOff.ts`
 * from task 12 is covered once it exists). Comments are skipped. The one exemption is the
 * `BANNED_WORDS` definition line in `text.ts`, whose four literals are the banned words
 * themselves; the exemption is pinned to exactly those four literals on that line.
 *
 * Counts (applicable / not applicable, how often a banned word reached the text through
 * a user value) are logged for information only and never asserted (Requirement 16.7).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import type { GhostIdentity } from "../../src/fix/identity";
import { proposeFixes } from "../../src/fix/propose";
import { TEMPLATE_ORDER } from "../../src/fix/templates/registry";
import { BANNED_WORDS, checkBannedWords } from "../../src/fix/text";
import type { FixInput } from "../../src/fix/types";
import { verdictText } from "../../src/fix/verdict";
import type { VerdictTextInput } from "../../src/fix/verdict";
import { parseAutomations } from "../../src/parse";
import type { Counterexample, Finding, GhostClass, IR, ReverifyOutcome, TraceStep } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, logCounts, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 11: No banned words in any rendered text " +
  '(no rendered template or verdict text contains "safe", "proves", "proven" or "guaranteed" outside a verbatim user value)';

// ---------------------------------------------------------------------------
// Independent banned-word check
// ---------------------------------------------------------------------------

/** Written out here rather than imported, so the check does not depend on the code under test. */
const BANNED = ["safe", "proves", "proven", "guaranteed"] as const;

function bannedRegex(): RegExp {
  return new RegExp(`\\b(${BANNED.join("|")})\\b`, "gi");
}

/**
 * Banned-word matches in `text` that are not fully inside an occurrence of one of
 * `values`. Every occurrence of every value is marked on the original text first, so
 * overlapping values cannot hide or expose each other.
 */
function unexcusedBannedWords(text: string, values: readonly string[]): string[] {
  const covered = new Uint8Array(text.length);
  for (const value of values) {
    if (value.length === 0) continue;
    for (let i = text.indexOf(value); i >= 0; i = text.indexOf(value, i + 1)) {
      covered.fill(1, i, i + value.length);
    }
  }
  const hits: string[] = [];
  for (const m of text.matchAll(bannedRegex())) {
    const start = m.index;
    let excused = true;
    for (let k = start; k < start + m[0].length; k += 1) if (covered[k] !== 1) excused = false;
    if (!excused) hits.push(`${JSON.stringify(m[0])} at offset ${String(start)}`);
  }
  return hits;
}

function hasAnyBannedWord(text: string): boolean {
  return bannedRegex().test(text);
}

function expectClean(text: string, values: readonly string[], what: string): void {
  const hits = unexcusedBannedWords(text, values);
  expect(hits, `${what}: banned word outside a user value in:\n${text}`).toEqual([]);
  expect(checkBannedWords(text, values), `${what}: checkBannedWords disagrees on:\n${text}`).toBeNull();
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 11 outcomes", counts);
});

describe("Property 11 helper: the independent check", () => {
  it("excuses a banned word inside a user value and reports one outside", () => {
    expect(BANNED).toEqual(BANNED_WORDS);
    expect(unexcusedBannedWords("turns lock.safe off", ["lock.safe"])).toEqual([]);
    expect(unexcusedBannedWords("this is safe", ["lock.safe"])).toEqual(['"safe" at offset 8']);
    expect(unexcusedBannedWords("Proven: x", [])).toEqual(['"Proven" at offset 0']);
    expect(unexcusedBannedWords("unsafe safety Safe_Door", [])).toEqual([]);
    // Overlapping values: the longer value covers a fixed prefix and part of the shorter one.
    expect(unexcusedBannedWords("of zz safe", ["zz safe", "of zz"])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Part 1a: the fix templates with adversarial user values
// ---------------------------------------------------------------------------

/** Object ids that are a banned word as a whole word inside the entity id (`light.safe`). */
const BANNED_OBJECT_IDS = ["safe", "proven", "proves", "guaranteed"] as const;

interface Adversary {
  /** Prefixes for automation ids, used in turn: "safe-" + "motion-light-0". */
  idPrefixes: string[];
  /** Rename the first automation's id to exactly this value. */
  exactFirstId: string | undefined;
  /** Word put in front of every alias: "Proven Hall lamp". */
  aliasWord: string | undefined;
  /** Word put in front of every area name: "Safe Area 0". */
  areaNameWord: string | undefined;
  /** Object-id pool order for lights, lux sensors and binary sensors; empty: no rename. */
  objectIds: string[];
  /** Rename area ids to banned words ("area_0" to "safe"). */
  renameAreaIds: boolean;
}

const adversaryArb: fc.Arbitrary<Adversary> = fc.record({
  idPrefixes: fc.shuffledSubarray(["safe-", "proven-", "Guaranteed-", "proves-", "Safe_Door-", "proven-scene-", ""], {
    minLength: 1,
  }),
  exactFirstId: fc.option(fc.constantFrom("safe", "proven", "Safe_Door", "proven-scene"), { nil: undefined }),
  aliasWord: fc.option(fc.constantFrom("Safe", "Proven", "guaranteed", "PROVES", "Safe_Door", "unsafe"), {
    nil: undefined,
  }),
  areaNameWord: fc.option(fc.constantFrom("Safe", "Proven", "Guaranteed", "Proves"), { nil: undefined }),
  objectIds: fc.oneof(
    { weight: 3, arbitrary: fc.shuffledSubarray<string>([...BANNED_OBJECT_IDS], { minLength: 4, maxLength: 4 }) },
    { weight: 1, arbitrary: fc.constant<string[]>([]) },
  ),
  renameAreaIds: fc.boolean(),
});

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Applies the adversary to the whole scenario at once: every renamed name is replaced
 * everywhere it occurs (YAML text, generated document, layout, finding, trace, monitors),
 * in one pass with one alternation regex, so a new name is never renamed again.
 * Names are matched as whole tokens: `lux-off-1` does not match inside `lux-off-11`, and
 * `area_0` does not match inside `light.area_0_1`.
 */
function adversarial(s: FixScenario, adv: Adversary): FixScenario {
  const renames = new Map<string, string>();

  s.doc.automations.forEach((a, i) => {
    const renamed =
      i === 0 && adv.exactFirstId !== undefined ? adv.exactFirstId : `${adv.idPrefixes[i % adv.idPrefixes.length]!}${a.id}`;
    if (renamed !== a.id) renames.set(a.id, renamed);
  });

  if (adv.objectIds.length > 0) {
    const byDomain: Record<string, string[]> = { light: [], sensor: [], binary_sensor: [] };
    for (const area of s.genLayout.areas) {
      byDomain.light!.push(...area.lights.map((l) => l.entityId));
      byDomain.sensor!.push(...area.luxSensors);
      byDomain.binary_sensor!.push(...area.motionSensors, ...area.doors);
    }
    for (const [domain, entities] of Object.entries(byDomain)) {
      entities.forEach((entity, k) => {
        const objectId = adv.objectIds[k];
        if (objectId !== undefined) renames.set(entity, `${domain}.${objectId}`);
      });
    }
  }

  s.genLayout.areas.forEach((area, k) => {
    if (adv.renameAreaIds) {
      const objectId = BANNED_OBJECT_IDS[k];
      if (objectId !== undefined) renames.set(area.id, objectId);
    }
    if (adv.areaNameWord !== undefined) renames.set(area.name, `${adv.areaNameWord} ${area.name}`);
  });

  let json = JSON.stringify(s);
  if (renames.size > 0) {
    const froms = [...renames.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
    const re = new RegExp(`(?<![A-Za-z0-9_.\\-])(${froms.join("|")})(?![A-Za-z0-9_\\-])`, "g");
    json = json.replace(re, (m) => renames.get(m) ?? m);
  }
  if (adv.aliasWord !== undefined) {
    // The alias in the YAML text (inside a JSON string) and in the generated document.
    json = json.split("alias: ").join(`alias: ${adv.aliasWord} `);
    json = json.split('"alias":"').join(`"alias":"${adv.aliasWord} `);
  }
  const out = JSON.parse(json) as FixScenario;
  out.findings = [out.finding];
  return out;
}

function inputOf(s: FixScenario): FixInput {
  return {
    finding: s.finding,
    findings: s.findings,
    ir: parseAutomations(s.yaml),
    yaml: s.yaml,
    monitors: s.monitors,
    layout: s.layout,
    budget: { ...DEFAULT_BUDGET },
    assumptions: s.assumptions,
  };
}

/** Every user-supplied value a template may render verbatim (Requirement 8.4). */
function userValuesOf(s: FixScenario, ir: IR): string[] {
  const out: string[] = [s.entityId, s.finding.ghostClass, s.finding.title, s.finding.violation.sentence];
  for (const a of ir.automations) {
    out.push(a.id);
    if (a.alias !== undefined) out.push(a.alias);
    for (const t of a.triggers) {
      if (t.kind === "state" || t.kind === "numeric_state") out.push(...t.entityIds);
      if (t.kind === "state") out.push(...(t.from ?? []), ...(t.to ?? []));
    }
    for (const act of a.actions) if (act.kind === "service") out.push(...act.entityIds);
  }
  for (const area of s.genLayout.areas) {
    out.push(area.id, area.name, ...area.luxSensors, ...area.motionSensors, ...area.doors);
    out.push(...area.lights.map((l) => l.entityId));
  }
  return out;
}

describe(TAG, () => {
  for (const template of TEMPLATE_ORDER) {
    it(`${template.name}: rationale, assumes and Not_Applicable reasons hold no banned word outside user values`, () => {
      fc.assert(
        fc.property(fixScenarioArb(), adversaryArb, (generated, adv) => {
          const s = adversarial(generated, adv);
          const input = inputOf(s);
          expect(input.ir.diagnostics.filter((d) => d.severity === "error"), "adversarial YAML still parses").toEqual(
            [],
          );
          const result = proposeFixes(input, [template]);
          expect(result, "proposeFixes returns entries").toMatchObject({ ok: true });
          if (!result.ok) return;
          const entry = result.entries[0]!;
          const values = userValuesOf(s, input.ir);
          const texts = entry.applicable ? [entry.rationale, ...entry.assumes] : [entry.reason];
          tally(counts, `${template.name}: ${entry.applicable ? "applicable" : "not_applicable"}`);
          for (const text of texts) {
            if (hasAnyBannedWord(text)) tally(counts, `${template.name}: banned word reached the text via a user value`);
            expectClean(text, values, `${template.name} ${entry.applicable ? "proposal" : "reason"}`);
          }
        }),
        // 300 runs: applicable hysteresis scenarios are a few percent of generated houses.
        { ...fcConfig, numRuns: 300 },
      );
    });
  }

  // -------------------------------------------------------------------------
  // Part 1b: the verdict text with adversarial sentences, titles, entities and states
  // -------------------------------------------------------------------------

  const ADVERSARIAL = [
    "safe",
    "Safe",
    "SAFE",
    "lock.safe",
    "Safe_Door",
    "proven-scene",
    "proves",
    "Proven",
    "guaranteed",
    "unsafe",
    "safety",
    "This home is proven safe",
    "THE HOUSE SHALL keep lock.safe locked",
    "guaranteed-off",
  ];
  const WORDS = ["THE", "HOUSE", "SHALL", "NOT", "WHILE", "IS", "on", "off", "light.living_room", "hall", "FLIP", ...ADVERSARIAL];

  const userTextArb: fc.Arbitrary<string> = fc.oneof(
    fc.constantFrom(...ADVERSARIAL),
    fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 6 }).map((w) => w.join(" ")),
    fc.string({ minLength: 1, maxLength: 12 }),
  );
  const entityArb = fc.oneof(
    fc.constantFrom("lock.safe", "light.safe", "light.proven_scene", "switch.guaranteed", "light.living_room"),
    userTextArb,
  );
  const stateArb = fc.constantFrom("on", "off", "safe", "Proven", "unlocked", "guaranteed");
  const ghostClassArb = fc.constantFrom<GhostClass>("poltergeist", "phantom", "runaway", "unmet_response");

  /** A trace of Automation_Flips (and non-flips when a state repeats) of `entity`. */
  function traceOf(entity: string, flips: ReadonlyArray<{ state: string; dt: number }>): TraceStep[] {
    let time = 0;
    let prev = "off";
    return flips.map(({ state, dt }, index) => {
      time += dt;
      const step: TraceStep = {
        index,
        time,
        channel: "automation",
        event: { kind: "StateChanged", entityId: entity, old: prev, new: state },
        effect: { entityId: entity, old: prev, new: state },
        cause: {
          automationId: "safe-automation",
          triggerIndex: 0,
          triggerDescription: "state changed to safe",
          conditions: [],
          runOutcome: "started",
        },
      };
      prev = state;
      return step;
    });
  }

  function counterexampleOf(sentence: string, trace: TraceStep[]): Counterexample {
    return {
      seed: 42,
      path: "0:0",
      commands: [],
      trace,
      violation: { sentence, monitor: "oscillation", stepIndex: Math.max(0, trace.length - 1), time: trace.at(-1)?.time ?? 0 },
      assumptions: { ...DEFAULT_ASSUMPTIONS, ambientLux: { ...DEFAULT_ASSUMPTIONS.ambientLux } },
    };
  }

  const verdictCaseArb = fc
    .record({
      ghostClass: ghostClassArb,
      entity: entityArb,
      originalSentence: userTextArb,
      carriedSentence: userTextArb,
      newTitle: userTextArb,
      flips: fc.array(fc.record({ state: stateArb, dt: fc.integer({ min: 0, max: 600_000 }) }), { maxLength: 8 }),
      kind: fc.constantFrom("no_violation_in_bound", "ghost_persists", "new_ghost_introduced"),
      sequences: fc.nat({ max: 5000 }),
      maxCommands: fc.integer({ min: 1, max: 50 }),
      timedOut: fc.boolean(),
      budgetSeed: fc.integer(),
      preExistingTitles: fc.array(userTextArb, { maxLength: 3 }),
    })
    .map((c) => {
      const identity: GhostIdentity = { ghostClass: c.ghostClass, entity: c.entity };
      const trace = traceOf(c.entity, c.flips);
      const counterexample = counterexampleOf(c.carriedSentence, trace);
      let verdict: ReverifyOutcome;
      if (c.kind === "no_violation_in_bound") {
        verdict = { kind: "no_violation_in_bound" };
      } else if (c.kind === "ghost_persists") {
        verdict = { kind: "ghost_persists", counterexample };
      } else {
        const finding: Finding = {
          id: `phantom:spec:0@${c.entity}`,
          ghostClass: "phantom",
          title: c.newTitle,
          violation: counterexample.violation,
          involvedAutomationIds: ["safe-automation"],
          counterexample,
        };
        verdict = { kind: "new_ghost_introduced", finding };
      }
      const input: VerdictTextInput = {
        verdict,
        originalIdentity: identity,
        originalSentence: c.originalSentence,
        bound: { sequences: c.sequences, maxCommands: c.maxCommands, timedOut: c.timedOut },
        budgetSeed: c.budgetSeed,
        preExistingGhosts: c.preExistingTitles.map((title) => ({ title })),
      };
      const values = [
        c.originalSentence,
        c.entity,
        c.carriedSentence,
        c.newTitle,
        ...c.flips.map((f) => f.state),
        ...c.preExistingTitles,
      ];
      return { input, values, kind: c.kind };
    });

  it("verdict text holds no banned word outside user values", () => {
    fc.assert(
      fc.property(verdictCaseArb, ({ input, values, kind }) => {
        const result = verdictText(input);
        expect(result, "verdictText returns text").toMatchObject({ ok: true });
        if (!result.ok) return;
        tally(counts, `verdict: ${kind}`);
        if (hasAnyBannedWord(result.text)) tally(counts, "verdict: banned word reached the text via a user value");
        expectClean(result.text, values, `verdict ${kind}`);
      }),
      { ...fcConfig, numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// Part 2: fixed scan of every string literal in src/fix/
// ---------------------------------------------------------------------------

interface Literal {
  file: string;
  /** 1-based line of the literal's first character. */
  line: number;
  /** Raw source text between the delimiters (a template literal gives one entry per static part). */
  text: string;
}

const REGEX_AFTER_CHARS = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const REGEX_AFTER_WORDS = new Set(["return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "yield", "await"]);

/**
 * A small TypeScript tokenizer: returns every '...' / "..." string literal and every
 * template-literal static part, skipping `//` and block comments and regex literals.
 * Template expressions `${...}` are scanned as code, so nested literals are found too.
 */
function scanLiterals(src: string, file: string): Literal[] {
  const out: Literal[] = [];
  const n = src.length;
  let i = 0;
  let line = 1;
  let prevChar = "";
  let prevWord = "";
  /** One entry per open `{`: "code" for a block, "template" for a `${` expression. */
  const braces: Array<"code" | "template"> = [];

  const advance = (to: number): void => {
    for (let k = i; k < to; k += 1) if (src[k] === "\n") line += 1;
    i = to;
  };

  /** Reads a template static part starting at `i`; returns true when the template ended. */
  const readTemplatePart = (): boolean => {
    const startLine = line;
    const start = i;
    let k = i;
    while (k < n) {
      const c = src[k];
      if (c === "\\") {
        k += 2;
        continue;
      }
      if (c === "`") {
        out.push({ file, line: startLine, text: src.slice(start, k) });
        advance(k + 1);
        prevChar = "`";
        prevWord = "";
        return true;
      }
      if (c === "$" && src[k + 1] === "{") {
        out.push({ file, line: startLine, text: src.slice(start, k) });
        advance(k + 2);
        braces.push("template");
        prevChar = "{";
        prevWord = "";
        return false;
      }
      k += 1;
    }
    out.push({ file, line: startLine, text: src.slice(start, k) });
    advance(k);
    return true;
  };

  while (i < n) {
    const c = src[i]!;
    const next = src[i + 1];
    if (c === "\n" || c === " " || c === "\t" || c === "\r") {
      advance(i + 1);
      continue;
    }
    if (c === "/" && next === "/") {
      const end = src.indexOf("\n", i);
      advance(end < 0 ? n : end);
      continue;
    }
    if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      advance(end < 0 ? n : end + 2);
      continue;
    }
    if (c === "'" || c === '"') {
      const startLine = line;
      let k = i + 1;
      while (k < n && src[k] !== c && src[k] !== "\n") k += src[k] === "\\" ? 2 : 1;
      out.push({ file, line: startLine, text: src.slice(i + 1, k) });
      advance(Math.min(k + 1, n));
      prevChar = c;
      prevWord = "";
      continue;
    }
    if (c === "`") {
      advance(i + 1);
      readTemplatePart();
      continue;
    }
    if (c === "{") {
      braces.push("code");
      advance(i + 1);
      prevChar = "{";
      prevWord = "";
      continue;
    }
    if (c === "}") {
      const kind = braces.pop();
      advance(i + 1);
      if (kind === "template") {
        readTemplatePart();
      } else {
        prevChar = "}";
        prevWord = "";
      }
      continue;
    }
    if (c === "/" && (REGEX_AFTER_CHARS.has(prevChar) || REGEX_AFTER_WORDS.has(prevWord))) {
      // Regex literal: skip to the closing unescaped `/` outside a character class, then flags.
      let k = i + 1;
      let inClass = false;
      while (k < n && src[k] !== "\n") {
        const r = src[k];
        if (r === "\\") {
          k += 2;
          continue;
        }
        if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) break;
        k += 1;
      }
      k += 1;
      while (k < n && /[a-z]/i.test(src[k]!)) k += 1;
      advance(k);
      prevChar = "/";
      prevWord = "";
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(c)) {
      let k = i;
      while (k < n && /[A-Za-z0-9_$]/.test(src[k]!)) k += 1;
      prevWord = src.slice(i, k);
      prevChar = src[k - 1]!;
      advance(k);
      continue;
    }
    prevChar = c;
    prevWord = "";
    advance(i + 1);
  }
  return out;
}

/** Literal text with each escape sequence replaced by a space, so `\nsafe` still reads as `safe`. */
function decoded(raw: string): string {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, " ");
}

const FIX_DIR = fileURLToPath(new URL("../../src/fix/", import.meta.url));

function tsFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFilesUnder(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out.sort();
}

/** The exempt line: `export const BANNED_WORDS = [...]` in `text.ts`. */
const BANNED_WORDS_DEFINITION = /^\s*export const BANNED_WORDS\s*=/;

describe("Property 11 fixed check: string literals in src/fix/ hold no banned word", () => {
  it("the tokenizer finds strings and template parts, and skips comments and regex literals", () => {
    const src = [
      "// a comment with safe",
      "/* block comment: proven */",
      'const a = "one"; const b = \'two\';',
      "const re = /it's \"quoted\" `x`/g;",
      "const t = `head ${f(`inner ${\"deep\"}`)} tail`;",
      "const d = x / 2 / y;",
    ].join("\n");
    const found = scanLiterals(src, "snippet.ts").map((l) => [l.line, l.text]);
    expect(found).toEqual([
      [3, "one"],
      [3, "two"],
      [5, "head "],
      [5, "inner "],
      [5, "deep"],
      [5, ""],
      [5, " tail"],
    ]);
  });

  it("every .ts file under src/fix/ is scanned and none has a banned word in a literal", () => {
    const files = tsFilesUnder(FIX_DIR);
    const names = files.map((f) => path.relative(FIX_DIR, f).split(path.sep).join("/"));
    // Fixed facts about the module, not generator output: the scan reaches the files that
    // hold the text templates and the template implementations.
    expect(names).toEqual(expect.arrayContaining(["text.ts", "verdict.ts", "templates/restartMode.ts"]));

    const hits: string[] = [];
    const exempted: string[] = [];
    let literalCount = 0;
    for (const file of files) {
      const rel = path.relative(FIX_DIR, file).split(path.sep).join("/");
      const src = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
      const lines = src.split("\n");
      for (const lit of scanLiterals(src, rel)) {
        literalCount += 1;
        const text = decoded(lit.text);
        const matches = [...text.matchAll(bannedRegex())];
        if (matches.length === 0) continue;
        // Exemption: the four literals of the BANNED_WORDS definition in text.ts are the
        // banned words themselves; nothing else on any line is exempt.
        const isDefinition =
          rel === "text.ts" &&
          BANNED_WORDS_DEFINITION.test(lines[lit.line - 1] ?? "") &&
          (BANNED as readonly string[]).includes(text);
        if (isDefinition) {
          exempted.push(text);
          continue;
        }
        for (const m of matches) {
          const offsetLine = lit.line + (text.slice(0, m.index).match(/\n/g)?.length ?? 0);
          hits.push(`src/fix/${rel}:${String(offsetLine)}: ${JSON.stringify(m[0])} in literal ${JSON.stringify(lit.text)}`);
        }
      }
    }
    console.log(`[Property 11 scan] ${String(files.length)} files, ${String(literalCount)} literals: ${names.join(", ")}`);
    expect(exempted, "the BANNED_WORDS definition is the only exemption").toEqual([...BANNED]);
    expect(hits, `banned words in src/fix/ literals:\n${hits.join("\n")}`).toEqual([]);
  });
});
