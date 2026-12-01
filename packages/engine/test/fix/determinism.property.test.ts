/**
 * Property test for determinism of fix and re-verify (task 7.18).
 *
 * Feature: fix-and-reverify, Property 17: Determinism.
 * For any generated small house, finding, and small budget, proposeFixes and reverifyFix
 * called twice with equal inputs and no clock return deep-equal results.
 *
 * **Validates: Requirements 14.1**
 *
 * Houses: `houseArb` from `test/fix/arbitraries.ts`, which renders each house as YAML text
 * (legacy and modern syntax, comments, all three document shapes) together with its layout
 * and assumptions. A YAML-backed generator is needed because `proposeFixes` checks that
 * `parseAutomations(yaml)` equals the IR (`source_mismatch`, Requirement 1.3); the simulator
 * house generator (`test/sim/helpers/houseGen.ts`) and the planted houses build the IR
 * directly and have no YAML text. These houses have no person entities, so a Fix_Input
 * (which carries no `initialStates`) runs on the same simulator setup as the explorer.
 *
 * Monitors: one Invariant per area with a motion sensor ("WHILE motion IS on THE HOUSE SHALL
 * NOT <first light> IS off FOR LONGER THAN 5 seconds"), so phantoms can be found; the
 * explorer's built-in oscillation and loop checks find poltergeists without a monitor.
 *
 * Each house is explored with a small budget and no clock. For every finding, the
 * Fix_Input is built twice from scratch (deep clones, never the same object), proposeFixes
 * runs on each, and the two results are compared with toStrictEqual. For every applicable
 * proposal, reverifyFix runs once per input, each with the proposal from its own
 * proposeFixes call, and the two results are compared with toStrictEqual.
 *
 * Houses without a finding pass vacuously. Counts are logged for information only and never
 * asserted (Requirement 16.7). The fixed Hollow House example below makes sure the
 * re-verification path runs regardless of what the generator produces.
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ASSUMPTIONS,
  DEFAULT_BUDGET,
  collectKnownEntities,
  explore,
  parseAutomations,
  parseHouseSpec,
  proposeFixes,
  reverifyFix,
} from "../../src/index";
import type { Assumptions, Budget, Finding, FixInput, FixProposal, IR, Layout, Monitor } from "../../src/index";
import { fcConfig } from "../helpers/fc";
import { houseArb, invariantMonitor, logCounts, tally, type GenHouse } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 17: Determinism: proposeFixes and reverifyFix called twice with equal inputs and no clock return deep-equal results";

/** Small budget for the generated houses, used both to explore and to re-verify. */
const SMALL = { numRuns: 30, maxCommands: 10 } as const;

/** Everything a Fix_Input is built from. Each call to `buildInput` clones it afresh. */
interface Scenario {
  finding: Finding;
  findings: Finding[];
  ir: IR;
  yaml: string;
  monitors: Monitor[];
  layout: Layout;
  budget: Budget;
  assumptions: Assumptions;
}

function buildInput(s: Scenario): FixInput {
  return structuredClone({
    finding: s.finding,
    findings: s.findings,
    ir: s.ir,
    yaml: s.yaml,
    monitors: s.monitors,
    layout: s.layout,
    budget: s.budget,
    assumptions: s.assumptions,
  });
}

/** proposeFixes twice, then reverifyFix twice per applicable proposal; asserts deep equality. */
function checkDeterminism(s: Scenario, counts: Record<string, number>): void {
  const inputA = buildInput(s);
  const inputB = buildInput(s);
  // The Original_Finding must be the same element of findings in each input (Requirement 1.6).
  inputA.finding = inputA.findings[s.findings.indexOf(s.finding)]!;
  inputB.finding = inputB.findings[s.findings.indexOf(s.finding)]!;

  const proposedA = proposeFixes(inputA);
  const proposedB = proposeFixes(inputB);
  expect(proposedB).toStrictEqual(proposedA);
  tally(counts, proposedA.ok ? "proposeOk" : `proposeError:${proposedA.error.code}`);
  if (!proposedA.ok || !proposedB.ok) return;

  for (let i = 0; i < proposedA.entries.length; i++) {
    const a = proposedA.entries[i]!;
    const b = proposedB.entries[i]!;
    if (!a.applicable || !b.applicable) continue;
    tally(counts, `applicable:${a.templateName}`);
    const reportA = reverifyFix(inputA, a as FixProposal);
    const reportB = reverifyFix(inputB, b as FixProposal);
    expect(reportB).toStrictEqual(reportA);
    tally(counts, reportA.ok ? `verdict:${reportA.report.fixResult.outcome.kind}` : `reverifyError:${reportA.error.code}`);
  }
}

function monitorsFor(house: GenHouse): Monitor[] {
  return house.genLayout.areas.flatMap((area) => {
    const motion = area.motionSensors[0];
    const light = area.lights[0];
    return motion !== undefined && light !== undefined ? [invariantMonitor(motion, light.entityId)] : [];
  });
}

describe(TAG, () => {
  it("equal Fix_Inputs give deep-equal proposals and reports on generated houses", () => {
    const counts: Record<string, number> = {};
    const started = performance.now();
    fc.assert(
      fc.property(houseArb(), fc.integer(), (house, seed) => {
        const ir = parseAutomations(house.yaml);
        const monitors = monitorsFor(house);
        const budget: Budget = { ...DEFAULT_BUDGET, ...SMALL, seed };
        const out = explore({ ir, monitors, layout: house.layout, options: { budget, assumptions: house.assumptions } });
        if (!out.ok) throw new Error(`explore failed: ${JSON.stringify(out.error)}`);
        const findings = out.result.findings;
        if (findings.length === 0) {
          tally(counts, "housesWithoutFinding");
          return;
        }
        tally(counts, "housesWithFinding");
        for (const finding of findings) {
          tally(counts, `finding:${finding.ghostClass}`);
          checkDeterminism(
            {
              finding,
              findings,
              ir,
              yaml: house.yaml,
              monitors,
              layout: house.layout,
              budget: out.result.budget,
              assumptions: house.assumptions,
            },
            counts,
          );
        }
      }),
      fcConfig,
    );
    logCounts("Property 17 (information only)", counts);
    console.info(`Property 17 generated run took ${Math.round(performance.now() - started)} ms`);
  });

  describe("fixed example: Hollow House (seed 42), every applicable fix for both P0 ghosts", () => {
    const sample = (name: string): string =>
      fs
        .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
        .replace(/\r\n/g, "\n");
    const yaml = sample("automations.yaml");
    const layout = JSON.parse(sample("layout.json")) as Layout;
    const ir = parseAutomations(yaml);
    const monitors = parseHouseSpec(sample("house.ears"), collectKnownEntities(ir, layout)).monitors;
    // Findings come from the default-budget exploration with seed 42 (the acceptance setup);
    // re-verification uses a small budget to keep this file fast.
    const explored = explore({ ir, monitors, layout, options: { budget: { ...DEFAULT_BUDGET, seed: 42 } } });
    if (!explored.ok) throw new Error(`explore failed: ${JSON.stringify(explored.error)}`);
    const findings = explored.result.findings;
    const reverifyBudget: Budget = { ...DEFAULT_BUDGET, numRuns: 20, maxCommands: 8, seed: 42 };

    it.each(["poltergeist:spec:0@light.living_room", "phantom:spec:1@light.hallway"])(
      "%s: proposals and reports are deep-equal across two calls",
      (id) => {
        const finding = findings.find((f) => f.id === id);
        if (finding === undefined) throw new Error(`no finding ${id}; found ${findings.map((f) => f.id).join(", ")}`);
        const counts: Record<string, number> = {};
        checkDeterminism(
          {
            finding,
            findings,
            ir,
            yaml,
            monitors,
            layout,
            budget: reverifyBudget,
            assumptions: { ...DEFAULT_ASSUMPTIONS, ambientLux: { ...DEFAULT_ASSUMPTIONS.ambientLux } },
          },
          counts,
        );
        console.info(
          `Property 17 fixed ${id}: seed ${String(finding.counterexample.seed)}, path ${finding.counterexample.path}, ` +
            `counts ${JSON.stringify(counts)} (Hauntproof output, not an HA result)`,
        );
        // The re-verification path ran for this finding (fixed example, not a generator count).
        expect(Object.keys(counts).some((k) => k.startsWith("verdict:"))).toBe(true);
      },
    );
  });
});
