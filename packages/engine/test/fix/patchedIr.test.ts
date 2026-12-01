/// <reference types="node" />
/**
 * Unit tests for the patched-IR check (task 2.8). Requirements 6.5, 16.6 (F-14).
 *
 * Fixed examples on the Hollow House automations: equal IRs, a changed automation, a new
 * error diagnostic, an error diagnostic already present in the original IR (range shifted),
 * a duplicate of an existing error, and the fallback naming when no automation contains the
 * diagnostic.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { comparePatchedIr } from "../../src/fix/patchedIr";
import { parseAutomations } from "../../src/parse";
import type { Diagnostic, IR } from "../../src/types";

const YAML_PATH = fileURLToPath(
  new URL("../../../../fixtures/samples/hollow-house/automations.yaml", import.meta.url),
);
const HOLLOW_YAML = fs.readFileSync(YAML_PATH, "utf8").replace(/\r\n/g, "\n");

/** Hollow House with a non-numeric `above` on `bright-light-off`, which the parser reports as an error. */
const BROKEN_YAML = HOLLOW_YAML.replace("above: 300", 'above: "abc"');

/** Prepending comment lines shifts every source range without changing anything else. */
const SHIFT = "# leading comment\n# another\n\n";

function errors(ir: IR): Diagnostic[] {
  return ir.diagnostics.filter((d) => d.severity === "error");
}

describe("comparePatchedIr: fixtures", () => {
  it("the Hollow House has no error diagnostic and the broken variant has exactly one", () => {
    expect(errors(parseAutomations(HOLLOW_YAML))).toEqual([]);
    const broken = errors(parseAutomations(BROKEN_YAML));
    expect(broken).toHaveLength(1);
    expect(broken[0]!.range).toBeDefined();
  });
});

describe("comparePatchedIr: agreement", () => {
  it("returns null when Patched_IR equals Expected_Edit_IR and adds no error", () => {
    const ir = parseAutomations(HOLLOW_YAML);
    expect(comparePatchedIr(ir, structuredClone(ir), parseAutomations(HOLLOW_YAML), "restart_mode")).toBeNull();
  });

  it("returns null when Patched_IR differs from Expected_Edit_IR only in source ranges", () => {
    const ir = parseAutomations(HOLLOW_YAML);
    const shifted = parseAutomations(SHIFT + HOLLOW_YAML);
    expect(shifted.automations[0]!.range).not.toEqual(ir.automations[0]!.range);
    expect(comparePatchedIr(ir, ir, shifted, "hysteresis")).toBeNull();
  });

  it("ignores a new warning diagnostic", () => {
    const ir = parseAutomations(HOLLOW_YAML);
    const patched = structuredClone(ir);
    patched.diagnostics.push({ severity: "warning", message: "a new warning" });
    expect(comparePatchedIr(ir, ir, patched, "restart_mode", "hallway-motion-light")).toBeNull();
  });
});

describe("comparePatchedIr: automation difference (check 1)", () => {
  it("names the automation whose Patched_IR differs from Expected_Edit_IR", () => {
    const original = parseAutomations(HOLLOW_YAML);
    const expected = structuredClone(original);
    expected.automations[3]!.mode = "restart"; // hallway-motion-light, the intended edit
    const patched = parseAutomations(HOLLOW_YAML); // the edit did not happen
    expect(comparePatchedIr(original, expected, patched, "restart_mode", "hallway-motion-light")).toEqual({
      code: "patch_mismatch",
      templateName: "restart_mode",
      automationId: "hallway-motion-light",
    });
  });

  it("names the first extra automation for a length-only difference", () => {
    const original = parseAutomations(HOLLOW_YAML);
    const patched = structuredClone(original);
    patched.automations.push({ ...structuredClone(original.automations[3]!), id: "extra-automation" });
    expect(comparePatchedIr(original, original, patched, "for_stabilisation")).toEqual({
      code: "patch_mismatch",
      templateName: "for_stabilisation",
      automationId: "extra-automation",
    });
  });

  it("reports the automation difference before a new error diagnostic", () => {
    const original = parseAutomations(HOLLOW_YAML);
    const expected = structuredClone(original);
    expected.automations[3]!.mode = "restart";
    const patched = parseAutomations(BROKEN_YAML); // bright-light-off differs and has a new error
    expect(comparePatchedIr(original, expected, patched, "restart_mode", "hallway-motion-light")).toEqual({
      code: "patch_mismatch",
      templateName: "restart_mode",
      automationId: "bright-light-off",
    });
  });
});

describe("comparePatchedIr: error diagnostics (check 2)", () => {
  it("returns patch_mismatch for a new error, naming the automation that contains it", () => {
    const original = parseAutomations(HOLLOW_YAML);
    const patched = parseAutomations(BROKEN_YAML);
    // Expected_Edit_IR agrees with the patched automations, so only the diagnostic check can fire.
    expect(comparePatchedIr(original, structuredClone(patched), patched, "hysteresis", "dark-motion-light")).toEqual({
      code: "patch_mismatch",
      templateName: "hysteresis",
      automationId: "bright-light-off",
    });
  });

  it("does not report an error already present in Original_IR when only its range shifted", () => {
    const original = parseAutomations(BROKEN_YAML);
    const patched = parseAutomations(SHIFT + BROKEN_YAML);
    const [before] = errors(original);
    const [after] = errors(patched);
    expect(after!.message).toBe(before!.message);
    expect(after!.path).toEqual(before!.path);
    expect(after!.range).not.toEqual(before!.range);
    expect(comparePatchedIr(original, original, patched, "hysteresis", "bright-light-off")).toBeNull();
  });

  it("counts a second copy of an existing error as new", () => {
    const original = parseAutomations(BROKEN_YAML);
    const patched = structuredClone(original);
    patched.diagnostics.push(structuredClone(errors(original)[0]!));
    expect(comparePatchedIr(original, patched, patched, "hysteresis", "dark-motion-light")).toEqual({
      code: "patch_mismatch",
      templateName: "hysteresis",
      automationId: "bright-light-off",
    });
  });

  it("names the target automation when the new error has no range", () => {
    const original = parseAutomations(HOLLOW_YAML);
    const patched = structuredClone(original);
    patched.diagnostics.push({ severity: "error", message: "error without a range" });
    expect(comparePatchedIr(original, original, patched, "restart_mode", "hallway-motion-light")).toEqual({
      code: "patch_mismatch",
      templateName: "restart_mode",
      automationId: "hallway-motion-light",
    });
  });

  it("names the target automation when the new error lies outside every automation", () => {
    const original = parseAutomations(HOLLOW_YAML);
    const patched = structuredClone(original);
    patched.diagnostics.push({
      severity: "error",
      message: "error past the end of the file",
      range: { start: { line: 9999, col: 1 }, end: { line: 9999, col: 5 } },
    });
    expect(comparePatchedIr(original, original, patched, "restart_mode", "hallway-motion-light")).toEqual({
      code: "patch_mismatch",
      templateName: "restart_mode",
      automationId: "hallway-motion-light",
    });
  });

  it("names the empty id when no automation contains the error and no target is given", () => {
    const original = parseAutomations(HOLLOW_YAML);
    const patched = structuredClone(original);
    patched.diagnostics.push({ severity: "error", message: "error without a range" });
    expect(comparePatchedIr(original, original, patched, "restart_mode")).toEqual({
      code: "patch_mismatch",
      templateName: "restart_mode",
      automationId: "",
    });
  });
});
