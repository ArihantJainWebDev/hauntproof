// Unit tests for the Report text built by `renderReport` in src/reportWriter.ts (task 7.7).
// Requirements: 4.5, 6.13, 14.2, 14.8, 14.9, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.11, 16.2,
// 16.4, 16.7, 18.3.
//
// The Runs here are synthetic in-memory LoadedRuns. Their comparisons come from the real
// Comparator, the Hauntproof side from the real Hauntproof_Runner, and the Verdicts from
// `deriveVerdicts`. No expected result value is typed into the Report; the assertions check that
// the values in the input reach the text.
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compare, TOLERANCE_MS } from "../src/comparator";
import type { Comparison, EntitySequences } from "../src/comparator";
import { comparedWindowMs, hpFlips, hpSequences } from "../src/normalise";
import {
  A_ORD_STATEMENT,
  agreementSentence,
  GOLDEN_TRACE_NOTE,
  renderReport,
  runKey,
  SCOPE_STATEMENT,
  SENSOR_REPORTER_STATEMENT,
} from "../src/reportWriter";
import type { ReportInput, RunDetail } from "../src/reportWriter";
import { runHauntproof } from "../src/runner";
import type { HauntproofTrace } from "../src/runner";
import { HA_RUN_SCHEMA, knownLimitations } from "../src/runRecord.mjs";
import type { HaRunFile } from "../src/runRecord.mjs";
import { listLaterScope, listP0, loadScenario } from "../src/scenario.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";
import { buildSimParams } from "../src/simParams";
import { deriveVerdicts, summarize } from "../src/verdict";
import type { Classification, LoadedRun } from "../src/verdict";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function loadOk(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

function idsOrThrow(r: { ok: true; ids: string[] } | { ok: false; error: string }, what: string): string[] {
  if (!r.ok) throw new Error(`${what} failed: ${r.error}`);
  return r.ids;
}

const P0 = idsOrThrow(listP0(), "listP0");
const LATER = idsOrThrow(listLaterScope(), "listLaterScope");
const DEFS = P0.map(loadOk);
const DEF = Object.fromEntries(DEFS.map((d) => [d.json.id, d])) as Record<string, ScenarioDefinition>;

/** A fixed directory; `renderReport` is pure and only uses it to build relative links. */
const REPORT_DIR = resolve("report-writer-test-fixture");
const RESULTS_DIR = join(REPORT_DIR, "results");

const T0_ISO = "2025-01-01T00:00:00.000Z";
const T0_MS = Date.parse(T0_ISO);
const IMAGE_DIGEST = `sha256:${"ab".repeat(32)}`;
const HA_VERSION = "2025.1.0";

function iso(offsetMs: number): string {
  return new Date(T0_MS + offsetMs).toISOString();
}

function hauntproof(def: ScenarioDefinition): HauntproofTrace {
  const params = buildSimParams(def);
  if (!params.ok) throw new Error(`buildSimParams(${def.json.id}) failed: ${JSON.stringify(params.error)}`);
  const r = runHauntproof(params.hp);
  if (!r.ok) throw new Error(`runHauntproof(${def.json.id}) failed: ${JSON.stringify(r.error)}`);
  return r.run;
}

function haRun(def: ScenarioDefinition, n: number, overrides: Partial<HaRunFile> = {}): HaRunFile {
  return {
    schema: HA_RUN_SCHEMA,
    scenarioId: def.json.id,
    run: n,
    scenarioSha256: def.scenarioSha256,
    status: "completed",
    statusReason: null,
    imageDigest: IMAGE_DIGEST,
    haVersion: HA_VERSION,
    t0HaIso: T0_ISO,
    windowEndMs: def.json.schedule.endMs,
    warnings: [],
    files: {
      rawCapture: "raw-capture.json",
      haTraces: "ha-traces",
      generated: "generated",
      scenario: "scenario",
    },
    ...overrides,
  };
}

function loadedRun(def: ScenarioDefinition, n: number, file: HaRunFile, comparison?: Comparison): LoadedRun {
  const r: LoadedRun = {
    scenarioId: def.json.id,
    run: n,
    dir: join(RESULTS_DIR, def.json.id, `run-${n}`),
    status: file.status === "completed" ? "completed" : "failed",
    reason: file.status === "completed" ? null : (file.statusReason ?? "failed"),
    haRun: file,
  };
  if (comparison !== undefined) r.comparison = comparison;
  return r;
}

function entityOf(def: ScenarioDefinition, role: string): string {
  const h = def.json.helpers.find((x) => x.role === role);
  if (h === undefined) throw new Error(`${def.json.id} has no ${role} Helper`);
  return h.entityId;
}

function compareFor(def: ScenarioDefinition, ha: EntitySequences, hp: EntitySequences, flips?: { ha: number[]; hp: number[] }): Comparison {
  return compare(ha, hp, {
    toleranceMs: TOLERANCE_MS,
    comparedWindowMs: comparedWindowMs(def.json.schedule.endMs),
    entities: def.json.helpers.map((h) => h.entityId),
    isS1: def.json.usesLux,
    ...(flips === undefined ? {} : { flips }),
  });
}

/** Text of one Scenario section, from `### <id>` to the next `### ` or `## ` heading. */
function section(text: string, id: string): string {
  const start = text.indexOf(`\n### ${id}\n`);
  if (start < 0) throw new Error(`no section for ${id}`);
  const rest = text.slice(start + 1);
  const next = rest.slice(4).search(/\n#{2,3} /);
  return next < 0 ? rest : rest.slice(0, next + 4);
}

/** Text of one top-level `## ` section. */
function topSection(text: string, title: string): string {
  const start = text.indexOf(`\n## ${title}\n`);
  if (start < 0) throw new Error(`no top-level section ${title}`);
  const rest = text.slice(start + 1);
  const next = rest.slice(3).search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next + 3);
}

/** Forbidden claims of `docs/planning/02` §8 and `.kiro/steering/limitations.md` ("Never claim"). */
const FORBIDDEN_CLAIMS: readonly RegExp[] = [
  /proves your home is safe/i,
  /\bsafe\b/i,
  /\bguaranteed?\b/i,
  /AI-powered/i,
  /fully compatible/i,
  /first tool to/i,
];

function forbiddenIn(text: string): string[] {
  return FORBIDDEN_CLAIMS.filter((re) => re.test(text)).map(String);
}

const REGISTER: Readonly<Record<string, readonly string[]>> = {
  s1: ["R-01", "R-08", "R-12", "R-21", "R-28"],
  "s2-single": ["R-01", "R-03", "R-15", "R-16", "R-17", "R-21", "R-27", "R-28"],
  "s2-restart": ["R-01", "R-03", "R-15", "R-16", "R-17", "R-21", "R-27", "R-28"],
  s3: ["R-01", "R-04", "R-05", "R-27"],
};
const ALL_REGISTER_IDS = [...new Set(Object.values(REGISTER).flat())];
const NOT_VALIDATED_IDS = ["R-06", "R-07", "R-09", "R-11", "R-13", "R-20", "R-22", "R-34", "R-37"];

// ---------------------------------------------------------------------------
// No Runs
// ---------------------------------------------------------------------------

describe("renderReport with no Runs", () => {
  const verdicts = deriveVerdicts([], {}, P0);
  const input: ReportInput = { verdicts, defs: DEFS, laterScope: LATER, reportDir: REPORT_DIR };
  const text = renderReport(input);

  it("keeps every P0 Scenario with 'not run' result cells", () => {
    for (const id of P0) {
      const s = section(text, id);
      expect(s).toContain("Verdict: **not_run**");
      expect(s).toContain("| not run | not run | not run | not run | not run |");
      expect(s).toContain("- Image_Digest: not run");
      expect(s).toContain("- HA_Version: not run");
    }
  });

  it("has no agreement sentence", () => {
    expect(text).not.toContain("Agrees with real Home Assistant");
    expect(text).toContain("No agreement statement");
  });

  it("lists every later-scope Scenario as 'not run (later scope)'", () => {
    const later = topSection(text, "Later scope");
    for (const id of LATER) expect(later).toContain(`- ${id}: not run (later scope)`);
    for (const id of LATER) expect(topSection(text, "Summary")).not.toContain(`| ${id} |`);
  });

  it("uses no forbidden claim", () => {
    expect(forbiddenIn(text)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Synthetic Runs
// ---------------------------------------------------------------------------

/**
 * - s1: 3 completed Runs where the HA side equals the Hauntproof side (agree).
 * - s2-single: 1 completed Run whose HA light-off is 7000 ms later than Hauntproof (disagree, classified).
 * - s2-restart: no Run.
 * - s3: 2 completed agreeing Runs and 1 failed Run.
 */
function syntheticInput() {
  const runs: LoadedRun[] = [];
  const details: Record<string, RunDetail> = {};

  // s1: agreeing Runs.
  const s1 = DEF.s1!;
  const s1Hp = hauntproof(s1);
  const s1Seqs = hpSequences(s1Hp, s1, s1.json.schedule.endMs);
  const s1Flips = hpFlips(s1Hp, s1, s1.json.schedule.endMs);
  for (let n = 1; n <= 3; n++) {
    const cmp = compareFor(s1, s1Seqs, s1Seqs, { ha: s1Flips, hp: s1Flips });
    runs.push(loadedRun(s1, n, haRun(s1, n), cmp));
    details[runKey("s1", n)] = { sequences: { ha: s1Seqs, hp: s1Seqs }, hpTrace: s1Hp };
  }
  details[runKey("s1", 1)]!.artifacts = ["ha.json", "raw-capture.json.gz", "ha-traces/s1_a_light_on/1.json"];

  // s2-single: one disagreeing Run (light off later on the HA side).
  const s2 = DEF["s2-single"]!;
  const s2Hp = hauntproof(s2);
  const light = entityOf(s2, "light");
  const s2HpSeqs = hpSequences(s2Hp, s2, s2.json.schedule.endMs);
  const offIndex = (s2HpSeqs[light] ?? []).findIndex((e) => e.value === "off");
  if (offIndex < 0) throw new Error("s2-single Hauntproof output has no light off");
  const shiftMs = 7000;
  const s2HaSeqs: EntitySequences = {
    ...s2HpSeqs,
    [light]: (s2HpSeqs[light] ?? []).map((e, i) => (i === offIndex ? { ...e, offsetMs: e.offsetMs + shiftMs } : e)),
  };
  const s2Cmp = compareFor(s2, s2HaSeqs, s2HpSeqs);
  const haOffMs = s2HaSeqs[light]![offIndex]!.offsetMs;
  runs.push(loadedRun(s2, 1, haRun(s2, 1), s2Cmp));
  details[runKey("s2-single", 1)] = {
    sequences: { ha: s2HaSeqs, hp: s2HpSeqs },
    hpTrace: s2Hp,
    haTraces: [
      {
        automation: "s2_motion_light",
        file: "ha-traces/s2_motion_light/1.json",
        trace: {
          timestamp: { start: iso(0), finish: iso(haOffMs + 50) },
          trace: {
            "trigger/0": [{ path: "trigger/0", timestamp: iso(0) }],
            "action/2": [
              {
                path: "action/2",
                timestamp: iso(haOffMs),
                result: { params: { domain: "input_boolean", service: "turn_off" } },
              },
            ],
          },
        },
      },
    ],
  };
  const classification: Classification = {
    class: "our_assumption",
    evidence: "Synthetic evidence line for the test.",
    assumptionId: "R-15",
  };

  // s3: 2 completed agreeing Runs and 1 failed Run.
  const s3 = DEF.s3!;
  const s3Hp = hauntproof(s3);
  const s3Seqs = hpSequences(s3Hp, s3, s3.json.schedule.endMs);
  for (let n = 1; n <= 2; n++) {
    runs.push(loadedRun(s3, n, haRun(s3, n), compareFor(s3, s3Seqs, s3Seqs)));
    details[runKey("s3", n)] = { sequences: { ha: s3Seqs, hp: s3Seqs } };
  }
  runs.push(loadedRun(s3, 3, haRun(s3, 3, { status: "failed", statusReason: "ha_not_ready" })));

  const verdicts = deriveVerdicts(runs, { "s2-single": classification }, P0);
  const input: ReportInput = { verdicts, defs: DEFS, laterScope: LATER, reportDir: REPORT_DIR, details };
  return { input, verdicts, s2Cmp, s2Hp, light, classification };
}

describe("renderReport with synthetic Runs", () => {
  const fx = syntheticInput();
  const text = renderReport(fx.input);

  it("derives the intended Verdicts from the real Comparator", () => {
    const byId = Object.fromEntries(fx.verdicts.map((v) => [v.id, v.verdict]));
    expect(byId).toEqual({ s1: "agree", "s2-single": "disagree", "s2-restart": "not_run", s3: "not_run" });
    expect(fx.s2Cmp.agree).toBe(false);
    expect(fx.s2Cmp.diff.map((d) => d.kind)).toEqual(["timing"]);
  });

  it("states agreement with M and N from the Summary", () => {
    const summary = summarize(fx.verdicts);
    expect(summary.scenariosRun).toBeGreaterThanOrEqual(1);
    expect(summary.scenariosAgree).toBeGreaterThanOrEqual(1);
    expect(text).toContain(agreementSentence(summary));
    expect(agreementSentence(summary)).toBe(
      `Agrees with real Home Assistant on the ${summary.scenariosAgree} scenarios we tested (results in repo).`,
    );
    expect(text).toContain(`${summary.scenariosAgree} of ${summary.scenariosRun} P0 scenarios with 3 completed Runs agree`);
  });

  it("keeps every P0 Scenario, including disagree and not_run", () => {
    for (const id of P0) expect(section(text, id)).toContain(`Verdict: **${fx.verdicts.find((v) => v.id === id)!.verdict}**`);
    expect(section(text, "s2-restart")).toContain("| not run | not run | not run | not run | not run |");
  });

  it("lists the Semantics_Register rows of each Scenario, with R-08 indirectly and E-01/E-05 for S1", () => {
    for (const id of P0) {
      const s = section(text, id);
      for (const r of REGISTER[id]!) expect(s, `${id} ${r}`).toContain(`| ${r} |`);
      for (const r of ALL_REGISTER_IDS.filter((x) => !REGISTER[id]!.includes(x))) {
        expect(s, `${id} must not list ${r}`).not.toContain(`| ${r} |`);
      }
    }
    const s1 = section(text, "s1");
    expect(s1).toMatch(/\| R-08 \| [^\n]*\(indirectly\) \|/);
    expect(s1).toMatch(/\| E-01 \| [^\n]*environment-model decision/);
    expect(s1).toMatch(/\| E-05 \| [^\n]*environment-model decision/);
    for (const id of ["s2-single", "s2-restart", "s3"]) {
      expect(section(text, id)).not.toContain("| E-01 |");
      expect(section(text, id)).not.toContain("| E-05 |");
    }
  });

  it("lists R-06, R-07, R-09, R-11, R-13, R-20, R-22, R-34 and R-37 as not validated", () => {
    const nv = topSection(text, "Not validated against real HA by this spec");
    for (const r of NOT_VALIDATED_IDS) expect(nv).toContain(`| ${r} |`);
  });

  it("carries the scope, Sensor_Reporter and A-ORD statements", () => {
    const scope = topSection(text, "Scope");
    expect(scope).toContain(SCOPE_STATEMENT);
    expect(scope).toContain(SENSOR_REPORTER_STATEMENT);
    expect(scope).toContain(A_ORD_STATEMENT);
    expect(SCOPE_STATEMENT).toMatch(/does not validate real-world lux physics/);
    expect(SENSOR_REPORTER_STATEMENT).toMatch(/replaced by the Hauntproof environment model/);
    expect(A_ORD_STATEMENT).toMatch(/do not test A-ORD, A-ORD-2 or A-ORD-3/);
  });

  it("lists the known limitations per Scenario, with the Sensor_Reporter substitution for lux Scenarios", () => {
    for (const def of DEFS) {
      const s = section(text, def.json.id);
      for (const l of knownLimitations(def)) expect(s).toContain(`- ${l}`);
      if (def.json.usesLux) expect(s).toContain(`- ${SENSOR_REPORTER_STATEMENT}`);
      else expect(s).not.toContain(SENSOR_REPORTER_STATEMENT);
    }
    expect(knownLimitations(DEF.s1!).length).toBeGreaterThan(0);
  });

  it("shows the definition, the expected-from-HA-docs quotation, Image_Digest and HA_Version", () => {
    for (const def of DEFS) {
      const s = section(text, def.json.id);
      expect(s).toContain(def.scenarioSha256);
      for (const h of def.json.helpers) expect(s).toContain(h.entityId);
      const firstLine = def.json.expectedFromHaDocs.split("\n")[0]!;
      expect(s).toContain(`> ${firstLine}`);
    }
    for (const id of ["s1", "s2-single", "s3"]) {
      expect(section(text, id)).toContain(`- Image_Digest: \`${IMAGE_DIGEST}\``);
      expect(section(text, id)).toContain(`- HA_Version: \`${HA_VERSION}\``);
    }
  });

  it("shows the failed Run with its reason", () => {
    const s3 = section(text, "s3");
    expect(s3).toContain("| run-3 | failed (ha_not_ready) |");
    expect(s3).toContain("- run-3: failed (ha_not_ready)");
  });

  it("links every Run_Record artifact", () => {
    const s1 = section(text, "s1");
    expect(s1).toContain("[ha.json](results/s1/run-1/ha.json)");
    expect(s1).toContain("[raw-capture.json.gz](results/s1/run-1/raw-capture.json.gz)");
    expect(s1).toContain("[ha-traces/s1_a_light_on/1.json](results/s1/run-1/ha-traces/s1_a_light_on/1.json)");
    for (const f of ["ha.json", "raw-capture.json", "comparison.json", "hauntproof-trace.json", "hauntproof-parameters.json"]) {
      expect(s1).toContain(`[${f}](results/s1/run-2/${f})`);
    }
    const s3 = section(text, "s3");
    expect(s3).toContain("[ha.json](results/s3/run-3/ha.json)");
    expect(section(text, "s2-restart")).toMatch(/#### Run_Record artifacts\n\n- not run/);
  });

  it("adds the Helper-vs-golden-trace note to S2 and S3 only", () => {
    for (const id of ["s2-single", "s2-restart", "s3"]) expect(section(text, id)).toContain(GOLDEN_TRACE_NOTE);
    expect(section(text, "s1")).not.toContain(GOLDEN_TRACE_NOTE);
    expect(GOLDEN_TRACE_NOTE).toContain("`light.hall`");
    expect(GOLDEN_TRACE_NOTE).toContain("`binary_sensor.hall_motion`");
    expect(GOLDEN_TRACE_NOTE).toContain("`binary_sensor.front_door`");
  });

  it("shows the Disagreement_Class, its evidence and the HA_Trace and Hauntproof_Trace entries at the Diff position", () => {
    const s = section(text, "s2-single");
    expect(s).toContain("Disagreement_Class: `our_assumption`");
    expect(s).toContain("Assumption: `R-15`");
    expect(s).toContain(`> ${fx.classification.evidence}`);
    expect(s).toContain("[run-1](results/s2-single/run-1)");

    const d = fx.s2Cmp.diff[0]!;
    expect(s).toContain(
      `- \`${d.entityId}\` position ${d.position}, timing: HA "off" @ ${d.ha!.offsetMs} ms, Hauntproof "off" @ ${d.hp!.offsetMs} ms`,
    );
    const lo = Math.min(d.ha!.offsetMs, d.hp!.offsetMs) - TOLERANCE_MS;
    const hi = Math.max(d.ha!.offsetMs, d.hp!.offsetMs) + TOLERANCE_MS;
    expect(s).toContain(`HA_Trace entries from ${lo} ms to ${hi} ms after T0:`);
    expect(s).toContain(`    - ${d.ha!.offsetMs} ms: \`s2_motion_light\` \`action/2\``);
    expect(s).toContain("(results/s2-single/run-1/ha-traces/s2_motion_light/1.json)");
    expect(s).toContain(`    - ${d.ha!.offsetMs + 50} ms: \`s2_motion_light\` \`run finish\``);
    expect(s).not.toContain("    - 0 ms: `s2_motion_light`");

    expect(s).toContain(`Hauntproof_Trace steps from ${lo} ms to ${hi} ms:`);
    const hpStep = fx.s2Hp.trace.find((t) => t.effect?.entityId === fx.light && t.time === d.hp!.offsetMs);
    expect(hpStep, "Hauntproof light-off step").toBeDefined();
    expect(s).toContain(`    - step ${hpStep!.index}, ${hpStep!.time} ms:`);
  });

  it("uses no forbidden claim", () => {
    expect(forbiddenIn(text)).toEqual([]);
  });

  it("gives identical strings for two calls with the same input", () => {
    const again = renderReport(syntheticInput().input);
    expect(renderReport(fx.input)).toBe(text);
    expect(again).toBe(text);
  });
});

describe("renderReport agreement sentence gate", () => {
  it("omits the sentence when N >= 1 but M = 0", () => {
    const s1 = DEF.s1!;
    const entity = entityOf(s1, "light");
    const ha: EntitySequences = { [entity]: [{ offsetMs: 0, value: "on" }] };
    const hp: EntitySequences = { [entity]: [{ offsetMs: 0, value: "off" }] };
    const runs = [1, 2, 3].map((n) => loadedRun(s1, n, haRun(s1, n), compareFor(s1, ha, hp)));
    const verdicts = deriveVerdicts(runs, {}, P0);
    const summary = summarize(verdicts);
    expect(summary.scenariosRun).toBe(1);
    expect(summary.scenariosAgree).toBe(0);
    const text = renderReport({ verdicts, defs: DEFS, laterScope: LATER, reportDir: REPORT_DIR });
    expect(text).not.toContain("Agrees with real Home Assistant");
  });
});
