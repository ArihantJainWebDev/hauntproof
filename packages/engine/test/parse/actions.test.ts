import { describe, expect, it } from "vitest";
import { mapAction } from "../../src/parse/actions";
import { createCtx } from "../../src/parse/context";
import { normaliseAutomation } from "../../src/parse/normalise";
import { loadYaml } from "../../src/parse/yamlDocument";

/** Maps every item of `actions:` in the given automation YAML. */
function run(yaml: string) {
  const loaded = loadYaml(yaml);
  const raw = normaliseAutomation(loaded.doc.contents, { lineCounter: loaded.lineCounter, diagnostics: [] });
  const list = raw?.actions;
  if (!list || list.kind !== "items") throw new Error("no action items");
  const ctx = createCtx();
  const env = { doc: loaded.doc, lineCounter: loaded.lineCounter };
  const actions = list.items.map((item) => mapAction(item, env, ctx, "auto-1"));
  return { actions, ctx };
}

const one = (yaml: string) => {
  const r = run(yaml);
  return { action: r.actions[0]!, ctx: r.ctx };
};

const noOpWarnings = (ctx: ReturnType<typeof createCtx>) =>
  ctx.diagnostics.filter((d) => d.severity === "warning" && d.message.startsWith("action treated as a no-op"));
const domainWarnings = (ctx: ReturnType<typeof createCtx>) =>
  ctx.diagnostics.filter((d) => d.message.includes("unknown entity domain"));

describe("mapAction", () => {
  describe("service actions", () => {
    it.each([
      ["light.turn_on", "light.turn_on"],
      ["switch.toggle", "switch.toggle"],
      ["input_boolean.turn_off", "input_boolean.turn_off"],
      ["lock.lock", "lock.lock"],
      ["lock.unlock", "lock.unlock"],
    ])("maps %s", (service, expected) => {
      const { action, ctx } = one(
        `actions:\n  - action: ${service}\n    target:\n      entity_id: light.hall\n`,
      );
      expect(action).toMatchObject({ kind: "service", service: expected, entityIds: ["light.hall"] });
      expect(action.range).toBeDefined();
      expect(ctx.unsupported).toHaveLength(0);
      expect(ctx.diagnostics).toHaveLength(0);
    });

    it("supports the legacy service key", () => {
      const { action } = one(`action:\n  - service: light.turn_on\n    entity_id: light.a\n`);
      expect(action).toMatchObject({ kind: "service", service: "light.turn_on", entityIds: ["light.a"] });
    });

    it("merges entity IDs from target, top level and data without duplicates", () => {
      const { action } = one(
        `actions:
  - action: light.turn_on
    target:
      entity_id: [light.a, light.b]
    entity_id: light.b
    data:
      entity_id: light.c
`,
      );
      expect(action).toMatchObject({ kind: "service", entityIds: ["light.a", "light.b", "light.c"] });
    });

    it("warns about an unknown entity domain on a supported service", () => {
      const { action, ctx } = one(
        `actions:\n  - action: switch.turn_on\n    target:\n      entity_id: foo.bar\n`,
      );
      expect(action.kind).toBe("service");
      expect(domainWarnings(ctx)).toHaveLength(1);
    });

    it("lock.open is an unsupported service", () => {
      const { action } = one(`actions:\n  - action: lock.open\n    target:\n      entity_id: lock.door\n`);
      expect(action).toMatchObject({ kind: "opaque", reason: "unsupported service lock.open" });
    });
  });

  describe("delay actions", () => {
    it.each([
      ['"00:00:05"', 5000],
      ["10", 10_000],
      ["{minutes: 1, seconds: 30}", 90_000],
    ])("converts delay %s", (value, ms) => {
      const { action, ctx } = one(`actions:\n  - delay: ${value}\n`);
      expect(action).toMatchObject({ kind: "delay", duration: ms });
      expect(ctx.unsupported).toHaveLength(0);
      expect(ctx.diagnostics).toHaveLength(0);
    });

    // Zero-durations bugfix, design Property 4 (Requirement 3.8): the parser keeps a zero
    // `delay` as a delay action of duration 0. Whether it yields is the simulator's decision (R-18).
    it.each([["0"], ['"00:00:00"']])("keeps delay %s as a delay of duration 0", (value) => {
      const { action, ctx } = one(`actions:\n  - delay: ${value}\n`);
      expect(action).toMatchObject({ kind: "delay", duration: 0 });
      expect(ctx.unsupported).toHaveLength(0);
      expect(ctx.diagnostics).toHaveLength(0);
    });

    it("negative delay is Opaque with an error and a no-op warning", () => {
      const { action, ctx } = one(`actions:\n  - delay: -5\n`);
      expect(action).toMatchObject({ kind: "opaque", reason: "negative duration" });
      expect(ctx.diagnostics.some((d) => d.severity === "error")).toBe(true);
      expect(noOpWarnings(ctx)).toHaveLength(1);
      expect(ctx.unsupported).toHaveLength(1);
    });

    it("template delay is Opaque with a no-op warning", () => {
      const { action, ctx } = one(`actions:\n  - delay: "{{ states('input_number.n') }}"\n`);
      expect(action).toMatchObject({ kind: "opaque", reason: "duration is a template" });
      expect(noOpWarnings(ctx)).toHaveLength(1);
      expect(ctx.unsupported).toHaveLength(1);
    });

    it("stubbed delay is Opaque", () => {
      const { action } = one(`actions:\n  - delay: !input wait\n`);
      expect(action).toMatchObject({ kind: "opaque", reason: "value stubbed (!input)" });
    });
  });

  describe("Opaque actions", () => {
    it("unsupported service yields Opaque, CoverageItem and no-op warning", () => {
      const { action, ctx } = one(
        `actions:\n  - action: notify.mobile\n    data:\n      message: hi\n`,
      );
      expect(action).toMatchObject({ kind: "opaque", reason: "unsupported service notify.mobile" });
      expect(ctx.unsupported).toEqual([
        expect.objectContaining({ automationId: "auto-1", reason: "unsupported service notify.mobile" }),
      ]);
      expect(ctx.unsupported[0]!.range).toBeDefined();
      expect(noOpWarnings(ctx)).toHaveLength(1);
    });

    it("climate.* is unsupported without the unknown-domain warning", () => {
      const { action, ctx } = one(
        `actions:\n  - action: climate.set_temperature\n    target:\n      entity_id: climate.living\n    data:\n      temperature: 20\n`,
      );
      expect(action).toMatchObject({ kind: "opaque", reason: "unsupported service climate.set_temperature" });
      expect(domainWarnings(ctx)).toHaveLength(0);
      expect(noOpWarnings(ctx)).toHaveLength(1);
    });

    it("malformed service name is Opaque with an error", () => {
      const { action, ctx } = one(`actions:\n  - action: light\n`);
      expect(action).toMatchObject({ kind: "opaque" });
      expect(ctx.diagnostics.some((d) => d.severity === "error")).toBe(true);
      expect(noOpWarnings(ctx)).toHaveLength(1);
    });

    it.each([
      "choose",
      "if",
      "repeat",
      "wait_for_trigger",
      "wait_template",
      "event",
      "scene",
      "stop",
      "variables",
      "parallel",
      "sequence",
      "something_else",
    ])("unsupported action type %s becomes Opaque naming the key", (key) => {
      const { action, ctx } = one(`actions:\n  - ${key}: []\n`);
      expect(action).toMatchObject({ kind: "opaque", reason: `unsupported action type: ${key}` });
      expect(ctx.unsupported).toHaveLength(1);
      expect(noOpWarnings(ctx)).toHaveLength(1);
    });

    it("names the type key, not a leading alias or enabled key", () => {
      const { action } = one(`actions:\n  - alias: do things\n    enabled: true\n    choose: []\n`);
      expect(action).toMatchObject({ kind: "opaque", reason: "unsupported action type: choose" });
    });

    it("non-mapping action is Opaque", () => {
      const { action } = one(`actions:\n  - just text\n`);
      expect(action).toMatchObject({ kind: "opaque", reason: "unrecognised action: expected a mapping" });
    });

    it("area_id target and missing target are Opaque", () => {
      expect(
        one(`actions:\n  - action: light.turn_on\n    target:\n      area_id: kitchen\n`).action,
      ).toMatchObject({ kind: "opaque", reason: "unsupported target type (area_id)" });
      expect(one(`actions:\n  - action: light.turn_on\n`).action).toMatchObject({
        kind: "opaque",
        reason: "no entity target",
      });
    });

    it("adds one CoverageItem and one no-op warning per Opaque action", () => {
      const { actions, ctx } = run(
        `actions:
  - action: notify.a
  - action: light.turn_on
    target:
      entity_id: light.x
  - delay: -1
`,
      );
      expect(actions.map((a) => a.kind)).toEqual(["opaque", "service", "opaque"]);
      expect(ctx.unsupported).toHaveLength(2);
      expect(noOpWarnings(ctx)).toHaveLength(2);
    });
  });

  describe("Stubs (Req 4.7)", () => {
    it("!secret entity_id in target yields value stubbed (!secret)", () => {
      const { action, ctx } = one(
        `actions:\n  - action: light.turn_on\n    target:\n      entity_id: !secret lamp\n`,
      );
      expect(action).toMatchObject({ kind: "opaque", reason: "value stubbed (!secret)" });
      expect(ctx.unsupported).toEqual([expect.objectContaining({ reason: "value stubbed (!secret)" })]);
      expect(noOpWarnings(ctx)).toHaveLength(1);
    });

    it("a Stub in a top-level or data entity_id, or in a list, is Opaque", () => {
      const stubbed = { kind: "opaque", reason: "value stubbed (!secret)" };
      expect(one(`actions:\n  - action: light.turn_on\n    entity_id: !secret a\n`).action).toMatchObject(stubbed);
      expect(
        one(`actions:\n  - action: light.turn_on\n    data:\n      entity_id: !secret a\n`).action,
      ).toMatchObject(stubbed);
      expect(
        one(`actions:\n  - action: light.turn_on\n    target:\n      entity_id: [light.a, !secret b]\n`).action,
      ).toMatchObject(stubbed);
    });

    it("a Stub service name and a whole-action Stub are Opaque", () => {
      expect(one(`actions:\n  - action: !secret svc\n`).action).toMatchObject({
        kind: "opaque",
        reason: "value stubbed (!secret)",
      });
      expect(one(`actions:\n  - !include act.yaml\n`).action).toMatchObject({
        kind: "opaque",
        reason: "value stubbed (!include)",
      });
    });
  });
});
