/**
 * Unit tests for `reverifyFix` (task 7.16).
 * Requirements 1.5, 8.5, 14.4, 16.6.
 *
 * Fixed examples:
 * - `invalid_budget`: one case per field the explorer's `resolveBudget` rejects
 *   (`numRuns`, `maxCommands`, `timeoutMs`, `seed`), with several invalid values each.
 *   A spy progress callback and a spy clock show that no exploration starts.
 * - Hollow House (seed 42, default budget, no clock), `hysteresis` on the lux loop: the
 *   report records the Reverify_Seeds and the counterexample seed and path (14.4),
 *   `FixResult.assumptions` equals the input assumptions (8.5), and the FixResult fields
 *   taken from the proposal are copied.
 *
 * Verdicts are asserted by the acceptance tests (tasks 9.2 to 9.4), not here.
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET, explore } from "../../src/explore";
import { proposeFixes } from "../../src/fix/propose";
import { reverifyFix } from "../../src/fix/reverify";
import type { FixInput, FixProgress, FixProposal } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../src/spec";
import type { Budget, Layout, Monitor } from "../../src/types";

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

const HOLLOW_YAML = sample("automations.yaml");
const HOLLOW_LAYOUT = JSON.parse(sample("layout.json")) as Layout;
const LUX_LOOP_ID = "poltergeist:spec:0@light.living_room";

const ir = parseAutomations(HOLLOW_YAML);
const spec = parseHouseSpec(sample("house.ears"), collectKnownEntities(ir, HOLLOW_LAYOUT));
const monitors: Monitor[] = spec.monitors;
const budget: Budget = { ...DEFAULT_BUDGET, seed: 42 };
const explored = explore({ ir, monitors, layout: HOLLOW_LAYOUT, options: { budget } });
if (!explored.ok) throw new Error(`explore failed: ${JSON.stringify(explored.error)}`);
const findings = explored.result.findings;
const luxLoop = findings.find((f) => f.id === LUX_LOOP_ID);
if (luxLoop === undefined) {
  throw new Error(`no finding ${LUX_LOOP_ID} (seed 42); found ${findings.map((f) => f.id).join(", ")}`);
}
console.info(
  `reverify Hollow House ${luxLoop.id}: seed ${String(luxLoop.counterexample.seed)}, path ${luxLoop.counterexample.path}`,
);

function baseInput(extra: Partial<FixInput> = {}): FixInput {
  return {
    finding: luxLoop!,
    findings,
    ir,
    yaml: HOLLOW_YAML,
    monitors,
    layout: HOLLOW_LAYOUT,
    budget,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    ...extra,
  };
}

function hysteresisProposal(input: FixInput): FixProposal {
  const result = proposeFixes(input);
  if (!result.ok) throw new Error(`proposeFixes failed: ${JSON.stringify(result.error)}`);
  const p = result.entries.find((e) => e.templateName === "hysteresis");
  if (p === undefined || !p.applicable) throw new Error(`hysteresis is not applicable to ${LUX_LOOP_ID}`);
  return p;
}

// ---------------------------------------------------------------------------
// invalid_budget (Req 1.5)
// ---------------------------------------------------------------------------

describe("reverifyFix returns invalid_budget before any run (Req 1.5)", () => {
  const proposal = hysteresisProposal(baseInput());

  // Every field resolveBudget checks, with values it rejects (src/explore/validate.ts).
  const cases: Array<[keyof Budget, unknown[]]> = [
    ["numRuns", [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "300"]],
    ["maxCommands", [0, -5, 2.5, Number.NaN, Number.POSITIVE_INFINITY, null]],
    ["timeoutMs", [-1, Number.NaN, Number.POSITIVE_INFINITY, "8000"]],
    ["seed", [1.5, 2 ** 31, -(2 ** 31) - 1, Number.NaN, Number.POSITIVE_INFINITY]],
  ];

  for (const [field, values] of cases) {
    for (const value of values) {
      it(`${field} = ${String(value)} gives invalid_budget naming ${field}, and starts no exploration`, () => {
        const progress: FixProgress[] = [];
        let clockReads = 0;
        const input = baseInput({
          budget: { ...budget, [field]: value } as Budget,
          onProgress: (p) => progress.push({ ...p }),
          clock: () => {
            clockReads += 1;
            return 0;
          },
        });
        const result = reverifyFix(input, proposal);
        expect(result).toEqual({ ok: false, error: { code: "invalid_budget", field } });
        expect(progress).toEqual([]);
        expect(clockReads).toBe(0);
      });
    }
  }

  it("the first invalid field in the explorer's order is reported when several are invalid", () => {
    const progress: FixProgress[] = [];
    const input = baseInput({
      budget: { numRuns: 300, maxCommands: 0, timeoutMs: -1, seed: 1.5 },
      onProgress: (p) => progress.push(p),
    });
    expect(reverifyFix(input, proposal)).toEqual({ ok: false, error: { code: "invalid_budget", field: "maxCommands" } });
    expect(progress).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Report fields (Req 8.5, 14.4) on the Hollow House
// ---------------------------------------------------------------------------

describe("reverifyFix report on the Hollow House lux loop, hysteresis (seed 42, default budget, no clock)", () => {
  const assumptions = { ...DEFAULT_ASSUMPTIONS };
  const progress: FixProgress[] = [];
  const input = baseInput({ assumptions, onProgress: (p) => progress.push(p) });
  const proposal = hysteresisProposal(input);
  const assumptionsBefore = structuredClone(assumptions);
  const result = reverifyFix(input, proposal);
  if (!result.ok) throw new Error(`reverifyFix failed: ${JSON.stringify(result.error)}`);
  const report = result.report;
  console.info(
    `reverify hysteresis: reverify seeds ${JSON.stringify(report.reverifySeeds)}, ` +
      `original seed ${String(report.originalSeed)}, path ${report.originalPath}, ` +
      `outcome ${report.fixResult.outcome.kind} (Hauntproof output, not an HA result)`,
  );

  it("records the Reverify_Seeds and the counterexample seed and path (Req 14.4)", () => {
    expect(report.reverifySeeds).toEqual([42, 247599964, 160894484, -889320678]);
    expect(report.originalSeed).toBe(luxLoop!.counterexample.seed);
    expect(report.originalPath).toBe(luxLoop!.counterexample.path);
    expect(report.originalSeed).toBe(939911724);
    expect(report.originalPath).toBe("fcx1|12%3A2%3A1|GIG%3AF|spec%3A0%40light.living_room");
  });

  it("FixResult.assumptions equals the input assumptions, which are left unchanged (Req 8.5)", () => {
    expect(report.fixResult.assumptions).toEqual(input.assumptions);
    expect(input.assumptions).toEqual(assumptionsBefore);
  });

  it("copies the proposal fields into the FixResult and the report", () => {
    expect(report.fixResult.findingId).toBe(luxLoop!.id);
    expect(report.fixResult.template).toBe("hysteresis");
    expect(report.fixResult.template).toBe(proposal.template);
    expect(report.fixResult.patchedIr).toEqual(proposal.patchedIr);
    expect(report.fixResult.diff).toBe(proposal.diff);
    expect(report.fixResult.rationale).toBe(proposal.rationale);
    expect(report.fixResult.assumes).toEqual(proposal.assumes);
    expect(report.templateName).toBe("hysteresis");
    expect(report.patchedYaml).toBe(proposal.patchedYaml);
  });

  it("the progress callback ran during the fresh explorations", () => {
    // Without a clock every exploration runs its full numRuns (Req 12.6).
    expect(progress.at(-1)).toEqual({ sequences: 4 * budget.numRuns, seedIndex: 3, totalRuns: 4 * budget.numRuns });
    expect(report.fixResult.bound.sequences).toBe(4 * budget.numRuns);
  });
});
