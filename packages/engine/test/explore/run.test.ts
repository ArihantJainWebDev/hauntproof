/**
 * Run execution (task 4.4). Requirements 3.1 to 3.5, 4.2, 4.3, 4.4; X-10; D-1, D-4, D-10.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { EnvCmd, type RunModel } from "../../src/explore/commands";
import { createRunContext, executeRun, finishRun, type RunEnv, type StopRule } from "../../src/explore/run";
import type { EnvCommand } from "../../src/types";
import {
  AREA,
  EMPTY_IR,
  LIGHT,
  luxLoopIr,
  luxLoopLayout,
  monitorsFor,
  pingPongIr,
  pingPongLayout,
  slowedLuxLoopIr,
} from "./helpers/houses";

const SEED = 42;

const newRule = (known: string[] = [], entitiesWithFinding: string[] = []): StopRule => ({
  kind: "new",
  known: new Set(known),
  entitiesWithFinding: new Set(entitiesWithFinding),
});

const LUX_COMMANDS: EnvCommand[] = [
  { kind: "SetAmbient", area: AREA, level: "dark" },
  { kind: "Motion", area: AREA, on: true },
  { kind: "Advance", deltaMs: 30_000 },
  { kind: "Advance", deltaMs: 30_000 },
];

const SLOW_COMMANDS: EnvCommand[] = [
  { kind: "SetAmbient", area: AREA, level: "dark" },
  { kind: "Motion", area: AREA, on: true },
  { kind: "Advance", deltaMs: 600_000 },
];

function luxEnv(monitorsText = ""): RunEnv {
  const ir = luxLoopIr();
  const layout = luxLoopLayout();
  return { ir, layout, monitors: monitorsFor(monitorsText, ir, layout), assumptions: DEFAULT_ASSUMPTIONS };
}

function slowEnv(monitorsText = ""): RunEnv {
  const ir = slowedLuxLoopIr();
  const layout = luxLoopLayout();
  return { ir, layout, monitors: monitorsFor(monitorsText, ir, layout), assumptions: DEFAULT_ASSUMPTIONS };
}

describe("executeRun on the lux loop (Req 3.2, 3.3)", () => {
  it("stops at the first command that produces a new violation and records the commands up to it", () => {
    const ctx = executeRun(luxEnv(), SEED, newRule(), LUX_COMMANDS);
    expect(ctx.outcome).toMatchObject({ kind: "violation", source: "runner", keyString: `oscillation@${LIGHT}` });
    expect(ctx.applied).toEqual(LUX_COMMANDS.slice(0, 3));
  });

  it("does not stop with a target rule for another key", () => {
    const ctx = executeRun(luxEnv(), SEED, { kind: "target", key: "spec:9@light.other" }, LUX_COMMANDS);
    expect(ctx.outcome).toEqual({ kind: "open" });
    expect(ctx.applied).toEqual(LUX_COMMANDS);
    expect(ctx.rejectedKeys.has(`oscillation@${LIGHT}`)).toBe(true);
  });

  it("stops at the target key with a target rule", () => {
    const ctx = executeRun(luxEnv(), SEED, { kind: "target", key: `oscillation@${LIGHT}` }, LUX_COMMANDS);
    expect(ctx.outcome).toMatchObject({ kind: "violation", keyString: `oscillation@${LIGHT}` });
    expect(ctx.applied).toHaveLength(3);
  });

  it("records a known key as rejected and ends open", () => {
    const ctx = executeRun(luxEnv(), SEED, newRule([`oscillation@${LIGHT}`]), LUX_COMMANDS);
    expect(ctx.rejectedKeys.has(`oscillation@${LIGHT}`)).toBe(true);
    // The loop check also fires, but the oscillation monitor reported the same entity
    // in this Run, so the deferred loop candidate is not selected (Req 4.4, D-10).
    expect(ctx.rejectedKeys.has(`loop@${LIGHT}`)).toBe(true);
    expect(ctx.outcome).toEqual({ kind: "open" });
    expect(ctx.applied).toEqual(LUX_COMMANDS);
  });

  it("puts the violation's step inside the recorded trace (Req 5.3)", () => {
    const ctx = executeRun(luxEnv(), SEED, newRule(), LUX_COMMANDS);
    if (ctx.outcome.kind !== "violation") throw new Error("expected a violation");
    const step = ctx.trace()[ctx.outcome.violation.stepIndex];
    expect(step).toBeDefined();
    expect(step!.time).toBe(ctx.outcome.violation.time);
  });
});

describe("Loop_Check eligibility (Req 4.4, D-10)", () => {
  it("prefers a FLIP rule that fires later in the same Run over the loop check", () => {
    // Flips every 2 s from t = 2 s: the loop check fires at the 5th flip, the FLIP rule
    // (more than 6 in 1 minute) at the 7th. The loop candidate is deferred, so the FLIP
    // rule becomes the target.
    const env = luxEnv("THE HOUSE SHALL NOT light.living FLIP MORE THAN 6 TIMES IN 1 minute");
    const ctx = executeRun(env, SEED, newRule(), LUX_COMMANDS);
    expect(ctx.outcome).toMatchObject({ kind: "violation", source: "runner", keyString: `spec:0@${LIGHT}` });
  });

  it("selects the loop check at the end of the Run when no other monitor reported the entity", () => {
    const ctx = executeRun(slowEnv("THE HOUSE SHALL NOT light.living FLIP MORE THAN 10 TIMES IN 1 minute"), SEED, newRule(), SLOW_COMMANDS);
    expect(ctx.outcome).toMatchObject({ kind: "violation", source: "loop", keyString: `loop@${LIGHT}` });
  });

  it("rejects the loop check for an entity that already has a finding", () => {
    const ctx = executeRun(slowEnv(), SEED, newRule([], [LIGHT]), SLOW_COMMANDS);
    expect(ctx.outcome).toEqual({ kind: "open" });
    expect(ctx.rejectedKeys.has(`loop@${LIGHT}`)).toBe(true);
  });

  it("stops at the loop check's command with a target rule", () => {
    const ctx = executeRun(slowEnv(), SEED, { kind: "target", key: `loop@${LIGHT}` }, SLOW_COMMANDS);
    expect(ctx.outcome).toMatchObject({ kind: "violation", source: "loop" });
    expect(ctx.applied).toEqual(SLOW_COMMANDS);
  });
});

describe("runaways and run limits (Req 3.4, 3.5, X-10)", () => {
  const ppEnv = (cascadeBound = DEFAULT_ASSUMPTIONS.cascadeBound): RunEnv => ({
    ir: pingPongIr(),
    layout: pingPongLayout(),
    monitors: [],
    assumptions: { ...DEFAULT_ASSUMPTIONS, cascadeBound },
  });
  const toggle: EnvCommand[] = [{ kind: "ManualToggle", light: "light.p" }, { kind: "Advance", deltaMs: 1_000 }];

  it("gives a runaway violation keyed by both automations", () => {
    // The oscillation monitor sees the same-instant flips first; with its key known,
    // the runaway is the next new violation.
    const ctx = executeRun(ppEnv(), SEED, newRule(["oscillation@light.p"]), toggle);
    expect(ctx.outcome).toMatchObject({ kind: "violation", source: "runaway", keyString: "runaway@ping,pong" });
    if (ctx.outcome.kind !== "violation") return;
    expect(ctx.outcome.violation.monitor).toBe("runaway_loop");
    expect(ctx.outcome.violation.sentence).toContain("ping, pong");
    expect(ctx.applied).toEqual(toggle.slice(0, 1));
  });

  it("ends as halted when the runaway's key is known", () => {
    const ctx = executeRun(ppEnv(), SEED, newRule(["oscillation@light.p", "runaway@ping,pong"]), toggle);
    expect(ctx.outcome).toEqual({ kind: "halted" });
    expect(ctx.applied).toHaveLength(1);
  });

  it("gives a run limit when only environment events reach the cascade bound", () => {
    const env: RunEnv = { ir: EMPTY_IR, layout: pingPongLayout(), monitors: [], assumptions: { ...DEFAULT_ASSUMPTIONS, cascadeBound: 1 } };
    const ctx = executeRun(env, SEED, newRule(), toggle);
    expect(ctx.outcome).toEqual({ kind: "run_limit" });
    expect(ctx.applied).toHaveLength(1);
  });
});

describe("errors (Req 3.6)", () => {
  it("reports an IR the simulator rejects as an error outcome", () => {
    const ir = luxLoopIr();
    const dup = { ...ir, automations: [ir.automations[0]!, ir.automations[0]!] };
    const ctx = createRunContext({ ...luxEnv(), ir: dup }, SEED, newRule());
    expect(ctx.outcome).toMatchObject({ kind: "error" });
    expect(ctx.trace()).toEqual([]);
  });

  it("reports a layout the environment model rejects as an error outcome", () => {
    const layout = luxLoopLayout(-5);
    const ctx = createRunContext({ ...luxEnv(), layout }, SEED, newRule());
    expect(ctx.outcome).toMatchObject({ kind: "error" });
  });
});

describe("executeRun agrees with fc.modelRun over EnvCmd (D-1)", () => {
  it.each<[string, () => RunEnv, EnvCommand[], StopRule]>([
    ["lux loop, new rule", () => luxEnv(), LUX_COMMANDS, newRule()],
    ["lux loop, known key", () => luxEnv(), LUX_COMMANDS, newRule([`oscillation@${LIGHT}`])],
    ["slowed loop, deferred loop check", () => slowEnv(), SLOW_COMMANDS, newRule()],
  ])("%s", (_name, env, commands, rule) => {
    const plain = executeRun(env(), SEED, rule, commands);
    const ctx = createRunContext(env(), SEED, rule);
    const model: RunModel = { stopped: false };
    fc.modelRun(() => ({ model, real: ctx }), commands.map((c) => new EnvCmd(c)));
    finishRun(ctx);
    expect(ctx.outcome).toEqual(plain.outcome);
    expect(ctx.applied).toEqual(plain.applied);
    expect(ctx.trace()).toEqual(plain.trace());
  });
});
