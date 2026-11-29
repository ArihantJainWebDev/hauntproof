import { describe, expect, it } from "vitest";
import { isMap, isScalar } from "yaml";
import type { Diagnostic } from "../../src/types";
import { normaliseAutomation } from "../../src/parse/normalise";
import { loadYaml } from "../../src/parse/yamlDocument";

function run(yaml: string) {
  const loaded = loadYaml(yaml);
  const diagnostics: Diagnostic[] = [];
  const raw = normaliseAutomation(loaded.doc.contents, { lineCounter: loaded.lineCounter, diagnostics });
  return { raw, diagnostics };
}

const bothWarning = (d: Diagnostic[]) => d.filter((x) => x.severity === "warning" && /both/.test(x.message));

function scalarOf(node: unknown): unknown {
  return isScalar(node) ? node.value : undefined;
}

describe("normaliseAutomation (Req 7.1-7.5, 7.9)", () => {
  it("returns undefined for a non-mapping", () => {
    expect(run("- a\n").raw).toBeUndefined();
  });

  describe.each([
    ["triggers", "trigger", "triggers"],
    ["conditions", "condition", "conditions"],
    ["actions", "action", "actions"],
  ] as const)("automation field %s", (field, legacy, modern) => {
    it("legacy-only is resolved without warning", () => {
      const { raw, diagnostics } = run(`${legacy}:\n  - x: 1\n`);
      expect(raw![field]).toMatchObject({ kind: "items" });
      expect(bothWarning(diagnostics)).toHaveLength(0);
    });

    it("modern-only is resolved without warning", () => {
      const { raw, diagnostics } = run(`${modern}:\n  - x: 1\n`);
      expect(raw![field]).toMatchObject({ kind: "items" });
      expect(bothWarning(diagnostics)).toHaveLength(0);
    });

    it("both keys present warns and the modern key wins", () => {
      const { raw, diagnostics } = run(`${legacy}:\n  - x: 1\n${modern}:\n  - x: 2\n  - x: 3\n`);
      const list = raw![field]!;
      expect(list.kind).toBe("items");
      if (list.kind === "items") expect(list.items).toHaveLength(2);
      const w = bothWarning(diagnostics);
      expect(w).toHaveLength(1);
      expect(w[0]!.message).toContain(legacy);
      expect(w[0]!.message).toContain(modern);
    });
  });

  it("a single mapping slot becomes one item", () => {
    const { raw } = run("triggers:\n  platform: state\n");
    const list = raw!.triggers!;
    expect(list.kind === "items" && list.items).toHaveLength(1);
  });

  it("a Stub slot value is reported as a stub list", () => {
    const { raw } = run("actions: !include a.yaml\n");
    expect(raw!.actions).toMatchObject({ kind: "stub", stub: { kind: "stub", tag: "!include" } });
  });

  it("a scalar slot value is reported as invalid", () => {
    expect(run("actions: 5\n").raw!.actions).toMatchObject({ kind: "invalid" });
  });

  it("absent fields stay undefined and scalar nodes are kept", () => {
    const { raw } = run("id: abc\nalias: A\nmode: restart\n");
    expect(raw!.triggers).toBeUndefined();
    expect(raw!.actions).toBeUndefined();
    expect(scalarOf(raw!.id)).toBe("abc");
    expect(scalarOf(raw!.alias)).toBe("A");
    expect(scalarOf(raw!.mode)).toBe("restart");
    expect(isMap(raw!.node)).toBe(true);
  });

  describe("trigger item: platform / trigger", () => {
    const typeOf = (yaml: string) => {
      const { raw, diagnostics } = run(yaml);
      const list = raw!.triggers!;
      if (list.kind !== "items") throw new Error("expected items");
      return { item: list.items[0]!, diagnostics };
    };

    it("legacy platform only", () => {
      const { item, diagnostics } = typeOf("triggers:\n  - platform: state\n");
      expect(item.typeKey).toBe("platform");
      expect(scalarOf(item.typeNode)).toBe("state");
      expect(bothWarning(diagnostics)).toHaveLength(0);
    });

    it("modern trigger only", () => {
      const { item, diagnostics } = typeOf("triggers:\n  - trigger: state\n");
      expect(item.typeKey).toBe("trigger");
      expect(scalarOf(item.typeNode)).toBe("state");
      expect(bothWarning(diagnostics)).toHaveLength(0);
    });

    it("both present warns and trigger wins", () => {
      const { item, diagnostics } = typeOf("triggers:\n  - platform: numeric_state\n    trigger: state\n");
      expect(item.typeKey).toBe("trigger");
      expect(scalarOf(item.typeNode)).toBe("state");
      expect(bothWarning(diagnostics)).toHaveLength(1);
    });
  });

  describe("action item: service / action", () => {
    const typeOf = (yaml: string) => {
      const { raw, diagnostics } = run(yaml);
      const list = raw!.actions!;
      if (list.kind !== "items") throw new Error("expected items");
      return { item: list.items[0]!, diagnostics };
    };

    it("legacy service only", () => {
      const { item, diagnostics } = typeOf("actions:\n  - service: light.turn_on\n");
      expect(item.typeKey).toBe("service");
      expect(scalarOf(item.typeNode)).toBe("light.turn_on");
      expect(bothWarning(diagnostics)).toHaveLength(0);
    });

    it("modern action only", () => {
      const { item, diagnostics } = typeOf("actions:\n  - action: light.turn_on\n");
      expect(item.typeKey).toBe("action");
      expect(scalarOf(item.typeNode)).toBe("light.turn_on");
      expect(bothWarning(diagnostics)).toHaveLength(0);
    });

    it("both present warns and action wins", () => {
      const { item, diagnostics } = typeOf(
        "actions:\n  - service: light.turn_off\n    action: light.turn_on\n",
      );
      expect(item.typeKey).toBe("action");
      expect(scalarOf(item.typeNode)).toBe("light.turn_on");
      expect(bothWarning(diagnostics)).toHaveLength(1);
    });

    it("item without a type key has no typeNode", () => {
      const { item } = typeOf("actions:\n  - delay: 5\n");
      expect(item.typeNode).toBeUndefined();
    });
  });

  it("conditions items do not get a type key resolved", () => {
    const { raw } = run("conditions:\n  - condition: state\n");
    const list = raw!.conditions!;
    expect(list.kind === "items" && list.items[0]!.typeKey).toBeFalsy();
  });
});
