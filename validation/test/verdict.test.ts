// Unit tests for Verdicts and the Summary in src/verdict.ts (task 7.6).
// Requirements: 12.9, 13.2, 13.3, 13.4, 13.5, 14.1, 15.8, 15.9, 15.12, 18.3.
//
// Every Run here is a synthetic `ha.json` written to a temp results directory
// through `writeRunFile`, loaded back with `loadRuns`, and given a comparison
// produced by the real Comparator on agreeing or differing Entity_Sequences.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compare, TOLERANCE_MS } from "../src/comparator";
import type { Comparison, EntitySequences } from "../src/comparator";
import { HA_RUN_SCHEMA, stableStringify, writeRunFile } from "../src/runRecord.mjs";
import type { HaRunFile } from "../src/runRecord.mjs";
import { listLaterScope, listP0, loadScenario } from "../src/scenario.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";
import {
  checkHaRunFile,
  deriveVerdicts,
  loadClassifications,
  loadRuns,
  RUNS_PER_SCENARIO,
  summarize,
} from "../src/verdict";
import type { LoadedRun } from "../src/verdict";

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempResults(): string {
  const dir = mkdtempSync(join(tmpdir(), "hp-verdict-"));
  tempDirs.push(dir);
  return dir;
}

function loadOk(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

function p0Ids(): string[] {
  const r = listP0();
  if (!r.ok) throw new Error(`listP0 failed: ${r.error}`);
  return r.ids;
}

const P0 = p0Ids();
const DEFS = P0.map(loadOk);
const DEF = Object.fromEntries(DEFS.map((d) => [d.json.id, d])) as Record<string, ScenarioDefinition>;

/** A valid `hauntproof.ha-run/1` file for `def` and run `n`. */
function haRun(def: ScenarioDefinition, n: number, overrides: Partial<HaRunFile> = {}): HaRunFile {
  return {
    schema: HA_RUN_SCHEMA,
    scenarioId: def.json.id,
    run: n,
    scenarioSha256: def.scenarioSha256,
    status: "completed",
    statusReason: null,
    windowEndMs: def.json.schedule.endMs,
    warnings: [],
    ...overrides,
  };
}

function writeHa(results: string, scenarioId: string, n: number, content: unknown): void {
  const w = writeRunFile(join(results, scenarioId, `run-${n}`), "ha.json", content);
  if (!w.ok) throw new Error(`writeRunFile failed: ${w.reason}`);
}

/** A real Comparator result: identical sequences agree, a differing value disagrees. */
function comparison(def: ScenarioDefinition, agree: boolean): Comparison {
  const entity = def.json.helpers[0]!.entityId;
  const ha: EntitySequences = { [entity]: [{ offsetMs: 0, value: "on" }] };
  const hp: EntitySequences = { [entity]: [{ offsetMs: 0, value: agree ? "on" : "off" }] };
  return compare(ha, hp, {
    toleranceMs: TOLERANCE_MS,
    comparedWindowMs: def.json.schedule.endMs,
    entities: [entity],
    isS1: false,
  });
}

/**
 * Attaches a comparison to every completed Run, as the Agreement_Test does.
 * `disagreeing` lists `<scenario>:<run>` keys whose comparison does not agree.
 */
function attach(runs: LoadedRun[], disagreeing: readonly string[] = []): LoadedRun[] {
  return runs.map((r) =>
    r.status === "completed"
      ? { ...r, comparison: comparison(DEF[r.scenarioId]!, !disagreeing.includes(`${r.scenarioId}:${r.run}`)) }
      : r,
  );
}

function verdictsFor(results: string, disagreeing: readonly string[] = []) {
  const { runs, schemaErrors } = loadRuns(results, DEFS);
  const { classifications } = loadClassifications(results, P0);
  const verdicts = deriveVerdicts(attach(runs, disagreeing), classifications, P0);
  return { runs, schemaErrors, verdicts, byId: Object.fromEntries(verdicts.map((v) => [v.id, v])) };
}

describe("synthetic comparisons", () => {
  it("agree and disagree as intended", () => {
    expect(comparison(DEF.s1!, true).agree).toBe(true);
    expect(comparison(DEF.s1!, false).agree).toBe(false);
  });
});

describe("Verdicts from synthetic run directories", () => {
  it("3 completed agreeing Runs give agree with a Complete_Run_Set", () => {
    const results = tempResults();
    for (let n = 1; n <= RUNS_PER_SCENARIO; n++) writeHa(results, "s1", n, haRun(DEF.s1!, n));
    const { byId, schemaErrors } = verdictsFor(results);
    expect(schemaErrors).toEqual([]);
    expect(byId.s1).toMatchObject({ verdict: "agree", completedRuns: 3, completeRunSet: true, disagreeingRuns: [], notCompleted: [] });
  });

  it("a single completed disagreeing Run gives disagree", () => {
    const results = tempResults();
    writeHa(results, "s3", 1, haRun(DEF.s3!, 1));
    const { byId } = verdictsFor(results, ["s3:1"]);
    expect(byId.s3).toMatchObject({ verdict: "disagree", completedRuns: 1, completeRunSet: false, disagreeingRuns: [1] });
  });

  it("2 completed and 1 failed Run give not_run and list the failed Run with its reason", () => {
    const results = tempResults();
    writeHa(results, "s2-single", 1, haRun(DEF["s2-single"]!, 1));
    writeHa(results, "s2-single", 2, haRun(DEF["s2-single"]!, 2, { status: "failed", statusReason: "ws_closed_early" }));
    writeHa(results, "s2-single", 3, haRun(DEF["s2-single"]!, 3));
    const { byId } = verdictsFor(results);
    expect(byId["s2-single"]).toMatchObject({ verdict: "not_run", completedRuns: 2, completeRunSet: false });
    expect(byId["s2-single"]!.notCompleted).toEqual([{ run: 2, status: "failed", reason: "ws_closed_early" }]);
  });

  it("a Scenario with no ha.json is not_run with no schema error, also when the results directory is absent", () => {
    const results = tempResults();
    const { byId, schemaErrors, runs } = verdictsFor(results);
    expect(runs).toEqual([]);
    expect(schemaErrors).toEqual([]);
    for (const id of P0) expect(byId[id]).toMatchObject({ verdict: "not_run", completedRuns: 0, runs: [] });
    const absent = verdictsFor(join(results, "does-not-exist"));
    expect(absent.schemaErrors).toEqual([]);
    expect(absent.verdicts.every((v) => v.verdict === "not_run")).toBe(true);
  });

  it("a changed scenarioSha256 makes the Run scenario_changed, not completed, and it gets no comparison", () => {
    const results = tempResults();
    writeHa(results, "s1", 1, haRun(DEF.s1!, 1));
    writeHa(results, "s1", 2, haRun(DEF.s1!, 2));
    writeHa(results, "s1", 3, haRun(DEF.s1!, 3, { scenarioSha256: "0".repeat(64) }));
    const { runs, byId, schemaErrors } = verdictsFor(results);
    expect(schemaErrors).toEqual([]);
    const stale = runs.find((r) => r.run === 3)!;
    expect(stale).toMatchObject({ status: "stale", reason: "scenario_changed" });
    const attached = attach(runs);
    expect(attached.find((r) => r.run === 3)!.comparison).toBeUndefined();
    expect(byId.s1).toMatchObject({ verdict: "not_run", completedRuns: 2, completeRunSet: false });
    expect(byId.s1!.notCompleted).toEqual([{ run: 3, status: "stale", reason: "scenario_changed" }]);
  });

  it("a malformed ha.json is a schema error and the Run is not completed", () => {
    const results = tempResults();
    writeHa(results, "s3", 1, haRun(DEF.s3!, 1));
    writeHa(results, "s3", 2, { ...haRun(DEF.s3!, 2), schema: "hauntproof.ha-run/0" });
    const notJson = join(results, "s3", "run-3");
    mkdirSync(notJson, { recursive: true });
    writeFileSync(join(notJson, "ha.json"), "{ not json\n");
    writeHa(results, "s3", 4, { ...haRun(DEF.s3!, 4), run: 9 });
    const { schemaErrors, byId } = verdictsFor(results);
    expect(schemaErrors.map((e) => [e.scenarioId, e.run])).toEqual([
      ["s3", 2],
      ["s3", 3],
      ["s3", 4],
    ]);
    expect(schemaErrors[0]!.error).toBe("wrong_schema:hauntproof.ha-run/0");
    expect(schemaErrors[2]!.error).toBe("run_mismatch");
    expect(byId.s3).toMatchObject({ verdict: "not_run", completedRuns: 1 });
    expect(byId.s3!.notCompleted.map((n) => n.status)).toEqual(["invalid", "invalid", "invalid"]);
    expect(checkHaRunFile({ ...haRun(DEF.s3!, 1), windowEndMs: undefined })).toEqual({ ok: false, error: "windowEndMs" });
  });

  it("a completed Run without a comparison is not counted (not_compared)", () => {
    const results = tempResults();
    for (let n = 1; n <= 3; n++) writeHa(results, "s1", n, haRun(DEF.s1!, n));
    const { runs } = loadRuns(results, DEFS);
    const [s1] = deriveVerdicts(runs, {}, ["s1"]);
    expect(s1).toMatchObject({ verdict: "not_run", completedRuns: 0 });
    expect(s1!.notCompleted.map((n) => n.status)).toEqual(["not_compared", "not_compared", "not_compared"]);
  });

  it("keeps reproduction Runs run-4..6 and counts them in the disagreement list", () => {
    const results = tempResults();
    for (let n = 1; n <= 6; n++) writeHa(results, "s2-restart", n, haRun(DEF["s2-restart"]!, n));
    writeFileSync(
      join(results, "s2-restart", "classification.json"),
      stableStringify({ class: "our_assumption", evidence: "HA restarts the delay", assumptionId: "R-15" }),
    );
    const { byId } = verdictsFor(results, ["s2-restart:2", "s2-restart:4", "s2-restart:6"]);
    const v = byId["s2-restart"]!;
    expect(v.runs.map((r) => r.run)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(v).toMatchObject({ verdict: "disagree", completedRuns: 6, completeRunSet: true, disagreeingRuns: [2, 4, 6] });
    const summary = summarize([v]);
    expect(summary.perScenario).toEqual([{ id: "s2-restart", verdict: "disagree", runs: 6, disagreementClass: "our_assumption" }]);
    expect(summary).toMatchObject({ scenariosRun: 1, scenariosAgree: 0, disagreeOrNotRun: ["s2-restart"] });
  });

  it("excludes later-scope Scenarios from Verdicts, N and M", () => {
    const later = listLaterScope();
    expect(later.ok).toBe(true);
    if (!later.ok) return;
    const results = tempResults();
    const laterId = later.ids[0]!;
    for (let n = 1; n <= 3; n++) {
      writeHa(results, "s1", n, haRun(DEF.s1!, n));
      writeHa(results, laterId, n, { ...haRun(DEF.s1!, n), scenarioId: laterId });
    }
    const { runs, verdicts } = verdictsFor(results);
    expect(runs.some((r) => r.scenarioId === laterId)).toBe(false);
    // A later-scope Run handed in directly is still ignored.
    const injected: LoadedRun = { ...runs[0]!, scenarioId: laterId, comparison: comparison(DEF.s1!, true) };
    const withLater = deriveVerdicts([...attach(runs), injected], {}, P0);
    expect(withLater.map((v) => v.id)).toEqual(P0);
    expect(verdicts.map((v) => v.id)).toEqual(P0);
    const summary = summarize(withLater);
    expect(summary).toMatchObject({ scenariosRun: 1, scenariosAgree: 1 });
    expect(summary.perScenario.map((e) => e.id)).not.toContain(laterId);
    expect(summary.disagreeOrNotRun).not.toContain(laterId);
  });
});

describe("Summary N and M", () => {
  it("S1 and S2-single complete and agreeing, S2-restart without ha.json, S3 with 2 Runs give N = 2, M = 2", () => {
    const results = tempResults();
    for (let n = 1; n <= 3; n++) {
      writeHa(results, "s1", n, haRun(DEF.s1!, n));
      writeHa(results, "s2-single", n, haRun(DEF["s2-single"]!, n));
    }
    writeHa(results, "s3", 1, haRun(DEF.s3!, 1));
    writeHa(results, "s3", 2, haRun(DEF.s3!, 2));
    const { verdicts, byId } = verdictsFor(results);
    expect(byId["s2-restart"]!.verdict).toBe("not_run");
    expect(byId.s3).toMatchObject({ verdict: "not_run", completedRuns: 2 });
    const summary = summarize(verdicts);
    expect(summary.scenariosRun).toBe(2);
    expect(summary.scenariosAgree).toBe(2);
    expect(summary.disagreeOrNotRun).toEqual(["s2-restart", "s3"]);
    expect(summary.perScenario).toEqual([
      { id: "s1", verdict: "agree", runs: 3 },
      { id: "s2-single", verdict: "agree", runs: 3 },
      { id: "s2-restart", verdict: "not_run", runs: 0 },
      { id: "s3", verdict: "not_run", runs: 2 },
    ]);
  });

  it("a Scenario with 1 completed disagreeing Run is disagree but not in N", () => {
    const results = tempResults();
    for (let n = 1; n <= 3; n++) writeHa(results, "s1", n, haRun(DEF.s1!, n));
    writeHa(results, "s3", 1, haRun(DEF.s3!, 1));
    const { verdicts, byId } = verdictsFor(results, ["s3:1"]);
    expect(byId.s3!.verdict).toBe("disagree");
    const summary = summarize(verdicts);
    expect(summary).toMatchObject({ scenariosRun: 1, scenariosAgree: 1 });
    expect(summary.disagreeOrNotRun).toContain("s3");
  });

  it("a Scenario with 3 Runs of which one is scenario_changed is not in N", () => {
    const results = tempResults();
    writeHa(results, "s2-single", 1, haRun(DEF["s2-single"]!, 1));
    writeHa(results, "s2-single", 2, haRun(DEF["s2-single"]!, 2, { scenarioSha256: "f".repeat(64) }));
    writeHa(results, "s2-single", 3, haRun(DEF["s2-single"]!, 3));
    const { verdicts, byId } = verdictsFor(results);
    expect(byId["s2-single"]).toMatchObject({ verdict: "not_run", completedRuns: 2, completeRunSet: false });
    const summary = summarize(verdicts);
    expect(summary).toMatchObject({ scenariosRun: 0, scenariosAgree: 0 });
    expect(summary.disagreeOrNotRun).toEqual(P0);
  });
});
