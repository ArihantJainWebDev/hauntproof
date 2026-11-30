import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSimulator } from "../../src/sim/simulator";
import type { Simulator } from "../../src/sim/types";
import type { Action, EnvCommand, IR, Layout } from "../../src/types";
import { fcConfig } from "../helpers/fc";
import { houseWithCommandsArb } from "./helpers/commands";
import type { GeneratedHouse } from "./helpers/houseGen";
import { simSeedArb, simSeedMessage } from "./helpers/seed";
import { createStubPort } from "./helpers/stubPort";

// Property 12: writes are changes (design.md). Validates Requirements 11.2 and 4.3.
// A `state` step exists only if effect.old !== effect.new, and setting an entity to
// its current value adds no step (register row R-03).

function build(house: GeneratedHouse, seed: number, withPort: boolean): Simulator {
  const made = createSimulator(house.ir, {
    seed,
    layout: house.layout,
    initialStates: house.initialStates,
    ...(withPort ? { environment: createStubPort({ layout: house.layout }).port } : {}),
  });
  expect(made.ok, simSeedMessage(seed, `createSimulator failed: ${made.ok ? "" : JSON.stringify(made.error)}`)).toBe(
    true,
  );
  if (!made.ok) throw new Error("unreachable: asserted above");
  return made.sim;
}

/** Applies commands in order, stopping after the first error or runaway. */
function applyAll(sim: Simulator, commands: readonly EnvCommand[]): void {
  for (const cmd of commands) {
    const res = sim.apply(cmd);
    if (!res.ok || res.outcome.kind === "runaway") return;
  }
}

describe("Property 12: writes are changes", () => {
  it("every state step records a change: effect.old !== effect.new, and old is the entity's state just before the step (R-03)", () => {
    fc.assert(
      fc.property(houseWithCommandsArb(), simSeedArb, fc.boolean(), ({ house, commands }, seed, withPort) => {
        const sim = build(house, seed, withPort);
        // States at t = 0, before any command. Initialisation emits no step.
        const current = new Map<string, string>(Object.entries(sim.snapshot().states));
        applyAll(sim, commands);

        for (const step of sim.trace) {
          if (step.channel !== "state") continue;
          const msg = simSeedMessage(seed, `state step ${step.index} ${JSON.stringify(step)}`);
          expect(step.effect, msg).toBeDefined();
          const effect = step.effect!;
          expect(effect.old, msg).not.toBe(effect.new);
          // A step whose old value equals the tracked state cannot be a write of the current value.
          expect(effect.old, msg).toBe(current.get(effect.entityId) ?? null);
          current.set(effect.entityId, effect.new);
        }
      }),
      fcConfig,
    );
  });
});

// ---------------------------------------------------------------------------
// R-03: a service call that sets an entity to its current value
// ---------------------------------------------------------------------------

const MOTION = "binary_sensor.hall_motion";

const hallLayout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: "light.hall", contributionLux: 350 }],
      luxSensors: [],
      motionSensors: [MOTION],
      doors: [],
    },
  ],
};

/** One automation: motion on in the hall runs `actions`. */
function motionIr(actions: Action[]): IR {
  return {
    automations: [
      {
        id: "a0",
        alias: "Hall motion",
        mode: "single",
        triggers: [{ kind: "state", entityIds: [MOTION], to: ["on"] }],
        conditions: [],
        actions,
      },
    ],
    coverage: { supported: 1 + actions.length, total: 1 + actions.length, unsupported: [] },
    diagnostics: [],
  };
}

/** Each target domain, its states, and the service that sets each state. */
const NO_OP_CASES: ReadonlyArray<{ entityId: string; state: string; service: string }> = [
  { entityId: "light.hall", state: "on", service: "light.turn_on" },
  { entityId: "light.hall", state: "off", service: "light.turn_off" },
  { entityId: "switch.fan", state: "on", service: "switch.turn_on" },
  { entityId: "switch.fan", state: "off", service: "switch.turn_off" },
  { entityId: "input_boolean.guest", state: "on", service: "input_boolean.turn_on" },
  { entityId: "input_boolean.guest", state: "off", service: "input_boolean.turn_off" },
  { entityId: "lock.front", state: "locked", service: "lock.lock" },
  { entityId: "lock.front", state: "unlocked", service: "lock.unlock" },
];

describe("R-03: a write of the current value adds no step (Property 12)", () => {
  it("R-03: a service call that sets an entity to its current state adds no state step and leaves the state unchanged", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...NO_OP_CASES),
        fc.integer({ min: 1, max: 3 }),
        simSeedArb,
        ({ entityId, state, service }, repeats, seed) => {
          const actions: Action[] = Array.from({ length: repeats }, () => ({
            kind: "service",
            service,
            entityIds: [entityId],
          }));
          const made = createSimulator(motionIr(actions), {
            seed,
            layout: hallLayout,
            initialStates: { [entityId]: state },
          });
          expect(made.ok, simSeedMessage(seed, "createSimulator")).toBe(true);
          if (!made.ok) return;
          const sim = made.sim;

          const res = sim.apply({ kind: "Motion", area: "hall", on: true });
          const msg = simSeedMessage(seed, `${service} on ${entityId}=${state} x${repeats}: ${JSON.stringify(sim.trace)}`);
          expect(res.ok && res.outcome.kind, msg).toBe("quiescent");

          // The run did start, so the service calls were executed.
          const started = sim.trace.filter((s) => s.channel === "automation" && s.cause?.runOutcome === "started");
          expect(started.length, msg).toBe(1);

          const targetSteps = sim.trace.filter((s) => s.channel === "state" && s.effect?.entityId === entityId);
          expect(targetSteps, msg).toEqual([]);
          expect(sim.getState(entityId), msg).toBe(state);
        },
      ),
      fcConfig,
    );
  });

  it("R-03: turn_on twice on an off light adds one state step for the first call and none for the second", () => {
    const seed = 1;
    const made = createSimulator(
      motionIr([
        { kind: "service", service: "light.turn_on", entityIds: ["light.hall"] },
        { kind: "service", service: "light.turn_on", entityIds: ["light.hall"] },
      ]),
      { seed, layout: hallLayout, initialStates: { "light.hall": "off" } },
    );
    expect(made.ok, simSeedMessage(seed)).toBe(true);
    if (!made.ok) return;
    const sim = made.sim;

    const res = sim.apply({ kind: "Motion", area: "hall", on: true });
    expect(res.ok, simSeedMessage(seed)).toBe(true);
    const lightSteps = sim.trace.filter((s) => s.channel === "state" && s.effect?.entityId === "light.hall");
    expect(
      lightSteps.map((s) => s.effect),
      simSeedMessage(seed, JSON.stringify(sim.trace)),
    ).toEqual([{ entityId: "light.hall", old: "off", new: "on" }]);
    expect(sim.getState("light.hall"), simSeedMessage(seed)).toBe("on");
  });
});
