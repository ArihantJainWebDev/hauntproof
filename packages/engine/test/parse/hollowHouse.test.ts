import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAutomations } from "../../src/index";

// Repository-root fixture, resolved from this test file's own location.
const HOLLOW_HOUSE_YAML_PATH = fileURLToPath(
  new URL("../../../../fixtures/samples/hollow-house/automations.yaml", import.meta.url),
);

const yaml = readFileSync(HOLLOW_HOUSE_YAML_PATH, "utf8").replace(/\r\n/g, "\n");
const ir = parseAutomations(yaml);

describe("Hollow House acceptance", () => {
  // Requirement 3.1 (MWP-1a): 12 to 25 Automation nodes.
  it("parses to between 12 and 25 automations", () => {
    expect(ir.automations.length).toBeGreaterThanOrEqual(12);
    expect(ir.automations.length).toBeLessThanOrEqual(25);
  });

  // Requirement 2.2: zero error-severity Diagnostics.
  it("parses with zero error-severity diagnostics", () => {
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
});
