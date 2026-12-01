import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDocument, YAMLMap } from "yaml";
import { describe, expect, it } from "vitest";
import { FIX_INTERNAL_ERROR_PREFIX } from "../../src/fix/types";
import {
  detectKeyStyle,
  editYaml,
  loadEditable,
  locateAutomation,
  normaliseLineEndings,
  setMappingKey,
} from "../../src/fix/yamlEdit";

// Unit tests for src/fix/yamlEdit.ts (task 2.4). Requirements 6.1, 6.3, 6.6, 16.6.

const HOLLOW_YAML_PATH = fileURLToPath(
  new URL("../../../../fixtures/samples/hollow-house/automations.yaml", import.meta.url),
);
/** Read as stored on disk; a Windows checkout may still contain CRLF. */
const hollowRaw = fs.readFileSync(HOLLOW_YAML_PATH, "utf8");
const hollowLf = hollowRaw.replace(/\r\n/g, "\n");

const COMMENTED = [
  "# Living room automations",
  "- id: a1 # first",
  "  alias: First",
  "  mode: single",
  "  triggers:",
  "    - trigger: state",
  "      entity_id: binary_sensor.motion",
  '      to: "on"',
  "  actions:",
  "    - action: light.turn_on",
  "      target:",
  "        entity_id: light.x",
  "",
].join("\n");

describe("normaliseLineEndings (D-FIX-1)", () => {
  it("replaces every CRLF with LF and leaves LF text unchanged", () => {
    expect(normaliseLineEndings("a\r\nb\r\nc\n")).toBe("a\nb\nc\n");
    expect(normaliseLineEndings("a\nb\n")).toBe("a\nb\n");
  });
});

describe("editYaml round trip (Requirement 6.1)", () => {
  it("serialises CRLF input as LF output", () => {
    const crlf = COMMENTED.replace(/\n/g, "\r\n");
    const result = editYaml(crlf, () => undefined);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).not.toContain("\r");
    expect(result.text).toBe(COMMENTED);
  });

  it("serialises the unedited Hollow House file back byte-for-byte after LF normalisation", () => {
    const result = editYaml(hollowRaw, () => undefined);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe(hollowLf);
  });

  it("serialises the Hollow House as CRLF to the same LF text", () => {
    const result = editYaml(hollowLf.replace(/\n/g, "\r\n"), () => undefined);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe(hollowLf);
  });

  it("applies the edit to the serialised text, keeps comments, and returns the callback value", () => {
    const result = editYaml(COMMENTED, (e) => {
      const a = locateAutomation(e, "a1");
      if (a === undefined) return false;
      setMappingKey(a.map, "mode", "restart");
      return true;
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBe(true);
    expect(result.text).toBe(COMMENTED.replace("mode: single", "mode: restart"));
    expect(result.text).toContain("# Living room automations");
    expect(result.text).toContain("# first");
  });

  it("loads a fresh document per call, so an edit in one call does not leak into the next", () => {
    const first = editYaml(COMMENTED, (e) => {
      const a = locateAutomation(e, "a1");
      if (a !== undefined) setMappingKey(a.map, "mode", "restart");
    });
    const second = editYaml(COMMENTED, () => undefined);
    expect(first.ok && first.text.includes("mode: restart")).toBe(true);
    expect(second.ok && second.text).toBe(COMMENTED);
  });
});

describe("detectKeyStyle (Requirement 6.3)", () => {
  const e = loadEditable(hollowRaw);

  it("indexes every Hollow House automation the parser produced", () => {
    expect(e.shape).toBe("list");
    expect(e.automations.map((a) => a.automationId)).toContain("hallway-motion-light");
    expect(e.automations.map((a) => a.automationId)).toContain("dark-motion-light");
  });

  it("detects the legacy style of hallway-motion-light", () => {
    const a = locateAutomation(e, "hallway-motion-light");
    expect(a).toBeDefined();
    expect(a!.style).toEqual({
      style: "legacy",
      triggersKey: "trigger",
      conditionsKey: "condition",
      actionsKey: "action",
      triggerTypeKey: "platform",
      actionTypeKey: "service",
    });
    expect(detectKeyStyle(a!.map)).toEqual(a!.style);
  });

  it("detects the modern style of dark-motion-light", () => {
    const a = locateAutomation(e, "dark-motion-light");
    expect(a).toBeDefined();
    expect(a!.style).toEqual({
      style: "modern",
      triggersKey: "triggers",
      conditionsKey: "conditions",
      actionsKey: "actions",
      triggerTypeKey: "trigger",
      actionTypeKey: "action",
    });
  });

  it("falls back to modern keys for an automation with no trigger, condition or action key", () => {
    const map = parseDocument("id: x\nalias: X\n").contents as YAMLMap;
    expect(detectKeyStyle(map).style).toBe("modern");
    expect(detectKeyStyle(map).triggerTypeKey).toBe("trigger");
  });

  it("returns undefined for an id the parser did not produce", () => {
    expect(locateAutomation(e, "no-such-automation")).toBeUndefined();
  });
});

describe("editYaml internal error (Requirement 6.6)", () => {
  it("returns `internal` with the prefix when the edit operation throws an Error", () => {
    const result = editYaml(COMMENTED, () => {
      throw new Error("injected failure");
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("internal");
    expect(result.error.message.startsWith(FIX_INTERNAL_ERROR_PREFIX)).toBe(true);
    expect(result.error.message).toContain("injected failure");
  });

  it("returns `internal` with the prefix when the edit operation throws a non-Error value", () => {
    const result = editYaml(COMMENTED, () => {
      throw "plain string";
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message.startsWith(FIX_INTERNAL_ERROR_PREFIX)).toBe(true);
    expect(result.error.message).toContain("plain string");
  });

  it("returns `internal` with the prefix when serialisation throws", () => {
    const result = editYaml(COMMENTED, (e) => {
      // An object that cannot be stringified as a scalar makes Document.toString throw.
      const a = locateAutomation(e, "a1");
      if (a === undefined) return;
      const pair = a.map.items[0];
      if (pair !== undefined) {
        (pair as { value: unknown }).value = {
          toJSON() {
            throw new Error("bad node");
          },
          toString() {
            throw new Error("bad node");
          },
        };
      }
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("internal");
    expect(result.error.message.startsWith(FIX_INTERNAL_ERROR_PREFIX)).toBe(true);
  });

  it("returns `internal` with the prefix for YAML with syntax errors, without running the edit", () => {
    let ran = false;
    const result = editYaml("- id: a\n  alias: [unclosed\n", () => {
      ran = true;
    });
    expect(ran).toBe(false);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("internal");
    expect(result.error.message.startsWith(FIX_INTERNAL_ERROR_PREFIX)).toBe(true);
  });
});
