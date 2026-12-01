/// <reference types="node" />
/**
 * Unit tests for the template registry helpers (task 4.1). Requirements 2.3, 2.4, F-10, F-11.
 *
 * Fixed examples on the Hollow House automations: candidate order and scope, the F-10
 * selection rule (first involved automation, then lowest trigger index), the
 * Not_Applicable shape and the immutable IR update used by `editIr`.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import {
  TEMPLATE_ORDER,
  createTemplateCtx,
  involvedAutomations,
  isNotApplicable,
  isTemplateFailure,
  notApplicable,
  selectAutomation,
  selectTrigger,
  updateAutomation,
} from "../../src/fix/templates/registry";
import type { TemplatePlan } from "../../src/fix/templates/registry";
import type { FixInput } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import type { Automation, Finding } from "../../src/types";

const YAML_PATH = fileURLToPath(
  new URL("../../../../fixtures/samples/hollow-house/automations.yaml", import.meta.url),
);
const HOLLOW_YAML = fs.readFileSync(YAML_PATH, "utf8").replace(/\r\n/g, "\n");
const HOLLOW_IR = parseAutomations(HOLLOW_YAML);

function finding(involvedAutomationIds: string[]): Finding {
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  return {
    id: "poltergeist:loop@light.living_room",
    ghostClass: "poltergeist",
    title: "test finding",
    violation,
    involvedAutomationIds,
    counterexample: { seed: 42, path: "0", commands: [], trace: [], violation, assumptions: { ...DEFAULT_ASSUMPTIONS } },
  };
}

function input(involved: string[]): FixInput {
  const f = finding(involved);
  return {
    finding: f,
    findings: [f],
    ir: HOLLOW_IR,
    yaml: HOLLOW_YAML,
    monitors: [],
    layout: { areas: [] },
    budget: { ...DEFAULT_BUDGET },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };
}

function automation(id: string, triggerEntities: string[]): Automation {
  return {
    id,
    mode: "single",
    triggers: triggerEntities.map((e) => ({ kind: "state" as const, entityIds: [e] })),
    conditions: [],
    actions: [],
  };
}

const ids = (as: readonly Automation[]) => as.map((a) => a.id);

describe("template candidates (Req 2.4)", () => {
  it("the Hollow House has the automations these tests name", () => {
    expect(ids(HOLLOW_IR.automations)).toEqual(expect.arrayContaining(["dark-motion-light", "bright-light-off"]));
  });

  it("keeps involvedAutomationIds order, drops duplicates and unknown ids, and excludes uninvolved automations", () => {
    const got = involvedAutomations(HOLLOW_IR, ["bright-light-off", "missing", "dark-motion-light", "bright-light-off"]);
    expect(ids(got)).toEqual(["bright-light-off", "dark-motion-light"]);
  });

  it("createTemplateCtx carries the candidates, the counterexample trace and the loaded source", () => {
    const fixInput = input(["bright-light-off", "dark-motion-light"]);
    const ctx = createTemplateCtx(fixInput);
    expect(ctx.input).toBe(fixInput);
    expect(ids(ctx.candidates)).toEqual(["bright-light-off", "dark-motion-light"]);
    expect(ctx.trace).toBe(fixInput.finding.counterexample.trace);
    expect(ctx.source.text).toBe(HOLLOW_YAML);
    expect(ctx.source.automations.map((a) => a.automationId)).toEqual(ids(HOLLOW_IR.automations));
  });
});

describe("target selection (Req 2.3, F-10)", () => {
  const a = automation("a", ["sensor.x", "sensor.y"]);
  const b = automation("b", ["sensor.y", "sensor.x"]);

  it("selectAutomation picks the first match in candidate order", () => {
    expect(selectAutomation([b, a], () => true)).toEqual({ automation: b, target: { automationId: "b", triggerIndexes: [] } });
    expect(selectAutomation([a, b], (x) => x.id === "b")?.target.automationId).toBe("b");
    expect(selectAutomation([a, b], () => false)).toBeNull();
  });

  it("selectTrigger picks the first matching automation, then the lowest trigger index", () => {
    const onX = (_: Automation, t: Automation["triggers"][number]) => t.kind === "state" && t.entityIds.includes("sensor.x");
    expect(selectTrigger([a, b], onX)?.target).toEqual({ automationId: "a", triggerIndexes: [0] });
    expect(selectTrigger([b, a], onX)?.target).toEqual({ automationId: "b", triggerIndexes: [1] });
  });

  it("selectTrigger skips automations with no matching trigger and returns null when none match", () => {
    const onY = (_: Automation, t: Automation["triggers"][number]) => t.kind === "state" && t.entityIds.includes("sensor.y");
    const c = automation("c", ["sensor.z"]);
    expect(selectTrigger([c, b], onY)?.target).toEqual({ automationId: "b", triggerIndexes: [0] });
    expect(selectTrigger([c], onY)).toBeNull();
  });
});

describe("plan helpers (F-11)", () => {
  it("notApplicable builds the F-11 value and the guards classify plans", () => {
    const na = notApplicable("hysteresis", "no trigger matches");
    expect(na).toEqual({ templateName: "hysteresis", applicable: false, reason: "no trigger matches" });
    const failure: TemplatePlan = { error: { code: "finding_not_in_findings" } };
    const draft: TemplatePlan = {
      applicable: true,
      target: { automationId: "a", triggerIndexes: [] },
      edits: [{ automationId: "a", triggerIndexes: [] }],
      params: null,
      rationale: "r",
      assumes: [],
    };
    expect(isNotApplicable(na)).toBe(true);
    expect(isNotApplicable(failure)).toBe(false);
    expect(isNotApplicable(draft)).toBe(false);
    expect(isTemplateFailure(failure)).toBe(true);
    expect(isTemplateFailure(na)).toBe(false);
    expect(isTemplateFailure(draft)).toBe(false);
  });

  it("TEMPLATE_ORDER lists the built templates in proposal order (Req 2.1)", () => {
    expect(TEMPLATE_ORDER.map((t) => t.name)).toEqual([
      "restart_mode",
      "hysteresis",
      "for_stabilisation",
      "motion_clear_off",
    ]);
    // motion_clear_off carries the frozen id "for_stabilisation" (F-03), so frozen ids are not unique.
    expect(TEMPLATE_ORDER.map((t) => t.frozenId)).toEqual([
      "restart_mode",
      "hysteresis",
      "for_stabilisation",
      "for_stabilisation",
    ]);
  });
});

describe("updateAutomation", () => {
  it("replaces one automation and leaves the input IR and the others untouched", () => {
    const before = JSON.stringify(HOLLOW_IR);
    const next = updateAutomation(HOLLOW_IR, "bright-light-off", (x) => ({ ...x, mode: "restart" }));
    expect(JSON.stringify(HOLLOW_IR)).toBe(before);
    expect(next.automations.find((x) => x.id === "bright-light-off")?.mode).toBe("restart");
    next.automations.forEach((x, i) => {
      if (x.id !== "bright-light-off") expect(x).toBe(HOLLOW_IR.automations[i]);
    });
    expect(next.coverage).toBe(HOLLOW_IR.coverage);
    expect(next.diagnostics).toBe(HOLLOW_IR.diagnostics);
  });
});
