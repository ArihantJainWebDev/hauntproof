import { describe, expect, it } from "vitest";
import type { Diagnostic } from "../../src/types";
import { validateAutomation, validateEntityId, validateNumber } from "../../src/parse/schema";
import { detectShape } from "../../src/parse/shape";
import { loadYaml } from "../../src/parse/yamlDocument";

describe("validateAutomation (Req 10.1, 10.4)", () => {
  it("accepts a well-formed automation", () => {
    const diagnostics: Diagnostic[] = [];
    const r = validateAutomation({ triggers: [], actions: [{ a: 1 }] }, diagnostics, [0]);
    expect(r).toBeDefined();
    expect(diagnostics).toEqual([]);
  });

  it("a failing automation is excluded with an error carrying the Zod path, valid siblings still pass", () => {
    const loaded = loadYaml("- alias: bad\n  triggers: 5\n- alias: good\n  triggers: []\n");
    const { items } = detectShape(loaded.value);
    const diagnostics: Diagnostic[] = [];
    const results = items.map((it, i) =>
      validateAutomation(it, diagnostics, [i], { doc: loaded.doc, lineCounter: loaded.lineCounter }),
    );
    expect(results[0]).toBeUndefined();
    expect(results[1]).toBeDefined();
    expect(diagnostics).toHaveLength(1);
    const d = diagnostics[0]!;
    expect(d.severity).toBe("error");
    expect(d.path).toEqual([0, "triggers"]);
    expect(d.range).toBeDefined();
    expect(d.range!.start.line).toBe(2);
  });

  it("reports path without a range when no range source is given", () => {
    const diagnostics: Diagnostic[] = [];
    expect(validateAutomation({ actions: "x" }, diagnostics, [3])).toBeUndefined();
    expect(diagnostics[0]!.path).toEqual([3, "actions"]);
    expect(diagnostics[0]!.range).toBeUndefined();
  });

  it("rejects a non-object automation", () => {
    const diagnostics: Diagnostic[] = [];
    expect(validateAutomation("nope", diagnostics, [1])).toBeUndefined();
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.severity).toBe("error");
    expect(diagnostics[0]!.path).toEqual([1]);
  });
});

describe("validateEntityId (Req 10.4, 13.4)", () => {
  const p = ["triggers", 0, "entity_id"];

  it("accepts a string and a list of strings", () => {
    expect(validateEntityId("light.a", "condition", p, undefined)).toEqual({ kind: "ok", entityIds: ["light.a"] });
    expect(validateEntityId(["light.a", "light.b"], "condition", p, undefined)).toEqual({
      kind: "ok",
      entityIds: ["light.a", "light.b"],
    });
  });

  it("splits a comma-separated string (HA cv.entity_ids) and trims", () => {
    expect(validateEntityId("light.a, light.b", "condition", p, undefined)).toEqual({
      kind: "ok",
      entityIds: ["light.a", "light.b"],
    });
  });

  it("empty list in a condition is Opaque 'invalid entity_id: empty list' with an error", () => {
    const r = validateEntityId([], "condition", p, undefined);
    expect(r.kind).toBe("opaque");
    if (r.kind !== "opaque") return;
    expect(r.opaque.reason).toBe("invalid entity_id: empty list");
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]!.severity).toBe("error");
    expect(r.diagnostics[0]!.path).toEqual(p);
  });

  it("empty list in an action is Opaque 'no entity target' without an error", () => {
    const r = validateEntityId([], "action", p, undefined);
    expect(r.kind).toBe("opaque");
    if (r.kind !== "opaque") return;
    expect(r.opaque.reason).toBe("no entity target");
    expect(r.diagnostics).toEqual([]);
  });

  it.each(["all", "ALL"])("entity_id %s in an action is Opaque 'entity_id: all, not expanded', no Diagnostic", (v) => {
    const r = validateEntityId(v, "action", p, undefined);
    expect(r.kind).toBe("opaque");
    if (r.kind !== "opaque") return;
    expect(r.opaque.reason).toBe("entity_id: all, not expanded");
    expect(r.diagnostics).toEqual([]);
  });

  it("entity_id none in an action is Opaque 'no entity target', no Diagnostic", () => {
    const r = validateEntityId("None", "action", p, undefined);
    expect(r.kind).toBe("opaque");
    if (r.kind !== "opaque") return;
    expect(r.opaque.reason).toBe("no entity target");
    expect(r.diagnostics).toEqual([]);
  });

  it.each(["trigger", "condition"] as const)("entity_id all/none in a %s is Opaque with an error", (c) => {
    const all = validateEntityId("all", c, p, undefined);
    const none = validateEntityId("NONE", c, p, undefined);
    if (all.kind !== "opaque" || none.kind !== "opaque") throw new Error("expected opaque");
    expect(all.opaque.reason).toBe("entity_id: all, not expanded");
    expect(none.opaque.reason).toBe("no entity target");
    for (const r of [all, none]) {
      expect(r.diagnostics).toHaveLength(1);
      expect(r.diagnostics[0]!.severity).toBe("error");
      expect(r.diagnostics[0]!.path).toEqual(p);
    }
  });

  it("' all' (with whitespace) is an ordinary entity string, not the keyword", () => {
    expect(validateEntityId(" all", "condition", p, undefined)).toEqual({ kind: "ok", entityIds: ["all"] });
  });

  it("non-string element is Opaque with the offending index in the Diagnostic path", () => {
    const r = validateEntityId(["light.a", 5, "light.b"], "condition", p, undefined);
    expect(r.kind).toBe("opaque");
    if (r.kind !== "opaque") return;
    expect(r.opaque.reason).toBe("invalid entity_id: non-string element");
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]!.severity).toBe("error");
    expect(r.diagnostics[0]!.path).toEqual([...p, 1]);
  });

  it("reports one Diagnostic per non-string element", () => {
    const r = validateEntityId([1, "light.a", null], "action", p, undefined);
    if (r.kind !== "opaque") throw new Error("expected opaque");
    expect(r.diagnostics.map((d) => d.path)).toEqual([[...p, 0], [...p, 2]]);
  });

  it("non-string, non-list value is Opaque non-string element", () => {
    const r = validateEntityId(42, "condition", p, undefined);
    expect(r.kind).toBe("opaque");
    if (r.kind === "opaque") expect(r.opaque.reason).toBe("invalid entity_id: non-string element");
  });

  it("attaches the construct range to the Opaque node", () => {
    const range = { start: { line: 1, col: 1 }, end: { line: 1, col: 5 } };
    const r = validateEntityId([], "condition", p, range);
    if (r.kind !== "opaque") throw new Error("expected opaque");
    expect(r.opaque.range).toEqual(range);
  });

  it("a Stub value is returned as a stub", () => {
    const stub = { kind: "stub" as const, tag: "!secret" };
    expect(validateEntityId(stub, "condition", p, undefined)).toEqual({ kind: "stub", stub });
  });
});

describe("validateNumber (Req 10.6)", () => {
  it("accepts numbers", () => {
    expect(validateNumber(21.5, ["above"])).toEqual({ kind: "ok", value: 21.5 });
    expect(validateNumber(0, ["below"])).toEqual({ kind: "ok", value: 0 });
  });

  it.each([["a string", "20"], ["a boolean", true], ["null", null], ["a list", [1]], ["NaN", Number.NaN]])(
    "%s gives an error Diagnostic with path",
    (_n, v) => {
      const path = ["conditions", 0, "above"];
      const r = validateNumber(v, path);
      expect(r.kind).toBe("error");
      if (r.kind !== "error") return;
      expect(r.diagnostic.severity).toBe("error");
      expect(r.diagnostic.path).toEqual(path);
      expect(r.diagnostic.message).toContain("above");
    },
  );

  it("below non-number reports below", () => {
    const r = validateNumber("x", ["triggers", 0, "below"]);
    if (r.kind !== "error") throw new Error("expected error");
    expect(r.diagnostic.message).toContain("below");
  });

  it("a Stub is returned as a stub", () => {
    const stub = { kind: "stub" as const, tag: "!input" };
    expect(validateNumber(stub, ["above"])).toEqual({ kind: "stub", stub });
  });
});
