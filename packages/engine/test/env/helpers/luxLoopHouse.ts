/**
 * The Lux_Loop_House (task 4.1): S1 of 07 §3.2 in this spec's entity names.
 *
 * Automation A turns light.living on when motion turns on or lux drops below 50, with
 * conditions motion `on` and lux below 50. Automation B turns light.living off when lux
 * rises above 300. The two only interact through the room: no YAML edge links the light
 * to the lux sensor. The environment model closes that loop.
 */
import { parseAutomations } from "../../../src/parse";
import type { EnvCommand, IR, Layout } from "../../../src/types";

export const LIGHT = "light.living";
export const LUX = "sensor.living_lux";
export const MOTION = "binary_sensor.living_motion";
export const AREA = "living";

export const LUX_LOOP_YAML = `
- id: dark_motion_light_on
  alias: Dark and motion, light on
  mode: single
  triggers:
    - trigger: state
      entity_id: ${MOTION}
      to: "on"
    - trigger: numeric_state
      entity_id: ${LUX}
      below: 50
  conditions:
    - condition: state
      entity_id: ${MOTION}
      state: "on"
    - condition: numeric_state
      entity_id: ${LUX}
      below: 50
  actions:
    - action: light.turn_on
      target:
        entity_id: ${LIGHT}
- id: bright_light_off
  alias: Too bright, light off
  mode: single
  triggers:
    - trigger: numeric_state
      entity_id: ${LUX}
      above: 300
  actions:
    - action: light.turn_off
      target:
        entity_id: ${LIGHT}
`;

/** Parsed once; tests check it has no error diagnostics and two automations. */
export function luxLoopIr(): IR {
  return parseAutomations(LUX_LOOP_YAML);
}

export function luxLoopLayout(contributionLux = 350): Layout {
  return {
    areas: [
      {
        id: AREA,
        name: "Living room",
        lights: [{ entityId: LIGHT, contributionLux }],
        luxSensors: [LUX],
        motionSensors: [MOTION],
        doors: [],
      },
    ],
  };
}

/** Properties 2 and 3: the sensor starts at a dark reading, so A's lux condition can pass. */
export const COUNTERFACTUAL_INITIAL_STATES: Readonly<Record<string, string>> = { [LUX]: "5" };

/** Properties 2 and 3: SetAmbient(dark), Motion(on), Advance(60 s). */
export const COUNTERFACTUAL_COMMANDS: readonly EnvCommand[] = [
  { kind: "SetAmbient", area: AREA, level: "dark" },
  { kind: "Motion", area: AREA, on: true },
  { kind: "Advance", deltaMs: 60_000 },
];

/**
 * Property 1 (MWP-5a): SetAmbient, wait one interval so the ambient value is reported,
 * wait `extraMs`, toggle the light at t0 = intervalMs + extraMs, then step to just
 * before and exactly at t0 + intervalMs. Returned in three parts so the test can read
 * state between them.
 */
export function mwp5aCommands(
  level: "dark" | "dusk" | "day",
  intervalMs: number,
  extraMs: number,
): { setup: EnvCommand[]; beforeDue: EnvCommand[]; atDue: EnvCommand[] } {
  const setup: EnvCommand[] = [
    { kind: "SetAmbient", area: AREA, level },
    { kind: "Advance", deltaMs: intervalMs },
  ];
  if (extraMs > 0) setup.push({ kind: "Advance", deltaMs: extraMs });
  setup.push({ kind: "ManualToggle", light: LIGHT });
  return {
    setup,
    beforeDue: [{ kind: "Advance", deltaMs: intervalMs - 1 }],
    atDue: [{ kind: "Advance", deltaMs: 1 }],
  };
}
