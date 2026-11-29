import { describe, expect, it } from "vitest";
import { parseAutomations } from "../src/parse/index";

describe("parseAutomations smoke", () => {
  it("returns an IR shape", () => {
    const ir = parseAutomations("");
    expect(ir).toHaveProperty("automations");
    expect(ir).toHaveProperty("coverage");
    expect(ir).toHaveProperty("diagnostics");
  });
});
