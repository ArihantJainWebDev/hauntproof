/// <reference types="node" />
/**
 * Unit tests for Fix_Input validation (task 2.2). Requirements 1.3, 1.4, 1.6, 16.6.
 *
 * Fixed examples on the Hollow House automations: one per error value of
 * `validateInput`, the validation order when several errors apply, and
 * `irEqualIgnoringRanges` on range-only and non-range differences.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { irEqualIgnoringRanges, validateInput } from "../../src/fix/input";
import type { FixInput } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import type { Finding, IR, NumericStateTrigger } from "../../src/types";

const YAML_PATH = fileURLToPath(
  new URL("../../../../fixtures/samples/hollow-house/automations.yaml", import.meta.url),
);
const HOLLOW_YAML = fs.readFileSync(YAML_PATH, "utf8").replace(/\r\n/g, "\n");

function finding(id: string, involvedAutomationIds: string[]): Finding {
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  return {
    id,
    ghostClass: "poltergeist",
    title: `finding ${id}`,
    violation,
    involvedAutomationIds,
    counterexample: {
      seed: 42,
      path: "0",
      commands: [],
      trace: [],
      violation,
      assumptions: { ...DEFAULT_ASSUMPTIONS },
    },
  };
}

function input(overrides: Partial<FixInput> = {}): FixInput {
  const f = finding("poltergeist:loop@light.living_room", ["dark-motion-light", "bright-light-off"]);
  return {
    finding: f,
    findings: [f],
    ir: parseAutomations(HOLLOW_YAML),
    yaml: HOLLOW_YAML,
    monitors: [],
    layout: { areas: [] },
    budget: { ...DEFAULT_BUDGET },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    ...overrides,
  };
}

/** Hollow House text with the `bright-light-off` threshold changed, so its IR differs. */
const EDITED_YAML = HOLLOW_YAML.replace("above: 300", "above: 400");

describe("validateInput: valid input", () => {
  it("returns null when the finding is listed, its automations exist and the YAML matches the IR", () => {
    expect(validateInput(input())).toBeNull();
  });

  it("accepts a finding that is a deep-equal copy of a listed finding (structured-clone boundary)", () => {
    const base = input();
    expect(validateInput({ ...base, findings: [structuredClone(base.finding)] })).toBeNull();
  });

  it("accepts YAML that differs from the IR source only in layout (comments and blank lines)", () => {
    const base = input();
    const reformatted = `# my automations\n\n${HOLLOW_YAML}`;
    expect(validateInput({ ...base, yaml: reformatted })).toBeNull();
  });
});

describe("validateInput: one fixed example per error value", () => {
  it("finding_not_in_findings (1.6) when the finding is not an element of the findings", () => {
    const base = input();
    const other = finding("phantom:spec:1@light.hallway", ["hallway-motion-light"]);
    expect(validateInput({ ...base, findings: [other] })).toEqual({ code: "finding_not_in_findings" });
  });

  it("finding_not_in_findings (1.6) when the findings list is empty", () => {
    expect(validateInput(input({ findings: [] }))).toEqual({ code: "finding_not_in_findings" });
  });

  it("finding_not_in_ir (1.4) names the first missing id in involvedAutomationIds order", () => {
    const f = finding("poltergeist:loop@light.living_room", ["dark-motion-light", "missing-b", "missing-a"]);
    expect(validateInput(input({ finding: f, findings: [f] }))).toEqual({
      code: "finding_not_in_ir",
      automationId: "missing-b",
    });
  });

  it("source_mismatch (1.3) names the automation whose YAML differs from the IR", () => {
    expect(validateInput(input({ yaml: EDITED_YAML }))).toEqual({
      code: "source_mismatch",
      automationId: "bright-light-off",
    });
  });

  it("source_mismatch (1.3) when the YAML lacks an automation the IR has", () => {
    const withoutLast = HOLLOW_YAML.slice(0, HOLLOW_YAML.indexOf("- id: night-mode-sync"));
    expect(validateInput(input({ yaml: withoutLast }))).toEqual({
      code: "source_mismatch",
      automationId: "night-mode-sync",
    });
  });
});

describe("validateInput: order when several errors apply", () => {
  const f = finding("poltergeist:loop@light.living_room", ["dark-motion-light", "missing-a"]);
  const other = finding("phantom:spec:1@light.hallway", ["hallway-motion-light"]);

  it("reports finding_not_in_findings before finding_not_in_ir and source_mismatch", () => {
    expect(validateInput(input({ finding: f, findings: [other], yaml: EDITED_YAML }))).toEqual({
      code: "finding_not_in_findings",
    });
  });

  it("reports finding_not_in_ir before source_mismatch", () => {
    expect(validateInput(input({ finding: f, findings: [f], yaml: EDITED_YAML }))).toEqual({
      code: "finding_not_in_ir",
      automationId: "missing-a",
    });
  });

  it("reports source_mismatch once the earlier checks pass", () => {
    expect(validateInput(input({ yaml: EDITED_YAML }))).toEqual({
      code: "source_mismatch",
      automationId: "bright-light-off",
    });
  });
});

describe("irEqualIgnoringRanges", () => {
  const original = parseAutomations(HOLLOW_YAML);
  const shifted = parseAutomations(`# leading comment\n# another\n\n${HOLLOW_YAML}`);

  it("treats two IRs that differ only in source ranges as equal", () => {
    // The fixture really does differ in ranges, so the equality is not trivial.
    expect(shifted.automations[0]!.range).toBeDefined();
    expect(shifted.automations[0]!.range).not.toEqual(original.automations[0]!.range);
    expect(irEqualIgnoringRanges(original, shifted)).toBe(true);
  });

  it("treats an IR and its deep copy as equal", () => {
    expect(irEqualIgnoringRanges(original, structuredClone(original))).toBe(true);
  });

  const mutations: Array<[string, (ir: IR) => void]> = [
    ["automation mode", (ir) => void (ir.automations[0]!.mode = "restart")],
    ["automation alias", (ir) => void (ir.automations[0]!.alias = "Renamed")],
    ["automation id", (ir) => void (ir.automations[1]!.id = "renamed-id")],
    [
      "trigger threshold",
      (ir) => void ((ir.automations[1]!.triggers[0] as NumericStateTrigger).above = 999),
    ],
    ["trigger added field", (ir) => void ((ir.automations[1]!.triggers[0] as NumericStateTrigger).for = 60_000)],
    ["action removed", (ir) => void ir.automations[3]!.actions.pop()],
    ["automation removed", (ir) => void ir.automations.pop()],
    ["coverage count", (ir) => void (ir.coverage.supported += 1)],
    ["diagnostic added", (ir) => void ir.diagnostics.push({ severity: "error", message: "extra" })],
  ];

  for (const [label, mutate] of mutations) {
    it(`treats IRs that differ in ${label} as unequal`, () => {
      const changed = structuredClone(shifted);
      mutate(changed);
      expect(irEqualIgnoringRanges(original, changed)).toBe(false);
    });
  }
});
