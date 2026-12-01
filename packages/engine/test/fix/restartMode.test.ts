/**
 * Unit tests for the `restart_mode` template (task 4.3). Requirements 3.1, 3.3, 3.4, 16.6.
 *
 * Fixed examples on small inline automation files:
 * - an applicability table over `single`, `restart`, `queued`, `parallel` and a missing
 *   `mode` key, each with and without a `delay` action (Req 3.1, F-08);
 * - for every applicable row, the YAML edit re-parses to the template's Expected_Edit_IR
 *   (F-14) and the text passes the banned-word guard (Req 13.7);
 * - the rationale cites ignored-run steps 1-based ("step 4" for trace[3]) and omits the
 *   citation when the trace has none (Req 3.3);
 * - the mode-already-restart reason (Req 3.4) and the no-match reason (Req 2.2);
 * - two involved single automations with a delay are both patched in one proposal, in
 *   involvedAutomationIds order, and a second application is Not_Applicable (Req 3.2, 2.3, 2.5).
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env/assumptions";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { comparePatchedIr } from "../../src/fix/patchedIr";
import { createTemplateCtx, isNotApplicable, isTemplateFailure } from "../../src/fix/templates/registry";
import type { TemplateDraft, TemplatePlan } from "../../src/fix/templates/registry";
import { restartMode, restartModeApplies } from "../../src/fix/templates/restartMode";
import type { RestartModeParams } from "../../src/fix/templates/restartMode";
import {
  RESTART_MODE_CAVEAT,
  automationRef,
  checkBannedWords,
  restartModeAlreadyRestartReason,
  restartModeNoMatchReason,
} from "../../src/fix/text";
import type { FixInput } from "../../src/fix/types";
import { editYaml } from "../../src/fix/yamlEdit";
import { parseAutomations } from "../../src/parse";
import type { Automation, CausalLink, Finding, IR, TraceStep } from "../../src/types";

type ModeRow = "single" | "restart" | "queued" | "parallel" | "absent";

interface AutomationSpec {
  id: string;
  alias: string;
  mode: ModeRow;
  delay: boolean;
}

function automationYaml(a: AutomationSpec): string {
  const lines = [`- id: ${a.id}`, `  alias: ${a.alias}`];
  if (a.mode !== "absent") lines.push(`  mode: ${a.mode}`);
  lines.push(
    "  triggers:",
    "    - trigger: state",
    `      entity_id: binary_sensor.${a.id}_motion`,
    '      to: "on"',
    "  actions:",
    "    - action: light.turn_on",
    "      target:",
    `        entity_id: light.${a.id}`,
  );
  if (a.delay) lines.push('    - delay: "00:01:00"');
  lines.push("    - action: light.turn_off", "      target:", `        entity_id: light.${a.id}`);
  return lines.join("\n");
}

function documentYaml(specs: AutomationSpec[]): string {
  return `${specs.map(automationYaml).join("\n")}\n`;
}

function step(index: number, cause?: Partial<CausalLink>): TraceStep {
  const s: TraceStep = { index, time: index * 1000, channel: "automation", event: { kind: "TimerFired", id: `t${index}` } };
  if (cause !== undefined) {
    s.cause = {
      automationId: "hall",
      triggerIndex: 0,
      triggerDescription: "state to on",
      conditions: [],
      runOutcome: "started",
      ...cause,
    };
  }
  return s;
}

function fixInput(yaml: string, involved: string[], trace: TraceStep[] = []): FixInput {
  const violation = { sentence: "test sentence", monitor: "oscillation" as const, stepIndex: 0, time: 0 };
  const finding: Finding = {
    id: "phantom:spec:0@light.hall",
    ghostClass: "phantom",
    title: "test finding",
    violation,
    involvedAutomationIds: involved,
    counterexample: { seed: 42, path: "0", commands: [], trace, violation, assumptions: { ...DEFAULT_ASSUMPTIONS } },
  };
  return {
    finding,
    findings: [finding],
    ir: parseAutomations(yaml),
    yaml,
    monitors: [],
    layout: { areas: [] },
    budget: { ...DEFAULT_BUDGET },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };
}

function plan(input: FixInput): TemplatePlan<RestartModeParams> {
  return restartMode.propose(createTemplateCtx(input));
}

function draftOf(p: TemplatePlan<RestartModeParams>): TemplateDraft<RestartModeParams> {
  if (isNotApplicable(p) || isTemplateFailure(p)) throw new Error(`expected a draft, got ${JSON.stringify(p)}`);
  return p;
}

function automationById(ir: IR, id: string): Automation {
  const a = ir.automations.find((x) => x.id === id);
  if (a === undefined) throw new Error(`automation ${id} missing`);
  return a;
}

const HALL = { id: "hall", alias: "Hall light" };

describe("restart_mode applicability table (Req 3.1, 3.4, F-08)", () => {
  const rows: Array<{ mode: ModeRow; delay: boolean; expected: "applicable" | "already_restart" | "no_match" }> = [
    { mode: "single", delay: true, expected: "applicable" },
    { mode: "single", delay: false, expected: "no_match" },
    { mode: "absent", delay: true, expected: "applicable" },
    { mode: "absent", delay: false, expected: "no_match" },
    { mode: "queued", delay: true, expected: "applicable" },
    { mode: "queued", delay: false, expected: "no_match" },
    { mode: "parallel", delay: true, expected: "applicable" },
    { mode: "parallel", delay: false, expected: "no_match" },
    { mode: "restart", delay: true, expected: "already_restart" },
    { mode: "restart", delay: false, expected: "no_match" },
  ];

  for (const row of rows) {
    const label = `mode ${row.mode}, ${row.delay ? "with" : "without"} delay -> ${row.expected}`;
    it(label, () => {
      const yaml = documentYaml([{ ...HALL, mode: row.mode, delay: row.delay }]);
      const input = fixInput(yaml, [HALL.id]);
      const automation = automationById(input.ir, HALL.id);
      expect(restartModeApplies(automation)).toBe(row.expected === "applicable");

      const p = plan(input);
      expect(isTemplateFailure(p)).toBe(false);

      if (row.expected === "already_restart") {
        expect(p).toEqual({
          templateName: "restart_mode",
          applicable: false,
          reason: restartModeAlreadyRestartReason(automationRef(automation)),
        });
        return;
      }
      if (row.expected === "no_match") {
        expect(p).toEqual({ templateName: "restart_mode", applicable: false, reason: restartModeNoMatchReason() });
        return;
      }

      const draft = draftOf(p);
      expect(restartMode.name).toBe("restart_mode");
      expect(restartMode.frozenId).toBe("restart_mode");
      expect(draft.target).toEqual({ automationId: HALL.id, triggerIndexes: [] });
      expect(draft.edits).toEqual([draft.target]);
      expect(draft.params.automations).toHaveLength(1);
      expect(draft.params.automations[0]?.automationId).toBe(HALL.id);
      expect(draft.params.automations[0]?.modeKeyPresent).toBe(row.mode !== "absent");
      expect(draft.params.automations[0]?.delaysMs).toEqual([60_000]);

      // YAML edit re-parses to the Expected_Edit_IR (F-14).
      const edited = editYaml(yaml, (e) => restartMode.editYaml(e, draft));
      if (!edited.ok) throw new Error(edited.error.message);
      expect(edited.value).toBeNull();
      const patchedIr = parseAutomations(edited.text);
      const expectedIr = restartMode.editIr(input.ir, draft);
      expect(comparePatchedIr(input.ir, expectedIr, patchedIr, "restart_mode", HALL.id)).toBeNull();
      const patched = automationById(patchedIr, HALL.id);
      expect(patched.mode).toBe("restart");
      expect(patched.modeApproximated).toBeUndefined();
      expect(edited.text).toContain(`  alias: ${HALL.alias}\n  mode: restart\n`);

      // Rationale and assumes: verbatim id, alias and key; caveat; no banned words.
      expect(draft.rationale).toContain(HALL.id);
      expect(draft.rationale).toContain(HALL.alias);
      expect(draft.rationale).toContain(
        row.mode === "absent" ? "Adding mode: restart" : `Changing mode from ${row.mode} to restart`,
      );
      expect(draft.assumes.some((s) => s.includes(RESTART_MODE_CAVEAT))).toBe(true);
      const values = [HALL.id, HALL.alias];
      expect(checkBannedWords(draft.rationale, values)).toBeNull();
      for (const s of draft.assumes) expect(checkBannedWords(s, values)).toBeNull();
    });
  }

  it("applies to the single automation when another involved automation already restarts", () => {
    const yaml = documentYaml([
      { id: "porch", alias: "Porch light", mode: "restart", delay: true },
      { ...HALL, mode: "single", delay: true },
    ]);
    const draft = draftOf(plan(fixInput(yaml, ["porch", HALL.id])));
    expect(draft.target.automationId).toBe(HALL.id);
    expect(draft.edits).toEqual([{ automationId: HALL.id, triggerIndexes: [] }]);
  });

  it("patches every involved single automation with a delay, in involvedAutomationIds order, and a second application is Not_Applicable", () => {
    const PORCH = { id: "porch", alias: "Porch light" };
    const yaml = documentYaml([
      { ...HALL, mode: "single", delay: true },
      { ...PORCH, mode: "absent", delay: true },
    ]);
    const input = fixInput(yaml, [PORCH.id, HALL.id]);
    const draft = draftOf(plan(input));
    expect(draft.edits).toEqual([
      { automationId: PORCH.id, triggerIndexes: [] },
      { automationId: HALL.id, triggerIndexes: [] },
    ]);
    expect(draft.target).toEqual(draft.edits[0]);
    expect(draft.params.automations.map((a) => [a.automationId, a.modeKeyPresent])).toEqual([
      [PORCH.id, false],
      [HALL.id, true],
    ]);

    // Text names both automations and both changes; the caveat is kept.
    expect(draft.rationale).toContain(`${PORCH.id} ("${PORCH.alias}")`);
    expect(draft.rationale).toContain(`${HALL.id} ("${HALL.alias}")`);
    expect(draft.rationale).toContain("Adding mode: restart");
    expect(draft.rationale).toContain("Changing mode from single to restart");
    expect(draft.assumes.filter((s) => s.includes(RESTART_MODE_CAVEAT))).toHaveLength(2);
    const values = [HALL.id, HALL.alias, PORCH.id, PORCH.alias];
    expect(checkBannedWords(draft.rationale, values)).toBeNull();
    for (const s of draft.assumes) expect(checkBannedWords(s, values)).toBeNull();

    const edited = editYaml(yaml, (e) => restartMode.editYaml(e, draft));
    if (!edited.ok) throw new Error(edited.error.message);
    expect(edited.value).toBeNull();
    const patchedIr = parseAutomations(edited.text);
    expect(comparePatchedIr(input.ir, restartMode.editIr(input.ir, draft), patchedIr, "restart_mode", PORCH.id)).toBeNull();
    expect(automationById(patchedIr, HALL.id).mode).toBe("restart");
    expect(automationById(patchedIr, PORCH.id).mode).toBe("restart");

    // Requirement 2.5: nothing is left to change.
    const again = plan({ ...input, yaml: edited.text, ir: patchedIr });
    expect(again).toEqual({
      templateName: "restart_mode",
      applicable: false,
      reason: restartModeAlreadyRestartReason(automationRef(automationById(patchedIr, PORCH.id))),
    });
  });

  it("cites the ignored-run steps of each patched automation", () => {
    const PORCH = { id: "porch", alias: "Porch light" };
    const yaml = documentYaml([
      { ...HALL, mode: "single", delay: true },
      { ...PORCH, mode: "single", delay: true },
    ]);
    const trace = [
      step(0),
      step(1, { runOutcome: "ignored_already_running" }),
      step(2, { automationId: PORCH.id, runOutcome: "ignored_already_running" }),
    ];
    const draft = draftOf(plan(fixInput(yaml, [HALL.id, PORCH.id], trace)));
    expect(draft.params.automations.map((a) => a.ignoredSteps)).toEqual([[1], [2]]);
    expect(draft.rationale).toContain(`step 2 shows a trigger of ${HALL.id} ("${HALL.alias}") ignored`);
    expect(draft.rationale).toContain(`step 3 shows a trigger of ${PORCH.id} ("${PORCH.alias}") ignored`);
  });

  it("only involved automations are candidates (Req 2.4)", () => {
    const yaml = documentYaml([
      { id: "porch", alias: "Porch light", mode: "single", delay: true },
      { ...HALL, mode: "single", delay: false },
    ]);
    expect(plan(fixInput(yaml, [HALL.id]))).toEqual({
      templateName: "restart_mode",
      applicable: false,
      reason: restartModeNoMatchReason(),
    });
  });
});

describe("restart_mode rationale cites ignored runs (Req 3.3)", () => {
  const yaml = documentYaml([{ ...HALL, mode: "single", delay: true }]);

  it("cites the ignored-run step 1-based", () => {
    const trace = [step(0), step(1, {}), step(2), step(3, { runOutcome: "ignored_already_running" })];
    const draft = draftOf(plan(fixInput(yaml, [HALL.id], trace)));
    expect(draft.params.automations[0]?.ignoredSteps).toEqual([3]);
    expect(draft.rationale).toContain("In the counterexample, step 4 shows a trigger of");
    expect(draft.rationale).toContain("ignored: already running.");
    expect(draft.rationale).not.toMatch(/\bstep 3\b/);
  });

  it("cites several ignored-run steps and skips other automations' ignored runs", () => {
    const trace = [
      step(0),
      step(1, { automationId: "other", runOutcome: "ignored_already_running" }),
      step(2),
      step(3, { runOutcome: "ignored_already_running" }),
      step(4),
      step(5),
      step(6, { runOutcome: "ignored_already_running" }),
    ];
    const draft = draftOf(plan(fixInput(yaml, [HALL.id], trace)));
    expect(draft.params.automations[0]?.ignoredSteps).toEqual([3, 6]);
    expect(draft.rationale).toContain("step 4 and step 7 show a trigger of");
    expect(draft.rationale).not.toMatch(/\bstep 2\b/);
  });

  it("omits the citation when the trace has no ignored run of the target", () => {
    const trace = [step(0), step(1, {}), step(2, { runOutcome: "restarted" })];
    const draft = draftOf(plan(fixInput(yaml, [HALL.id], trace)));
    expect(draft.params.automations[0]?.ignoredSteps).toEqual([]);
    expect(draft.rationale).not.toContain("In the counterexample");
    expect(draft.rationale).not.toMatch(/\bstep \d+\b/);
  });
});

describe("restart_mode Not_Applicable reasons (Req 3.4, 2.2)", () => {
  it("the mode-already-restart reason names the automation and the setting", () => {
    const yaml = documentYaml([{ ...HALL, mode: "restart", delay: true }]);
    const p = plan(fixInput(yaml, [HALL.id]));
    if (!isNotApplicable(p)) throw new Error("expected Not_Applicable");
    expect(p.reason).toContain(`${HALL.id} ("${HALL.alias}")`);
    expect(p.reason).toContain("already uses mode: restart");
    expect(checkBannedWords(p.reason, [HALL.id, HALL.alias])).toBeNull();
  });

  it("the no-match reason names the rule", () => {
    const yaml = documentYaml([{ ...HALL, mode: "single", delay: false }]);
    const p = plan(fixInput(yaml, [HALL.id]));
    if (!isNotApplicable(p)) throw new Error("expected Not_Applicable");
    expect(p.reason).toContain("restart_mode needs an involved automation in mode: single");
    expect(p.reason).toContain("at least one delay action");
    expect(p.reason).toContain("no involved automation matches");
    expect(checkBannedWords(p.reason)).toBeNull();
  });
});
