/**
 * Shared hand-built case for the zero-durations bugfix spec (`.kiro/specs/zero-durations`).
 *
 * Case (a) of task 1: automation `r`, `mode: restart`, a `state` trigger on `sensor.probe` with
 * neither `from` nor `to`, and actions light on, `delay: 0`, fan on, `delay: 10 s`, light off.
 * Two scripted stub-port reports write `sensor.probe` to 1 and then 2 at t = 1 s.
 *
 * Used by `bugfix-zero-durations.test.ts` (the task 1 assertions) and
 * `bugfix-zero-durations.integration.test.ts` (the YAML form of the same case, task 5.5).
 */

import { createSimulator, type IR, type Layout, type TraceStep } from "@hauntproof/engine";
import { simSeedMessage } from "./seed";
import { createStubPort } from "./stubPort";

export const ZERO_CASE_SEED = 42;
export const PROBE = "sensor.probe";
export const LIGHT = "light.hall";
export const FAN = "switch.fan";

/** The hall area with one light. `sensor.probe` is driven by the stub port only. */
export const zeroCaseLayout: Layout = {
  areas: [
    {
      id: "hall",
      name: "Hall",
      lights: [{ entityId: LIGHT, contributionLux: 350 }],
      luxSensors: [],
      motionSensors: ["binary_sensor.hall_motion"],
      doors: [],
    },
  ],
};

/** Case (a): the hand-built `mode: restart` IR with a `delay: 0` between two writes. */
export const restartIr: IR = {
  automations: [
    {
      id: "r",
      mode: "restart",
      triggers: [{ kind: "state", entityIds: [PROBE] }],
      conditions: [],
      actions: [
        { kind: "service", service: "light.turn_on", entityIds: [LIGHT] },
        { kind: "delay", duration: 0 },
        { kind: "service", service: "switch.turn_on", entityIds: [FAN] },
        { kind: "delay", duration: 10_000 },
        { kind: "service", service: "light.turn_off", entityIds: [LIGHT] },
      ],
    },
  ],
  coverage: { supported: 0, total: 0, unsupported: [] },
  diagnostics: [],
};

/** Case (a): `sensor.probe` goes to 1 and then 2 at the same instant, t = 1 s. */
export const restartReports = [
  { at: 1_000, value: 1 },
  { at: 1_000, value: 2 },
] as const;

/**
 * Runs case (a) on `input` exactly as task 1 does: `sensor.probe` starts at "0", a Presence
 * command at t = 0 starts the stub-port script, then Advance to 1 s and to 11 s. Returns the
 * full trace. A failed `createSimulator` or a non-quiescent command is a test failure (thrown).
 */
export function runRestartCase(input: IR): TraceStep[] {
  const stub = createStubPort({
    layout: zeroCaseLayout,
    reports: restartReports.map((r) => ({ ...r, entityId: PROBE })),
  });
  const made = createSimulator(input, {
    seed: ZERO_CASE_SEED,
    layout: zeroCaseLayout,
    initialStates: { [PROBE]: "0" },
    environment: stub.port,
  });
  if (!made.ok) throw new Error(simSeedMessage(ZERO_CASE_SEED, `createSimulator: ${JSON.stringify(made.error)}`));
  const sim = made.sim;
  const commands = [
    { kind: "Presence", person: "alice", home: true },
    { kind: "Advance", deltaMs: 1_000 },
    { kind: "Advance", deltaMs: 10_000 },
  ] as const;
  for (const cmd of commands) {
    const res = sim.apply(cmd);
    if (!res.ok || res.outcome.kind !== "quiescent") {
      throw new Error(simSeedMessage(ZERO_CASE_SEED, `${JSON.stringify(cmd)}: ${JSON.stringify(res)}`));
    }
  }
  return [...sim.trace];
}
