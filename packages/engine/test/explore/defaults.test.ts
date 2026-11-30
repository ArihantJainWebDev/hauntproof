/// <reference types="node" />
/**
 * Defaults and budget validation (task 1.7). Requirements 1.2, 1.4; X-01, X-15.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ADVANCE_DELTAS,
  COMMAND_WEIGHTS,
  DEFAULT_BUDGET,
  ENGINE_VERSION,
  EXPLORER_INTERNAL_ERROR_PREFIX,
} from "../../src/explore/defaults";
import { resolveBudget } from "../../src/explore/validate";

const PACKAGE_JSON = fileURLToPath(new URL("../../package.json", import.meta.url));

describe("explorer defaults (03 §3.4)", () => {
  it("has the default budget, frozen", () => {
    expect(DEFAULT_BUDGET).toEqual({ numRuns: 300, maxCommands: 20, timeoutMs: 8_000, seed: 42 });
    expect(Object.isFrozen(DEFAULT_BUDGET)).toBe(true);
  });

  it("generates only the 03 §3.4 Advance deltas, shortest first (X-01)", () => {
    expect(ADVANCE_DELTAS).toEqual([1_000, 5_000, 30_000, 120_000, 600_000, "to_next_timer"]);
    expect(Object.isFrozen(ADVANCE_DELTAS)).toBe(true);
  });

  it("has the X-01 command weights", () => {
    expect(COMMAND_WEIGHTS).toEqual({
      Advance: 4,
      Motion: 3,
      SetAmbient: 2,
      Door: 2,
      ManualToggle: 1,
      Presence: 1,
      FireOpaque: 1,
    });
  });

  it("ENGINE_VERSION equals the engine package.json version (X-15)", () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, "utf8")) as { version: string };
    expect(ENGINE_VERSION).toBe(pkg.version);
  });

  it("has an explorer-specific internal error prefix (D-9)", () => {
    expect(EXPLORER_INTERNAL_ERROR_PREFIX).toBe("internal explorer error");
  });
});

describe("resolveBudget (Req 1.2, 1.4)", () => {
  it("gives the defaults for no input and for an empty object", () => {
    expect(resolveBudget(undefined)).toEqual({ ok: true, budget: { ...DEFAULT_BUDGET } });
    expect(resolveBudget({})).toEqual({ ok: true, budget: { ...DEFAULT_BUDGET } });
  });

  it("keeps given fields and fills the rest", () => {
    expect(resolveBudget({ numRuns: 7, seed: -3 })).toEqual({
      ok: true,
      budget: { numRuns: 7, maxCommands: 20, timeoutMs: 8_000, seed: -3 },
    });
  });

  it("treats an explicit undefined field as missing", () => {
    expect(resolveBudget({ seed: undefined, numRuns: 5 })).toEqual({
      ok: true,
      budget: { numRuns: 5, maxCommands: 20, timeoutMs: 8_000, seed: 42 },
    });
  });

  it.each<[string, Record<string, unknown>, string, unknown]>([
    ["numRuns 0", { numRuns: 0 }, "numRuns", 0],
    ["numRuns -1", { numRuns: -1 }, "numRuns", -1],
    ["numRuns 1.5", { numRuns: 1.5 }, "numRuns", 1.5],
    ["numRuns NaN", { numRuns: Number.NaN }, "numRuns", Number.NaN],
    ["numRuns 2^53", { numRuns: 2 ** 53 }, "numRuns", 2 ** 53],
    ["maxCommands 0", { maxCommands: 0 }, "maxCommands", 0],
    ["timeoutMs -1", { timeoutMs: -1 }, "timeoutMs", -1],
    ["timeoutMs Infinity", { timeoutMs: Number.POSITIVE_INFINITY }, "timeoutMs", Number.POSITIVE_INFINITY],
    ["timeoutMs NaN", { timeoutMs: Number.NaN }, "timeoutMs", Number.NaN],
    ["seed 1.5", { seed: 1.5 }, "seed", 1.5],
    ["seed 2^31", { seed: 2 ** 31 }, "seed", 2 ** 31],
    ["seed -2^31 - 1", { seed: -(2 ** 31) - 1 }, "seed", -(2 ** 31) - 1],
    ["seed NaN", { seed: Number.NaN }, "seed", Number.NaN],
  ])("rejects %s with the field and value", (_name, partial, field, value) => {
    expect(resolveBudget(partial)).toEqual({ ok: false, error: { code: "invalid_budget", field, value } });
  });

  it("accepts the boundary values", () => {
    expect(resolveBudget({ timeoutMs: 0 }).ok).toBe(true);
    expect(resolveBudget({ seed: -(2 ** 31) }).ok).toBe(true);
    expect(resolveBudget({ seed: 2 ** 31 - 1 }).ok).toBe(true);
    expect(resolveBudget({ numRuns: 1, maxCommands: 1 }).ok).toBe(true);
  });

  it("reports the first invalid field in the order numRuns, maxCommands, timeoutMs, seed", () => {
    const all = { numRuns: 0, maxCommands: 0, timeoutMs: -1, seed: 0.5 };
    expect(resolveBudget(all)).toMatchObject({ error: { field: "numRuns" } });
    expect(resolveBudget({ ...all, numRuns: 1 })).toMatchObject({ error: { field: "maxCommands" } });
    expect(resolveBudget({ ...all, numRuns: 1, maxCommands: 1 })).toMatchObject({ error: { field: "timeoutMs" } });
    expect(resolveBudget({ ...all, numRuns: 1, maxCommands: 1, timeoutMs: 0 })).toMatchObject({ error: { field: "seed" } });
  });
});
