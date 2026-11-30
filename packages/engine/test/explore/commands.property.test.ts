/**
 * Command generation (task 4.3). Requirements 2.1 to 2.6 (X-01, X-02, X-11; D-11).
 *
 * Generated commands are read by running them (`runCommands`), never by iterating the
 * fc.commands value, whose elements are fast-check's wrappers (bugfix below).
 *
 * Kind frequencies are logged for information only; the weights are checked exactly
 * through `weightedKinds` (testing-and-security steering: no "saw at least one" or
 * statistical asserts on random generators).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";
import { commandsArbitrary, describeCommand, EnvCmd, runCommands, weightedKinds } from "../../src/explore/commands";
import { ADVANCE_DELTAS, COMMAND_WEIGHTS } from "../../src/explore/defaults";
import type { RunEnv, StopRule } from "../../src/explore/run";
import { commandTargets, type CommandTargets } from "../../src/explore/targets";
import type { EnvCommand, IR, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseArb } from "../sim/helpers/houseGen";

const MAX_COMMANDS = 20;
/** A stop rule no violation matches: keys always contain "@". */
const NEVER: StopRule = { kind: "target", key: "" };

function validFor(c: EnvCommand, t: CommandTargets): boolean {
  switch (c.kind) {
    case "Motion":
      return t.motionAreas.includes(c.area);
    case "SetAmbient":
      return t.ambientAreas.includes(c.area);
    case "Door":
      return t.doors.includes(c.entityId);
    case "ManualToggle":
      return t.lights.includes(c.light);
    case "Presence":
      return t.persons.includes(c.person);
    case "FireOpaque":
      return t.opaque.some((o) => o.automationId === c.automationId && o.triggerIndex === c.triggerIndex);
    case "Advance":
      return ADVANCE_DELTAS.includes(c.deltaMs);
  }
}

function envOf(ir: IR, layout: Layout, initialStates?: Record<string, string>): RunEnv {
  return { ir, layout, monitors: [], assumptions: DEFAULT_ASSUMPTIONS, ...(initialStates !== undefined ? { initialStates } : {}) };
}

describe("Feature: explorer, Property 12: generated commands are valid (Req 2)", () => {
  it("every generated command is accepted by the simulator and uses only X-11 targets and 03 §3.4 deltas", () => {
    const counts: Record<string, number> = {};
    fc.assert(
      fc.property(
        houseArb().chain((house) => {
          const targets = commandTargets(house.ir, house.layout);
          return fc.tuple(fc.constant(house), fc.constant(targets), commandsArbitrary(targets, MAX_COMMANDS));
        }),
        ([house, targets, cmds]) => {
          const ctx = runCommands(envOf(house.ir, house.layout, house.initialStates), 1, NEVER, cmds);
          // An error outcome means the simulator or the monitors rejected a command.
          expect(ctx.outcome.kind).not.toBe("error");
          expect(ctx.applied.length).toBeLessThanOrEqual(MAX_COMMANDS);
          for (const c of ctx.applied) {
            counts[c.kind] = (counts[c.kind] ?? 0) + 1;
            expect(validFor(c, targets)).toBe(true);
          }
        },
      ),
      fcConfig,
    );
    console.info(`Property 12 command kinds generated (information only): ${JSON.stringify(counts)}`);
  });
});

describe("bugfix: commands are read by running them, not by iterating fast-check's wrappers", () => {
  // Shrunk counterexample of the first Property 12 failure (seed -804405273, path
  // "0:0:0:0:0:0:0:0:0:0:0"): reading `.command` off the iterated values gave undefined,
  // because fc.commands yields its own wrapper objects.
  const ir: IR = {
    automations: [
      {
        id: "a0",
        alias: "Generated automation 0",
        mode: "single",
        triggers: [{ kind: "state", entityIds: ["binary_sensor.kitchen_motion"] }],
        conditions: [],
        actions: [{ kind: "delay", duration: 0 }],
      },
    ],
    coverage: { supported: 2, total: 2, unsupported: [] },
    diagnostics: [],
  };
  const layout: Layout = {
    areas: [
      {
        id: "kitchen",
        name: "kitchen",
        lights: [{ entityId: "light.kitchen", contributionLux: 350 }],
        luxSensors: [],
        motionSensors: ["binary_sensor.kitchen_motion"],
        doors: [],
      },
    ],
  };
  const targets = commandTargets(ir, layout);

  it("has the counterexample's targets", () => {
    expect(targets).toEqual({
      motionAreas: ["kitchen"],
      ambientAreas: [],
      doors: [],
      lights: ["light.kitchen"],
      persons: [],
      opaque: [],
    });
  });

  it("runCommands returns real EnvCommands for sampled sequences on that house", () => {
    const samples = fc.sample(commandsArbitrary(targets, MAX_COMMANDS), { numRuns: 20, seed: -804405273 });
    for (const cmds of samples) {
      const ctx = runCommands(envOf(ir, layout), 1, NEVER, cmds);
      expect(ctx.outcome.kind).not.toBe("error");
      for (const c of ctx.applied) {
        expect(typeof c.kind).toBe("string");
        expect(validFor(c, targets)).toBe(true);
      }
    }
  });

  it("runCommands records exactly the commands it executed", () => {
    const commands: EnvCommand[] = [
      { kind: "Motion", area: "kitchen", on: true },
      { kind: "ManualToggle", light: "light.kitchen" },
      { kind: "Advance", deltaMs: "to_next_timer" },
    ];
    const ctx = runCommands(envOf(ir, layout), 1, NEVER, commands.map((c) => new EnvCmd(c)));
    expect(ctx.applied).toEqual(commands);
    expect(ctx.outcome).toEqual({ kind: "open" });
  });
});

const FULL: CommandTargets = {
  motionAreas: ["hall"],
  ambientAreas: ["living"],
  doors: ["binary_sensor.front_door"],
  lights: ["light.hall"],
  persons: ["sam"],
  opaque: [{ automationId: "a0", triggerIndex: 1 }],
};

describe("weightedKinds (X-01, Req 2.4)", () => {
  it("lists every kind with targets, with the COMMAND_WEIGHTS weights, in a fixed order", () => {
    expect(weightedKinds(FULL)).toEqual([
      { kind: "Advance", weight: 4 },
      { kind: "Motion", weight: 3 },
      { kind: "SetAmbient", weight: 2 },
      { kind: "Door", weight: 2 },
      { kind: "ManualToggle", weight: 1 },
      { kind: "Presence", weight: 1 },
      { kind: "FireOpaque", weight: 1 },
    ]);
    for (const { kind, weight } of weightedKinds(FULL)) expect(weight).toBe(COMMAND_WEIGHTS[kind]);
  });

  it("leaves out kinds without targets; Advance is always available", () => {
    const partial: CommandTargets = { ...FULL, doors: [], persons: [], opaque: [] };
    expect(weightedKinds(partial).map((k) => k.kind)).toEqual(["Advance", "Motion", "SetAmbient", "ManualToggle"]);
    const none: CommandTargets = { motionAreas: [], ambientAreas: [], doors: [], lights: [], persons: [], opaque: [] };
    expect(weightedKinds(none)).toEqual([{ kind: "Advance", weight: 4 }]);
  });

  it("logs sampled kind frequencies for information only", () => {
    // A house where every kind's targets exist, so every sampled command can run.
    const ir: IR = {
      automations: [
        {
          id: "a0",
          mode: "single",
          triggers: [
            { kind: "state", entityIds: ["person.sam"] },
            { kind: "opaque", reason: "unsupported trigger: time" },
          ],
          conditions: [],
          actions: [{ kind: "delay", duration: 0 }],
        },
      ],
      coverage: { supported: 2, total: 3, unsupported: [] },
      diagnostics: [],
    };
    const layout: Layout = {
      areas: [
        {
          id: "hall",
          name: "hall",
          lights: [{ entityId: "light.hall", contributionLux: 350 }],
          luxSensors: [],
          motionSensors: ["binary_sensor.hall_motion"],
          doors: ["binary_sensor.front_door"],
        },
        {
          id: "living",
          name: "living",
          lights: [],
          luxSensors: ["sensor.living_lux"],
          motionSensors: [],
          doors: [],
        },
      ],
    };
    const targets = commandTargets(ir, layout);
    expect(targets).toEqual(FULL);
    const counts: Record<string, number> = {};
    for (const cmds of fc.sample(commandsArbitrary(targets, MAX_COMMANDS), { numRuns: 500, seed: 42 })) {
      const ctx = runCommands(envOf(ir, layout, { "person.sam": "home" }), 1, NEVER, cmds);
      expect(ctx.outcome.kind).not.toBe("error");
      for (const c of ctx.applied) counts[c.kind] = (counts[c.kind] ?? 0) + 1;
    }
    console.info(`Sampled kind frequencies, seed 42 (information only): ${JSON.stringify(counts)}`);
  });
});

describe("EnvCmd and describeCommand", () => {
  it.each<[EnvCommand, string]>([
    [{ kind: "Motion", area: "hall", on: true }, "Motion(hall,on)"],
    [{ kind: "Motion", area: "hall", on: false }, "Motion(hall,off)"],
    [{ kind: "Presence", person: "sam", home: false }, "Presence(sam,not_home)"],
    [{ kind: "Door", entityId: "binary_sensor.front_door", open: true }, "Door(binary_sensor.front_door,open)"],
    [{ kind: "SetAmbient", area: "living", level: "dusk" }, "SetAmbient(living,dusk)"],
    [{ kind: "ManualToggle", light: "light.hall" }, "ManualToggle(light.hall)"],
    [{ kind: "FireOpaque", automationId: "a0", triggerIndex: 1 }, "FireOpaque(a0,1)"],
    [{ kind: "Advance", deltaMs: 1_000 }, "Advance(1s)"],
    [{ kind: "Advance", deltaMs: 30_000 }, "Advance(30s)"],
    [{ kind: "Advance", deltaMs: 120_000 }, "Advance(2min)"],
    [{ kind: "Advance", deltaMs: 600_000 }, "Advance(10min)"],
    [{ kind: "Advance", deltaMs: "to_next_timer" }, "Advance(next timer)"],
  ])("%o prints as %s", (command, text) => {
    const cmd = new EnvCmd(command);
    expect(cmd.command).toBe(command);
    expect(cmd.toString()).toBe(text);
    expect(describeCommand(command)).toBe(text);
  });

  it("skips commands once the model is stopped", () => {
    const cmd = new EnvCmd({ kind: "Advance", deltaMs: 1_000 });
    expect(cmd.check({ stopped: false })).toBe(true);
    expect(cmd.check({ stopped: true })).toBe(false);
  });
});
