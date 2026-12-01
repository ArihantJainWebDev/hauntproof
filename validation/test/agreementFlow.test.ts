// Unit tests for the agreement flow `runAgreement` in src/agreement.ts (task 8.3).
// Requirements: 12.4, 15.9, 15.10, 15.11.
//
// Every test runs on a temporary repository root holding copies of
// `validation/scenarios/`, `packages/engine/package.json` and
// `fixtures/semantics/README.md`; nothing is written to the real repository.
// The synthetic Run_Records are written with `writeRunFile`. The HA side of an
// agreeing Run is derived from the real Hauntproof_Runner output (its
// `state`-channel Entity_Sequences turned into `state_changed` events), so no
// expected value is typed in.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAgreement } from "../src/agreement";
import type { EntitySequences } from "../src/comparator";
import { hpSequences } from "../src/normalise";
import type { RawCapture } from "../src/normalise";
import { runHauntproof } from "../src/runner";
import { HA_RUN_SCHEMA, writeRunFile } from "../src/runRecord.mjs";
import type { HaRunFile } from "../src/runRecord.mjs";
import { listP0, loadScenario } from "../src/scenario.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";
import { buildSimParams } from "../src/simParams";

const VALIDATION_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(VALIDATION_DIR, "..");
const SCENARIO = "s2-single";

const T0_ISO = "2025-01-01T00:00:00.000Z";
const T0_MS = Date.parse(T0_ISO);
const iso = (offsetMs: number): string => new Date(T0_MS + offsetMs).toISOString();

let root: string;
let validationDir: string;
let resultsDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hp-agreement-flow-"));
  validationDir = join(root, "validation");
  resultsDir = join(validationDir, "results");
  cpSync(join(VALIDATION_DIR, "scenarios"), join(validationDir, "scenarios"), { recursive: true });
  mkdirSync(join(root, "packages", "engine"), { recursive: true });
  cpSync(join(REPO_ROOT, "packages", "engine", "package.json"), join(root, "packages", "engine", "package.json"));
  mkdirSync(join(root, "fixtures", "semantics"), { recursive: true });
  cpSync(join(REPO_ROOT, "fixtures", "semantics", "README.md"), join(root, "fixtures", "semantics", "README.md"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function agreement() {
  return runAgreement({ validationDir, repoRoot: root });
}

function loadDef(id: string): ScenarioDefinition {
  const r = loadScenario(id, join(validationDir, "scenarios"));
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

/** The Hauntproof Entity_Sequences of a Scenario, from the real runner. */
function hauntproofSequences(def: ScenarioDefinition): EntitySequences {
  const params = buildSimParams(def);
  if (!params.ok) throw new Error(`buildSimParams failed: ${JSON.stringify(params.error)}`);
  const sim = runHauntproof(params.hp);
  if (!sim.ok) throw new Error(`runHauntproof failed: ${JSON.stringify(sim.error)}`);
  return hpSequences(sim.run, def, def.json.schedule.endMs);
}

/** A Raw_Capture whose `state_changed` events reproduce `seqs`, each event with its own context. */
function captureFrom(def: ScenarioDefinition, seqs: EntitySequences, run: number): { capture: RawCapture; contextIds: string[] } {
  const initial = new Map(def.json.helpers.map((h) => [h.entityId, h.initial] as const));
  const events: Array<{ entityId: string; offsetMs: number; oldState: string; newState: string }> = [];
  for (const [entityId, seq] of Object.entries(seqs)) {
    let previous = initial.get(entityId) ?? "unknown";
    for (const e of seq) {
      const next = String(e.value);
      events.push({ entityId, offsetMs: e.offsetMs, oldState: previous, newState: next });
      previous = next;
    }
  }
  events.sort((a, b) => a.offsetMs - b.offsetMs);
  const contextIds: string[] = [];
  const entries = events.map((e, i) => {
    const contextId = `ctx-${run}-${i}`;
    contextIds.push(contextId);
    return {
      event: {
        event_type: "state_changed",
        data: {
          entity_id: e.entityId,
          old_state: { entity_id: e.entityId, state: e.oldState },
          new_state: { entity_id: e.entityId, state: e.newState },
        },
        context: { id: contextId, parent_id: null },
      },
      haEventIso: iso(e.offsetMs),
      localReceiptIso: iso(e.offsetMs),
    };
  });
  return { capture: { subscribedAtIso: iso(-1000), t0HaIso: T0_ISO, entries }, contextIds };
}

function haRunFile(def: ScenarioDefinition, run: number, contextIds: string[]): HaRunFile {
  return {
    schema: HA_RUN_SCHEMA,
    scenarioId: def.json.id,
    run,
    scenarioSha256: def.scenarioSha256,
    status: "completed",
    statusReason: null,
    t0HaIso: T0_ISO,
    finishedAtIso: iso(60_000 + run),
    windowEndMs: def.json.schedule.endMs,
    driverCalls: def.json.schedule.stimuli.map((s, i) => ({
      scheduledAtMs: s.atMs,
      sentAtMs: s.atMs,
      localSendIso: iso(s.atMs),
      path: `/api/services/${s.action.replace(".", "/")}`,
      entityId: s.entityId,
      status: 200,
      ...(contextIds[i] === undefined ? {} : { contextId: contextIds[i] }),
    })),
    files: {
      rawCapture: "raw-capture.json",
      haTraces: "ha-traces",
      generated: "generated",
      scenario: "scenario",
    },
  };
}

function writeOk(dir: string, name: string, content: unknown): void {
  const w = writeRunFile(dir, name, content, {});
  if (!w.ok) throw new Error(`writeRunFile(${name}) failed: ${w.reason}`);
}

function runDir(id: string, run: number): string {
  return join(resultsDir, id, `run-${run}`);
}

/** Writes one completed synthetic Run whose HA side is `seqs`. */
function writeRun(def: ScenarioDefinition, run: number, seqs: EntitySequences): string {
  const dir = runDir(def.json.id, run);
  mkdirSync(dir, { recursive: true });
  const { capture, contextIds } = captureFrom(def, seqs, run);
  writeOk(dir, "raw-capture.json", capture);
  writeOk(dir, "ha.json", haRunFile(def, run, contextIds));
  return dir;
}

/** The Hauntproof sequences with the light's last change moved 7 s later (an HA `restart`-like result). */
function disagreeingSequences(def: ScenarioDefinition): EntitySequences {
  const seqs = structuredClone(hauntproofSequences(def));
  const light = def.json.helpers.find((h) => h.role === "light")?.entityId as string;
  const seq = seqs[light];
  if (seq === undefined || seq.length === 0) throw new Error("Hauntproof light sequence is empty");
  const last = seq[seq.length - 1];
  if (last !== undefined) last.offsetMs += 7000;
  return seqs;
}

const SIM_FILES = ["hauntproof-parameters.json", "hauntproof-trace.json", "comparison.json"];

function readText(path: string): string {
  return readFileSync(path, "utf8");
}

describe("runAgreement on a temporary validation/ copy", () => {
  it("empty results/: every Scenario is not_run, no failures, Report has not-run cells", () => {
    mkdirSync(resultsDir, { recursive: true });
    const r = agreement();
    const p0 = listP0(join(validationDir, "scenarios"));
    if (!p0.ok) throw new Error(p0.error);
    expect(r.failures).toEqual([]);
    expect(r.verdicts.map((v) => v.id)).toEqual(p0.ids);
    expect(r.verdicts.every((v) => v.verdict === "not_run")).toBe(true);
    const report = readText(join(validationDir, "REPORT.md"));
    expect(report).toContain("not run");
    const summary = JSON.parse(readText(join(validationDir, "summary.json")));
    expect(summary.scenariosRun).toBe(0);
    expect(summary.scenariosAgree).toBe(0);
  });

  it("an agreeing synthetic Run gets the three Sim_Side files and comparison agrees", () => {
    const def = loadDef(SCENARIO);
    const dir = writeRun(def, 1, hauntproofSequences(def));
    const r = agreement();
    expect(r.failures).toEqual([]);
    for (const name of SIM_FILES) expect(existsSync(join(dir, name)), name).toBe(true);
    const comparison = JSON.parse(readText(join(dir, "comparison.json")));
    expect(comparison.agree).toBe(true);
    expect(comparison.diff).toEqual([]);
    expect(comparison.scenarioSha256).toBe(def.scenarioSha256);
    const v = r.verdicts.find((x) => x.id === SCENARIO);
    expect(v?.completedRuns).toBe(1);
    expect(v?.verdict).toBe("not_run");
  });

  it("three agreeing Runs give Verdict agree; a second call is byte-identical", () => {
    const def = loadDef(SCENARIO);
    const seqs = hauntproofSequences(def);
    const dirs = [1, 2, 3].map((n) => writeRun(def, n, seqs));
    const files = [
      join(validationDir, "REPORT.md"),
      join(validationDir, "summary.json"),
      join(root, "fixtures", "semantics", "README.md"),
      ...dirs.flatMap((d) => SIM_FILES.map((n) => join(d, n))),
    ];

    const first = agreement();
    expect(first.failures).toEqual([]);
    expect(first.verdicts.find((v) => v.id === SCENARIO)?.verdict).toBe("agree");
    const before = files.map(readText);

    const second = agreement();
    expect(second.failures).toEqual([]);
    expect(second.verdicts.map((v) => v.verdict)).toEqual(first.verdicts.map((v) => v.verdict));
    expect(files.map(readText)).toEqual(before);
  });

  it("a malformed ha.json is a failure", () => {
    const def = loadDef("s3");
    const dir = runDir("s3", 1);
    mkdirSync(dir, { recursive: true });
    const bad: Record<string, unknown> = { ...haRunFile(def, 1, []) };
    delete bad.windowEndMs; // a completed Run must record its window end
    writeOk(dir, "ha.json", bad);
    const r = agreement();
    expect(r.failures).toEqual(["schema: results/s3/run-1/ha.json: windowEndMs"]);
    expect(r.verdicts.find((v) => v.id === "s3")?.verdict).toBe("not_run");
  });

  it("an unclassified disagree is a failure", () => {
    const def = loadDef(SCENARIO);
    const dir = writeRun(def, 1, disagreeingSequences(def));
    const r = agreement();
    const v = r.verdicts.find((x) => x.id === SCENARIO);
    expect(v?.verdict).toBe("disagree");
    expect(JSON.parse(readText(join(dir, "comparison.json"))).agree).toBe(false);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]).toMatch(/^classification: s2-single: Verdict disagree has no Disagreement_Class/);
  });

  it("a classified disagree is not a failure", () => {
    const def = loadDef(SCENARIO);
    writeRun(def, 1, disagreeingSequences(def));
    writeOk(join(resultsDir, SCENARIO), "classification.json", {
      class: "our_assumption",
      assumptionId: "R-15",
      evidence: "Synthetic Run: the light turns off 7 s later than the Hauntproof trace.",
    });
    const r = agreement();
    const v = r.verdicts.find((x) => x.id === SCENARIO);
    expect(v?.verdict).toBe("disagree");
    expect(v?.classification?.class).toBe("our_assumption");
    expect(r.failures).toEqual([]);
    const summary = JSON.parse(readText(join(validationDir, "summary.json")));
    const entry = summary.perScenario.find((e: { id: string }) => e.id === SCENARIO);
    expect(entry.disagreementClass).toBe("our_assumption");
  });
});
