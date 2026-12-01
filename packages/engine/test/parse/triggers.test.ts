import { describe, expect, it } from "vitest";
import { createCtx } from "../../src/parse/context";
import { normaliseAutomation } from "../../src/parse/normalise";
import { mapTrigger } from "../../src/parse/triggers";
import { loadYaml } from "../../src/parse/yamlDocument";
import type { Diagnostic } from "../../src/types";

/** Maps every trigger of `triggers:` (modern keys) in the given automation YAML. */
function run(yaml: string) {
  const loaded = loadYaml(yaml);
  const normDiagnostics: Diagnostic[] = [];
  const raw = normaliseAutomation(loaded.doc.contents, {
    lineCounter: loaded.lineCounter,
    diagnostics: normDiagnostics,
  });
  const list = raw?.triggers;
  if (!list || list.kind !== "items") throw new Error("no trigger items");
  const ctx = createCtx();
  const env = { doc: loaded.doc, lineCounter: loaded.lineCounter };
  const triggers = list.items.map((item, i) => mapTrigger(item, ctx, "auto-1", ["triggers", i], env));
  return { triggers, ctx };
}

const one = (yaml: string) => {
  const r = run(yaml);
  return { trigger: r.triggers[0]!, ctx: r.ctx };
};

describe("mapTrigger", () => {
  describe("state trigger", () => {
    it("maps entity, from, to and for", () => {
      const { trigger, ctx } = one(
        `triggers:
  - trigger: state
    entity_id: binary_sensor.door
    from: "off"
    to: "on"
    for: "00:00:05"
`,
      );
      expect(trigger).toMatchObject({
        kind: "state",
        entityIds: ["binary_sensor.door"],
        from: ["off"],
        to: ["on"],
        for: 5000,
      });
      expect(trigger.kind === "state" && trigger.range).toBeTruthy();
      expect(ctx.unsupported).toHaveLength(0);
      expect(ctx.diagnostics).toHaveLength(0);
    });

    it("accepts lists and numbers for from/to and entity lists", () => {
      const { trigger } = one(
        `triggers:
  - trigger: state
    entity_id: [binary_sensor.a, binary_sensor.b]
    from: [home, away]
    to: 1
`,
      );
      expect(trigger).toMatchObject({
        kind: "state",
        entityIds: ["binary_sensor.a", "binary_sensor.b"],
        from: ["home", "away"],
        to: ["1"],
      });
    });

    it("omits from/to/for when absent", () => {
      const { trigger } = one(`triggers:\n  - trigger: state\n    entity_id: sensor.x\n`);
      expect(trigger).not.toHaveProperty("from");
      expect(trigger).not.toHaveProperty("to");
      expect(trigger).not.toHaveProperty("for");
    });

    it("supports legacy platform key", () => {
      const loaded = loadYaml(`trigger:\n  - platform: state\n    entity_id: sensor.x\n`);
      const raw = normaliseAutomation(loaded.doc.contents, { lineCounter: loaded.lineCounter, diagnostics: [] });
      const list = raw!.triggers!;
      if (list.kind !== "items") throw new Error("items expected");
      const t = mapTrigger(list.items[0]!, createCtx(), "a", ["trigger", 0], {
        doc: loaded.doc,
        lineCounter: loaded.lineCounter,
      });
      expect(t).toMatchObject({ kind: "state", entityIds: ["sensor.x"] });
    });

    it("rejects a non-scalar from value with an error and Opaque", () => {
      const { trigger, ctx } = one(
        `triggers:\n  - trigger: state\n    entity_id: sensor.x\n    from: {a: 1}\n`,
      );
      expect(trigger).toMatchObject({ kind: "opaque", reason: "invalid from value" });
      expect(ctx.diagnostics.some((d) => d.severity === "error")).toBe(true);
      expect(ctx.unsupported).toHaveLength(1);
    });
  });

  describe("for forms", () => {
    const forOf = (value: string) =>
      one(`triggers:\n  - trigger: state\n    entity_id: sensor.x\n    for: ${value}\n`).trigger;

    it.each([
      ['"00:01:30"', 90_000],
      ["5", 5000],
      ["{minutes: 2}", 120_000],
      ["{hours: 1, seconds: 1}", 3_601_000],
    ])("converts %s", (value, ms) => {
      expect(forOf(value)).toMatchObject({ kind: "state", for: ms });
    });

    it("template for is Opaque without a diagnostic", () => {
      const { trigger, ctx } = one(
        `triggers:\n  - trigger: state\n    entity_id: sensor.x\n    for: "{{ states('input_number.n') }}"\n`,
      );
      expect(trigger).toMatchObject({ kind: "opaque", reason: "duration is a template" });
      expect(ctx.unsupported).toHaveLength(1);
      expect(ctx.diagnostics).toHaveLength(0);
    });

    it("negative for is Opaque with an error diagnostic", () => {
      const { trigger, ctx } = one(
        `triggers:\n  - trigger: state\n    entity_id: sensor.x\n    for: -5\n`,
      );
      expect(trigger).toMatchObject({ kind: "opaque", reason: "negative duration" });
      expect(ctx.diagnostics.some((d) => d.severity === "error")).toBe(true);
      expect(ctx.unsupported).toHaveLength(1);
    });

    it("applies to numeric_state triggers too", () => {
      const { trigger } = one(
        `triggers:\n  - trigger: numeric_state\n    entity_id: sensor.x\n    above: 1\n    for: "00:00:10"\n`,
      );
      expect(trigger).toMatchObject({ kind: "numeric_state", for: 10_000 });
    });

    // Zero-durations bugfix, design Property 4 (Requirement 3.8): the parser keeps a zero
    // `for:` as written. Whether it waits is the simulator's decision (R-42).
    it.each([
      ["0", "state"],
      ['"00:00:00"', "state"],
      ["0", "numeric_state"],
      ['"00:00:00"', "numeric_state"],
    ])("keeps for: %s on a %s trigger as for: 0", (value, kind) => {
      const bound = kind === "numeric_state" ? "    above: 1\n" : "";
      const { trigger, ctx } = one(
        `triggers:\n  - trigger: ${kind}\n    entity_id: sensor.x\n${bound}    for: ${value}\n`,
      );
      expect(trigger).toMatchObject({ kind, for: 0 });
      expect(ctx.unsupported).toHaveLength(0);
      expect(ctx.diagnostics).toHaveLength(0);
    });
  });

  describe("numeric_state trigger", () => {
    it("maps above and below", () => {
      const { trigger, ctx } = one(
        `triggers:\n  - trigger: numeric_state\n    entity_id: sensor.temp\n    above: 5\n    below: 10.5\n`,
      );
      expect(trigger).toMatchObject({
        kind: "numeric_state",
        entityIds: ["sensor.temp"],
        above: 5,
        below: 10.5,
      });
      expect(ctx.unsupported).toHaveLength(0);
    });

    it("non-number above is Opaque with an error", () => {
      const { trigger, ctx } = one(
        `triggers:\n  - trigger: numeric_state\n    entity_id: sensor.temp\n    above: hot\n`,
      );
      expect(trigger).toMatchObject({ kind: "opaque", reason: "invalid above value" });
      expect(ctx.diagnostics.some((d) => d.severity === "error")).toBe(true);
    });

    it("stubbed below is Opaque with stub reason", () => {
      const { trigger } = one(
        `triggers:\n  - trigger: numeric_state\n    entity_id: sensor.temp\n    below: !secret limit\n`,
      );
      expect(trigger).toMatchObject({ kind: "opaque", reason: "value stubbed (!secret)" });
    });
  });

  describe("Opaque triggers", () => {
    it("template trigger is Opaque with an unsupported-type reason and one CoverageItem", () => {
      const { trigger, ctx } = one(
        `triggers:\n  - trigger: template\n    value_template: "{{ true }}"\n`,
      );
      expect(trigger).toMatchObject({ kind: "opaque", reason: "unsupported trigger type: template" });
      expect(ctx.unsupported).toEqual([
        expect.objectContaining({ automationId: "auto-1", reason: "unsupported trigger type: template" }),
      ]);
      expect(ctx.unsupported[0]!.range).toBeDefined();
    });

    it("trigger without a type is Opaque", () => {
      const { trigger, ctx } = one(`triggers:\n  - entity_id: sensor.x\n`);
      expect(trigger).toMatchObject({ kind: "opaque", reason: "trigger has no valid type" });
      expect(ctx.unsupported).toHaveLength(1);
    });

    it("non-mapping trigger is Opaque", () => {
      const { trigger } = one(`triggers:\n  - just text\n`);
      expect(trigger).toMatchObject({ kind: "opaque", reason: "trigger is not a mapping" });
    });

    it("missing entity_id gives an error diagnostic and Opaque", () => {
      const { trigger, ctx } = one(`triggers:\n  - trigger: state\n    to: "on"\n`);
      expect(trigger).toMatchObject({ kind: "opaque", reason: "invalid entity_id: missing" });
      expect(ctx.diagnostics.some((d) => d.severity === "error")).toBe(true);
    });

    it("each Opaque trigger adds exactly one CoverageItem", () => {
      const { triggers, ctx } = run(
        `triggers:
  - trigger: template
    value_template: x
  - trigger: sun
  - trigger: state
    entity_id: sensor.ok
`,
      );
      expect(triggers.map((t) => t.kind)).toEqual(["opaque", "opaque", "state"]);
      expect(ctx.unsupported).toHaveLength(2);
    });
  });

  describe("Stubs (Req 4.7)", () => {
    it("!secret entity_id yields value stubbed (!secret)", () => {
      const { trigger, ctx } = one(
        `triggers:\n  - trigger: state\n    entity_id: !secret door_sensor\n`,
      );
      expect(trigger).toMatchObject({ kind: "opaque", reason: "value stubbed (!secret)" });
      expect(ctx.unsupported).toEqual([
        expect.objectContaining({ reason: "value stubbed (!secret)" }),
      ]);
    });

    it("a Stub element in an entity list makes the trigger Opaque", () => {
      const { trigger } = one(
        `triggers:\n  - trigger: state\n    entity_id: [sensor.a, !secret b]\n`,
      );
      expect(trigger).toMatchObject({ kind: "opaque", reason: "value stubbed (!secret)" });
    });

    it("a Stub in for or to makes the trigger Opaque", () => {
      expect(
        one(`triggers:\n  - trigger: state\n    entity_id: sensor.x\n    for: !input delay\n`).trigger,
      ).toMatchObject({ kind: "opaque", reason: "value stubbed (!input)" });
      expect(
        one(`triggers:\n  - trigger: state\n    entity_id: sensor.x\n    to: !secret s\n`).trigger,
      ).toMatchObject({ kind: "opaque", reason: "value stubbed (!secret)" });
    });

    it("a whole-trigger Stub is Opaque", () => {
      const { trigger } = one(`triggers:\n  - !include trig.yaml\n`);
      expect(trigger).toMatchObject({ kind: "opaque", reason: "value stubbed (!include)" });
    });
  });

  describe("entity domain warning", () => {
    it("warns for an unknown domain but keeps the trigger", () => {
      const { trigger, ctx } = one(`triggers:\n  - trigger: state\n    entity_id: foo.bar\n`);
      expect(trigger.kind).toBe("state");
      expect(ctx.diagnostics).toEqual([
        expect.objectContaining({ severity: "warning", message: expect.stringContaining("unknown entity domain") }),
      ]);
    });
  });
});
