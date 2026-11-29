import { describe, expect, it, vi } from "vitest";
import { parseAutomations } from "../../src/parse";
import { INTERNAL_ERROR_PREFIX } from "../../src/parse/diagnostics";

vi.mock("../../src/parse/shape", () => ({
  detectShape: () => {
    throw new Error("boom");
  },
}));

describe("internal errors (Req 6.2)", () => {
  it("returns an IR with an 'internal parser error' diagnostic when an internal module throws", () => {
    const ir = parseAutomations("- triggers: []\n  actions: []\n");
    expect(ir.automations).toEqual([]);
    expect(ir.coverage).toBeDefined();
    const internal = ir.diagnostics.filter((d) => d.severity === "error" && d.message.startsWith("internal parser error"));
    expect(internal).toHaveLength(1);
    expect(internal[0]!.message).toContain("boom");
    expect(INTERNAL_ERROR_PREFIX).toBe("internal parser error");
  });
});
