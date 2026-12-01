/**
 * Public surface of fix and re-verify (task 7.17). Requirement 1.2.
 *
 * Imports only through the engine entry point (`src/index.ts`, the `@hauntproof/engine`
 * package `exports` target), as the other `exports.test.ts` files do.
 *
 * Hauntproof output, not an HA result.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  DEFAULT_ASSUMPTIONS,
  DEFAULT_BUDGET,
  FIX_INTERNAL_ERROR_PREFIX,
  parseAutomations,
  proposeFixes,
  reverifyFix,
} from "../../src/index";
import type {
  Finding,
  FixError,
  FixInput,
  FixProgress,
  FixProposal,
  FixReport,
  FixResult,
  FixTarget,
  FixTemplateId,
  Layout,
  NotApplicable,
  ProposalEntry,
  ProposeResult,
  ReverifyOutcome,
  ReverifyResult,
  TemplateName,
} from "../../src/index";

const sample = (name: string): string =>
  fs
    .readFileSync(fileURLToPath(new URL(`../../../../fixtures/samples/hollow-house/${name}`, import.meta.url)), "utf8")
    .replace(/\r\n/g, "\n");

const HOLLOW_YAML = sample("automations.yaml");
const HOLLOW_LAYOUT = JSON.parse(sample("layout.json")) as Layout;

function phantomFinding(): Finding {
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  return {
    id: "phantom:spec:1@light.hallway",
    ghostClass: "phantom",
    title: "finding phantom:spec:1@light.hallway",
    violation,
    involvedAutomationIds: ["hallway-motion-light"],
    counterexample: { seed: 42, path: "0", commands: [], trace: [], violation, assumptions: { ...DEFAULT_ASSUMPTIONS } },
  };
}

function hollowInput(overrides: Partial<FixInput> = {}): FixInput {
  const finding = phantomFinding();
  return {
    finding,
    findings: [finding],
    ir: parseAutomations(HOLLOW_YAML),
    yaml: HOLLOW_YAML,
    monitors: [],
    layout: HOLLOW_LAYOUT,
    budget: { ...DEFAULT_BUDGET },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    ...overrides,
  };
}

describe("engine entry point exports the fix API", () => {
  it("exports the functions and the internal-error prefix", () => {
    expect(typeof proposeFixes).toBe("function");
    expect(typeof reverifyFix).toBe("function");
    expect(FIX_INTERNAL_ERROR_PREFIX).toBe("internal fix error");
  });

  it("exposes the design's public signatures", () => {
    expectTypeOf(proposeFixes).toEqualTypeOf<(input: FixInput) => ProposeResult>();
    expectTypeOf(reverifyFix).toEqualTypeOf<(input: FixInput, proposal: FixProposal) => ReverifyResult>();
    expect(proposeFixes.length).toBe(1);
    expect(reverifyFix.length).toBe(2);
  });

  it("exports the M7 types, consistent with the frozen types", () => {
    expectTypeOf<TemplateName>().toEqualTypeOf<
      "restart_mode" | "hysteresis" | "for_stabilisation" | "motion_clear_off"
    >();
    expectTypeOf<ProposalEntry>().toEqualTypeOf<FixProposal | NotApplicable>();
    expectTypeOf<FixProposal["template"]>().toEqualTypeOf<FixTemplateId>();
    expectTypeOf<FixProposal["target"]>().toEqualTypeOf<FixTarget>();
    expectTypeOf<FixReport["fixResult"]>().toEqualTypeOf<FixResult>();
    expectTypeOf<FixReport["freshOutcome"]>().toEqualTypeOf<ReverifyOutcome>();
    expectTypeOf<NonNullable<FixInput["onProgress"]>>().toEqualTypeOf<(p: FixProgress) => void>();
    expectTypeOf<Extract<ProposeResult, { ok: false }>["error"]>().toEqualTypeOf<FixError>();
    expectTypeOf<Extract<ReverifyResult, { ok: false }>["error"]>().toEqualTypeOf<FixError>();
    const progress: FixProgress = { sequences: 0, seedIndex: 0, totalRuns: 4 };
    const error: FixError = { code: "finding_not_in_findings" };
    expect([progress.totalRuns, error.code]).toEqual([4, "finding_not_in_findings"]);
  });

  it("proposeFixes runs the built templates in order through the entry point", () => {
    const result = proposeFixes(hollowInput());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries.map((e) => e.templateName)).toEqual([
      "restart_mode",
      "hysteresis",
      "for_stabilisation",
      "motion_clear_off",
    ]);
  });

  it("proposeFixes returns a validation error as a value", () => {
    const input = hollowInput();
    const result = proposeFixes({ ...input, findings: [] });
    expect(result).toEqual({ ok: false, error: { code: "finding_not_in_findings" } });
  });

  it("reverifyFix rejects an invalid budget before any run", () => {
    const input = hollowInput();
    const proposed = proposeFixes(input);
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const proposal = proposed.entries.find((e): e is FixProposal => e.applicable);
    expect(proposal?.templateName).toBe("restart_mode");
    if (proposal === undefined) return;
    const progress: FixProgress[] = [];
    const result = reverifyFix(
      { ...input, budget: { ...DEFAULT_BUDGET, numRuns: 0 }, onProgress: (p) => progress.push(p) },
      proposal,
    );
    expect(result).toEqual({ ok: false, error: { code: "invalid_budget", field: "numRuns" } });
    expect(progress).toEqual([]);
  });
});
