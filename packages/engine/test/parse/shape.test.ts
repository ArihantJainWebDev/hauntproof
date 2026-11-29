import { describe, expect, it } from "vitest";
import { detectShape } from "../../src/parse/shape";
import { loadYaml } from "../../src/parse/yamlDocument";

function shapeOf(yaml: string) {
  return detectShape(loadYaml(yaml).value);
}

describe("detectShape (Req 1.4-1.10, 4.12)", () => {
  it("accepts a list of automations", () => {
    const r = shapeOf("- alias: a\n  trigger: []\n- alias: b\n");
    expect(r.shape).toBe("list");
    expect(r.items).toHaveLength(2);
    expect(r.diagnostics).toEqual([]);
  });

  it("accepts a single automation mapping", () => {
    const r = shapeOf("alias: a\ntrigger:\n  - platform: state\n");
    expect(r.shape).toBe("single-mapping");
    expect(r.items).toHaveLength(1);
    expect(r.diagnostics).toEqual([]);
  });

  it("accepts a single mapping using modern keys", () => {
    expect(shapeOf("triggers: []\nactions: []\n").shape).toBe("single-mapping");
  });

  it("accepts an automation: key with a list value", () => {
    const r = shapeOf("automation:\n  - alias: a\n  - alias: b\n");
    expect(r.shape).toBe("automation-key");
    expect(r.items).toHaveLength(2);
    expect(r.diagnostics).toEqual([]);
  });

  it.each([
    ["empty", ""],
    ["whitespace only", "   \n\n\t \n"],
    ["comments only", "# nothing here\n# still nothing\n"],
    ["null document", "null\n"],
    ["tilde null", "~\n"],
  ])("%s gives zero automations and an info diagnostic, no error", (_n, text) => {
    const r = shapeOf(text);
    expect(r.shape).toBe("empty");
    expect(r.items).toEqual([]);
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]!.severity).toBe("info");
    expect(r.diagnostics[0]!.message).toMatch(/no automations/i);
  });

  it("top-level Stub gives zero automations and an info telling the user to paste the file", () => {
    const r = shapeOf("!include automations.yaml\n");
    expect(r.shape).toBe("stub");
    expect(r.items).toEqual([]);
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]!.severity).toBe("info");
    expect(r.diagnostics[0]!.message).toMatch(/paste/i);
    expect(r.diagnostics[0]!.message).toContain("!include");
  });

  it("Stub as the automation: value gives zero automations and an info", () => {
    const r = shapeOf("automation: !include automations.yaml\n");
    expect(r.shape).toBe("stub");
    expect(r.items).toEqual([]);
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]!.severity).toBe("info");
    expect(r.diagnostics[0]!.message).toMatch(/paste/i);
  });

  it("unrecognised scalar gives an error naming the three accepted shapes", () => {
    const r = shapeOf("just a string\n");
    expect(r.shape).toBe("unrecognised");
    expect(r.items).toEqual([]);
    expect(r.diagnostics).toHaveLength(1);
    const d = r.diagnostics[0]!;
    expect(d.severity).toBe("error");
    expect(d.message).toMatch(/list/i);
    expect(d.message).toMatch(/single automation/i);
    expect(d.message).toContain("automation:");
  });

  it("a mapping with no automation keys is unrecognised", () => {
    const r = shapeOf("homeassistant:\n  name: Home\n");
    expect(r.shape).toBe("unrecognised");
    expect(r.diagnostics[0]!.severity).toBe("error");
  });

  it("automation: with a non-list value is unrecognised", () => {
    expect(shapeOf("automation: 5\n").shape).toBe("unrecognised");
  });
});
