import { describe, expect, it } from "vitest";
import { dedupeAutomationIds, deriveAutomationId } from "../../src/parse/automationId";
import type { SourceRange } from "../../src/types";

const range = (line: number): SourceRange => ({ start: { line, col: 1 }, end: { line, col: 10 } });

describe("deriveAutomationId", () => {
  it("converts a numeric id with String()", () => {
    expect(deriveAutomationId(1700000000, 3)).toBe("1700000000");
    expect(deriveAutomationId(0, 2)).toBe("0");
  });

  it("uses a string id as is", () => {
    expect(deriveAutomationId("porch_light", 1)).toBe("porch_light");
  });

  it("derives automation-<n> from the 1-based position when id is missing", () => {
    expect(deriveAutomationId(undefined, 1)).toBe("automation-1");
    expect(deriveAutomationId(null, 4)).toBe("automation-4");
  });

  it("treats a Stub id as missing", () => {
    expect(deriveAutomationId({ kind: "stub", tag: "!secret" }, 2)).toBe("automation-2");
  });
});

describe("dedupeAutomationIds", () => {
  it("leaves unique ids untouched and returns no diagnostics", () => {
    const list = [{ id: "a" }, { id: "b" }];
    expect(dedupeAutomationIds(list)).toEqual([]);
    expect(list.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("keeps the first id and suffixes later duplicates with -2, -3 in list order", () => {
    const list = [
      { id: "x", range: range(1) },
      { id: "x", range: range(5) },
      { id: "x", range: range(9) },
    ];
    const diags = dedupeAutomationIds(list);
    expect(list.map((x) => x.id)).toEqual(["x", "x-2", "x-3"]);
    expect(diags).toHaveLength(2);
    expect(diags.every((d) => d.severity === "warning")).toBe(true);
    expect(diags[0]?.message).toContain("x-2");
    expect(diags[0]?.range).toEqual(range(5));
    expect(diags[1]?.message).toContain("x-3");
    expect(diags[1]?.range).toEqual(range(9));
  });

  it("does not collide with an id that already exists", () => {
    const list = [{ id: "x" }, { id: "x-2" }, { id: "x" }];
    dedupeAutomationIds(list);
    expect(list.map((x) => x.id)).toEqual(["x", "x-2", "x-3"]);
    expect(new Set(list.map((x) => x.id)).size).toBe(3);
  });

  it("omits range when the automation has none", () => {
    const list = [{ id: "a" }, { id: "a" }];
    const diags = dedupeAutomationIds(list);
    expect(diags).toHaveLength(1);
    expect(diags[0]).not.toHaveProperty("range");
  });

  it("keeps a written id and renames a derived id that equals it, even when the derived one comes first", () => {
    const list = [
      { id: deriveAutomationId(undefined, 1), derived: true },
      { id: "automation-1" },
    ];
    const diags = dedupeAutomationIds(list);
    expect(list.map((x) => x.id)).toEqual(["automation-1-2", "automation-1"]);
    expect(diags).toHaveLength(1);
  });

  it("takes the next suffix no other automation uses, including a written id later in the list", () => {
    const list = [{ id: "a" }, { id: "a" }, { id: "a-2" }];
    const diags = dedupeAutomationIds(list);
    expect(list.map((x) => x.id)).toEqual(["a", "a-3", "a-2"]);
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain("a-3");
  });

  it("never reuses a suffix across several renamed duplicates", () => {
    const list = [{ id: "a" }, { id: "a" }, { id: "a" }, { id: "a-3" }];
    dedupeAutomationIds(list);
    expect(list.map((x) => x.id)).toEqual(["a", "a-2", "a-4", "a-3"]);
  });
});
