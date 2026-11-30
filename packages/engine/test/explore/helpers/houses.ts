/**
 * Test houses for the explorer.
 *
 * - The Lux_Loop_House from the M3 tests, and its slowed variant whose "too bright"
 *   trigger has `for: "00:02:00"` (the MWP-10c case).
 * - A ping-pong house whose two automations toggle one light back and forth at the
 *   same instant until the cascade bound stops it (a runaway).
 * - An empty house (no automations) on the same layout, for run limits.
 */
import { parseAutomations } from "../../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../../src/spec";
import type { IR, Layout, Monitor } from "../../../src/types";
import { LUX_LOOP_YAML, luxLoopIr, luxLoopLayout } from "../../env/helpers/luxLoopHouse";

export { AREA, LIGHT, LUX, MOTION, LUX_LOOP_YAML, luxLoopIr, luxLoopLayout } from "../../env/helpers/luxLoopHouse";

/** The lux loop with `for: "00:02:00"` on the too-bright trigger. */
export const SLOWED_LUX_LOOP_YAML = LUX_LOOP_YAML.replace(
  /(entity_id: sensor\.living_lux\r?\n\s+above: 300)/,
  `$1\n      for: "00:02:00"`,
);

export function slowedLuxLoopIr(): IR {
  return parseAutomations(SLOWED_LUX_LOOP_YAML);
}

/** Monitors parsed against the house's known entities. Fails the test on a diagnostic error. */
export function monitorsFor(text: string, ir: IR, layout: Layout): Monitor[] {
  const spec = parseHouseSpec(text, collectKnownEntities(ir, layout));
  const errors = spec.diagnostics.filter((d) => d.severity === "error");
  if (errors.length > 0) throw new Error(`house spec errors: ${errors.map((d) => d.message).join("; ")}`);
  return spec.monitors;
}

export const PING_PONG_YAML = `
- id: ping
  mode: single
  triggers:
    - trigger: state
      entity_id: light.p
      to: "on"
  actions:
    - action: light.turn_off
      target:
        entity_id: light.p
- id: pong
  mode: single
  triggers:
    - trigger: state
      entity_id: light.p
      to: "off"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.p
`;

export function pingPongIr(): IR {
  return parseAutomations(PING_PONG_YAML);
}

export function pingPongLayout(): Layout {
  return {
    areas: [
      {
        id: "room",
        name: "Room",
        lights: [{ entityId: "light.p", contributionLux: 100 }],
        luxSensors: [],
        motionSensors: [],
        doors: [],
      },
    ],
  };
}

export const EMPTY_IR: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };

// ---------------------------------------------------------------------------
// Planted ghosts in an Area `attic`, which houseArb never uses (PB-9, PB-11)
// ---------------------------------------------------------------------------

export const ATTIC = "attic";
export const ATTIC_LIGHT = "light.attic";
export const ATTIC_MOTION = "binary_sensor.attic_motion";
export const ATTIC_LUX = "sensor.attic_lux";

/** The lux loop, moved to the attic. */
export const PLANTED_LUX_LOOP_YAML = LUX_LOOP_YAML.replaceAll("light.living", ATTIC_LIGHT)
  .replaceAll("binary_sensor.living_motion", ATTIC_MOTION)
  .replaceAll("sensor.living_lux", ATTIC_LUX)
  .replace("id: dark_motion_light_on", "id: planted_dark_on")
  .replace("id: bright_light_off", "id: planted_bright_off");

/** A `single`-mode motion light: on, wait 1 minute, off, even while motion is still on. */
export const PLANTED_PREMATURE_OFF_YAML = `
- id: planted_motion_light
  mode: single
  triggers:
    - trigger: state
      entity_id: ${ATTIC_MOTION}
      to: "on"
  actions:
    - action: light.turn_on
      target:
        entity_id: ${ATTIC_LIGHT}
    - delay: "00:01:00"
    - action: light.turn_off
      target:
        entity_id: ${ATTIC_LIGHT}
`;

export const PLANTED_PREMATURE_OFF_SENTENCE = `WHILE ${ATTIC_MOTION} IS on THE HOUSE SHALL NOT ${ATTIC_LIGHT} IS off FOR LONGER THAN 5 seconds`;

export function atticArea(): Layout["areas"][number] {
  return {
    id: ATTIC,
    name: "Attic",
    lights: [{ entityId: ATTIC_LIGHT, contributionLux: 350 }],
    luxSensors: [ATTIC_LUX],
    motionSensors: [ATTIC_MOTION],
    doors: [],
  };
}

export type PlantedGhost = "lux_loop" | "premature_off";

export interface PlantedHouse {
  ir: IR;
  layout: Layout;
  monitors: Monitor[];
  initialStates: Record<string, string>;
  planted: PlantedGhost;
  /** Ghost class and entity the planted ghost must be found with. */
  expected: { ghostClass: "poltergeist" | "phantom"; entity: string };
}

/** A generated distractor house (its own Areas) plus one planted ghost in the attic. */
export function plantHouse(
  distractor: { ir: IR; layout: Layout; initialStates: Record<string, string> },
  planted: PlantedGhost,
): PlantedHouse {
  const plantIr = parseAutomations(planted === "lux_loop" ? PLANTED_LUX_LOOP_YAML : PLANTED_PREMATURE_OFF_YAML);
  const ir: IR = {
    automations: [...distractor.ir.automations, ...plantIr.automations],
    coverage: {
      supported: distractor.ir.coverage.supported + plantIr.coverage.supported,
      total: distractor.ir.coverage.total + plantIr.coverage.total,
      unsupported: [...distractor.ir.coverage.unsupported, ...plantIr.coverage.unsupported],
    },
    diagnostics: [],
  };
  const layout: Layout = { areas: [...distractor.layout.areas, atticArea()] };
  const monitors = planted === "premature_off" ? monitorsFor(PLANTED_PREMATURE_OFF_SENTENCE, ir, layout) : [];
  return {
    ir,
    layout,
    monitors,
    initialStates: distractor.initialStates,
    planted,
    expected: { ghostClass: planted === "lux_loop" ? "poltergeist" : "phantom", entity: ATTIC_LIGHT },
  };
}

/** Re-exported so tests do not reach into the env helpers directly. */
export const LUX_LOOP = { ir: luxLoopIr, layout: luxLoopLayout };
