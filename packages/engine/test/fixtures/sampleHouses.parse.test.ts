/**
 * Parse checks for every sample house (task 2.3).
 * Requirements 1.4, 2.2, 2.3, 2.4, 2.5, 2.8, 3.1, 13.2, 13.3, 13.8, 13.11.
 */
import { describe, expect, it } from "vitest";
import type { IR } from "../../src/index";
import { HOUSES, automationIdLines, loadHouse } from "./helpers/samples";

type Automation = IR["automations"][number];
type Range = NonNullable<Automation["range"]>;

const OPAQUE_DISTRACTOR_ID = "night-mode-sync";

function before(a: Range["start"], b: Range["start"]): boolean {
  return a.line < b.line || (a.line === b.line && a.col <= b.col);
}

function within(inner: Range, outer: Range): boolean {
  return before(outer.start, inner.start) && before(inner.end, outer.end);
}

/** The source range of the Opaque_Distractor's `template` trigger. */
function templateTriggerRange(ir: IR): Range {
  const distractor = ir.automations.find((a) => a.id === OPAQUE_DISTRACTOR_ID);
  if (distractor === undefined) throw new Error(`no automation with id ${OPAQUE_DISTRACTOR_ID}`);
  const opaque = distractor.triggers.filter((t) => t.kind === "opaque");
  expect(opaque).toHaveLength(1);
  const range = opaque[0].range ?? distractor.range;
  if (range === undefined) throw new Error("template trigger has no source range");
  return range;
}

/** The `- id:` blocks of the file, each as its own text. */
function automationBlocks(yaml: string): string[] {
  return yaml.split(/^(?=- id:)/m).filter((block) => block.startsWith("- id:"));
}

describe.each(HOUSES)("%s automations.yaml", (house) => {
  const { yaml, ir } = loadHouse(house);

  it("parses to 12 to 25 automations", () => {
    expect(ir.automations.length).toBeGreaterThanOrEqual(12);
    expect(ir.automations.length).toBeLessThanOrEqual(25);
  });

  it("has zero error diagnostics", () => {
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("has exactly one coverage item, for the Opaque_Distractor, and supported < total", () => {
    expect(ir.coverage.unsupported).toHaveLength(1);
    expect(ir.coverage.unsupported[0].automationId).toBe(OPAQUE_DISTRACTOR_ID);
    expect(ir.coverage.supported).toBeLessThan(ir.coverage.total);
  });

  it("emits warning and info diagnostics only for the night-mode-sync template trigger", () => {
    const triggerRange = templateTriggerRange(ir);
    const outside = ir.diagnostics
      .filter((d) => d.severity === "warning" || d.severity === "info")
      .filter((d) => d.range === undefined || !within(d.range, triggerRange));
    expect(outside).toEqual([]);
  });

  it("gives every automation a unique id, an alias and an explicit single or restart mode", () => {
    const ids = ir.automations.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(automationIdLines(yaml)).toEqual(ids);
    for (const automation of ir.automations) {
      expect(automation.alias, automation.id).toEqual(expect.stringMatching(/\S/));
      expect(["single", "restart"], automation.id).toContain(automation.mode);
      expect(automation.modeApproximated ?? false, automation.id).toBe(false);
    }
    const blocks = automationBlocks(yaml);
    expect(blocks).toHaveLength(ir.automations.length);
    for (const block of blocks) {
      expect(block, block.split("\n")[0]).toMatch(/^ {2}mode:\s*(single|restart)\s*$/m);
    }
  });
});

describe("hollow-house automation order", () => {
  const { yaml } = loadHouse("hollow-house");

  it("starts with dark-motion-light, then bright-light-off", () => {
    expect(yaml.split("\n")[0]).toBe("- id: dark-motion-light");
    expect(automationIdLines(yaml).slice(0, 2)).toEqual(["dark-motion-light", "bright-light-off"]);
  });
});
