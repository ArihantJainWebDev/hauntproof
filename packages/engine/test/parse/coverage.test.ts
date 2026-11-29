import { LineCounter, parseDocument } from "yaml";
import { describe, expect, it } from "vitest";
import { createCtx } from "../../src/parse/context";
import type { ParseCtx } from "../../src/parse/context";
import { mapCondition } from "../../src/parse/conditions";
import { computeCoverage, countAutomationConstructs } from "../../src/parse/coverage";
import type { Automation, Condition, CoverageItem } from "../../src/types";

function automation(over: Partial<Automation> = {}): Automation {
  return {
    id: "a",
    mode: "single",
    triggers: [{ kind: "state", entityIds: ["binary_sensor.m"], to: ["on"] }],
    conditions: [],
    actions: [{ kind: "service", service: "light.turn_on", entityIds: ["light.l"] }],
    ...over,
  };
}

function mapYamlCondition(yamlText: string): { condition: Condition; ctx: ParseCtx; ctxUnsupported: CoverageItem[] } {
  const lineCounter = new LineCounter();
  const doc = parseDocument(yamlText, { lineCounter });
  const ctx = createCtx();
  const condition = mapCondition(doc.contents, ctx, "a", { lineCounter, doc }, ["conditions", 0]);
  return { condition, ctx, ctxUnsupported: ctx.unsupported };
}

describe("computeCoverage", () => {
  it("gives total 0 for zero automations", () => {
    expect(computeCoverage([], [], createCtx())).toEqual({ supported: 0, total: 0, unsupported: [] });
  });

  it("counts trigger, condition, action and one mode construct; all supported gives empty unsupported", () => {
    const a = automation({
      conditions: [{ kind: "state", entityId: "light.l", state: ["off"] }],
    });
    expect(countAutomationConstructs(a, createCtx())).toBe(4);
    expect(computeCoverage([a], [], createCtx())).toEqual({ supported: 4, total: 4, unsupported: [] });
  });

  it("counts nested children of a written and/or/not", () => {
    const a = automation({
      conditions: [
        { kind: "state", entityId: "light.l", state: ["off"] },
        {
          kind: "or",
          conditions: [
            { kind: "state", entityId: "light.a", state: ["on"] },
            { kind: "not", conditions: [{ kind: "state", entityId: "light.b", state: ["on"] }] },
          ],
        },
      ],
    });
    // trigger 1 + (state 1 + or 1 + state 1 + not 1 + state 1) + action 1 + mode 1
    expect(countAutomationConstructs(a, createCtx())).toBe(8);
  });

  it("sums totals across automations and subtracts Opaque items for supported", () => {
    const a1 = automation({
      id: "a1",
      triggers: [{ kind: "opaque", reason: "unsupported trigger type: template" }],
    });
    const a2 = automation({
      id: "a2",
      actions: [
        { kind: "service", service: "light.turn_on", entityIds: ["light.l"] },
        { kind: "opaque", reason: "unsupported service: notify.x" },
      ],
    });
    const unsupported: CoverageItem[] = [
      { automationId: "a1", reason: "unsupported trigger type: template" },
      { automationId: "a2", reason: "unsupported service: notify.x" },
    ];
    const cov = computeCoverage([a1, a2], unsupported, createCtx());
    expect(cov.total).toBe(3 + 4);
    expect(cov.supported).toBe(5);
    expect(cov.unsupported).toEqual(unsupported);
    expect(cov.total - cov.supported).toBe(cov.unsupported.length);
  });

  it.each(["queued", "parallel"] as const)("counts %s mode as unsupported when its item is supplied", (mode) => {
    const a = automation({ mode, modeApproximated: true });
    const item: CoverageItem = { automationId: "a", reason: `mode ${mode} approximated as single` };
    const cov = computeCoverage([a], [item], createCtx());
    expect(cov.total).toBe(3);
    expect(cov.supported).toBe(2);
    expect(cov.unsupported).toEqual([item]);
  });

  it.each(["single", "restart"] as const)("counts %s mode as supported", (mode) => {
    const cov = computeCoverage([automation({ mode })], [], createCtx());
    expect(cov.supported).toBe(cov.total);
    expect(cov.unsupported).toEqual([]);
  });

  it("returns a copy of the unsupported list", () => {
    const items: CoverageItem[] = [{ automationId: "a", reason: "r" }];
    const cov = computeCoverage([automation()], items, createCtx());
    expect(cov.unsupported).not.toBe(items);
  });
});

describe("list-form entity_id coverage (deferred from 7.3)", () => {
  const yamlList = [
    "condition: state",
    "entity_id:",
    "  - light.a",
    "  - light.b",
    "  - light.c",
    "state: 'on'",
  ].join("\n");

  it("expands to an and of single-entity conditions", () => {
    const { condition } = mapYamlCondition(yamlList);
    expect(condition.kind).toBe("and");
    if (condition.kind !== "and") throw new Error("expected and");
    expect(condition.conditions.map((c) => (c.kind === "state" ? c.entityId : "?"))).toEqual([
      "light.a",
      "light.b",
      "light.c",
    ]);
  });

  it("contributes exactly one Construct to Coverage.total (state, N=3)", () => {
    const { condition, ctx } = mapYamlCondition(yamlList);
    const a = automation({ conditions: [condition] });
    const base = automation({ conditions: [] });
    expect(countAutomationConstructs(a, ctx) - countAutomationConstructs(base, ctx)).toBe(1);
    expect(computeCoverage([a], [], ctx).total - computeCoverage([base], [], ctx).total).toBe(1);
  });

  it("contributes exactly one Construct for numeric_state lists", () => {
    const { condition, ctx } = mapYamlCondition(
      ["condition: numeric_state", "entity_id: [sensor.a, sensor.b]", "above: 5"].join("\n"),
    );
    expect(condition.kind).toBe("and");
    const a = automation({ conditions: [condition] });
    expect(computeCoverage([a], [], ctx).total).toBe(computeCoverage([automation()], [], ctx).total + 1);
  });

  it("a single-element list gives a plain condition and one Construct", () => {
    const { condition, ctx } = mapYamlCondition(
      ["condition: state", "entity_id: [light.a]", "state: 'on'"].join("\n"),
    );
    expect(condition.kind).toBe("state");
    expect(countAutomationConstructs(automation({ conditions: [condition] }), ctx)).toBe(4);
  });

  it("a written and containing a list-form condition counts the and plus one for the list", () => {
    const { condition, ctx, ctxUnsupported } = mapYamlCondition(
      [
        "condition: and",
        "conditions:",
        "  - condition: state",
        "    entity_id: [light.a, light.b]",
        "    state: 'on'",
        "  - condition: state",
        "    entity_id: light.c",
        "    state: 'off'",
      ].join("\n"),
    );
    expect(ctxUnsupported).toEqual([]);
    const a = automation({ conditions: [condition] });
    // trigger 1 + (and 1 + list 1 + single 1) + action 1 + mode 1
    expect(countAutomationConstructs(a, ctx)).toBe(6);
  });
});

describe("generated-and marker lives on ParseCtx", () => {
  it("is not shared between contexts", () => {
    const yamlList = ["condition: state", "entity_id: [light.a, light.b]", "state: 'on'"].join("\n");
    const first = mapYamlCondition(yamlList);
    const second = mapYamlCondition(yamlList);
    // Each ctx only knows the `and` nodes it generated itself.
    expect(countAutomationConstructs(automation({ conditions: [first.condition] }), first.ctx)).toBe(4);
    expect(countAutomationConstructs(automation({ conditions: [first.condition] }), second.ctx)).toBe(6);
  });
});
