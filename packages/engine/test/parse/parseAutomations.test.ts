import { describe, expect, it } from "vitest";
import { parseAutomations } from "../../src/parse/index";

const errors = (ir: ReturnType<typeof parseAutomations>) => ir.diagnostics.filter((d) => d.severity === "error");

const MODERN = `
alias: Hall light
id: hall
triggers:
  - trigger: state
    entity_id: binary_sensor.hall_motion
    to: "on"
actions:
  - action: light.turn_on
    target:
      entity_id: light.hall
`;

describe("parseAutomations end-to-end", () => {
  describe("empty input (Req 1.4, 1.9)", () => {
    it.each([
      ["empty", ""],
      ["whitespace", "  \n\t\n  "],
      ["comments only", "# nothing here\n# still nothing\n"],
    ])("%s gives zero automations, an info diagnostic and no error", (_name, text) => {
      const ir = parseAutomations(text);
      expect(ir.automations).toEqual([]);
      expect(ir.coverage).toEqual({ supported: 0, total: 0, unsupported: [] });
      expect(errors(ir)).toEqual([]);
      expect(ir.diagnostics.some((d) => d.severity === "info" && /no automations/i.test(d.message))).toBe(true);
    });
  });

  it("parses a single mapping as one automation (Req 1.6)", () => {
    const ir = parseAutomations(MODERN);
    expect(errors(ir)).toEqual([]);
    expect(ir.automations).toHaveLength(1);
    const a = ir.automations[0]!;
    expect(a.id).toBe("hall");
    expect(a.alias).toBe("Hall light");
    expect(a.mode).toBe("single");
    expect(a.triggers).toMatchObject([{ kind: "state", entityIds: ["binary_sensor.hall_motion"], to: ["on"] }]);
    expect(a.actions).toMatchObject([{ kind: "service", service: "light.turn_on", entityIds: ["light.hall"] }]);
    expect(ir.coverage.unsupported).toEqual([]);
    expect(ir.coverage.supported).toBe(ir.coverage.total);
  });

  it("parses a top-level list, one automation per item (Req 1.5)", () => {
    const ir = parseAutomations(`- ${MODERN.trim().split("\n").join("\n  ")}\n- id: second\n  triggers:\n    - trigger: state\n      entity_id: switch.a\n  actions:\n    - delay: "00:00:05"\n`);
    expect(errors(ir)).toEqual([]);
    expect(ir.automations.map((a) => a.id)).toEqual(["hall", "second"]);
  });

  it("parses an `automation:` key whose value is a list (Req 1.7)", () => {
    const ir = parseAutomations(`automation:
  - id: one
    triggers:
      - trigger: state
        entity_id: switch.a
    actions:
      - action: switch.turn_on
        target:
          entity_id: switch.b
  - id: two
    triggers:
      - trigger: state
        entity_id: switch.b
    actions:
      - action: switch.turn_off
        target:
          entity_id: switch.a
`);
    expect(errors(ir)).toEqual([]);
    expect(ir.automations.map((a) => a.id)).toEqual(["one", "two"]);
  });

  it("turns a Stub list item into one automation with three Opaque nodes (Req 4.10)", () => {
    const ir = parseAutomations(`- !include a.yaml\n- ${MODERN.trim().split("\n").join("\n  ")}\n`);
    expect(ir.automations).toHaveLength(2);
    const stub = ir.automations[0]!;
    expect(stub.id).toBe("automation-1");
    expect(stub.mode).toBe("single");
    const reason = "value stubbed (!include)";
    expect(stub.triggers).toMatchObject([{ kind: "opaque", reason }]);
    expect(stub.conditions).toMatchObject([{ kind: "opaque", reason }]);
    expect(stub.actions).toMatchObject([{ kind: "opaque", reason }]);
    expect(ir.automations[1]!.id).toBe("hall");
    expect(ir.coverage.unsupported.filter((u) => u.automationId === "automation-1")).toHaveLength(3);
    expect(errors(ir)).toEqual([]);
  });

  it("turns a Stub whole `actions` list into one Opaque action (Req 4.11)", () => {
    const ir = parseAutomations(`id: x
triggers:
  - trigger: state
    entity_id: switch.a
actions: !include actions.yaml
`);
    expect(errors(ir)).toEqual([]);
    const a = ir.automations[0]!;
    expect(a.actions).toMatchObject([{ kind: "opaque", reason: "value stubbed (!include)" }]);
    expect(ir.coverage.unsupported.some((u) => u.automationId === "x" && u.reason === "value stubbed (!include)")).toBe(true);
    expect(ir.diagnostics.some((d) => d.severity === "warning" && /no-op/.test(d.message))).toBe(true);
  });

  it("records a `queued` mode as one unsupported coverage item (Req 8.8)", () => {
    const ir = parseAutomations(`id: q
mode: queued
triggers:
  - trigger: state
    entity_id: switch.a
actions:
  - action: switch.turn_on
    target:
      entity_id: switch.b
`);
    const a = ir.automations[0]!;
    expect(a.mode).toBe("queued");
    expect(a.modeApproximated).toBe(true);
    expect(ir.coverage.unsupported).toHaveLength(1);
    expect(ir.coverage.unsupported[0]).toMatchObject({ automationId: "q", reason: "mode approximated as single" });
    expect(ir.coverage.total - ir.coverage.supported).toBe(1);
  });

  it("keeps the valid automation when another fails validation (Req 10.4)", () => {
    const ir = parseAutomations(`- id: bad
  triggers: 5
  actions:
    - action: switch.turn_on
      target:
        entity_id: switch.b
- ${MODERN.trim().split("\n").join("\n  ")}
`);
    expect(errors(ir).length).toBeGreaterThan(0);
    expect(ir.automations.map((a) => a.id)).toEqual(["hall"]);
  });

  it("parses legacy and modern syntax in the same file", () => {
    const ir = parseAutomations(`- id: legacy
  trigger:
    - platform: state
      entity_id: binary_sensor.hall_motion
      to: "on"
  action:
    - service: light.turn_on
      target:
        entity_id: light.hall
- ${MODERN.trim().replace("id: hall", "id: modern").split("\n").join("\n  ")}
`);
    expect(errors(ir)).toEqual([]);
    expect(ir.automations.map((a) => a.id)).toEqual(["legacy", "modern"]);
    const strip = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === "range" ? undefined : x)));
    expect(strip(ir.automations[0]!.triggers)).toEqual(strip(ir.automations[1]!.triggers));
    expect(strip(ir.automations[0]!.actions)).toEqual(strip(ir.automations[1]!.actions));
  });

  it("treats a Stub `!include` as the `automation:` value as info, not error (Req 1.10, 4.12)", () => {
    const ir = parseAutomations("automation: !include automations.yaml\n");
    expect(ir.automations).toEqual([]);
    expect(errors(ir)).toEqual([]);
    expect(ir.diagnostics.some((d) => d.severity === "info" && /paste/i.test(d.message))).toBe(true);
  });

  it("treats a top-level Stub as info, not error (Req 1.10)", () => {
    const ir = parseAutomations("!include automations.yaml\n");
    expect(ir.automations).toEqual([]);
    expect(errors(ir)).toEqual([]);
    expect(ir.diagnostics.some((d) => d.severity === "info" && /paste/i.test(d.message))).toBe(true);
  });

  it("represents a use_blueprint automation as one Opaque trigger (Req 8.16)", () => {
    const ir = parseAutomations(`id: bp
use_blueprint:
  path: motion_light.yaml
  input:
    motion_entity: binary_sensor.hall_motion
`);
    expect(ir.automations).toHaveLength(1);
    const a = ir.automations[0]!;
    expect(a.triggers).toMatchObject([{ kind: "opaque", reason: "blueprint automation, not expanded" }]);
    expect(a.conditions).toEqual([]);
    expect(a.actions).toEqual([]);
    expect(ir.coverage.unsupported).toHaveLength(1);
    expect(ir.coverage.unsupported[0]).toMatchObject({ automationId: "bp", reason: "blueprint automation, not expanded" });
  });
});
