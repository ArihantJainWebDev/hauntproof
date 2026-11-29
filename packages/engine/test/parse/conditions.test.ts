import { describe, expect, it } from "vitest";
import { countConditionConstructs, isExpandedAnd, mapCondition, mapConditions } from "../../src/parse/conditions";
import { createCtx } from "../../src/parse/context";
import { normaliseAutomation } from "../../src/parse/normalise";
import { loadYaml } from "../../src/parse/yamlDocument";

/** Maps every item of `conditions:` in the given automation YAML. */
function run(yaml: string) {
  const loaded = loadYaml(yaml);
  const raw = normaliseAutomation(loaded.doc.contents, { lineCounter: loaded.lineCounter, diagnostics: [] });
  const list = raw?.conditions;
  if (!list || list.kind !== "items") throw new Error("no condition items");
  const ctx = createCtx();
  const env = { doc: loaded.doc, lineCounter: loaded.lineCounter };
  const conditions = mapConditions(list.items, ctx, "auto-1", env, ["conditions"]);
  return { conditions, ctx, list, env };
}

const one = (yaml: string) => {
  const r = run(yaml);
  return { condition: r.conditions[0]!, ctx: r.ctx };
};

describe("mapCondition", () => {
  describe("supported leaf conditions", () => {
    it("maps a state condition with one value", () => {
      const { condition, ctx } = one(
        `conditions:\n  - condition: state\n    entity_id: binary_sensor.door\n    state: "on"\n`,
      );
      expect(condition).toMatchObject({ kind: "state", entityId: "binary_sensor.door", state: ["on"] });
      expect(condition.range).toBeDefined();
      expect(ctx.unsupported).toHaveLength(0);
      expect(ctx.diagnostics).toHaveLength(0);
    });

    it("maps a state list and stringifies booleans/numbers", () => {
      const { condition } = one(
        `conditions:\n  - condition: state\n    entity_id: sensor.x\n    state: [home, 1, true]\n`,
      );
      expect(condition).toMatchObject({ kind: "state", state: ["home", "1", "true"] });
    });

    it("maps numeric_state above/below", () => {
      const { condition } = one(
        `conditions:\n  - condition: numeric_state\n    entity_id: sensor.t\n    above: 1\n    below: 9.5\n`,
      );
      expect(condition).toMatchObject({ kind: "numeric_state", entityId: "sensor.t", above: 1, below: 9.5 });
    });

    it("expands a list of entities into an expanded and", () => {
      const { condition, ctx } = one(
        `conditions:\n  - condition: state\n    entity_id: [sensor.a, sensor.b]\n    state: "on"\n`,
      );
      expect(condition).toMatchObject({
        kind: "and",
        conditions: [
          { kind: "state", entityId: "sensor.a", state: ["on"] },
          { kind: "state", entityId: "sensor.b", state: ["on"] },
        ],
      });
      expect(isExpandedAnd(condition, ctx)).toBe(true);
      expect(countConditionConstructs(condition, ctx)).toBe(1);
    });

    it("warns about an unknown entity domain", () => {
      const { condition, ctx } = one(
        `conditions:\n  - condition: state\n    entity_id: foo.bar\n    state: "on"\n`,
      );
      expect(condition.kind).toBe("state");
      expect(ctx.diagnostics).toEqual([
        expect.objectContaining({ severity: "warning", message: expect.stringContaining("unknown entity domain") }),
      ]);
    });

    it("state with attribute or for is Opaque", () => {
      expect(
        one(`conditions:\n  - condition: state\n    entity_id: sensor.x\n    attribute: a\n    state: "on"\n`)
          .condition,
      ).toMatchObject({ kind: "opaque", reason: "state condition with attribute" });
      expect(
        one(`conditions:\n  - condition: state\n    entity_id: sensor.x\n    state: "on"\n    for: "00:01:00"\n`)
          .condition,
      ).toMatchObject({ kind: "opaque", reason: "state condition with for" });
    });

    it("numeric_state with no limits or bad limit is Opaque", () => {
      expect(
        one(`conditions:\n  - condition: numeric_state\n    entity_id: sensor.x\n`).condition,
      ).toMatchObject({ kind: "opaque", reason: "numeric_state condition without above or below" });
      const { condition, ctx } = one(
        `conditions:\n  - condition: numeric_state\n    entity_id: sensor.x\n    above: hot\n`,
      );
      expect(condition).toMatchObject({ kind: "opaque", reason: "invalid numeric_state above" });
      expect(ctx.diagnostics.some((d) => d.severity === "error")).toBe(true);
    });

    it("missing entity_id is Opaque with an error", () => {
      const { condition, ctx } = one(`conditions:\n  - condition: state\n    state: "on"\n`);
      expect(condition).toMatchObject({ kind: "opaque", reason: "invalid entity_id: missing" });
      expect(ctx.diagnostics.some((d) => d.severity === "error")).toBe(true);
    });
  });

  describe("nested and / or / not", () => {
    it("maps and, or and not with nested children", () => {
      const { condition, ctx } = one(
        `conditions:
  - condition: and
    conditions:
      - condition: state
        entity_id: sensor.a
        state: "on"
      - condition: or
        conditions:
          - condition: state
            entity_id: sensor.b
            state: "on"
          - condition: not
            conditions:
              - condition: numeric_state
                entity_id: sensor.c
                above: 3
`,
      );
      expect(condition).toMatchObject({
        kind: "and",
        conditions: [
          { kind: "state", entityId: "sensor.a" },
          {
            kind: "or",
            conditions: [
              { kind: "state", entityId: "sensor.b" },
              { kind: "not", conditions: [{ kind: "numeric_state", entityId: "sensor.c", above: 3 }] },
            ],
          },
        ],
      });
      expect(isExpandedAnd(condition, ctx)).toBe(false);
      // and + state + or + state + not + numeric_state
      expect(countConditionConstructs(condition, ctx)).toBe(6);
      expect(ctx.unsupported).toHaveLength(0);
    });

    it("accepts a single mapping as conditions", () => {
      const { condition } = one(
        `conditions:
  - condition: not
    conditions:
      condition: state
      entity_id: sensor.a
      state: "on"
`,
      );
      expect(condition).toMatchObject({ kind: "not", conditions: [{ kind: "state" }] });
    });

    it("an Opaque child stays inside the parent and is listed once", () => {
      const { condition, ctx } = one(
        `conditions:
  - condition: or
    conditions:
      - condition: state
        entity_id: sensor.a
        state: "on"
      - condition: time
        after: "10:00"
`,
      );
      expect(condition).toMatchObject({
        kind: "or",
        conditions: [{ kind: "state" }, { kind: "opaque", reason: "unsupported condition type: time" }],
      });
      expect(ctx.unsupported).toHaveLength(1);
      expect(countConditionConstructs(condition, ctx)).toBe(3);
    });

    it("and without conditions is Opaque", () => {
      expect(one(`conditions:\n  - condition: and\n`).condition).toMatchObject({
        kind: "opaque",
        reason: "and condition without conditions",
      });
      expect(one(`conditions:\n  - condition: or\n    conditions: []\n`).condition).toMatchObject({
        kind: "opaque",
        reason: "or condition without conditions",
      });
    });

    it("a Stub as the nested conditions value is Opaque", () => {
      expect(
        one(`conditions:\n  - condition: not\n    conditions: !include c.yaml\n`).condition,
      ).toMatchObject({ kind: "opaque", reason: "value stubbed (!include)" });
    });
  });

  describe("Opaque conditions with CoverageItems", () => {
    it("template condition", () => {
      const { condition, ctx } = one(
        `conditions:\n  - condition: template\n    value_template: "{{ true }}"\n`,
      );
      expect(condition).toMatchObject({ kind: "opaque", reason: "unsupported condition type: template" });
      expect(ctx.unsupported).toEqual([
        expect.objectContaining({ automationId: "auto-1", reason: "unsupported condition type: template" }),
      ]);
      expect(ctx.unsupported[0]!.range).toBeDefined();
    });

    it("time condition", () => {
      const { condition, ctx } = one(`conditions:\n  - condition: time\n    after: "07:00:00"\n`);
      expect(condition).toMatchObject({ kind: "opaque", reason: "unsupported condition type: time" });
      expect(ctx.unsupported).toHaveLength(1);
    });

    it("items with no condition key (action-style choose and if) are Opaque, condition without a type", () => {
      const { conditions, ctx } = run(
        `conditions:
  - choose:
      - conditions: []
        sequence: []
  - if:
      - condition: state
        entity_id: sensor.a
        state: "on"
    then: []
`,
      );
      expect(conditions).toEqual([
        expect.objectContaining({ kind: "opaque", reason: "condition without a type" }),
        expect.objectContaining({ kind: "opaque", reason: "condition without a type" }),
      ]);
      expect(ctx.unsupported).toHaveLength(2);
    });

    it("a scalar condition is Opaque", () => {
      const { condition } = one(`conditions:\n  - "{{ is_state('a','on') }}"\n`);
      expect(condition).toMatchObject({ kind: "opaque", reason: "unsupported condition form" });
    });
  });

  describe("Stubs (Req 4.7)", () => {
    it("!secret entity_id yields value stubbed (!secret)", () => {
      const { condition, ctx } = one(
        `conditions:\n  - condition: state\n    entity_id: !secret sensor_id\n    state: "on"\n`,
      );
      expect(condition).toMatchObject({ kind: "opaque", reason: "value stubbed (!secret)" });
      expect(ctx.unsupported).toEqual([expect.objectContaining({ reason: "value stubbed (!secret)" })]);
    });

    it("a Stub state, a Stub limit, a Stub type and a whole-condition Stub are Opaque", () => {
      const stubbed = { kind: "opaque", reason: "value stubbed (!secret)" };
      expect(
        one(`conditions:\n  - condition: state\n    entity_id: sensor.a\n    state: !secret s\n`).condition,
      ).toMatchObject(stubbed);
      expect(
        one(`conditions:\n  - condition: numeric_state\n    entity_id: sensor.a\n    above: !secret s\n`)
          .condition,
      ).toMatchObject(stubbed);
      expect(one(`conditions:\n  - condition: !secret t\n`).condition).toMatchObject(stubbed);
      expect(one(`conditions:\n  - !secret whole\n`).condition).toMatchObject(stubbed);
    });
  });

  describe("mapCondition direct call", () => {
    it("returns Opaque for null without throwing", () => {
      const { env } = run(`conditions:\n  - condition: state\n    entity_id: sensor.a\n    state: "on"\n`);
      const ctx = createCtx();
      const c = mapCondition(null, ctx, "x", env, ["conditions", 0]);
      expect(c).toMatchObject({ kind: "opaque", reason: "unsupported condition form" });
      expect(ctx.unsupported).toHaveLength(1);
    });
  });
});
