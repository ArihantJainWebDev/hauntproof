// Unit tests for the four P0 Scenario_Definitions (task 2.6).
// Requirements: 3.4, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.2, 6.15.
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAutomations } from "@hauntproof/engine";
import type { Condition } from "@hauntproof/engine";
import { afterEach, describe, expect, it } from "vitest";
import { listP0, loadScenario, SCENARIOS_DIR } from "../src/scenario.mjs";
import type { ScenarioDefinition, ScenarioJson } from "../src/scenario.mjs";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const P0_IDS = ["s1", "s2-single", "s2-restart", "s3"];

function loadOk(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

const defs = P0_IDS.map(loadOk);

// Temp dirs holding modified copies of a Scenario_Definition.
const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Copy `<id>.json` and `<id>.yaml` into a fresh temp dir and return the dir. */
function copyScenario(id: string): string {
  const dir = mkdtempSync(join(tmpdir(), "hp-scenario-"));
  tempDirs.push(dir);
  for (const ext of ["json", "yaml"]) copyFileSync(join(SCENARIOS_DIR, `${id}.${ext}`), join(dir, `${id}.${ext}`));
  return dir;
}

/** Write a JSON variant of `id` (built from the real file) into a temp dir and load it. */
function loadVariant(id: string, mutate: (json: ScenarioJson) => void) {
  const dir = copyScenario(id);
  const json = JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8")) as ScenarioJson;
  mutate(json);
  writeFileSync(join(dir, `${id}.json`), JSON.stringify(json, null, 2));
  return loadScenario(id, dir);
}

/** Replace the byte at `index` of a file with a different byte. */
function flipByte(file: string, index: number, replacement: number): void {
  const bytes = readFileSync(file);
  expect(bytes[index]).not.toBe(replacement);
  bytes[index] = replacement;
  writeFileSync(file, bytes);
}

function hasOpaqueCondition(c: Condition): boolean {
  if (c.kind === "opaque") return true;
  if (c.kind === "and" || c.kind === "or" || c.kind === "not") return c.conditions.some(hasOpaqueCondition);
  return false;
}

describe("loadScenario", () => {
  it("lists exactly the four P0 ids in scenarios/index.json", () => {
    const r = listP0();
    expect(r).toEqual({ ok: true, ids: P0_IDS });
  });

  it("succeeds for exactly the four P0 ids", () => {
    for (const id of P0_IDS) expect(loadScenario(id).ok, id).toBe(true);
    const definitionFiles = readdirSync(SCENARIOS_DIR)
      .filter((f) => f.endsWith(".json") && f !== "index.json")
      .map((f) => f.slice(0, -".json".length))
      .sort();
    expect(definitionFiles).toEqual([...P0_IDS].sort());
    expect(loadScenario("s4").ok).toBe(false);
    expect(loadScenario("../s1").ok).toBe(false);
  });

  it("changes scenarioSha256 when one byte of the JSON file changes", () => {
    const original = loadOk("s1").scenarioSha256;
    const dir = copyScenario("s1");
    const file = join(dir, "s1.json");
    // Swap the first space for a tab: still valid JSON, one byte different.
    flipByte(file, readFileSync(file).indexOf(0x20), 0x09);
    const r = loadScenario("s1", dir);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.def.scenarioSha256).not.toBe(original);
  });

  it("changes scenarioSha256 when one byte of the YAML file changes", () => {
    const original = loadOk("s1").scenarioSha256;
    const dir = copyScenario("s1");
    const file = join(dir, "s1.yaml");
    // Change the first character inside the first alias string.
    const at = readFileSync(file).indexOf('alias: "') + 'alias: "'.length;
    flipByte(file, at, "X".charCodeAt(0));
    const r = loadScenario("s1", dir);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.def.scenarioSha256).not.toBe(original);
  });

  it("returns an error value for a stimulus on an undeclared Helper", () => {
    const r = loadVariant("s2-single", (j) => {
      j.schedule.stimuli[1]!.entityId = "input_boolean.not_declared";
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("input_boolean.not_declared");
  });

  it("returns an error value for non-increasing atMs", () => {
    const r = loadVariant("s2-single", (j) => {
      j.schedule.stimuli[2]!.atMs = j.schedule.stimuli[1]!.atMs;
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("atMs");
  });

  it("returns an error value for endMs 30001", () => {
    const r = loadVariant("s1", (j) => {
      j.schedule.endMs = 30001;
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("endMs");
  });
});

describe.each(defs.map((def) => [def.json.id, def] as const))("Scenario %s", (_id, def) => {
  const ir = parseAutomations(def.automationsYaml);

  it("parses with zero error diagnostics", () => {
    expect(ir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(ir.automations.length).toBeGreaterThan(0);
  });

  it("has no Opaque trigger, condition or action and full coverage", () => {
    for (const a of ir.automations) {
      expect(a.triggers.filter((t) => t.kind === "opaque"), a.id).toEqual([]);
      expect(a.conditions.filter(hasOpaqueCondition), a.id).toEqual([]);
      expect(a.actions.filter((x) => x.kind === "opaque"), a.id).toEqual([]);
    }
    expect(ir.coverage.unsupported).toEqual([]);
    expect(ir.coverage.supported).toBe(ir.coverage.total);
  });

  it("has unique automation ids", () => {
    const ids = ir.automations.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("ends its Stimulus_Schedule at or before 30000 ms", () => {
    expect(def.json.schedule.endMs).toBeLessThanOrEqual(30000);
  });

  it('labels expectedFromHaDocs "expected from HA docs"', () => {
    expect(def.json.expectedFromHaDocs).toContain("expected from HA docs");
  });
});

describe("Observation_Window ends", () => {
  const byId = new Map(defs.map((d) => [d.json.id, d.json.schedule.endMs]));
  it("S1 ends at 30000 ms", () => expect(byId.get("s1")).toBe(30000));
  it("S2 ends at or after 19000 ms", () => {
    expect(byId.get("s2-single")).toBeGreaterThanOrEqual(19000);
    expect(byId.get("s2-restart")).toBeGreaterThanOrEqual(19000);
  });
  it("S3 ends at or after 11000 ms", () => expect(byId.get("s3")).toBeGreaterThanOrEqual(11000));
});

// ---------------------------------------------------------------------------
// Single-source check (Requirements 6.2, 6.15): no entity ID, Physical_Parameter
// value, stimulus time or endMs of a Scenario appears as a literal in code under
// validation/src/ or validation/scripts/. Comments are stripped first, so
// documentation may name an entity; string and template contents are kept.
// The number 0 (stimulus at T0, deadband 0) is skipped: it is the identity value
// of every offset and counter and cannot be attributed to a Scenario.
// ---------------------------------------------------------------------------

/** Remove // and /* *\/ comments, keeping string and template literal contents. */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < src.length) {
    const c = src[i]!;
    const next = src[i + 1];
    if (quote !== null) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      i += 1;
      continue;
    }
    if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function walkCode(rel: string): string[] {
  const start = join(PKG_ROOT, rel);
  if (!existsSync(start)) return [];
  const out: string[] = [];
  const visit = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (/\.(mjs|mts|ts)$/.test(name)) out.push(full);
    }
  };
  visit(start);
  return out.sort();
}

function scenarioLiterals(): { entityIds: Set<string>; numbers: Set<number> } {
  const entityIds = new Set<string>();
  const numbers = new Set<number>();
  for (const { json } of defs) {
    for (const h of json.helpers) {
      entityIds.add(h.entityId);
      if (h.domain === "input_number") numbers.add(Number(h.initial));
    }
    for (const v of Object.values(json.params)) if (typeof v === "number") numbers.add(v);
    for (const s of json.schedule.stimuli) {
      entityIds.add(s.entityId);
      numbers.add(s.atMs);
    }
    numbers.add(json.schedule.endMs);
  }
  numbers.delete(0);
  return { entityIds, numbers };
}

describe("single-source check", () => {
  it("no Scenario entity ID, Physical_Parameter value, stimulus time or endMs is a literal in src/ or scripts/", () => {
    const { entityIds, numbers } = scenarioLiterals();
    const problems: string[] = [];
    for (const file of [...walkCode("src"), ...walkCode("scripts")]) {
      const rel = file.slice(PKG_ROOT.length + 1).replace(/\\/g, "/");
      const lines = stripComments(readFileSync(file, "utf8")).split("\n");
      lines.forEach((line, i) => {
        for (const id of entityIds) {
          if (line.includes(id)) problems.push(`${rel}:${i + 1}: entity ID ${id}`);
        }
        // Numeric literals not part of an identifier, member access or longer number.
        for (const m of line.matchAll(/(?<![\w.$])(\d[\d_]*(?:\.\d+)?)(?![\w.$])/g)) {
          const n = Number(m[1]!.replace(/_/g, ""));
          if (numbers.has(n)) problems.push(`${rel}:${i + 1}: number ${m[1]}`);
        }
      });
    }
    expect(problems).toEqual([]);
  });
});
