// Unit tests for the Run_Record helpers in src/runRecord.mjs (task 5.5).
// Requirements: 6.13, 12.4, 12.8, 12.10, 17.5.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GZIP_THRESHOLD_BYTES,
  HA_RUN_SCHEMA,
  knownLimitations,
  nextRunDir,
  readRunFile,
  stableStringify,
  writeRunFile,
} from "../src/runRecord.mjs";
import { loadScenario } from "../src/scenario.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "hp-runrecord-"));
  tempDirs.push(dir);
  return dir;
}

function loadOk(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

/** A JWT-shaped string built at runtime, so this file holds no token-like literal. */
function plantedToken(): string {
  const head = ["e", "y", "J"].join("") + "hbGciOiJIUzI1NiJ9";
  return [head, "c3ViIjoidGVzdCJ9", "c2lnbmF0dXJl"].join(".");
}

describe("stableStringify and deterministic writes", () => {
  it("writes byte-identical files for the same content in two temp dirs, whatever the insertion order", () => {
    const first = { schema: HA_RUN_SCHEMA, run: 1, nested: { zeta: [3, { b: 2, a: 1 }], alpha: "x" } };
    const second = { nested: { alpha: "x", zeta: [3, { a: 1, b: 2 }] }, run: 1, schema: HA_RUN_SCHEMA };
    const dirA = tempDir();
    const dirB = tempDir();
    const a = writeRunFile(dirA, "ha.json", first);
    const b = writeRunFile(dirB, "ha.json", second);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.gzipped).toBe(false);
    expect(readFileSync(a.path).equals(readFileSync(b.path))).toBe(true);
  });

  it("sorts keys at every level with 2-space indent, LF line endings and a final newline", () => {
    const text = stableStringify({ b: 1, a: { d: [{ y: 1, x: 2 }], c: null } });
    expect(text).toBe(
      ["{", '  "a": {', '    "c": null,', '    "d": [', "      {", '        "x": 2,', '        "y": 1', "      }", "    ]", "  },", '  "b": 1', "}", ""].join("\n"),
    );
    expect(text).not.toContain("\r");
  });
});

describe("gzip threshold", () => {
  it("stores content over 1 MB only as .gz and reads it back equal", () => {
    const dir = tempDir();
    const content = { entries: Array.from({ length: 20 }, (_, i) => ({ i, data: "x".repeat(60_000) })) };
    expect(Buffer.byteLength(stableStringify(content))).toBeGreaterThan(GZIP_THRESHOLD_BYTES);
    const w = writeRunFile(dir, "raw-capture.json", content);
    expect(w).toEqual({ ok: true, path: join(dir, "raw-capture.json.gz"), gzipped: true });
    expect(readdirSync(dir)).toEqual(["raw-capture.json.gz"]);
    const r = readRunFile(dir, "raw-capture.json");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.gzipped).toBe(true);
      expect(r.value).toEqual(content);
    }
  });

  it("stores smaller content as plain JSON", () => {
    const dir = tempDir();
    const content = { run: 2, status: "completed" };
    const w = writeRunFile(dir, "ha.json", content);
    expect(w).toEqual({ ok: true, path: join(dir, "ha.json"), gzipped: false });
    expect(readdirSync(dir)).toEqual(["ha.json"]);
    expect(readFileSync(join(dir, "ha.json"), "utf8")).toBe(stableStringify(content));
    const r = readRunFile(dir, "ha.json");
    expect(r.ok && r.value).toEqual(content);
  });
});

describe("Secret_Check on write", () => {
  it("writes nothing for a JWT-shaped token and returns secret_in:<name> without the token", () => {
    const dir = tempDir();
    const token = plantedToken();
    const w = writeRunFile(dir, "ha-traces/a/1.json", { note: `Bearer ${token}` });
    expect(w).toEqual({ ok: false, reason: "secret_in:ha-traces/a/1.json" });
    if (!w.ok) expect(w.reason).not.toContain(token);
    expect(existsSync(join(dir, "ha-traces"))).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("matches the configured token and deletes an earlier copy of the same file", () => {
    const dir = tempDir();
    const configured = ["plain", "secret", String(Date.now())].join("-");
    expect(writeRunFile(dir, "ha.json", { run: 1 }).ok).toBe(true);
    const w = writeRunFile(dir, "ha.json", `token=${configured}\n`, { token: configured });
    expect(w).toEqual({ ok: false, reason: "secret_in:ha.json" });
    if (!w.ok) expect(w.reason).not.toContain(configured);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("nextRunDir", () => {
  it("skips existing run directories and never reuses a gap", () => {
    const results = tempDir();
    const scenarioDir = join(results, "s1");
    mkdirSync(join(scenarioDir, "run-1"), { recursive: true });
    mkdirSync(join(scenarioDir, "run-3"));
    writeFileSync(join(scenarioDir, "run-3", "ha.json"), "keep\n");
    const r = nextRunDir(results, "s1");
    expect(r).toEqual({ ok: true, run: 4, dir: join(scenarioDir, "run-4") });
    expect(readFileSync(join(scenarioDir, "run-3", "ha.json"), "utf8")).toBe("keep\n");
    const again = nextRunDir(results, "s1");
    expect(again.ok && again.run).toBe(5);
  });

  it("starts at run-1 for a new Scenario", () => {
    const results = tempDir();
    expect(nextRunDir(results, "s3")).toEqual({ ok: true, run: 1, dir: join(results, "s3", "run-1") });
  });
});

describe("knownLimitations", () => {
  it("gives the lux Scenario the three known limitations", () => {
    const def = loadOk("s1");
    expect(def.json.usesLux).toBe(true);
    const lims = knownLimitations(def);
    expect(lims).toHaveLength(3);
    expect(lims[0]).toContain("E-06");
    expect(lims[1]).toContain(`"${def.json.params.ambientLevel}"`);
    expect(lims[2]).toContain(`${def.json.params.ambientLux} lx`);
  });

  it.each(["s2-single", "s2-restart", "s3"])("gives non-lux Scenario %s none", (id) => {
    const def = loadOk(id);
    expect(def.json.usesLux).toBe(false);
    expect(knownLimitations(def)).toEqual([]);
  });
});
