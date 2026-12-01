/**
 * Property test for the fix diff (task 5.5).
 *
 * Feature: fix-and-reverify, Property 4: Diff round trip and line numbering.
 * For any generated applicable proposal, applying `FixResult.diff` to `Original_YAML` with
 * the `applyUnifiedDiff` algorithm yields `Patched_YAML`; every removed/context row's text
 * equals `Original_YAML` at its `-`-side line number; every added/context row's text equals
 * `Patched_YAML` at its `+`-side line number; and every hunk has at most three context lines
 * at each edge.
 *
 * **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 16.3**
 *
 * Two sources of text pairs:
 * (a) arbitrary line arrays with random keep/delete/replace/insert edits, using lines that
 *     look like diff syntax (`-- y`, `++ z`, `@@ q`, `---`, ...), with and without a final
 *     newline on either side; this checks `computeDiff` directly;
 * (b) real proposals from `proposeFixes` on `fixScenarioArb` scenarios, with the Original_YAML
 *     given in LF or CRLF. The diff must apply to the LF-normalised Original_YAML (D-FIX-1),
 *     which is the text `proposeFixes` diffs against.
 *
 * Requirement 7.3 (the diff is computed from the two texts, so every serialiser change is
 * shown) is covered by the round trip: a diff that hid a changed line could not reproduce
 * Patched_YAML. Identical texts give the empty diff, which is checked separately because
 * `applyUnifiedDiff` rejects a diff with no hunks.
 *
 * The helpers below duplicate `expectNumbering` / `expectRoundTrip` from `diff.test.ts`, so
 * that file is not changed. Case counts are logged for information only (Requirement 16.7).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { computeDiff, DIFF_CONTEXT_LINES } from "../../src/fix/diff";
import { proposeFixes } from "../../src/fix/propose";
import type { FixInput } from "../../src/fix/types";
import { normaliseLineEndings } from "../../src/fix/yamlEdit";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, logCounts, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";
import { applyUnifiedDiff, readHunks } from "./applyUnifiedDiff";

const TAG =
  "Feature: fix-and-reverify, Property 4: Diff round trip and line numbering " +
  "(applying the diff to Original_YAML yields Patched_YAML; rows match their line numbers; " +
  "at most 3 context lines at each hunk edge)";

/**
 * Requirement 7.1 and 7.2 for one diff: strict F-13 format (headers, explicit counts, row
 * prefixes, checked by `readHunks`), every `-` or context row equals the original line at its
 * `-` side number, every `+` or context row equals the patched line at its `+` side number,
 * header counts match the rows, each hunk has a change, and each hunk has at most
 * DIFF_CONTEXT_LINES context rows at each edge.
 */
function expectNumbering(original: string, patched: string, diff: string): void {
  const oldLines = original.split("\n");
  const newLines = patched.split("\n");
  const hunks = readHunks(diff);
  expect(hunks.length).toBeGreaterThan(0);
  for (const hunk of hunks) {
    let oldAt = hunk.oldStart;
    let newAt = hunk.newStart;
    let oldCount = 0;
    let newCount = 0;
    for (const row of hunk.rows) {
      if (row.kind !== "+") {
        expect(oldLines[oldAt - 1]).toBe(row.text);
        oldAt++;
        oldCount++;
      }
      if (row.kind !== "-") {
        expect(newLines[newAt - 1]).toBe(row.text);
        newAt++;
        newCount++;
      }
    }
    expect(oldCount).toBe(hunk.oldCount);
    expect(newCount).toBe(hunk.newCount);
    const leading = hunk.rows.findIndex((r) => r.kind !== " ");
    const trailing = [...hunk.rows].reverse().findIndex((r) => r.kind !== " ");
    expect(leading).toBeGreaterThanOrEqual(0);
    expect(leading).toBeLessThanOrEqual(DIFF_CONTEXT_LINES);
    expect(trailing).toBeLessThanOrEqual(DIFF_CONTEXT_LINES);
  }
}

/** Requirement 7.4: the web app's reader reproduces the patched text. */
function expectRoundTrip(original: string, patched: string, diff: string): void {
  expect(applyUnifiedDiff(original, diff)).toEqual({ ok: true, text: patched });
}

/** The whole Property 4 check for one text pair and its diff. */
function expectProperty4(original: string, patched: string, diff: string): void {
  if (original === patched) {
    expect(diff).toBe("");
    return;
  }
  expect(diff).not.toBe("");
  expectNumbering(original, patched, diff);
  expectRoundTrip(original, patched, diff);
}

// ---------------------------------------------------------------------------
// (a) Arbitrary text pairs
// ---------------------------------------------------------------------------

/** Lines chosen to collide with diff syntax, plus ordinary and blank lines. */
const LINE_POOL = [
  "",
  "a",
  "b",
  "c",
  "-- y",
  "++ z",
  "@@ q",
  "---",
  "+++",
  "-",
  "+",
  " x",
  "@@ -1,2 +1,2 @@",
  "--- a/automations.yaml",
  "+++ b/automations.yaml",
  "\\ No newline at end of file",
  "# comment",
  "  above: 300",
];

const lineArb = fc.oneof(
  { arbitrary: fc.constantFrom(...LINE_POOL), weight: 4 },
  { arbitrary: fc.string({ maxLength: 6 }).filter((s) => !s.includes("\n") && !s.includes("\r")), weight: 1 },
);

type LineEdit = { kind: "keep" } | { kind: "delete" } | { kind: "replace"; line: string };

const lineEditArb: fc.Arbitrary<LineEdit> = fc.oneof(
  { arbitrary: fc.constant<LineEdit>({ kind: "keep" }), weight: 6 },
  { arbitrary: fc.constant<LineEdit>({ kind: "delete" }), weight: 1 },
  { arbitrary: lineArb.map((line): LineEdit => ({ kind: "replace", line })), weight: 1 },
);

interface TextPair {
  original: string;
  patched: string;
  source: "edited" | "independent";
}

function joinLines(lines: readonly string[], finalNewline: boolean): string {
  return lines.join("\n") + (finalNewline && lines.length > 0 ? "\n" : "");
}

/** An original and a patched text made by editing the original line by line. */
const editedPairArb: fc.Arbitrary<TextPair> = fc
  .array(lineArb, { maxLength: 30 })
  .chain((lines) =>
    fc.record({
      lines: fc.constant(lines),
      edits: fc.array(lineEditArb, { minLength: lines.length, maxLength: lines.length }),
      inserts: fc.array(fc.array(lineArb, { maxLength: 3 }), { minLength: lines.length + 1, maxLength: lines.length + 1 }),
      insertWeight: fc.array(fc.constantFrom(true, false, false, false, false), {
        minLength: lines.length + 1,
        maxLength: lines.length + 1,
      }),
      originalNewline: fc.boolean(),
      patchedNewline: fc.constantFrom<"same" | "flip">("same", "same", "same", "flip"),
    }),
  )
  .map(({ lines, edits, inserts, insertWeight, originalNewline, patchedNewline }) => {
    const out: string[] = [];
    lines.forEach((line, i) => {
      if (insertWeight[i]) out.push(...inserts[i]!);
      const edit = edits[i]!;
      if (edit.kind === "keep") out.push(line);
      else if (edit.kind === "replace") out.push(edit.line);
    });
    if (insertWeight[lines.length]) out.push(...inserts[lines.length]!);
    const patchedHasNewline = patchedNewline === "same" ? originalNewline : !originalNewline;
    return {
      original: joinLines(lines, originalNewline),
      patched: joinLines(out, patchedHasNewline),
      source: "edited" as const,
    };
  });

/** Two unrelated texts, for diffs with many hunks or nothing in common. */
const independentPairArb: fc.Arbitrary<TextPair> = fc
  .record({
    a: fc.array(lineArb, { maxLength: 15 }),
    b: fc.array(lineArb, { maxLength: 15 }),
    an: fc.boolean(),
    bn: fc.boolean(),
  })
  .map(({ a, b, an, bn }) => ({ original: joinLines(a, an), patched: joinLines(b, bn), source: "independent" as const }));

const textPairArb = fc.oneof({ arbitrary: editedPairArb, weight: 4 }, { arbitrary: independentPairArb, weight: 1 });

// ---------------------------------------------------------------------------
// (b) Real proposals
// ---------------------------------------------------------------------------

function toCrlf(text: string): string {
  return text.replace(/\n/g, "\r\n");
}

function fixInputOf(s: FixScenario, yaml: string): FixInput {
  return {
    finding: s.finding,
    findings: s.findings,
    ir: parseAutomations(yaml),
    yaml,
    monitors: s.monitors,
    layout: s.layout,
    budget: { ...DEFAULT_BUDGET },
    assumptions: s.assumptions,
  };
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 4 cases", counts);
});

describe(TAG, () => {
  it("computeDiff on arbitrary text pairs: round trip, line numbering and context limit", () => {
    fc.assert(
      fc.property(textPairArb, ({ original, patched, source }) => {
        tally(counts, `text pair: ${source}${original === patched ? " (identical)" : ""}`);
        expectProperty4(original, patched, computeDiff(original, patched));
      }),
      { ...fcConfig, numRuns: 500 },
    );
  });

  it("proposeFixes proposals (LF and CRLF input): the diff applies to the LF-normalised Original_YAML", () => {
    fc.assert(
      fc.property(fixScenarioArb(), fc.boolean(), (s, crlf) => {
        const yaml = crlf ? toCrlf(s.yaml) : s.yaml;
        const result = proposeFixes(fixInputOf(s, yaml));
        expect(result).toMatchObject({ ok: true });
        if (!result.ok) return;
        const original = normaliseLineEndings(yaml);
        for (const entry of result.entries) {
          if (!entry.applicable) {
            tally(counts, `${entry.templateName}: not_applicable`);
            continue;
          }
          tally(counts, `${entry.templateName}: applicable${crlf ? " (crlf)" : ""}`);
          expectProperty4(original, entry.patchedYaml, entry.diff);
        }
      }),
      { ...fcConfig, numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Fixed check: every Hollow House finding (seed 42, default budget, no clock)
// ---------------------------------------------------------------------------

const sample = (name: string): string =>
  fs.readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8");

describe("Property 4 fixed check: Hollow House findings (seed 42, default budget, no clock)", () => {
  it("every applicable proposal's diff satisfies Property 4 for LF and CRLF Original_YAML", () => {
    const lf = normaliseLineEndings(sample("automations.yaml"));
    const layout = JSON.parse(sample("layout.json")) as Layout;
    const lfIr = parseAutomations(lf);
    const monitors = parseHouseSpec(normaliseLineEndings(sample("house.ears")), collectKnownEntities(lfIr, layout)).monitors;
    const budget = { ...DEFAULT_BUDGET, seed: 42 };
    const out = explore({ ir: lfIr, monitors, layout, options: { budget } });
    if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
    const findings = out.result.findings;
    expect(findings.length).toBeGreaterThan(0);

    const applicable = new Set<string>();
    for (const yaml of [lf, toCrlf(lf)]) {
      for (const finding of findings) {
        console.info(
          `Property 4 Hollow House: ${finding.id} seed ${String(finding.counterexample.seed)}, path ${finding.counterexample.path}`,
        );
        const result = proposeFixes({
          finding,
          findings,
          ir: parseAutomations(yaml),
          yaml,
          monitors,
          layout,
          budget,
          assumptions: { ...DEFAULT_ASSUMPTIONS, ambientLux: { ...DEFAULT_ASSUMPTIONS.ambientLux } },
        });
        expect(result).toMatchObject({ ok: true });
        if (!result.ok) continue;
        for (const entry of result.entries) {
          if (!entry.applicable) continue;
          applicable.add(entry.templateName);
          expectProperty4(lf, entry.patchedYaml, entry.diff);
        }
      }
    }
    // The three core templates each apply to a Hollow House finding (design, research finding 1).
    expect([...applicable].sort()).toEqual(expect.arrayContaining(["for_stabilisation", "hysteresis", "restart_mode"]));
  });
});
